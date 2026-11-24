/** Línea vendida (lo que hace falta para calcular el tope). */
export interface LineaVendida {
  /** Id de la línea (sale_items.id). PRP-030: el mismo plato puede venir en dos líneas. */
  id?: string;
  productId: string;
  cantidad: number;
  precioUnit: number;
}

/** Devolución ya registrada contra la venta. */
export interface DevolucionPrevia {
  /** Línea devuelta. null/ausente = devolución vieja: se reparte entre las líneas del producto. */
  saleItemId?: string | null;
  productId: string;
  cantidad: number;
}

/** Lo vendido, lo ya devuelto y lo que aún se puede devolver de una línea. */
export interface TopeLinea {
  saleItemId?: string;
  productId: string;
  vendidas: number;
  devueltas: number;
  /** vendidas − devueltas. */
  devolvible: number;
  precioUnit: number;
}

/** Producto (y, si se sabe, la línea) y cantidad que el cajero quiere devolver. */
export interface PedidoDevolucion {
  saleItemId?: string;
  productId: string;
  cantidad: number;
}

const TOLERANCIA = 0.001;
const EXCESO = 'No puedes devolver más de lo vendido';

/**
 * Reparte `cantidad` entre las líneas del producto en orden, llenando lo que
 * le queda a cada una. Lo que sobra se carga a la última (para que se vea).
 * Devuelve cuánto no cupo.
 */
function repartir(idxs: number[], cantidad: number, cupo: (i: number) => number, sumar: (i: number, c: number) => void): number {
  let resto = cantidad;
  for (const i of idxs) {
    const c = Math.min(resto, Math.max(0, cupo(i)));
    if (c > 0) sumar(i, c);
    resto -= c;
  }
  return resto;
}

const lineasDe = (lineas: { productId: string }[], productId: string): number[] =>
  lineas.flatMap((l, i) => (l.productId === productId ? [i] : []));

/**
 * Por cada línea vendida, cuánto se ha devuelto ya y cuánto queda por devolver.
 * Una devolución con línea se cuenta en su línea; una vieja (sin línea) se
 * reparte entre las líneas de su producto, en orden.
 */
export function calcularTopes(lineas: LineaVendida[], previas: DevolucionPrevia[]): TopeLinea[] {
  const devueltas = lineas.map(() => 0);
  const sinLinea = new Map<string, number>();
  for (const d of previas) {
    const i = d.saleItemId ? lineas.findIndex((l) => l.id === d.saleItemId) : -1;
    if (i >= 0) devueltas[i] += d.cantidad;
    else sinLinea.set(d.productId, (sinLinea.get(d.productId) ?? 0) + d.cantidad);
  }
  for (const [productId, cantidad] of sinLinea) {
    const idxs = lineasDe(lineas, productId);
    const resto = repartir(idxs, cantidad, (i) => lineas[i].cantidad - devueltas[i], (i, c) => (devueltas[i] += c));
    if (resto > 0 && idxs.length > 0) devueltas[idxs[idxs.length - 1]] += resto;
  }
  return lineas.map((l, i) => ({
    saleItemId: l.id,
    productId: l.productId,
    vendidas: l.cantidad,
    devueltas: devueltas[i],
    devolvible: l.cantidad - devueltas[i],
    precioUnit: l.precioUnit,
  }));
}

/**
 * Valida lo que se quiere devolver contra el tope de cada línea.
 * Ignora las cantidades <= 0. Lanza error si no hay nada que devolver o si se
 * pasa del tope (0.001 de tolerancia para floats; lo que no está en la venta
 * tiene tope 0). Un pedido con línea va a esa línea; uno solo con producto se
 * reparte entre las líneas de ese producto. Devuelve una entrada por línea.
 */
export function validarDevolucion(topes: TopeLinea[], pedido: PedidoDevolucion[]): PedidoDevolucion[] {
  const aDevolver = pedido.filter((it) => it.cantidad > 0);
  if (aDevolver.length === 0) throw new Error('Elige al menos un producto a devolver');

  const cantidades = topes.map(() => 0);
  const porProducto = new Map<string, number>();
  for (const it of aDevolver) {
    if (!it.saleItemId) {
      porProducto.set(it.productId, (porProducto.get(it.productId) ?? 0) + it.cantidad);
      continue;
    }
    const i = topes.findIndex((t) => t.saleItemId === it.saleItemId && t.productId === it.productId);
    if (i < 0) throw new Error(EXCESO);
    cantidades[i] += it.cantidad;
    if (cantidades[i] > topes[i].devolvible + TOLERANCIA) throw new Error(EXCESO);
  }
  for (const [productId, cantidad] of porProducto) {
    const idxs = lineasDe(topes, productId);
    const resto = repartir(idxs, cantidad, (i) => topes[i].devolvible - cantidades[i], (i, c) => (cantidades[i] += c));
    if (resto > TOLERANCIA || idxs.length === 0) throw new Error(EXCESO);
    if (resto > 0) cantidades[idxs[idxs.length - 1]] += resto;
  }
  return topes.flatMap((t, i) =>
    cantidades[i] > 0 ? [{ saleItemId: t.saleItemId, productId: t.productId, cantidad: cantidades[i] }] : []
  );
}
