// PRP-032 · Fase 5b: lo que lee la bandeja "Pagos recibidos" (los de hoy) y la
// lista de ventas para asignar un pago a mano.
import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { domicilios, pagosRecibidos, paymentMethods, sales } from '@/db/schema';
import { inicioDeHoy } from '@/shared/lib/fechas';
import { formatoCOP, numeroVenta } from '@/shared/lib/format';
import { obtenerSerie } from '@/features/sync/services/link-repo';
import { montoDeVenta, saldoDe, sugerirVentas, type VentaParaAsignar } from '../lib/cruce-pagos';
import { clasificarLlegada, resumirPagos, textoResumen } from '../lib/espera-pagos';
import { ventasEsperandoDesde } from './espera-repo';
import { ventasConSaldo } from './pagos-repo';

export type EstadoPago = 'pendiente' | 'asignado' | 'sin_venta';

export interface PagoBandeja {
  id: string;
  monto: number;
  remitente: string | null;
  banco: string;
  referencia: string | null;
  recibidoEn: Date;
  formaNombre: string | null;
  estado: EstadoPago;
  /** "la venta C1-000123", "el domicilio de María"… */
  destino: string | null;
  asignadoPor: 'auto' | 'cajero' | null;
  /**
   * Pendiente y la única venta que esperaba con su forma de cobro tiene OTRO
   * saldo. 'abono' = el pago es menor ("Es un abono de esta venta", primero y
   * destacado); 'mayor' = es mayor ("Asignar igual": la venta queda pagada de más).
   */
  sugerida: { tipo: 'abono' | 'mayor'; id: string; numero: string; monto: number; saldo: number } | null;
  /** Asignado a una venta de esta caja: cómo va ("falta $ 500", "confirmada ($ 500 + $ 500)"…). */
  estadoVenta: string | null;
}

async function nombresDeFormas(ids: (string | null)[]): Promise<Map<string, string>> {
  const unicos = [...new Set(ids.filter((i): i is string => !!i))];
  if (unicos.length === 0) return new Map();
  const filas = await getDb().select({ id: paymentMethods.id, nombre: paymentMethods.nombre })
    .from(paymentMethods).where(inArray(paymentMethods.id, unicos));
  return new Map(filas.map((f) => [f.id, f.nombre]));
}

/** Cómo se nombra a dónde fue cada pago (venta de esta caja, de otra, o domicilio). */
export async function describirDestinos(
  pagos: { id: string; ventaId: string | null }[]
): Promise<Map<string, string>> {
  const db = getDb();
  const ids = pagos.map((p) => p.id);
  const ventas = pagos.flatMap((p) => (p.ventaId ? [p.ventaId] : []));
  const [serie, numeros, doms] = await Promise.all([
    obtenerSerie().catch(() => null),
    ventas.length
      ? db.select({ id: sales.id, consecutivo: sales.consecutivo }).from(sales).where(inArray(sales.id, ventas))
      : Promise.resolve([]),
    ids.length
      ? db.select({ pago: domicilios.pagoId, nombre: domicilios.nombre }).from(domicilios).where(inArray(domicilios.pagoId, ids))
      : Promise.resolve([]),
  ]);
  const numero = new Map(numeros.map((n) => [n.id, n.consecutivo]));
  const dom = new Map(doms.map((d) => [d.pago, d.nombre]));
  const salida = new Map<string, string>();
  for (const p of pagos) {
    if (p.ventaId) {
      const n = numero.get(p.ventaId);
      salida.set(p.id, n !== undefined ? `la venta ${numeroVenta(n, serie)}` : 'una venta de otra caja');
    } else if (dom.has(p.id)) {
      salida.set(p.id, `el domicilio de ${dom.get(p.id)}`);
    }
  }
  return salida;
}

/** Los pagos recibidos hoy: primero los que esperan al cajero, luego los demás, recientes arriba. */
export async function listarPagosDeHoy(ahora: Date = new Date()): Promise<PagoBandeja[]> {
  const filas = await getDb().select().from(pagosRecibidos)
    .where(gte(pagosRecibidos.recibidoEn, inicioDeHoy(ahora)))
    .orderBy(desc(pagosRecibidos.recibidoEn));
  const [formas, destinos, ventas] = await Promise.all([
    nombresDeFormas(filas.map((f) => f.formaPosId)),
    describirDestinos(filas),
    ventasConSaldo(inicioDeHoy(ahora).getTime()),
  ]);
  const numeros = await numerosDeVenta(ventas.map((v) => v.id));
  const resumenes = await resumenesDeVentas(filas.flatMap((f) => (f.ventaId ? [f.ventaId] : [])));
  const orden: Record<EstadoPago, number> = { pendiente: 0, asignado: 1, sin_venta: 2 };
  return filas
    .map((f): PagoBandeja => {
      const destino = destinos.get(f.id) ?? null;
      const estado: EstadoPago = destino ? 'asignado' : f.sinVenta ? 'sin_venta' : 'pendiente';
      const llegada = estado === 'pendiente'
        ? clasificarLlegada({ id: f.id, monto: f.monto, formaPosId: f.formaPosId, recibidoEn: f.recibidoEn.getTime() }, ventas)
        : null;
      return {
        id: f.id, monto: f.monto, remitente: f.remitente, banco: f.banco, referencia: f.referencia,
        recibidoEn: f.recibidoEn, formaNombre: f.formaPosId ? formas.get(f.formaPosId) ?? null : null,
        estado, destino, asignadoPor: f.asignadoPor,
        sugerida: llegada?.tipo === 'menor' || llegada?.tipo === 'mayor'
          ? {
              tipo: llegada.tipo === 'menor' ? 'abono' : 'mayor', id: llegada.venta.id,
              numero: numeros.get(llegada.venta.id) ?? 'Venta', monto: llegada.venta.monto, saldo: saldoDe(llegada.venta),
            }
          : null,
        estadoVenta: f.ventaId ? resumenes.get(f.ventaId) ?? null : null,
      };
    })
    .sort((a, b) => orden[a.estado] - orden[b.estado]);
}

