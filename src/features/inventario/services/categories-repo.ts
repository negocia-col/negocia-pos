import { eq, asc } from 'drizzle-orm';
import { getDb } from '@/db';
import { categories, products } from '@/db/schema';
import { newId } from '@/shared/lib/id';
import { registrarLapida } from '@/features/sync/services/sync-tombstones';

export interface Categoria {
  id: string;
  nombre: string;
}

export async function listarCategorias(): Promise<Categoria[]> {
  const db = getDb();
  return db.select().from(categories).orderBy(asc(categories.nombre));
}

export async function crearCategoria(nombre: string): Promise<Categoria> {
  const db = getDb();
  const row = { id: newId(), nombre: nombre.trim() };
  // catalogoAt: "gana el último cambio" con la web (PRP-029 fase 4).
  await db.insert(categories).values({ ...row, catalogoAt: new Date() });
  return row;
}

export async function editarCategoria(id: string, nombre: string): Promise<void> {
  const db = getDb();
  // synced=false: el nombre cambió → re-subir a la nube.
  await db
    .update(categories)
    .set({ nombre: nombre.trim(), catalogoAt: new Date(), synced: false })
    .where(eq(categories.id, id));
}

/** Borra la categoría. Los productos que la usaban quedan sin categoría (categoria_id = null). */
export async function borrarCategoria(id: string): Promise<void> {
  const db = getDb();
  // Los productos desenganchados deben re-subirse (su categoría cambió a null).
  await db
    .update(products)
    .set({ categoriaId: null, catalogoAt: new Date(), synced: false })
    .where(eq(products.categoriaId, id));
  await db.delete(categories).where(eq(categories.id, id));
  await registrarLapida('categories', id);
}
