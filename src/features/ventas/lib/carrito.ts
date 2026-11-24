// Líneas del carrito. PRP-030: una línea se identifica por producto + detalle
// (opciones escogidas), no solo por producto. Sin detalle (tienda) la clave es
// el producto, así que todo sigue igual que antes.
import type { ItemCarrito } from '../services/sales-repo';
import { claveLinea } from '@/features/restaurante/lib/opciones';

/** Clave de una línea del carrito. */
export const claveDe = (it: Pick<ItemCarrito, 'productId' | 'detalle'>): string =>
  claveLinea(it.productId, it.detalle);

/**
 * Agrega una línea: si ya hay una con la misma clave, suma la cantidad (y, si
 * el precio fue dicho, lo toma); si no, la pone al final.
 */
export function agregarAlCarrito(carrito: ItemCarrito[], nueva: ItemCarrito): ItemCarrito[] {
  const clave = claveDe(nueva);
  if (!carrito.some((it) => claveDe(it) === clave)) return [...carrito, nueva];
  return carrito.map((it) =>
    claveDe(it) !== clave
      ? it
      : {
          ...it,
          cantidad: it.cantidad + nueva.cantidad,
          // Sin precio dicho no se pisa el que ya tenía la línea.
          ...(nueva.precioDicho && { precioUnit: nueva.precioUnit, precioDicho: true }),
          precioLista: nueva.precioLista,
        }
  );
}

/** Unidades de un producto en el carrito, sumando todas sus líneas. */
export function unidadesEnCarrito(carrito: ItemCarrito[], productId: string): number {
  return carrito.reduce((acc, it) => (it.productId === productId ? acc + it.cantidad : acc), 0);
}
