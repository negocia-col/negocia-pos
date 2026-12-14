// PRP-032 · Fase 5b: el cruce de los pagos recibidos con ventas y domicilios,
// contra la base. La regla está en lib/cruce-pagos.ts (pura, con pruebas); el
// SQL en pagos-sql.ts. Aquí solo se leen las candidatas y se aplica.
import { and, eq, gte, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { getDb, ejecutarTransaccion } from '@/db';
import { pagosRecibidos, sales } from '@/db/schema';
import { confirmarTransferencia, listarDomicilios } from '@/features/domicilios/services/domicilios-repo';
import {
  VENTANA_DOMICILIO_MS, VENTANA_VENTA_MS, cruzar, cruzarEnPartes, montoDeVenta,
  type Cruce, type DomicilioCandidato, type PagoPendiente, type VentaCandidata,
} from '../lib/cruce-pagos';
import { sqlAsignarEnPartes, sqlAsignarVenta, sqlEnlazarDomiciliosLiquidados, sqlMarcarAnunciado, sqlMarcarSinVenta } from './pagos-sql';
import { sqlAjustarEstadosPago } from './estado-pago-sql';

// Dentro de una subconsulta en la LISTA de columnas, drizzle escribe la columna
// sin tabla ("id"), y SQLite la toma de la subconsulta: siempre con tabla, a mano.
const ID_PAGO = sql.raw('"pagos_recibidos"."id"');
const VENTA_DEL_PAGO = sql.raw('"pagos_recibidos"."venta_id"');
const ID_VENTA = sql.raw('"sales"."id"');

/** El pago ya confirmó un domicilio (domicilios.pago_id): no está "suelto". */
const confirmoUnDomicilio = sql`EXISTS (SELECT 1 FROM domicilios d WHERE d.pago_id = ${ID_PAGO})`;

/** Pagos sin venta, sin "sin venta" y sin domicilio, desde `desde` (ms). */
export async function pagosSueltos(desde: number): Promise<PagoPendiente[]> {
  const filas = await getDb()
    .select({
      id: pagosRecibidos.id, monto: pagosRecibidos.monto, formaPosId: pagosRecibidos.formaPosId,
      recibidoEn: pagosRecibidos.recibidoEn, remitente: pagosRecibidos.remitente,
    })
    .from(pagosRecibidos)
    .where(and(
      isNull(pagosRecibidos.ventaId), eq(pagosRecibidos.sinVenta, false),
      gte(pagosRecibidos.recibidoEn, new Date(desde)), sql`NOT ${confirmoUnDomicilio}`,
    ));
  return filas.map((f) => ({ ...f, recibidoEn: f.recibidoEn.getTime() }));
}

const pagadoDe = sql<number>`COALESCE((SELECT SUM(p.monto) FROM pagos_recibidos p WHERE p.venta_id = ${ID_VENTA}), 0)`;
const ultimoAbonoDe = sql<number | null>`(SELECT MAX(p.recibido_en) FROM pagos_recibidos p WHERE p.venta_id = ${ID_VENTA})`;

/**
 * Ventas con SALDO (lo que pagó el cliente menos los pagos ya asignados), no
 * fiadas y con forma de cobro, hechas desde `desde` (ms) o con un abono desde
 * entonces. Una venta de un domicilio que ya tiene pago se enlaza por su lado.
 * Una venta anulada (PRP-032, 0029) ya no espera nada.
 */
export async function ventasConSaldo(desde: number, limite = 200): Promise<VentaCandidata[]> {
  const filas = await getDb()
    .select({
      id: sales.id, total: sales.total, propina: sales.propina, valorDomicilio: sales.valorDomicilio,
      formaPosId: sales.metodoPagoId, fecha: sales.fecha, pagado: pagadoDe, ultimoAbono: ultimoAbonoDe,
      estadoPago: sales.estadoPago,
    })
    .from(sales)
    .where(and(
      or(gte(sales.fecha, new Date(desde)), sql`${ultimoAbonoDe} >= ${desde}`),
      eq(sales.esCredito, false), isNotNull(sales.metodoPagoId),
      sql`COALESCE(${sales.estadoPago}, '') <> 'anulada'`,
      sql`${sales.total} + ${sales.propina} + ${sales.valorDomicilio} - ${pagadoDe} > 0.005`,
      sql`NOT EXISTS (SELECT 1 FROM pedidos pe JOIN domicilios d ON d.pedido_id = pe.id
                      WHERE pe.venta_id = ${sales.id} AND d.pago_id IS NOT NULL)`,
    ))
    .orderBy(sql`${sales.fecha} DESC`)
    .limit(limite);
  return filas.map((f) => ({
    id: f.id, monto: montoDeVenta(f), formaPosId: f.formaPosId, fecha: f.fecha.getTime(),
    pagado: Number(f.pagado ?? 0), ultimoAbono: f.ultimoAbono === null ? null : Number(f.ultimoAbono),
    estadoPago: f.estadoPago,
  }));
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
  /** Quedó junto con otro(s) pago(s) de la misma persona para completar la venta. */
  enPartes?: boolean;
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
 * liquidados con el pago que los había confirmado. Al final, las ventas que
 * esperaban pago y quedaron cubiertas pasan solas a confirmadas (PRP-032, 0029).
 */
export async function correrCruce(ahora: number = Date.now()): Promise<Asignacion[]> {
  const hechas = await cruzarPagos(ahora);
  await ejecutarTransaccion(sqlAjustarEstadosPago(ahora));
  return hechas;
}

async function cruzarPagos(ahora: number): Promise<Asignacion[]> {
  await ejecutarTransaccion([sqlEnlazarDomiciliosLiquidados()]);
  const pagos = await pagosSueltos(ahora - VENTANA_DOMICILIO_MS);
  if (pagos.length === 0) return [];
  const [ventas, domicilios] = await Promise.all([
    ventasConSaldo(ahora - VENTANA_VENTA_MS - 60_000),
    domiciliosEsperandoPago(ahora - VENTANA_DOMICILIO_MS),
  ]);
  const hechas: Asignacion[] = [];
  for (const c of cruzar(pagos, ventas, domicilios, ahora)) {
    if (await aplicar(c)) hechas.push(c);
  }
  // Pagos en partes de la misma persona. Los que ya quedaron arriba no cuentan.
  const usados = new Set(hechas.map((h) => h.pagoId));
  const ventasUsadas = new Set(hechas.filter((h) => h.destino.tipo === 'venta').map((h) => h.destino.id));
  const libres = pagos.filter((p) => !usados.has(p.id));
  for (const c of cruzarEnPartes(libres, ventas.filter((v) => !ventasUsadas.has(v.id)), ahora)) {
    await ejecutarTransaccion([sqlAsignarEnPartes(c.pagoIds, c.ventaId)]);
    const filas = await getDb().select({ id: pagosRecibidos.id, venta: pagosRecibidos.ventaId })
      .from(pagosRecibidos).where(inArray(pagosRecibidos.id, c.pagoIds));
    for (const f of filas) {
      if (f.venta === c.ventaId) hechas.push({ pagoId: f.id, destino: { tipo: 'venta', id: c.ventaId }, enPartes: true });
    }
  }
  return hechas;
}

/** El cajero asigna el pago a una venta. Lanza un Error legible si no se pudo. */
export async function asignarPagoAVenta(pagoId: string, ventaId: string): Promise<void> {
  // En la MISMA transacción: si el pago completa la venta, queda confirmada.
  await ejecutarTransaccion([sqlAsignarVenta(pagoId, ventaId, 'cajero'), ...sqlAjustarEstadosPago(Date.now())]);
  const [f] = await getDb().select({ venta: pagosRecibidos.ventaId }).from(pagosRecibidos).where(eq(pagosRecibidos.id, pagoId));
  if (f?.venta === ventaId) return;
  if (f?.venta) throw new Error('Este pago ya quedó en otra venta.');
  throw new Error('Esa venta ya está pagada completa.');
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
  /** Lo que pagó el cliente por su venta (null = sin venta local). */
  ventaMonto: number | null;
  /** Cuántos pagos tiene su venta (contando este). */
  pagosEnVenta: number;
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
      asignado: sql<number>`(${VENTA_DEL_PAGO} IS NOT NULL OR ${confirmoUnDomicilio})`,
      ventaMonto: sql<number | null>`(SELECT s.total + s.propina + s.valor_domicilio FROM sales s WHERE s.id = ${VENTA_DEL_PAGO})`,
      pagosEnVenta: sql<number>`(SELECT COUNT(*) FROM pagos_recibidos o WHERE o.venta_id = ${VENTA_DEL_PAGO})`,
    })
    .from(pagosRecibidos)
    .where(eq(pagosRecibidos.anunciado, false))
    .orderBy(pagosRecibidos.recibidoEn);
  if (filas.length === 0) return [];
  await ejecutarTransaccion(filas.map((f) => sqlMarcarAnunciado(f.id)));
  return filas.map((f) => ({
    ...f, recibidoEn: f.recibidoEn.getTime(), asignado: Number(f.asignado) === 1,
    ventaMonto: f.ventaMonto === null ? null : Number(f.ventaMonto), pagosEnVenta: Number(f.pagosEnVenta ?? 0),
  }));
}
