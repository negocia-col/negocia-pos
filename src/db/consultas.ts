import { inArray } from 'drizzle-orm';
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { getDb } from '@/db';

/**
 * Parte una lista larga de ids en bloques. SQLite limita los parámetros de una
 * consulta, así que un `inArray` con miles de ids hay que mandarlo por tandas.
 */
export function enBloques<T>(ids: T[], tam = 500): T[][] {
  const bloques: T[][] = [];
  for (let i = 0; i < ids.length; i += tam) bloques.push(ids.slice(i, i + tam));
  return bloques;
}

/** Tabla con columnas `id` y `nombre` (users, products, customers...). */
type TablaConNombre = SQLiteTable & { id: SQLiteColumn; nombre: SQLiteColumn };

/**
 * Mapa id → nombre trayendo SOLO `id` y `nombre` de los ids pedidos (sin repetidos,
 * por bloques). Reemplaza cargar la tabla entera solo para sacar nombres.
 * Si no hay ids, devuelve un mapa vacío sin tocar la base.
 */
export async function nombresPorId(tabla: TablaConNombre, ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const unicos = [...new Set(ids.filter((i): i is string => !!i))];
  const mapa = new Map<string, string>();
  if (unicos.length === 0) return mapa;
  const db = getDb();
  for (const bloque of enBloques(unicos)) {
    const filas = (await db
      .select({ id: tabla.id, nombre: tabla.nombre })
      .from(tabla as SQLiteTable)
      .where(inArray(tabla.id, bloque))) as { id: string; nombre: string }[];
    for (const f of filas) mapa.set(f.id, f.nombre);
  }
  return mapa;
}

/**
 * Corre `consulta` por bloques de ids (sin repetidos) y junta las filas.
 * Con lista vacía devuelve [] sin consultar.
 */
export async function porIds<T>(
  ids: (string | null | undefined)[],
  consulta: (bloque: string[]) => Promise<T[]>,
): Promise<T[]> {
  const unicos = [...new Set(ids.filter((i): i is string => !!i))];
  const filas: T[] = [];
  for (const bloque of enBloques(unicos)) filas.push(...(await consulta(bloque)));
  return filas;
}
