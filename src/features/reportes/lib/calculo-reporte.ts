// Solo tipos del repo (se borran al compilar): así este archivo no carga la base ni Tauri.
import type {
  Reporte, ReporteVentas, ReporteGastos, ReporteDevoluciones, ReporteIngresos,
} from '../services/reports-repo';
import { valorDelNegocio } from '@/features/domicilios/lib/domicilios';
import { cuentaComoCobrada } from '@/features/pagos/lib/venta-esperando';

/** Filas ya cargadas de la base, con solo las columnas que usa el cálculo. */
export interface FilasReporte {
  ventas: {
    id: string; fecha: Date; total: number; metodoPago: string;
    metodoPagoId?: string | null; metodoTipo?: string | null;
    /** PRP-033: domicilio. Su valor va aparte del total; suma solo si es del negocio. */
    canal?: string | null; valorDomicilio?: number | null; valorDomicilioDe?: string | null;
    /** PRP-032 (0029): 'esperando' o 'anulada' = despachada pero NO cobrada. */
    estadoPago?: string | null;
  }[];
  /** `costoUnit`: costo del producto al vender; null en datos viejos (cae al costo actual). */
  items: { saleId: string; productId: string; cantidad: number; precioUnit: number; costoUnit?: number | null }[];
  gastos: { fecha: Date; categoria: string; monto: number }[];
  productos: {
    id: string; costo: number; precio: number; stock: number; stockMin: number; activo: boolean;
    /** PRP-030: false = plato (no cuenta en el inventario ni en bajo stock). Sin el dato = sí maneja. */
    manejaStock?: boolean;
  }[];
  creditos: { id: string; clienteId: string; saleId: string | null; saldo: number; estado: string }[];
  abonos: { creditId: string; fecha: Date; monto: number }[];
  devoluciones: { saleId: string; productId: string; cantidad: number; fecha: Date }[];
  formasPago: { id: string; nombre: string }[];
}

export type ResultadoReporte = Pick<
  Reporte,
  'ventas' | 'ingresos' | 'gananciaBruta' | 'devoluciones' | 'gastos' | 'utilidadNeta' | 'inventario' | 'creditos'
>;

/**
 * Tipo de cobro de una venta: el tipo del catálogo o, si es muy vieja, el método
 * viejo (tarjeta se guardaba como 'transferencia'; 'credito' es fiado).
 */
export function tipoDeVenta(v: { metodoPago: string; metodoTipo?: string | null }): string {
  return v.metodoTipo ?? (v.metodoPago === 'credito' ? 'fiado' : v.metodoPago);
}

/** Contado = todo lo que no es fiado. */
const esContadoTipo = (tipo: string) => tipo !== 'fiado';

type FilaDomicilio = { canal?: string | null; valorDomicilio?: number | null; valorDomicilioDe?: string | null };

/** PRP-033: cuántos domicilios y de quién es su valor (el total de la fila ya trae el del negocio). */
function resumenDomicilios(rows: FilaDomicilio[]): ReporteVentas['domicilios'] {
  const doms = rows.filter((v) => v.canal === 'domicilio');
  const delNegocio = doms.reduce((a, v) => a + valorDelNegocio(v), 0);
  const todo = doms.reduce((a, v) => a + (v.valorDomicilio ?? 0), 0);
  return { cantidad: doms.length, delNegocio, deDomiciliarios: todo - delNegocio };
}

export function agregarVentas(
  rows: ({ total: number; metodoPago: string; metodoNombre?: string | null; metodoTipo?: string | null } & FilaDomicilio)[],
): ReporteVentas {
  const r: ReporteVentas = {
    total: 0, numVentas: rows.length, efectivo: 0, transferencia: 0, tarjeta: 0, credito: 0, porMetodo: [],
    domicilios: { cantidad: 0, delNegocio: 0, deDomiciliarios: 0 },
  };

  // Las ventas anteriores al catálogo no tienen forma de cobro: se agrupan por
  // el nombre del método viejo para que no queden fuera del reporte.
  const ETIQUETA: Record<string, string> = {
    efectivo: 'Efectivo', transferencia: 'Transferencia', credito: 'Fiado',
  };
  const porNombre = new Map<string, { nombre: string; tipo: string; total: number; numVentas: number }>();
  for (const v of rows) {
    const nombre = v.metodoNombre ?? ETIQUETA[v.metodoPago] ?? v.metodoPago;
    const tipo = tipoDeVenta(v);
    const acc = porNombre.get(nombre) ?? { nombre, tipo, total: 0, numVentas: 0 };
    acc.total += v.total;
    acc.numVentas += 1;
    porNombre.set(nombre, acc);
  }
  r.porMetodo = [...porNombre.values()].sort((a, b) => b.total - a.total);
  r.domicilios = resumenDomicilios(rows);
  for (const v of rows) {
    r.total += v.total;
    const tipo = tipoDeVenta(v);
    if (tipo === 'efectivo') r.efectivo += v.total;
    else if (tipo === 'transferencia') r.transferencia += v.total;
    else if (tipo === 'tarjeta') r.tarjeta += v.total;
    else if (tipo === 'fiado') r.credito += v.total;
  }
  return r;
}

