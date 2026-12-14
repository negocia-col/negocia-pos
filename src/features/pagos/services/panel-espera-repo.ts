// PRP-032 (ajuste del dueño): lo que lee el panel lateral "Esperando pago":
// las ventas que esperan su transferencia (de cualquier día: viven en SQLite)
// y las recién confirmadas, que se ven unos segundos en verde antes de salir.
import { and, eq, gte, inArray, or } from 'drizzle-orm';
import { getDb } from '@/db';
import { nombresPorId } from '@/db/consultas';
import { customers, pagosRecibidos, paymentMethods, sales, users } from '@/db/schema';
import { obtenerSerie } from '@/features/sync/services/link-repo';
import { formatoCOP, numeroVenta } from '@/shared/lib/format';
import { montoDeVenta } from '../lib/cruce-pagos';
import { resumirPagos, textoResumen } from '../lib/espera-pagos';
import { VERDE_MS, type ConfirmadoPor, type EstadoPagoVenta } from '../lib/venta-esperando';

export interface TarjetaEspera {
  id: string;
  /** "C1-000123" */
  numero: string;
  /** Cuándo se vendió (ms): de aquí cuentan los 5 y 10 min. */
  fecha: number;
  /** Lo que pagó el cliente (total + propina + domicilio). */
  monto: number;
  /** Lo ya abonado por transferencia. */
  pagado: number;
  /** Lo que falta (0 o negativo = completa o de más). */
  falta: number;
  cliente: string | null;
  mesa: string | null;
  formaNombre: string | null;
  estadoPago: EstadoPagoVenta;
  confirmadoPor: ConfirmadoPor | null;
  /** "Esperando transferencia de $ 25.000", "Transferencia confirmada. Pagó $ 2.000 de más", "Confirmada con PIN de Rosa"… */
  texto: string;
}

async function filasPanel(desdeConfirmadas: number) {
  const db = getDb();
  const filas = await db.select().from(sales)
    .where(or(eq(sales.estadoPago, 'esperando'),
      and(eq(sales.estadoPago, 'confirmada'), gte(sales.confirmadoAt, new Date(desdeConfirmadas)))))
    .orderBy(sales.fecha)
    .limit(50);
  const ids = filas.map((f) => f.id);
  const pagos = ids.length
    ? await db.select({ venta: pagosRecibidos.ventaId, monto: pagosRecibidos.monto }).from(pagosRecibidos)
      .where(inArray(pagosRecibidos.ventaId, ids)).orderBy(pagosRecibidos.recibidoEn)
    : [];
  return { filas, pagos };
}

type Fila = Awaited<ReturnType<typeof filasPanel>>['filas'][number];

function textoDe(f: Fila, pagos: number[], formaNombre: string | null, admin: string | null): string {
  if (f.confirmadoPor === 'admin') return `Confirmada a mano con el PIN de ${admin ?? 'un administrador'}`;
  if (f.confirmadoPor === 'otra_forma') return `Cobrada en ${formaNombre ?? 'otra forma'}`;
  return textoResumen(resumirPagos(montoDeVenta(f), pagos), formatoCOP);
}

/** Las tarjetas del panel, la más vieja primero (la más urgente arriba). */
export async function listarPanel(ahora: number = Date.now()): Promise<TarjetaEspera[]> {
  const { filas, pagos } = await filasPanel(ahora - VERDE_MS);
  if (filas.length === 0) return [];
  const [serie, clientes, formas, admins] = await Promise.all([
    obtenerSerie().catch(() => null),
    nombresPorId(customers, filas.map((f) => f.clienteId)),
    nombresPorId(paymentMethods, filas.map((f) => f.metodoPagoId)),
    nombresPorId(users, filas.map((f) => f.confirmadoAdminId)),
  ]);
  return filas.map((f) => {
    const deLaVenta = pagos.filter((p) => p.venta === f.id).map((p) => p.monto);
    const pagado = deLaVenta.reduce((a, b) => a + b, 0);
    const monto = montoDeVenta(f);
    const formaNombre = f.metodoPagoId ? formas.get(f.metodoPagoId) ?? null : null;
    return {
      id: f.id, numero: numeroVenta(f.consecutivo, serie) || 'Venta', fecha: f.fecha.getTime(), monto, pagado,
      falta: Math.round((monto - pagado) * 100) / 100,
      cliente: f.clienteId ? clientes.get(f.clienteId) ?? null : null,
      mesa: f.mesaNombre ?? (f.canal === 'domicilio' ? 'Domicilio' : null),
      formaNombre, estadoPago: f.estadoPago ?? 'esperando', confirmadoPor: f.confirmadoPor,
      texto: textoDe(f, deLaVenta, formaNombre, f.confirmadoAdminId ? admins.get(f.confirmadoAdminId) ?? null : null),
    };
  });
}
