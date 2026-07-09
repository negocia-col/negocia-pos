import { desc, eq } from 'drizzle-orm';
import { getDb } from '@/db';
import { wastage, products, users } from '@/db/schema';
import { newId } from '@/shared/lib/id';
import { ajustarStock } from '@/features/inventario/services/products-repo';
import { registrarLapida } from '@/features/sync/services/sync-tombstones';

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

/** Registra una merma: la guarda y descuenta el stock del producto. */
export async function registrarMerma(
  data: DatosMerma,
  vendedorId: string | null
): Promise<void> {
  if (!data.productId) throw new Error('Elige un producto');
  if (!data.cantidad || data.cantidad <= 0) throw new Error('La cantidad debe ser mayor a cero');
  const db = getDb();
  await db.insert(wastage).values({
    id: newId(),
    productId: data.productId,
    cantidad: data.cantidad,
    motivo: data.motivo?.trim() || null,
    fecha: new Date(),
    vendedorId,
  });
  await ajustarStock(data.productId, -data.cantidad);
}

/** Historial de mermas (más recientes primero) con nombre de producto y vendedor. */
export async function listarMermas(limite = 200): Promise<Merma[]> {
  const db = getDb();
  const filas = await db.select().from(wastage).orderBy(desc(wastage.fecha)).limit(limite);
  if (filas.length === 0) return [];

  const [prods, us] = await Promise.all([
    db.select().from(products),
    db.select().from(users),
  ]);
  const nombresProd = new Map(prods.map((p) => [p.id, p.nombre]));
  const nombresVend = new Map(us.map((u) => [u.id, u.nombre]));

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
  await db.delete(wastage).where(eq(wastage.id, id));
  await ajustarStock(merma.productId, merma.cantidad);
  await registrarLapida('wastage', id);
}