export function agregarGastos(rows: { categoria: string; monto: number }[]): ReporteGastos {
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
 * Calcula el reporte a partir de filas ya cargadas. `desde` es el inicio del
 * periodo (null = histórico completo). No toca la base.
 */
export function calcularReporte(f: FilasReporte, desde: Date | null): ResultadoReporte {
  const enRango = (fecha: Date) => desde === null || fecha >= desde;

  // El nombre de cada forma de cobro, para desglosar el reporte por método y no
  // solo por tipo: con varios Nequi o varias cuentas hay que poder cuadrar cada una.
  const nombreForma = new Map(f.formasPago.map((x) => [x.id, x.nombre]));
  // PRP-033: el valor del domicilio de un domiciliario FIJO es venta del negocio
  // (costo 0): suma al total de su venta, a lo cobrado y a la ganancia. El de un
  // externo es del domiciliario: no suma en nada.
  const ventasRows = f.ventas.filter((v) => enRango(v.fecha)).map((v) => ({
    ...v,
    total: v.total + valorDelNegocio(v),
    metodoNombre: v.metodoPagoId ? nombreForma.get(v.metodoPagoId) ?? null : null,
  }));
  const gastosRows = f.gastos.filter((g) => enRango(g.fecha));
  const costo = new Map(f.productos.map((p) => [p.id, p.costo]));
  // Costo de la línea al vender; solo si no se guardó (datos viejos) cae al costo actual.
  const costoDeLinea = (it: { productId: string; costoUnit?: number | null }) =>
    it.costoUnit ?? costo.get(it.productId) ?? 0;

  // Margen de cada venta (sobre TODOS los items) para prorratear la ganancia de los abonos.
  const margenPorVenta = new Map<string, { ganancia: number; total: number }>();
  for (const it of f.items) {
    const acc = margenPorVenta.get(it.saleId) ?? { ganancia: 0, total: 0 };
    acc.ganancia += (it.precioUnit - costoDeLinea(it)) * it.cantidad;
    acc.total += it.precioUnit * it.cantidad;
    margenPorVenta.set(it.saleId, acc);
  }

  // CONTADO: ventas pagadas de una vez (todo menos fiado). El fiado queda pendiente.
  // PRP-032: una venta esperando su transferencia (o anulada) no está cobrada.
  const ventasContadoRango = ventasRows.filter((v) => esContadoTipo(tipoDeVenta(v)) && cuentaComoCobrada(v.estadoPago));
  const porConfirmarRango = ventasRows.filter((v) => v.estadoPago === 'esperando');
  const saleIdsContadoRango = new Set(ventasContadoRango.map((v) => v.id));
  const ingresoContado = ventasContadoRango.reduce((a, v) => a + v.total, 0);
  const gananciaContado = f.items
    .filter((it) => saleIdsContadoRango.has(it.saleId))
    .reduce((a, it) => a + (it.precioUnit - costoDeLinea(it)) * it.cantidad, 0)
    + ventasContadoRango.reduce((a, v) => a + valorDelNegocio(v), 0);

  // ABONOS de fiado del periodo: dinero que entra. Su ganancia se prorratea por el margen de la venta.
  const creditoPorId = new Map(f.creditos.map((c) => [c.id, c]));
  const abonosRango = f.abonos.filter((p) => enRango(p.fecha));
  let abonosMonto = 0;
  let gananciaAbonos = 0;
  for (const p of abonosRango) {
    abonosMonto += p.monto;
    const credito = creditoPorId.get(p.creditId);
    const m = credito?.saleId ? margenPorVenta.get(credito.saleId) : undefined;
    if (m && m.total > 0) gananciaAbonos += p.monto * (m.ganancia / m.total);
  }

  // Devoluciones de CONTADO en el periodo: revierten plata y ganancia (las de fiado bajan el saldo).
  // Una venta que nunca se cobró (anulada) no devuelve plata.
  const tipoPorVenta = new Map(f.ventas.filter((v) => cuentaComoCobrada(v.estadoPago)).map((v) => [v.id, tipoDeVenta(v)]));
  // Precio y costo de la línea vendida de esa venta+producto.
  const lineaVendida = new Map(
    f.items.map((it) => [`${it.saleId}|${it.productId}`, { precio: it.precioUnit, costo: costoDeLinea(it) }])
  );
  const devolucionesRango = f.devoluciones.filter((d) => {
    const tipo = tipoPorVenta.get(d.saleId);
    return enRango(d.fecha) && tipo !== undefined && esContadoTipo(tipo);
  });
  let devueltoMonto = 0;
  let devueltoGanancia = 0;
  for (const d of devolucionesRango) {
    const linea = lineaVendida.get(`${d.saleId}|${d.productId}`);
    const precio = linea?.precio ?? 0;
    devueltoMonto += precio * d.cantidad;
    devueltoGanancia += (precio - (linea?.costo ?? costo.get(d.productId) ?? 0)) * d.cantidad;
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
    porConfirmar: {
      monto: porConfirmarRango.reduce((a, v) => a + v.total, 0),
      cantidad: porConfirmarRango.length,
    },
  };
  const gananciaBruta = gananciaContado + gananciaAbonos - devueltoGanancia;

  const gastos = agregarGastos(gastosRows);
  const activos = f.productos.filter((p) => p.activo);
  const conInventario = activos.filter((p) => p.manejaStock !== false);
  const conSaldo = f.creditos.filter((c) => c.estado === 'activo' && c.saldo > 0);

  return {
    ventas: agregarVentas(ventasRows),
    ingresos,
    gananciaBruta,
    devoluciones,
    gastos,
    utilidadNeta: gananciaBruta - gastos.total,
    inventario: {
      valorCosto: conInventario.reduce((a, p) => a + p.stock * p.costo, 0),
      valorVenta: conInventario.reduce((a, p) => a + p.stock * p.precio, 0),
      numProductos: activos.length,
      bajoStock: conInventario.filter((p) => p.stock <= p.stockMin).length,
    },
    creditos: {
      porCobrar: conSaldo.reduce((a, c) => a + c.saldo, 0),
      numDeudores: new Set(conSaldo.map((c) => c.clienteId)).size,
    },
  };
}
