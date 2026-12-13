// PRP-032 · Fase 5b: el cruce de los pagos recibidos con ventas y domicilios,
// contra la base. La regla está en lib/cruce-pagos.ts (pura, con pruebas); el
// SQL en pagos-sql.ts. Aquí solo se leen las candidatas y se aplica.
import { and, eq, gte, isNotNull, isNull, sql } from 'drizzle-orm';
import { getDb, ejecutarTransaccion } from '@/db';
import { pagosRecibidos, sales } from '@/db/schema';
import { confirmarTransferencia, listarDomicilios } from '@/features/domicilios/services/domicilios-repo';
import {
  VENTANA_DOMICILIO_MS, VENTANA_VENTA_MS, cruzar, montoDeVenta,
  type Cruce, type DomicilioCandidato, type PagoPendiente, type VentaCandidata,
} from '../lib/cruce-pagos';
import { sqlAsignarVenta, sqlEnlazarDomiciliosLiquidados, sqlMarcarAnunciado, sqlMarcarSinVenta } from './pagos-sql';

/** El pago ya confirmó un domicilio (domicilios.pago_id): no está "suelto". */
const confirmoUnDomicilio = sql`EXISTS (SELECT 1 FROM domicilios d WHERE d.pago_id = ${pagosRecibidos.id})`;

/** Pagos sin venta, sin "sin venta" y sin domicilio, desde `desde` (ms). */
export async function pagosSueltos(desde: number): Promise<PagoPendiente[]> {
  const filas = await getDb()
    .select({ id: pagosRecibidos.id, monto: pagosRecibidos.monto, formaPosId: pagosRecibidos.formaPosId, recibidoEn: pagosRecibidos.recibidoEn })
    .from(pagosRecibidos)
    .where(and(
      isNull(pagosRecibidos.ventaId), eq(pagosRecibidos.sinVenta, false),
      gte(pagosRecibidos.recibidoEn, new Date(desde)), sql`NOT ${confirmoUnDomicilio}`,
    ));
  return filas.map((f) => ({ ...f, recibidoEn: f.recibidoEn.getTime() }));
}

/**
 * Ventas sin pago asignado desde `desde` (ms), no fiadas y con forma de cobro.
 * Una venta de un domicilio que ya tiene pago se enlaza por su lado.
 */
export async function ventasSinPago(desde: number, limite = 200): Promise<VentaCandidata[]> {
  const filas = await getDb()
    .select({
      id: sales.id, total: sales.total, propina: sales.propina, valorDomicilio: sales.valorDomicilio,
      formaPosId: sales.metodoPagoId, fecha: sales.fecha,
    })
    .from(sales)
    .where(and(
      gte(sales.fecha, new Date(desde)), eq(sales.esCredito, false), isNotNull(sales.metodoPagoId),
      sql`NOT EXISTS (SELECT 1 FROM pagos_recibidos p WHERE p.venta_id = ${sales.id})`,
      sql`NOT EXISTS (SELECT 1 FROM pedidos pe JOIN domicilios d ON d.pedido_id = pe.id
                      WHERE pe.venta_id = ${sales.id} AND d.pago_id IS NOT NULL)`,
    ))
    .orderBy(sql`${sales.fecha} DESC`)
    .limit(limite);
  return filas.map((f) => ({ id: f.id, monto: montoDeVenta(f), formaPosId: f.formaPosId, fecha: f.fecha.getTime() }));
}

/** Domicilios vivos por transferencia que esperan su pago. */
async function domiciliosEsperandoPago(desde: number): Promise<DomicilioCandidato[]> {
  const vivos = await listarDomicilios();
  return vivos
    .filter((d) => d.formaPago === 'transferencia' && !d.pagoConfirmado
      && ['preparando', 'en_calle', 'entregado'].includes(d.estado) && d.createdAt.getTime() >= desde)
    .map((d) => ({ id: d.id, monto: d.total, formaPosId: d.metodoPagoId, creadoEn: d.createdAt.getTime() }));
}

/** Lo que el cruce dejó asignado en esta vuelta (para el aviso). */
export interface Asignacion {
  pagoId: string;
  destino: Cruce['destino'];
}

