import { getDb } from '@/db';
import {
  sales, saleItems, expenses, products, credits, creditPayments, returns, paymentMethods,
} from '@/db/schema';

/** Periodo del reporte. 'todo' = histórico completo. */
export type Periodo = 'hoy' | 'semana' | 'mes' | 'todo';

export interface ReporteVentas {
  total: number;
  numVentas: number;
  efectivo: number;
  transferencia: number;
  credito: number;
  /**
   * En qué cuenta cayó cada peso. El total por tipo no basta cuando el negocio
   * cobra por varios Nequi o varias cuentas: hay que poder cuadrar cada una.
   */
  porMetodo: { nombre: string; tipo: string; total: number; numVentas: number }[];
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
  /** Ventas pagadas de una vez (efectivo + transferencia). */
  contado: number;
  /** Abonos a fiados recibidos en el periodo. */
  abonos: number;
  /** contado + abonos − devoluciones de contado. */
  total: number;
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

/** Fecha de inicio del periodo. Se filtra en memoria (volumen pequeño, 1 tienda offline). */
function rangoDesde(periodo: Periodo): Date | null {
  const ahora = new Date();
  if (periodo === 'todo') return null;
  if (periodo === 'mes') return new Date(ahora.getFullYear(), ahora.getMonth(), 1);
  const d = new Date(ahora);
  d.setHours(0, 0, 0, 0);
  if (periodo === 'semana') d.setDate(d.getDate() - 6); // hoy + 6 atrás = 7 días
  return d;
}

function agregarVentas(
  rows: { total: number; metodoPago: string; metodoNombre?: string | null; metodoTipo?: string | null }[],
): ReporteVentas {
  const r: ReporteVentas = {
    total: 0, numVentas: rows.length, efectivo: 0, transferencia: 0, credito: 0, porMetodo: [],
  };

  // Las ventas anteriores al catálogo no tienen forma de cobro: se agrupan por
  // el nombre del método viejo para que no queden fuera del reporte.
  const ETIQUETA: Record<string, string> = {
    efectivo: 'Efectivo', transferencia: 'Transferencia', credito: 'Fiado',
  };
  const porNombre = new Map<string, { nombre: string; tipo: string; total: number; numVentas: number }>();
  for (const v of rows) {
    const nombre = v.metodoNombre ?? ETIQUETA[v.metodoPago] ?? v.metodoPago;
    const tipo = v.metodoTipo ?? (v.metodoPago === 'credito' ? 'fiado' : v.metodoPago);
    const acc = porNombre.get(nombre) ?? { nombre, tipo, total: 0, numVentas: 0 };
    acc.total += v.total;
    acc.numVentas += 1;
    porNombre.set(nombre, acc);
  }
  r.porMetodo = [...porNombre.values()].sort((a, b) => b.total - a.total);
  for (const v of rows) {
    r.total += v.total;
    if (v.metodoPago === 'efectivo') r.efectivo += v.total;
    else if (v.metodoPago === 'transferencia') r.transferencia += v.total;
    else if (v.metodoPago === 'credito') r.credito += v.total;
  }
  return r;
}

function agregarGastos(rows: { categoria: string; monto: number }[]): ReporteGastos {
  const porCat = new Map<string, number>();
  let total = 0;
  for (const g of rows) {
    total += g.monto;
    porCat.set(g.categoria, (porCat.get(g.categoria) ?? 0) + g.monto);
  }
  const porCategoria = [...porCat.entries()]
    .map(([categoria, monto]) => ({ categoria, monto }))
    .sort((a, b) => b.monto - a.monto);
  return { total, porCategoria };
}

/**
 * Arma el reporte del periodo: ventas (con desglose por pago), ganancia bruta,
 * gastos por categoría, utilidad neta y una foto actual de inventario y por cobrar.
 */
export async function generarReporte(periodo: Periodo): Promise<Reporte> {
  const db = getDb();
  const hasta = new Date();
  const desde = rangoDesde(periodo);
  const enRango = (f: Date) => desde === null || f >= desde;

  const [ventasTodas, itemsTodos, gastosTodos, prods, creditosTodos, abonosTodos, devolucionesTodas, formas] =
    await Promise.all([
      db.select().from(sales),
      db.select().from(saleItems),
      db.select().from(expenses),
      db.select().from(products),
      db.select().from(credits),
      db.select().from(creditPayments),
      db.select().from(returns),
      db.select().from(paymentMethods),
    ]);

  // El nombre de cada forma de cobro, para desglosar el reporte por método y no
  // solo por tipo: con varios Nequi o varias cuentas hay que poder cuadrar cada una.
  const nombreForma = new Map(formas.map((f) => [f.id, f.nombre]));
  const ventasRows = ventasTodas.filter((v) => enRango(v.fecha)).map((v) => ({
    ...v,
    metodoNombre: v.metodoPagoId ? nombreForma.get(v.metodoPagoId) ?? null : null,
  }));
  const gastosRows = gastosTodos.filter((g) => enRango(g.fecha));
  const costo = new Map(prods.map((p) => [p.id, p.costo]));

  // Margen de cada venta (sobre TODOS los items) para prorratear la ganancia de los abonos.
  const margenPorVenta = new Map<string, { ganancia: number; total: number }>();
  for (const it of itemsTodos) {
    const acc = margenPorVenta.get(it.saleId) ?? { ganancia: 0, total: 0 };
    acc.ganancia += (it.precioUnit - (costo.get(it.productId) ?? 0)) * it.cantidad;
    acc.total += it.precioUnit * it.cantidad;
    margenPorVenta.set(it.saleId, acc);
  }

  // CONTADO: ventas pagadas de una vez (efectivo/transferencia). El fiado queda pendiente.
  const esContado = (metodo: string) => metodo === 'efectivo' || metodo === 'transferencia';
  const ventasContadoRango = ventasRows.filter((v) => esContado(v.metodoPago));
  const saleIdsContadoRango = new Set(ventasContadoRango.map((v) => v.id));
  const ingresoContado = ventasContadoRango.reduce((a, v) => a + v.total, 0);
  const gananciaContado = itemsTodos
    .filter((it) => saleIdsContadoRango.has(it.saleId))
    .reduce((a, it) => a + (it.precioUnit - (costo.get(it.productId) ?? 0)) * it.cantidad, 0);

  // ABONOS de fiado del periodo: dinero que entra. Su ganancia se prorratea por el margen de la venta.
  const creditoPorId = new Map(creditosTodos.map((c) => [c.id, c]));
  const abonosRango = abonosTodos.filter((p) => enRango(p.fecha));
  let abonosMonto = 0;
  let gananciaAbonos = 0;
  for (const p of abonosRango) {
    abonosMonto += p.monto;
    const credito = creditoPorId.get(p.creditId);
    const m = credito?.saleId ? margenPorVenta.get(credito.saleId) : undefined;
    if (m && m.total > 0) gananciaAbonos += p.monto * (m.ganancia / m.total);
  }

  // Devoluciones de CONTADO en el periodo: revierten plata y ganancia (las de fiado bajan el saldo).
  const metodoPorVenta = new Map(ventasTodas.map((v) => [v.id, v.metodoPago]));
  const precioVenta = new Map(itemsTodos.map((it) => [`${it.saleId}|${it.productId}`, it.precioUnit]));
  const devolucionesRango = devolucionesTodas.filter(
    (d) => enRango(d.fecha) && esContado(metodoPorVenta.get(d.saleId) ?? '')
  );
  let devueltoMonto = 0;
  let devueltoGanancia = 0;
  for (const d of devolucionesRango) {
    const precio = precioVenta.get(`${d.saleId}|${d.productId}`) ?? 0;
    devueltoMonto += precio * d.cantidad;
    devueltoGanancia += (precio - (costo.get(d.productId) ?? 0)) * d.cantidad;
  }
  const devoluciones: ReporteDevoluciones = {
    monto: devueltoMonto,
    ganancia: devueltoGanancia,
    numDevoluciones: devolucionesRango.length,
  };

  const ingresos: ReporteIngresos = {
    contado: ingresoContado,
    abonos: abonosMonto,
    total: ingresoContado + abonosMonto - devueltoMonto,
  };
  const gananciaBruta = gananciaContado + gananciaAbonos - devueltoGanancia;

  const gastos = agregarGastos(gastosRows);
  const activos = prods.filter((p) => p.activo);
  const conSaldo = creditosTodos.filter((c) => c.estado === 'activo' && c.saldo > 0);

  return {
    periodo,
    desde,
    hasta,
    ventas: agregarVentas(ventasRows),
    ingresos,
    gananciaBruta,
    devoluciones,
    gastos,
    utilidadNeta: gananciaBruta - gastos.total,
    inventario: {
      valorCosto: activos.reduce((a, p) => a + p.stock * p.costo, 0),
      valorVenta: activos.reduce((a, p) => a + p.stock * p.precio, 0),
      numProductos: activos.length,
      bajoStock: activos.filter((p) => p.stock <= p.stockMin).length,
    },
    creditos: {
      porCobrar: conSaldo.reduce((a, c) => a + c.saldo, 0),
      numDeudores: new Set(conSaldo.map((c) => c.clienteId)).size,
    },
  };
}
