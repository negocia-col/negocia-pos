import { desc, eq } from 'drizzle-orm';
import { getDb } from '@/db';
import { cashBase, cashCounts, sales, saleItems, expenses, creditPayments, returns, users } from '@/db/schema';
import { newId } from '@/shared/lib/id';

/** ¿La fecha cae en el día de hoy (mismo día calendario local)? */
function esHoy(f: Date): boolean {
  return f.toDateString() === new Date().toDateString();
}

/** Estado de la base de caja: el valor recurrente y el que aplica hoy. */
export interface EstadoCaja {
  /** Base recurrente que se usa todos los días por defecto. */
  baseDefault: number;
  /** Base efectiva de hoy (el ajuste del día, o el default si no hay ajuste). */
  baseHoy: number;
  /** true si hoy tiene un ajuste propio distinto al valor de siempre. */
  ajustadaHoy: boolean;
}

/** Resumen del día: base + movimientos en efectivo = lo que debería haber en el cajón. */
export interface ResumenCaja extends EstadoCaja {
  ventasEfectivoHoy: number;
  /** Abonos a fiados recibidos hoy (entran al cajón como efectivo). */
  abonosEfectivoHoy: number;
  gastosHoy: number;
  /** Plata devuelta hoy a clientes por devoluciones de ventas en efectivo (sale del cajón). */
  devolucionesHoy: number;
  /** baseHoy + ventas en efectivo + abonos del día − gastos del día − devoluciones del día. */
  efectivoEsperado: number;
}

/** Lee la base recurrente y la que aplica hoy. */
export async function obtenerEstadoCaja(): Promise<EstadoCaja> {
  const db = getDb();
  const filas = await db.select().from(cashBase);
  const filaDefault = filas.find((f) => f.fecha === null);
  const filaHoy = filas.find((f) => f.fecha !== null && esHoy(f.fecha));
  const baseDefault = filaDefault?.monto ?? 0;
  return {
    baseDefault,
    baseHoy: filaHoy ? filaHoy.monto : baseDefault,
    ajustadaHoy: !!filaHoy,
  };
}

/** Calcula cuánto efectivo debería haber en caja ahora mismo. */
export async function resumenCajaHoy(): Promise<ResumenCaja> {
  const db = getDb();
  const estado = await obtenerEstadoCaja();
  const [ventasTodas, gastosTodos, abonosTodos, devolucionesTodas, itemsTodos] = await Promise.all([
    db.select().from(sales),
    db.select().from(expenses),
    db.select().from(creditPayments),
    db.select().from(returns),
    db.select().from(saleItems),
  ]);
  const ventasEfectivoHoy = ventasTodas
    .filter((v) => v.metodoPago === 'efectivo' && esHoy(v.fecha))
    .reduce((a, v) => a + v.total, 0);
  // Los abonos de fiado se reciben en el mostrador (efectivo): suman al cajón.
  const abonosEfectivoHoy = abonosTodos
    .filter((p) => esHoy(p.fecha))
    .reduce((a, p) => a + p.monto, 0);
  const gastosHoy = gastosTodos.filter((g) => esHoy(g.fecha)).reduce((a, g) => a + g.monto, 0);
  // Devoluciones de ventas en EFECTIVO: esa plata se le devuelve al cliente desde
  // el cajón. Las de fiado bajan el saldo del crédito y las de transferencia no
  // tocan el efectivo. El monto es el precio de la línea original × cantidad.
  const metodoPorVenta = new Map(ventasTodas.map((v) => [v.id, v.metodoPago]));
  const precioVenta = new Map(itemsTodos.map((it) => [`${it.saleId}|${it.productId}`, it.precioUnit]));
  const devolucionesHoy = devolucionesTodas
    .filter((d) => esHoy(d.fecha) && metodoPorVenta.get(d.saleId) === 'efectivo')
    .reduce((a, d) => a + (precioVenta.get(`${d.saleId}|${d.productId}`) ?? 0) * d.cantidad, 0);
  return {
    ...estado,
    ventasEfectivoHoy,
    abonosEfectivoHoy,
    gastosHoy,
    devolucionesHoy,
    efectivoEsperado:
      estado.baseHoy + ventasEfectivoHoy + abonosEfectivoHoy - gastosHoy - devolucionesHoy,
  };
}

