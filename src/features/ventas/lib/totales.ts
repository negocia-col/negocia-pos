/** Mínimo que necesita el cálculo de una línea: cantidad y precio unitario. */
export interface LineaCobro {
  cantidad: number;
  precioUnit: number;
}

/** Redondea a pesos enteros: evita totales con decimales fantasma por floats. */
export function redondear(n: number): number {
  return Math.round(n);
}

/** Subtotal de una línea, ya redondeado a pesos enteros. */
export function subtotalLinea(it: LineaCobro): number {
  return redondear(it.cantidad * it.precioUnit);
}

/** Total de la venta: suma de los subtotales redondeados por línea. */
export function calcularTotal(items: LineaCobro[]): number {
  return redondear(items.reduce((acc, it) => acc + subtotalLinea(it), 0));
}
