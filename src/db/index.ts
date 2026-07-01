import Database from '@tauri-apps/plugin-sql';
import { invoke } from '@tauri-apps/api/core';
import { drizzle } from 'drizzle-orm/sqlite-proxy';
import * as schema from './schema';

let raw: Database | null = null;

export async function initDb(): Promise<void> {
  raw = await Database.load('sqlite:negocia.db');
}

/** Una query de Drizzle sin ejecutar, lista para mandar a la transacción. */
export interface QueryConstruible {
  toSQL(): { sql: string; params: unknown[] };
}

/**
 * Ejecuta varias queries de Drizzle como UNA transacción atómica (en Rust):
 * o se aplican todas, o ninguna. Úsalo para operaciones de varios pasos
 * (venta, abono, devolución) donde quedar a medias corrompería los datos.
 * El sqlite-proxy de Drizzle NO soporta transacciones; por eso van al backend.
 */
export async function ejecutarTransaccion(queries: QueryConstruible[]): Promise<void> {
  const sentencias = queries.map((q) => {
    const c = q.toSQL();
    return { sql: c.sql, params: c.params };
  });
  await invoke('ejecutar_transaccion', { sentencias });
}

/**
 * Crea una copia consistente de toda la base en `destino` usando `VACUUM INTO`.
 * Funciona aunque la base esté en uso (SQLite hace una foto limpia, sin WAL).
 * El destino NO debe existir previamente.
 */
export async function respaldarBaseDatos(destino: string): Promise<void> {
  if (!raw) throw new Error('BD no inicializada — llama initDb() primero');
  const escapado = destino.replace(/'/g, "''");
  await raw.execute(`VACUUM INTO '${escapado}'`);
}

/** Cierra la conexión a la base (necesario antes de restaurar desde un respaldo). */
export async function cerrarBaseDatos(): Promise<void> {
  if (raw) {
    await raw.close();
    raw = null;
  }
}

export function getDb() {
  if (!raw) throw new Error('BD no inicializada — llama initDb() primero');
  const db = raw;

  return drizzle(
    async (sql, params, method) => {
      if (method === 'run') {
        await db.execute(sql, params as unknown[]);
        return { rows: [] };
      }
      const result = await db.select<Record<string, unknown>[]>(sql, params as unknown[]);
      const rows = result.map((r) => Object.values(r));
      // Drizzle espera una sola fila plana para 'get', y array de filas para 'all'/'values'
      return { rows: method === 'get' ? (rows[0] ?? []) : rows };
    },
    { schema }
  );
}
