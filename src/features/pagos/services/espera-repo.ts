// PRP-032 · Fase 5b (ajuste del dueño): ventas esperando su transferencia.
// Una forma de cobro "se confirma por correo" si ya le llegó algún pago.
import { eq, isNotNull, inArray } from 'drizzle-orm';
import { getDb, ejecutarTransaccion } from '@/db';
import { pagosRecibidos, sales, ventasEsperaAvisada } from '@/db/schema';
import { sentencia } from '@/features/restaurante/services/pedidos-sql';
import { montoDeVenta, nombreCorto, type VentaCandidata } from '../lib/cruce-pagos';
import { VENCIDA_HASTA_MS, esperaTransferencia, ventasVencidas } from '../lib/espera-pagos';
import { ventasSinPago } from './pagos-repo';

export async function formasPorCorreo(): Promise<Set<string>> {
  const filas = await getDb().selectDistinct({ f: pagosRecibidos.formaPosId }).from(pagosRecibidos)
    .where(isNotNull(pagosRecibidos.formaPosId));
  return new Set(filas.flatMap((x) => (x.f ? [x.f] : [])));
}

/** Ventas sin pago, cobradas con una forma que se confirma por correo, desde `desde` (ms). */
export async function ventasEsperandoDesde(desde: number): Promise<VentaCandidata[]> {
  const formas = await formasPorCorreo();
  if (formas.size === 0) return [];
  return (await ventasSinPago(desde)).filter((v) => esperaTransferencia(v.formaPosId, formas));
}

/** Las ventas que llevan 10 min esperando y no se habían avisado; quedan marcadas (una sola vez). */
export async function tomarVencidas(ahora: number = Date.now()): Promise<VentaCandidata[]> {
  const esperando = await ventasEsperandoDesde(ahora - VENCIDA_HASTA_MS);
  if (esperando.length === 0) return [];
  const avisadas = await getDb().select({ id: ventasEsperaAvisada.ventaId }).from(ventasEsperaAvisada)
    .where(inArray(ventasEsperaAvisada.ventaId, esperando.map((v) => v.id)));
  const vencidas = ventasVencidas(esperando, new Set(avisadas.map((a) => a.id)), ahora);
  if (vencidas.length === 0) return [];
  await ejecutarTransaccion(vencidas.map((v) =>
    sentencia('INSERT INTO ventas_espera_avisada (venta_id, avisada_at) VALUES (?, ?) ON CONFLICT(venta_id) DO NOTHING', [v.id, ahora])));
  return vencidas;
}

export type EstadoEspera =
  | { tipo: 'no_espera' }
  | { tipo: 'esperando'; monto: number }
  | { tipo: 'confirmada'; monto: number; remitente: string };

/** Lo que muestra la confirmación de una venta: ¿espera transferencia o ya llegó? */
export async function estadoEsperaVenta(ventaId: string): Promise<EstadoEspera> {
  const db = getDb();
  const [v] = await db.select({
    total: sales.total, propina: sales.propina, valorDomicilio: sales.valorDomicilio,
    forma: sales.metodoPagoId, credito: sales.esCredito,
  }).from(sales).where(eq(sales.id, ventaId));
  if (!v || v.credito) return { tipo: 'no_espera' };
  const [p] = await db.select({ monto: pagosRecibidos.monto, remitente: pagosRecibidos.remitente })
    .from(pagosRecibidos).where(eq(pagosRecibidos.ventaId, ventaId)).limit(1);
  if (p) return { tipo: 'confirmada', monto: p.monto, remitente: nombreCorto(p.remitente) };
  if (!esperaTransferencia(v.forma, await formasPorCorreo())) return { tipo: 'no_espera' };
  return { tipo: 'esperando', monto: montoDeVenta(v) };
}
