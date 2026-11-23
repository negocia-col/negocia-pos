import { and, desc, eq, sql } from 'drizzle-orm';
import { getDb, ejecutarTransaccion } from '@/db';
import { wastage, products, users, syncOutbox } from '@/db/schema';
import { newId } from '@/shared/lib/id';
import { nombresPorId } from '@/db/consultas';
import { exigirEntero, movimientoSiManejaStock } from '@/features/inventario/services/movimientos';

/** Motivos de merma sugeridos para un negocio de barrio. */
export const MOTIVOS_MERMA = [
  'Vencido',
  'Dañado',
  'Roto',
  'Robo',
  'Otro',
] as const;

/** Una merma: producto que sale del inventario sin ser una venta. */
export interface Merma {
  id: string;
  fecha: Date;
  productoNombre: string;
  cantidad: number;
  motivo: string | null;
  vendedorNombre: string | null;
}

/** Datos para registrar una merma nueva. */
export interface DatosMerma {
  productId: string;
  cantidad: number;
  motivo?: string;
}

/** Registra una merma: la guarda y descuenta el stock del producto, en una sola transacción. */
export async function registrarMerma(
  data: DatosMerma,
  vendedorId: string | null
): Promise<void> {
  if (!data.productId) throw new Error('Elige un producto');
  if (!data.cantidad || data.cantidad <= 0) throw new Error('La cantidad debe ser mayor a cero');
  exigirEntero(data.cantidad, 'La cantidad');
  const db = getDb();
  const mermaId = newId();
  await ejecutarTransaccion([
    db.insert(wastage).values({
      id: mermaId,
      productId: data.productId,
      cantidad: data.cantidad,
      motivo: data.motivo?.trim() || null,
      fecha: new Date(),
      vendedorId,
    }),
    // Resta relativa en SQL: el stock nunca baja de 0. A la nube viaja el movimiento.
    db
      .update(products)
      .set({ stock: sql`MAX(0, ${products.stock} - ${data.cantidad})` })
      // PRP-030: la merma de un plato queda anotada pero no toca stock.
      .where(and(eq(products.id, data.productId), eq(products.manejaStock, true))),
    movimientoSiManejaStock(data.productId, -data.cantidad, 'merma', mermaId),
  ]);
}

/** Historial de mermas (más recientes primero) con nombre de producto y vendedor. */
export async function listarMermas(limite = 200): Promise<Merma[]> {
  const db = getDb();
  const filas = await db.select().from(wastage).orderBy(desc(wastage.fecha)).limit(limite);
  if (filas.length === 0) return [];

  const [nombresProd, nombresVend] = await Promise.all([
    nombresPorId(products, filas.map((f) => f.productId)),
    nombresPorId(users, filas.map((f) => f.vendedorId)),
  ]);

  return filas.map((f) => ({
    id: f.id,
    fecha: f.fecha,
    productoNombre: nombresProd.get(f.productId) ?? 'Producto',
    cantidad: f.cantidad,
    motivo: f.motivo,
    vendedorNombre: f.vendedorId ? nombresVend.get(f.vendedorId) ?? null : null,
  }));
}

/** Borra una merma y devuelve el stock (para corregir un registro equivocado). */
export async function borrarMerma(id: string): Promise<void> {
  const db = getDb();
  const rows = await db.select().from(wastage).where(eq(wastage.id, id)).limit(1);
  const merma = rows[0];
  if (!merma) return;
  // Una sola transacción: borrar la merma, devolver el stock y dejar la lápida para la nube.
  await ejecutarTransaccion([
    db.delete(wastage).where(eq(wastage.id, id)),
    db
      .update(products)
      .set({ stock: sql`${products.stock} + ${merma.cantidad}` })
      .where(and(eq(products.id, merma.productId), eq(products.manejaStock, true))),
    // Corregir la merma repone: movimiento positivo con el mismo motivo y referencia.
    movimientoSiManejaStock(merma.productId, merma.cantidad, 'merma', id),
    db.insert(syncOutbox).values({
      id: newId(),
      tabla: 'wastage',
      operacion: 'delete',
      payload: id,
      createdAt: new Date(),
      sincronizado: false,
    }),
  ]);
}
