// PRP-032 (ajuste del dueño): en Actividad, las ventas que esperaban
// transferencia y se cerraron SIN ella: confirmadas con el PIN de un admin,
// cobradas de otra forma o anuladas. Quién, cuándo y cómo.
import { and, gte, inArray, isNotNull, or, eq } from 'drizzle-orm';
import { getDb } from '@/db';
import { nombresPorId } from '@/db/consultas';
import { paymentMethods, sales, users, ventasAnuladas } from '@/db/schema';
import { obtenerSerie } from '@/features/sync/services/link-repo';
import { inicioDePeriodo, type PeriodoFecha } from '@/shared/lib/fechas';
import { numeroVenta } from '@/shared/lib/format';
import { montoDeVenta } from '../lib/cruce-pagos';

export interface CierreSinTransferencia {
  id: string;
  fecha: Date;
  numero: string;
  monto: number;
  /** "Confirmada con PIN", "Cobrada en Efectivo (se esperaba Nequi)", "Anulada: no llegó el pago". */
  como: string;
  /** El admin del PIN o quien anuló (null si no se sabe). */
  quien: string | null;
}

export async function cierresSinTransferencia(periodo: PeriodoFecha): Promise<CierreSinTransferencia[]> {
  const db = getDb();
  const desde = inicioDePeriodo(periodo);
  const filas = await db.select().from(sales).where(and(
    isNotNull(sales.confirmadoAt),
    or(inArray(sales.confirmadoPor, ['admin', 'otra_forma']), eq(sales.estadoPago, 'anulada')),
    desde ? gte(sales.confirmadoAt, desde) : undefined,
  )).orderBy(sales.confirmadoAt);
  if (filas.length === 0) return [];
  const anuladas = await db.select().from(ventasAnuladas).where(inArray(ventasAnuladas.ventaId, filas.map((f) => f.id)));
  const anulada = new Map(anuladas.map((a) => [a.ventaId, a]));
  const [serie, personas, formas] = await Promise.all([
    obtenerSerie().catch(() => null),
    nombresPorId(users, [...filas.map((f) => f.confirmadoAdminId), ...anuladas.map((a) => a.vendedorId)]),
    nombresPorId(paymentMethods, filas.flatMap((f) => [f.metodoPagoId, f.formaEsperadaId])),
  ]);
  const nombre = (id: string | null) => (id ? personas.get(id) ?? null : null);
  const forma = (id: string | null) => (id ? formas.get(id) ?? 'otra forma' : 'otra forma');
  return filas.reverse().map((f) => {
    const a = anulada.get(f.id);
    const como = f.estadoPago === 'anulada'
      ? `Anulada: ${a?.motivo ?? 'no llegó el pago'}`
      : f.confirmadoPor === 'admin'
        ? 'Confirmada a mano con PIN'
        : `Cobrada en ${forma(f.metodoPagoId)} (se esperaba ${forma(f.formaEsperadaId)})`;
    return {
      id: f.id, fecha: f.confirmadoAt ?? f.fecha, numero: numeroVenta(f.consecutivo, serie) || 'Venta',
      monto: montoDeVenta(f), como, quien: f.estadoPago === 'anulada' ? nombre(a?.vendedorId ?? null) : nombre(f.confirmadoAdminId),
    };
  });
}
