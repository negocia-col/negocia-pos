import { and, desc, eq, gte, inArray, isNull, or } from 'drizzle-orm';
import { getDb } from '@/db';
import { nombresPorId, porIds } from '@/db/consultas';
import { cashBase, cashCounts, sales, saleItems, expenses, creditPayments, returns, users } from '@/db/schema';
import { newId } from '@/shared/lib/id';
import { esHoy, inicioDeHoy } from '@/shared/lib/fechas';
import { calcularEfectivoEsperado } from '../lib/efectivo-esperado';
import { domiciliosEnCaja } from '@/features/domicilios/services/cuadre-repo';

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
  /** PRP-030: propinas en efectivo de hoy (en el cajón, aparte de las ventas). */
  propinasEfectivoHoy: number;
  /** PRP-033: entregado en cuadres de domiciliarios hoy − bases que salieron hoy (ver cuadre-repo.ts). */
  domiciliosHoy: number;
  /** baseHoy + ventas en efectivo + propinas + abonos + domicilios − gastos − devoluciones del día. */
  efectivoEsperado: number;
  /** PRP-032 (0029): ventas esperando su transferencia: no están en el esperado. */
  pendientesConfirmar: { cantidad: number; monto: number };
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

/**
 * Movimientos de HOY. Las devoluciones de hoy pueden ser de ventas anteriores:
 * de esas se traen la venta (cómo se pagó) y sus líneas (a qué precio) por id.
 */
async function movimientosDeHoy(inicio: Date) {
  const db = getDb();
  return Promise.all([
    db
      .select({
        id: sales.id, fecha: sales.fecha, metodoPago: sales.metodoPago, total: sales.total, propina: sales.propina,
        canal: sales.canal, valorDomicilio: sales.valorDomicilio, estadoPago: sales.estadoPago,
        confirmadoPor: sales.confirmadoPor, confirmadoAt: sales.confirmadoAt,
      })
      .from(sales)
      // PRP-032: también las que esperan pago (de cualquier día) y las cobradas hoy "de otra forma".
      .where(or(gte(sales.fecha, inicio), eq(sales.estadoPago, 'esperando'), gte(sales.confirmadoAt, inicio))),
    db.select({ fecha: expenses.fecha, monto: expenses.monto }).from(expenses).where(gte(expenses.fecha, inicio)),
    // Solo los abonos cobrados en ESTA caja (origen null): los que bajaron de
    // la web o de otra caja no entraron por este cajón (PRP-029 · Fase 7).
    db
      .select({ fecha: creditPayments.fecha, monto: creditPayments.monto })
      .from(creditPayments)
      .where(and(gte(creditPayments.fecha, inicio), isNull(creditPayments.origen))),
    db
      .select({
        saleId: returns.saleId,
        productId: returns.productId,
        cantidad: returns.cantidad,
        fecha: returns.fecha,
      })
      .from(returns)
      .where(gte(returns.fecha, inicio)),
    // PRP-033: cuadres de domiciliarios y bases que salieron hoy.
    domiciliosEnCaja(inicio),
  ]);
}

/** Calcula cuánto efectivo debería haber en caja ahora mismo. */
export async function resumenCajaHoy(): Promise<ResumenCaja> {
  const db = getDb();
  const estado = await obtenerEstadoCaja();
  const ahora = new Date();
  const [ventasHoy, gastos, abonos, devoluciones, domicilios] = await movimientosDeHoy(inicioDeHoy(ahora));

  const idsDevueltos = [...new Set(devoluciones.map((d) => d.saleId))];
  const yaCargadas = new Set(ventasHoy.map((v) => v.id));
  const [ventasExtra, lineas] = await Promise.all([
    porIds(
      idsDevueltos.filter((id) => !yaCargadas.has(id)),
      (bloque) =>
        db
          .select({
            id: sales.id, fecha: sales.fecha, metodoPago: sales.metodoPago, total: sales.total, estadoPago: sales.estadoPago,
          })
          .from(sales)
          .where(inArray(sales.id, bloque)),
    ),
    porIds(idsDevueltos, (bloque) =>
      db
        .select({ saleId: saleItems.saleId, productId: saleItems.productId, precioUnit: saleItems.precioUnit })
        .from(saleItems)
        .where(inArray(saleItems.saleId, bloque)),
    ),
  ]);

  const totales = calcularEfectivoEsperado({
    baseHoy: estado.baseHoy,
    // Las ventas extra (de días anteriores) solo sirven para saber cómo se pagó la devuelta;
    // el cálculo puro ya descarta lo que no es de hoy.
    ventas: [...ventasHoy, ...ventasExtra],
    abonos,
    gastos,
    devoluciones,
    lineas,
    domicilios,
    hoy: ahora,
  });
  return { ...estado, ...totales };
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
    propinas: resumen.propinasEfectivoHoy,
    domicilios: resumen.domiciliosHoy,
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
  const nombres = await nombresPorId(users, filas.map((f) => f.vendedorId));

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