/** "falta $ 500" / "confirmada ($ 500 + $ 500)" de cada venta de esta caja con pagos. */
async function resumenesDeVentas(ids: string[]): Promise<Map<string, string>> {
  const unicos = [...new Set(ids)];
  if (unicos.length === 0) return new Map();
  const db = getDb();
  const [ventas, pagos] = await Promise.all([
    db.select({ id: sales.id, total: sales.total, propina: sales.propina, valorDomicilio: sales.valorDomicilio })
      .from(sales).where(inArray(sales.id, unicos)),
    db.select({ venta: pagosRecibidos.ventaId, monto: pagosRecibidos.monto }).from(pagosRecibidos)
      .where(inArray(pagosRecibidos.ventaId, unicos)).orderBy(pagosRecibidos.recibidoEn),
  ]);
  return new Map(ventas.map((v) => [
    v.id,
    textoResumen(resumirPagos(montoDeVenta(v), pagos.filter((p) => p.venta === v.id).map((p) => p.monto)), formatoCOP),
  ]));
}

async function numerosDeVenta(ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const [serie, filas] = await Promise.all([
    obtenerSerie().catch(() => null),
    getDb().select({ id: sales.id, consecutivo: sales.consecutivo }).from(sales).where(inArray(sales.id, ids)),
  ]);
  return new Map(filas.map((f) => [f.id, numeroVenta(f.consecutivo, serie) || 'Venta']));
}

export interface VentaEsperando {
  id: string;
  numero: string;
  monto: number;
  /** Lo ya abonado (0 = nada). */
  pagado: number;
  saldo: number;
  fecha: Date;
}

/** Ventas de hoy cobradas con una forma que se confirma por correo y todavía con saldo. */
export async function listarVentasEsperando(ahora: Date = new Date()): Promise<VentaEsperando[]> {
  const ventas = await ventasEsperandoDesde(inicioDeHoy(ahora).getTime());
  const numeros = await numerosDeVenta(ventas.map((v) => v.id));
  return ventas.map((v) => ({
    id: v.id, numero: numeros.get(v.id) ?? 'Venta', monto: v.monto, pagado: v.pagado ?? 0, saldo: saldoDe(v),
    fecha: new Date(v.fecha),
  }));
}

/** Cuántos pagos de hoy esperan al cajero (el número rojo del botón "Pagos"). */
export async function contarSinVentaHoy(ahora: Date = new Date()): Promise<number> {
  const [f] = await getDb().select({ n: sql<number>`count(*)` }).from(pagosRecibidos)
    .where(and(
      gte(pagosRecibidos.recibidoEn, inicioDeHoy(ahora)), isNull(pagosRecibidos.ventaId), eq(pagosRecibidos.sinVenta, false),
      sql`NOT EXISTS (SELECT 1 FROM domicilios d WHERE d.pago_id = ${pagosRecibidos.id})`,
    ));
  return Number(f?.n ?? 0);
}

export interface VentaOpcion extends VentaParaAsignar {
  numero: string;
  formaNombre: string | null;
}

/** Ventas de hoy con saldo, ordenadas para asignar ESTE pago (las que coinciden arriba). */
export async function ventasParaAsignar(pagoId: string, ahora: Date = new Date()): Promise<VentaOpcion[]> {
  const db = getDb();
  const [p] = await db.select().from(pagosRecibidos).where(eq(pagosRecibidos.id, pagoId));
  if (!p) return [];
  const ventas = await ventasConSaldo(inicioDeHoy(ahora).getTime(), 60);
  const ordenadas = sugerirVentas({ id: p.id, monto: p.monto, formaPosId: p.formaPosId, recibidoEn: p.recibidoEn.getTime() }, ventas);
  if (ordenadas.length === 0) return [];
  const [numeros, formas] = await Promise.all([
    numerosDeVenta(ordenadas.map((v) => v.id)),
    nombresDeFormas(ordenadas.map((v) => v.formaPosId)),
  ]);
  return ordenadas.map((v) => ({
    ...v,
    numero: numeros.get(v.id) ?? 'Venta',
    formaNombre: v.formaPosId ? formas.get(v.formaPosId) ?? null : null,
  }));
}