async function aplicar(c: Cruce): Promise<boolean> {
  if (c.destino.tipo === 'domicilio') {
    // El enganche de PRP-033: un pago confirma una sola cosa (pago_id UNIQUE).
    try {
      await confirmarTransferencia(c.destino.id, c.pagoId, 'auto');
      return true;
    } catch {
      return false;
    }
  }
  await ejecutarTransaccion([sqlAsignarVenta(c.pagoId, c.destino.id, 'auto')]);
  const [f] = await getDb().select({ venta: pagosRecibidos.ventaId }).from(pagosRecibidos).where(eq(pagosRecibidos.id, c.pagoId));
  return f?.venta === c.destino.id;
}

/**
 * El cruce automático. Corre cuando baja un pago y cuando se registra una venta
 * (las dos direcciones usan la misma regla). Primero enlaza los domicilios ya
 * liquidados con el pago que los había confirmado.
 */
export async function correrCruce(ahora: number = Date.now()): Promise<Asignacion[]> {
  await ejecutarTransaccion([sqlEnlazarDomiciliosLiquidados()]);
  const pagos = await pagosSueltos(ahora - VENTANA_DOMICILIO_MS);
  if (pagos.length === 0) return [];
  const [ventas, domicilios] = await Promise.all([
    ventasSinPago(ahora - VENTANA_VENTA_MS - 60_000),
    domiciliosEsperandoPago(ahora - VENTANA_DOMICILIO_MS),
  ]);
  const hechas: Asignacion[] = [];
  for (const c of cruzar(pagos, ventas, domicilios, ahora)) {
    if (await aplicar(c)) hechas.push(c);
  }
  return hechas;
}

/** El cajero asigna el pago a una venta. Lanza un Error legible si no se pudo. */
export async function asignarPagoAVenta(pagoId: string, ventaId: string): Promise<void> {
  await ejecutarTransaccion([sqlAsignarVenta(pagoId, ventaId, 'cajero')]);
  const [f] = await getDb().select({ venta: pagosRecibidos.ventaId }).from(pagosRecibidos).where(eq(pagosRecibidos.id, pagoId));
  if (f?.venta === ventaId) return;
  if (f?.venta) throw new Error('Este pago ya quedó en otra venta.');
  throw new Error('Esa venta ya tiene otro pago asignado.');
}

/** "No es de ninguna venta" (solo en esta caja). */
export async function marcarSinVenta(pagoId: string): Promise<void> {
  await ejecutarTransaccion([sqlMarcarSinVenta(pagoId)]);
  const [f] = await getDb().select({ sin: pagosRecibidos.sinVenta }).from(pagosRecibidos).where(eq(pagosRecibidos.id, pagoId));
  if (!f?.sin) throw new Error('Este pago ya quedó en una venta.');
}

/** Un pago tal como lo anuncia el aviso. */
export interface PagoAviso extends PagoPendiente {
  remitente: string | null;
  banco: string;
  /** Ya quedó en una venta o confirmó un domicilio. */
  asignado: boolean;
}

/**
 * Los pagos por anunciar, ya marcados como anunciados: cada uno se anuncia UNA
 * sola vez aunque la web lo repita o la caja se reinicie.
 */
export async function tomarPorAnunciar(): Promise<PagoAviso[]> {
  const filas = await getDb()
    .select({
      id: pagosRecibidos.id, monto: pagosRecibidos.monto, remitente: pagosRecibidos.remitente, banco: pagosRecibidos.banco,
      formaPosId: pagosRecibidos.formaPosId, recibidoEn: pagosRecibidos.recibidoEn,
      asignado: sql<number>`(${pagosRecibidos.ventaId} IS NOT NULL OR ${confirmoUnDomicilio})`,
    })
    .from(pagosRecibidos)
    .where(eq(pagosRecibidos.anunciado, false))
    .orderBy(pagosRecibidos.recibidoEn);
  if (filas.length === 0) return [];
  await ejecutarTransaccion(filas.map((f) => sqlMarcarAnunciado(f.id)));
  return filas.map((f) => ({ ...f, recibidoEn: f.recibidoEn.getTime(), asignado: Number(f.asignado) === 1 }));
}
