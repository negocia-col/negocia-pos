/**
 * Solo para pruebas: la base de la caja en memoria con SQLite REAL (node:sqlite),
 * las migraciones de verdad y las llaves foráneas prendidas. Reemplaza a '@/db'
 * con `vi.mock('@/db', async () => (await import('@/features/pagos/test/db-memoria')).crearDbMemoria())`.
 */
import { drizzle } from 'drizzle-orm/sqlite-proxy';
import * as schema from '@/db/schema';

interface BaseSqlite {
  exec(sql: string): void;
  prepare(sql: string): { run(...p: unknown[]): unknown; all(...p: unknown[]): unknown[] };
}
type ModuloSqlite = { DatabaseSync: new (ruta: string) => BaseSqlite };
interface ModuloFs { readdirSync(dir: string): string[]; readFileSync(ruta: string, cod: 'utf8'): string }
interface ModuloPath { resolve(...p: string[]): string; join(...p: string[]): string }
interface Construible { toSQL(): { sql: string; params: unknown[] } }

// Los módulos de Node, sin @types/node (la caja compila para el navegador).
interface ProcesoNode { cwd(): string; getBuiltinModule(m: string): unknown }
const proceso = (globalThis as unknown as { process: ProcesoNode }).process;

export function crearDbMemoria() {
  const { DatabaseSync } = proceso.getBuiltinModule('node:sqlite') as ModuloSqlite;
  const fs = proceso.getBuiltinModule('node:fs') as ModuloFs;
  const path = proceso.getBuiltinModule('node:path') as ModuloPath;
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON');
  const dir = path.resolve(proceso.cwd(), 'src-tauri/migrations');
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) raw.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
  const norm = (p: unknown[]) => p.map((v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v));
  const db = drizzle(async (sql: string, params: unknown[], method: string) => {
    const st = raw.prepare(sql);
    if (method === 'run') {
      st.run(...norm(params));
      return { rows: [] };
    }
    const rows = (st.all(...norm(params)) as Record<string, unknown>[]).map((r) => Object.values(r));
    return { rows: method === 'get' ? (rows[0] ?? []) : rows };
  }, { schema });
  return {
    getDb: () => db,
    ejecutarTransaccion: async (qs: Construible[]) => {
      raw.exec('BEGIN');
      try {
        for (const q of qs) {
          const c = q.toSQL();
          raw.prepare(c.sql).run(...norm(c.params));
        }
        raw.exec('COMMIT');
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
  };
}
