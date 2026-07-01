import { eq, asc } from 'drizzle-orm';
import { getDb } from '@/db';
import { categories, products } from '@/db/schema';
import { newId } from '@/shared/lib/id';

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
  await db.insert(categories).values(row);
  return row;
}

export async function editarCategoria(id: string, nombre: string): Promise<void> {
  const db = getDb();
  await db.update(categories).set({ nombre: nombre.trim() }).where(eq(categories.id, id));
}

/** Borra la categoría. Los productos que la usaban quedan sin categoría (categoria_id = null). */
export async function borrarCategoria(id: string): Promise<void> {
  const db = getDb();
  await db.update(products).set({ categoriaId: null }).where(eq(products.categoriaId, id));
  await db.delete(categories).where(eq(categories.id, id));
}
