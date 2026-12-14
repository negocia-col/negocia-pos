import { and, eq, gte, inArray, isNull, type SQL } from 'drizzle-orm';
import { getDb } from '@/db';
import { porIds } from '@/db/consultas';
import { inicioDePeriodo } from '@/shared/lib/fechas';
import { calcularReporte, type FilasReporte } from '../lib/calculo-reporte';
import {
  sales, saleItems, expenses, products, credits, creditPayments, returns, paymentMethods,
} from '@/db/schema';

/** Periodo del reporte. 'todo' = histórico completo. */
export type Periodo = 'hoy' | 'semana' | 'mes' | 'todo';

export interface ReporteVentas {
  total: number;
  numVentas: number;
  efectivo: number;
  /** Solo transferencias; la tarjeta va aparte. */
  transferencia: number;
  tarjeta: number;
  credito: number;
  /**
   * En qué cuenta cayó cada peso. El total por tipo no basta cuando el negocio
   * cobra por varios Nequi o varias cuentas: hay que poder cuadrar cada una.
   */
  porMetodo: { nombre: string; tipo: string; total: number; numVentas: number }[];
  /**
   * PRP-033: valor de los domicilios del periodo. El del negocio (domiciliario
   * fijo) ya va dentro de `total` y de la utilidad; el de los externos no suma.
   */
  domicilios: { cantidad: number; delNegocio: number; deDomiciliarios: number };
}

export interface CategoriaGasto {
  categoria: string;
  monto: number;
}

export interface ReporteGastos {
  total: number;
  porCategoria: CategoriaGasto[];
}

export interface ReporteInventario {
  valorCosto: number;
  valorVenta: number;
  numProductos: number;
  bajoStock: number;
}

export interface ReporteCreditos {
  porCobrar: number;
  numDeudores: number;
}

export interface ReporteDevoluciones {
  /** Dinero devuelto al cliente en ventas de contado (precio de venta × cantidad). */
  monto: number;
  /** Ganancia que se revierte al devolver (precio − costo × cantidad). */
  ganancia: number;
  numDevoluciones: number;
}

/** Dinero que realmente entró a la caja en el periodo (base de caja). */
export interface ReporteIngresos {
  /** Ventas pagadas de una vez (todo lo que no es fiado). */
  contado: number;
  /** Abonos a fiados recibidos en el periodo. */
  abonos: number;
  /** contado + abonos − devoluciones de contado. */
  total: number;
  /** PRP-032 (0029): ventas esperando su transferencia. NO entran a `contado` ni a `total`. */
  porConfirmar: { monto: number; cantidad: number };
}

export interface Reporte {
  periodo: Periodo;
  /** Inicio del rango (null cuando es 'todo'). */
  desde: Date | null;
  hasta: Date;
  /** Mercancía despachada en el periodo (incluye fiado). Mide el movimiento, no la plata. */
  ventas: ReporteVentas;
  /** Plata que entró: contado + abonos de fiado. El fiado nuevo NO entra hasta que lo cobran. */
  ingresos: ReporteIngresos;
  /** Ganancia realizada (base de caja): de contado + prorrateada de abonos − devoluciones. */
  gananciaBruta: number;
  /** Devoluciones de contado registradas en el periodo. */
  devoluciones: ReporteDevoluciones;
  gastos: ReporteGastos;
  /** Ganancia bruta − gastos del periodo. */
  utilidadNeta: number;
  inventario: ReporteInventario;
  creditos: ReporteCreditos;
}

/**
 * Arma el reporte del periodo: ventas (con desglose por pago), ganancia bruta,
 * gastos por categoría, utilidad neta y una foto actual de inventario y por cobrar.
 */
export async function generarReporte(periodo: Periodo): Promise<Reporte> {
  const hasta = new Date();
  const desde = inicioDePeriodo(periodo);
  const filas = await cargarFilas(desde);
  return { periodo, desde, hasta, ...calcularReporte(filas, desde) };
}

/**
 * Trae de la base solo lo que el cálculo necesita. Con `desde` (periodo acotado):
 * lo del rango, más las filas de referencia (líneas, ventas y créditos que citan
 * los abonos y devoluciones del rango, aunque sean anteriores). Con null: todo.
 */
