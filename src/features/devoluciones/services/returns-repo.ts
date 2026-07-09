import { desc, eq, sql } from 'drizzle-orm';
import { getDb, ejecutarTransaccion, type QueryConstruible } from '@/db';
import { returns, saleItems, products } from '@/db/schema';
import { newId } from '@/shared/lib/id';

/** Una línea de una venta con cuánto se puede aún devolver. */
export interface LineaDevolvible {
  productId: string;
  nombre: string;
  vendidas: number;
  devueltas: number;
  /** vendidas − devueltas: el tope que el cajero puede devolver de esta línea. */
  devolvible: number;
  precioUnit: number;
}

/** Producto a devolver dentro de una devolución. */
export interface ItemDevolucion {
  productId: string;
  cantidad: number;
}

/** Un registro de devolución, ya con el nombre del producto, para el historial. */
export interface Devolucion {
  id: string;
  fecha: Date;
  saleId: string;
  productoNombre: string;
  cantidad: number;
  precioUnit: number;
  motivo: string | null;
}

/**
 * Líneas de una venta con el saldo devolvible (lo vendido menos lo ya devuelto).
 * Evita devolver más de lo que se vendió.
 */
export async function lineasDevolvibles(saleId: string): Promise<LineaDevolvible[]> {
  const db = getDb();
  const [lineas, devs, prods] = await Promise.all([
    db.select().from(saleItems).where(eq(saleItems.saleId, saleId)),
    db.select().from(returns).where(eq(returns.saleId, saleId)),
    db.select().from(products),
  ]);
  const nombres = new Map(prods.map((p) => [p.id, p.nombre]));

  // Cuánto se ha devuelto ya por producto en esta venta.
  const devueltoPorProd = new Map<string, number>();
  for (const d of devs) {
    devueltoPorProd.set(d.productId, (devueltoPorProd.get(d.productId) ?? 0) + d.cantidad);
  }

  return lineas.map((l) => {
    const devueltas = devueltoPorProd.get(l.productId) ?? 0;
    return {
      productId: l.productId,
      nombre: nombres.get(l.productId) ?? 'Producto',
      vendidas: l.cantidad,
      devueltas,
      devolvible: l.cantidad - devueltas,
      precioUnit: l.precioUnit,
    };
  });
}

/**
 * Registra una devolución de una venta: guarda cada línea devuelta y repone el stock.
 * El motivo aplica a toda la devolución. No deja devolver más de lo vendido.
 */
export async function registrarDevolucion(
  saleId: string,
  items: ItemDevolucion[],
  motivo: string | null,
  vendedorId: string | null = null
): Promise<void> {
  const aDevolver = items.filter((it) => it.cantidad > 0);
  if (aDevolver.length === 0) throw new Error('Elige al menos un producto a devolver');

  // Releemos el saldo devolvible para no pasarnos (otra devolución pudo ocurrir antes).
  const saldos = new Map((await lineasDevolvibles(saleId)).map((l) => [l.productId, l.devolvible]));
  for (const it of aDevolver) {
    const tope = saldos.get(it.productId) ?? 0;
    if (it.cantidad > tope + 0.001) {
      throw new Error('No puedes devolver más de lo vendido');
    }
  }

  const db = getDb();
  const fecha = new Date();
  const limpio = motivo?.trim() || null;
  // Registro de cada devolución + reposición de stock, todo en una transacción.
  const queries: QueryConstruible[] = [];
  for (const it of aDevolver) {
    queries.push(
      db.insert(returns).values({
        id: newId(),
        saleId,
        productId: it.productId,
        cantidad: it.cantidad,
        fecha,
        motivo: limpio,
        vendedorId,
      })
    );
    queries.push(
      db
        .update(products)
        // synced=false: el stock cambió → re-subir el producto a la nube.
        .set({ stock: sql`${products.stock} + ${it.cantidad}`, synced: false })
        .where(eq(products.id, it.productId))
    );
  }

  await ejecutarTransaccion(queries);
}

/** Historial de devoluciones (más recientes primero) con el nombre del producto. */
export async function listarDevoluciones(limite = 100): Promise<Devolucion[]> {
  const db = getDb();
  const filas = await db.select().from(returns).orderBy(desc(returns.fecha)).limit(limite);
  if (filas.length === 0) return [];

  const prods = await db.select().from(products);
  const nombres = new Map(prods.map((p) => [p.id, p.nombre]));
  const precios = new Map(prods.map((p) => [p.id, p.precio]));

  return filas.map((f) => ({
    id: f.id,
    fecha: f.fecha,
    saleId: f.saleId,
    productoNombre: nombres.get(f.productId) ?? 'Producto',
    cantidad: f.cantidad,
    precioUnit: precios.get(f.productId) ?? 0,
    motivo: f.motivo,
  }));
}

/** Ids de ventas que tienen al menos una devolución (para marcarlas en el historial). */
export async function idsVentasConDevolucion(): Promise<Set<string>> {
  const db = getDb();
  const filas = await db.select({ saleId: returns.saleId }).from(returns);
  return new Set(filas.map((f) => f.saleId));
}