/** Programa la base recurrente (se aplica automáticamente cada día). */
export async function guardarBaseDefault(monto: number): Promise<void> {
  if (monto < 0) throw new Error('La base no puede ser negativa');
  const db = getDb();
  const filas = await db.select().from(cashBase);
  const filaDefault = filas.find((f) => f.fecha === null);
  if (filaDefault) {
    await db.update(cashBase).set({ monto }).where(eq(cashBase.id, filaDefault.id));
  } else {
    await db.insert(cashBase).values({ id: newId(), fecha: null, monto, createdAt: new Date() });
  }
}

/** Ajusta la base solo para hoy, sin tocar el valor de siempre. */
export async function ajustarBaseHoy(monto: number): Promise<void> {
  if (monto < 0) throw new Error('La base no puede ser negativa');
  const db = getDb();
  const filas = await db.select().from(cashBase);
  const filaHoy = filas.find((f) => f.fecha !== null && esHoy(f.fecha));
  if (filaHoy) {
    await db.update(cashBase).set({ monto }).where(eq(cashBase.id, filaHoy.id));
  } else {
    await db.insert(cashBase).values({ id: newId(), fecha: new Date(), monto, createdAt: new Date() });
  }
}

/** Quita el ajuste de hoy: vuelve a usar la base de siempre. */
export async function quitarAjusteHoy(): Promise<void> {
  const db = getDb();
  const filas = await db.select().from(cashBase);
  const filaHoy = filas.find((f) => f.fecha !== null && esHoy(f.fecha));
  if (filaHoy) await db.delete(cashBase).where(eq(cashBase.id, filaHoy.id));
}

/** Un cierre de caja (arqueo): la foto de lo esperado contra lo que se contó. */
export interface Arqueo {
  id: string;
  fecha: Date;
  base: number;
  ventasEfectivo: number;
  gastos: number;
  esperado: number;
  contado: number;
  /** contado − esperado. Positivo = sobra; negativo = falta; 0 = cuadrada. */
  diferencia: number;
  vendedorNombre: string | null;
  nota: string | null;
}

/**
 * Registra un cierre de caja con el conteo físico del cajón.
 * Toma una foto del momento (base, ventas, abonos, devoluciones, gastos, esperado) para que el
 * historial no cambie aunque luego se ajusten esos valores. Devuelve la diferencia.
 */
export async function registrarArqueo(
  contado: number,
  vendedorId: string | null,
  nota?: string
): Promise<number> {
  if (!Number.isFinite(contado) || contado < 0) {
    throw new Error('El monto contado no puede ser negativo');
  }
  const db = getDb();
  const resumen = await resumenCajaHoy();
  const diferencia = contado - resumen.efectivoEsperado;
  await db.insert(cashCounts).values({
    id: newId(),
    fecha: new Date(),
    base: resumen.baseHoy,
    ventasEfectivo: resumen.ventasEfectivoHoy,
    abonos: resumen.abonosEfectivoHoy,
    devoluciones: resumen.devolucionesHoy,
    gastos: resumen.gastosHoy,
    esperado: resumen.efectivoEsperado,
    contado,
    diferencia,
    vendedorId,
    nota: nota?.trim() || null,
    createdAt: new Date(),
  });
  return diferencia;
}

/** Últimos cierres de caja, más recientes primero, con el nombre del vendedor. */
export async function arqueosRecientes(limite = 30): Promise<Arqueo[]> {
  const db = getDb();
  const filas = await db
    .select()
    .from(cashCounts)
    .orderBy(desc(cashCounts.fecha))
    .limit(limite);
  if (filas.length === 0) return [];

  // El nombre del vendedor se cruza en memoria (el sqlite-proxy colisiona JOINs con columnas repetidas).
  const us = await db.select().from(users);
  const nombres = new Map(us.map((u) => [u.id, u.nombre]));

  return filas.map((f) => ({
    id: f.id,
    fecha: f.fecha,
    base: f.base,
    ventasEfectivo: f.ventasEfectivo,
    gastos: f.gastos,
    esperado: f.esperado,
    contado: f.contado,
    diferencia: f.diferencia,
    vendedorNombre: f.vendedorId ? nombres.get(f.vendedorId) ?? null : null,
    nota: f.nota,
  }));
}
