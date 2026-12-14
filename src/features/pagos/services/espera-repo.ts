// PRP-032 · Fase 5b (ajuste del dueño): ventas esperando su transferencia.
// Una forma de cobro "se confirma por correo" si ya le llegó algún pago.
import { eq, isNotNull } from 'drizzle-orm';
import { getDb } from '@/db';
import { pagosRecibidos, sales } from '@/db/schema';
import { montoDeVenta, nombreCorto, type VentaCandidata } from '../lib/cruce-pagos';
import { esperaTransferencia, resumirPagos, type ResumenPagos } from '../lib/espera-pagos';
import { ventasConSaldo } from './pagos-repo';

export async function formasPorCorreo(): Promise<Set<string>> {
  const filas = await getDb().selectDistinct({ f: pagosRecibidos.formaPosId }).from(pagosRecibidos)
    .where(isNotNull(pagosRecibidos.formaPosId));
  return new Set(filas.flatMap((x) => (x.f ? [x.f] : [])));
}

/**
 * Ventas sin pago, cobradas con una forma que se confirma por correo, desde
 * `desde` (ms). Una venta ya confirmada a mano (PIN de admin) no espera.
 */
export async function ventasEsperandoDesde(desde: number): Promise<VentaCandidata[]> {
  const formas = await formasPorCorreo();
  if (formas.size === 0) return [];
  return (await ventasConSaldo(desde))
    .filter((v) => v.estadoPago !== 'confirmada' && esperaTransferencia(v.formaPosId, formas));
}

export type EstadoEspera =
  | { tipo: 'no_espera' }
  | { tipo: 'transferencia'; resumen: ResumenPagos; remitente: string;
      /** PRP-032 (0029): la venta sigue esperando (se puede minimizar al panel). */
      esperando: boolean }
  /** PRP-032 (0029): se cerró sin transferencia: confirmada con PIN o anulada. */
  | { tipo: 'cerrada'; texto: string };

/**
 * Lo que muestra la confirmación de una venta: esperando, abonada (falta $X),
 * completa ($500 + $500) o con plata de más. Una venta con pagos asignados
 * siempre muestra su resumen; sin pagos, solo si su forma se confirma por correo.
 */
export async function estadoEsperaVenta(ventaId: string): Promise<EstadoEspera> {
  const db = getDb();
  const [v] = await db.select({
    total: sales.total, propina: sales.propina, valorDomicilio: sales.valorDomicilio,
    forma: sales.metodoPagoId, credito: sales.esCredito, estadoPago: sales.estadoPago, por: sales.confirmadoPor,
  }).from(sales).where(eq(sales.id, ventaId));
  if (!v || v.credito || v.por === 'otra_forma') return { tipo: 'no_espera' };
  if (v.estadoPago === 'anulada') return { tipo: 'cerrada', texto: 'Venta anulada: no llegó el pago' };
  if (v.por === 'admin') return { tipo: 'cerrada', texto: 'Pago confirmado a mano (PIN de administrador)' };
  const pagos = await db.select({ monto: pagosRecibidos.monto, remitente: pagosRecibidos.remitente })
    .from(pagosRecibidos).where(eq(pagosRecibidos.ventaId, ventaId)).orderBy(pagosRecibidos.recibidoEn);
  if (pagos.length === 0 && !esperaTransferencia(v.forma, await formasPorCorreo())) return { tipo: 'no_espera' };
  return {
    tipo: 'transferencia',
    resumen: resumirPagos(montoDeVenta(v), pagos.map((p) => p.monto)),
    remitente: nombreCorto(pagos[pagos.length - 1]?.remitente ?? null),
    esperando: v.estadoPago === 'esperando',
  };
}