async function cargarFilas(desde: Date | null): Promise<FilasReporte> {
  const db = getDb();
  const rango = (col: Parameters<typeof gte>[0]): SQL | undefined => (desde ? gte(col, desde) : undefined);

  const colsVenta = {
    id: sales.id, fecha: sales.fecha, total: sales.total, metodoPago: sales.metodoPago,
    metodoPagoId: sales.metodoPagoId, metodoTipo: sales.metodoTipo,
    canal: sales.canal, valorDomicilio: sales.valorDomicilio, valorDomicilioDe: sales.valorDomicilioDe,
    estadoPago: sales.estadoPago,
  };
  const colsLinea = {
    saleId: saleItems.saleId, productId: saleItems.productId, cantidad: saleItems.cantidad,
    precioUnit: saleItems.precioUnit, costoUnit: saleItems.costoUnit,
  };
  const colsCredito = {
    id: credits.id, clienteId: credits.clienteId, saleId: credits.saleId, saldo: credits.saldo, estado: credits.estado,
  };

  const [ventas, gastos, abonos, devoluciones, productos, formasPago] = await Promise.all([
    db.select(colsVenta).from(sales).where(rango(sales.fecha)),
    db.select({ fecha: expenses.fecha, categoria: expenses.categoria, monto: expenses.monto })
      .from(expenses).where(rango(expenses.fecha)),
    // Solo lo cobrado en esta caja: los abonos de la web ya están en los reportes de la web (Fase 7).
    db.select({ creditId: creditPayments.creditId, fecha: creditPayments.fecha, monto: creditPayments.monto })
      .from(creditPayments).where(and(rango(creditPayments.fecha), isNull(creditPayments.origen))),
    db.select({
      saleId: returns.saleId, productId: returns.productId, cantidad: returns.cantidad, fecha: returns.fecha,
    }).from(returns).where(rango(returns.fecha)),
    db.select({
      id: products.id, costo: products.costo, precio: products.precio, stock: products.stock,
      stockMin: products.stockMin, activo: products.activo, manejaStock: products.manejaStock,
    }).from(products),
    db.select({ id: paymentMethods.id, nombre: paymentMethods.nombre }).from(paymentMethods),
  ]);

  if (desde === null) {
    const [items, creditos] = await Promise.all([
      db.select(colsLinea).from(saleItems),
      db.select(colsCredito).from(credits),
    ]);
    return { ventas, items, gastos, productos, creditos, abonos, devoluciones, formasPago };
  }

  // Créditos: todos los activos (por cobrar) + los citados por los abonos del rango.
  const idsCreditoAbonos = [...new Set(abonos.map((a) => a.creditId))];
  const [activos, citados, ventasDevueltas] = await Promise.all([
    db.select(colsCredito).from(credits).where(eq(credits.estado, 'activo')),
    porIds(idsCreditoAbonos, (b) => db.select(colsCredito).from(credits).where(inArray(credits.id, b))),
    // Ventas de las devoluciones del rango (para saber cómo se pagaron), aunque sean anteriores.
    porIds(devoluciones.map((d) => d.saleId), (b) =>
      db.select(colsVenta).from(sales).where(inArray(sales.id, b))),
  ]);
  const creditos = [...new Map([...activos, ...citados].map((c) => [c.id, c])).values()];

  // Las ventas extra solo informan el tipo de cobro; calcularReporte filtra por fecha y no las suma.
  const idsEnRango = new Set(ventas.map((v) => v.id));
  const ventasTodas = [...ventas, ...ventasDevueltas.filter((v) => !idsEnRango.has(v.id))];

  // Líneas: ventas del rango + ventas de los créditos con abono (prorrateo) + ventas devueltas.
  const idsLineas = [
    ...ventas.map((v) => v.id),
    ...citados.map((c) => c.saleId),
    ...devoluciones.map((d) => d.saleId),
  ];
  const items = await porIds(idsLineas, (b) =>
    db.select(colsLinea).from(saleItems).where(inArray(saleItems.saleId, b)));

  return { ventas: ventasTodas, items, gastos, productos, creditos, abonos, devoluciones, formasPago };
}
