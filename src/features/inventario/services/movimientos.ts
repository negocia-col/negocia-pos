import { getDb, type QueryConstruible } from '@/db';
import { stockMovements } from '@/db/schema';
import { newId } from '@/shared/lib/id';

/**
 * PRP-029 · Fase 3: libro de movimientos de stock.
 *
 * Todo lo que cambia `products.stock` agrega UNA de estas queries a la misma
 * transacción (ejecutarTransaccion) en que cambia el número. Lo que sube a la
 * nube es este libro, no el total: así la web suma las ventas de la caja en vez
 * de pisar las suyas.
 *
 * Cambiar el stock ya NO marca el producto como pendiente de subir: el
 * producto solo se re-sube cuando cambia su catálogo (nombre, precio, costo…).
 */

export type MotivoStock = 'venta' | 'devolucion' | 'merma' | 'entrada' | 'ajuste' | 'arranque';

/**
 * La web guarda el stock en unidades enteras y rechaza movimientos con
 * decimales. La caja vende por unidad (ventas, mermas, devoluciones y
 * cotizaciones ya solo aceptan enteros en pantalla): esto lo hace cumplir en la
 * capa de datos, con un mensaje claro.
 */
export function exigirEntero(valor: number, etiqueta: string): number {
  if (!Number.isFinite(valor) || !Number.isInteger(valor)) {
    throw new Error(`${etiqueta} va en unidades enteras (sin decimales).`);
  }
  return valor;
}

/** Un movimiento con delta conocido (venta −3, devolución +1, merma −2…). */
export function movimiento(
  productId: string,
  delta: number,
  motivo: MotivoStock,
  referencia: string | null
): QueryConstruible {
  return getDb().insert(stockMovements).values({
    id: newId(),
    productId,
    delta,
    motivo,
    referencia,
    fecha: new Date(),
  });
}

/**
 * Movimiento para llevar el stock a `nuevo` (edición manual en el formulario).
 * El delta lo calcula SQLite con el stock que hay en ese instante (dentro de la
 * transacción, antes del UPDATE): no se lee en JS para luego escribir. Si el
 * stock no cambia, no inserta nada. Debe ir ANTES del UPDATE de products.
 */
export function movimientoHacia(
  productId: string,
  nuevo: number,
  motivo: MotivoStock,
  referencia: string | null
): QueryConstruible {
  // Mismo formato de fecha que guarda Drizzle en columnas `timestamp`: segundos Unix.
  const fecha = Math.floor(Date.now() / 1000);
  return {
    toSQL: () => ({
      sql:
        'INSERT INTO stock_movements (id, product_id, delta, motivo, referencia, fecha, synced, intentos) ' +
        'SELECT ?, id, ? - stock, ?, ?, ?, 0, 0 FROM products WHERE id = ? AND stock <> ?',
      params: [newId(), nuevo, motivo, referencia, fecha, productId, nuevo],
    }),
  };
}

/**
 * PRP-030: igual que `movimiento`, pero SOLO si el producto maneja inventario.
 * Un plato (maneja_stock = 0) no deja movimiento: la nube no le toca el stock.
 * La condición va en la misma sentencia (no se lee antes en JS).
 */
export function movimientoSiManejaStock(
  productId: string,
  delta: number,
  motivo: MotivoStock,
  referencia: string | null
): QueryConstruible {
  // Mismo formato de fecha que guarda Drizzle en columnas `timestamp`: segundos Unix.
  const fecha = Math.floor(Date.now() / 1000);
  return {
    toSQL: () => ({
      sql:
        'INSERT INTO stock_movements (id, product_id, delta, motivo, referencia, fecha, synced, intentos) ' +
        'SELECT ?, id, ?, ?, ?, ?, 0, 0 FROM products WHERE id = ? AND maneja_stock = 1',
      params: [newId(), delta, motivo, referencia, fecha, productId],
    }),
  };
}
