/** Línea vendida (lo que hace falta para calcular el tope). */
export interface LineaVendida {
  productId: string;
  cantidad: number;
  precioUnit: number;
}

/** Devolución ya registrada contra la venta. */
export interface DevolucionPrevia {
  productId: string;
  cantidad: number;
}

/** Lo vendido, lo ya devuelto y lo que aún se puede devolver de una línea. */
export interface TopeLinea {
  productId: string;
  vendidas: number;
  devueltas: number;
  /** vendidas − devueltas. */
  devolvible: number;
  precioUnit: number;
}

/** Producto y cantidad que el cajero quiere devolver. */
export interface PedidoDevolucion {
  productId: string;
  cantidad: number;
}

/**
 * Por cada línea vendida, cuánto se ha devuelto ya (sumando todas las devoluciones
 * previas del mismo producto) y cuánto queda por devolver.
 */
export function calcularTopes(lineas: LineaVendida[], previas: DevolucionPrevia[]): TopeLinea[] {
  const devueltoPorProd = new Map<string, number>();
  for (const d of previas) {
    devueltoPorProd.set(d.productId, (devueltoPorProd.get(d.productId) ?? 0) + d.cantidad);
  }
  return lineas.map((l) => {
    const devueltas = devueltoPorProd.get(l.productId) ?? 0;
    return {
      productId: l.productId,
      vendidas: l.cantidad,
      devueltas,
      devolvible: l.cantidad - devueltas,
      precioUnit: l.precioUnit,
    };
  });
}

/**
 * Valida lo que se quiere devolver contra el tope de cada producto.
 * Ignora las cantidades <= 0. Lanza error si no hay nada que devolver o si algún
 * producto supera su tope (0.001 de tolerancia para floats; un producto que no
 * está en la venta tiene tope 0). Si el producto viene repetido, se suman sus
 * cantidades. Devuelve las líneas realmente a devolver (una por producto).
 */
export function validarDevolucion(
  topes: TopeLinea[],
  pedido: PedidoDevolucion[]
): PedidoDevolucion[] {
  const aDevolver = pedido.filter((it) => it.cantidad > 0);
  if (aDevolver.length === 0) throw new Error('Elige al menos un producto a devolver');

  // Si el pedido repite un producto, se SUMAN sus cantidades antes de comparar
  // con el tope; el resultado trae una sola línea por producto.
  const porProducto = new Map<string, number>();
  for (const it of aDevolver) {
    porProducto.set(it.productId, (porProducto.get(it.productId) ?? 0) + it.cantidad);
  }
  const saldos = new Map(topes.map((l) => [l.productId, l.devolvible]));
  for (const [productId, cantidad] of porProducto) {
    const tope = saldos.get(productId) ?? 0;
    if (cantidad > tope + 0.001) {
      throw new Error('No puedes devolver más de lo vendido');
    }
  }
  return [...porProducto].map(([productId, cantidad]) => ({ productId, cantidad }));
}
