// PRP-029 · Fase 7: abono cuyo fiado la web ya no tiene → el fiado (y su cliente) vuelven a subir.
// Base SQLite REAL en memoria con las migraciones de verdad (mismo arnés que sync-rescate.test.ts).
import { describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';

vi.mock('@/db', async () => {
  const { drizzle } = await import('drizzle-orm/sqlite-proxy');
  const schema = await import('@/db/schema');
  const fs = await import('node:fs');
  const path = await import('node:path');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { DatabaseSync } = (process as any).getBuiltinModule('node:sqlite');
  const raw = new DatabaseSync(':memory:');
  const dir = path.resolve(process.cwd(), 'src-tauri/migrations');
  for (const f of fs.readdirSync(dir).filter((n: string) => n.endsWith('.sql')).sort()) {
    raw.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
  }
  const norm = (p: unknown[]) => p.map((v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v));
  const db = drizzle(
    async (sql: string, params: unknown[], method: string) => {
      const st = raw.prepare(sql);
      if (method === 'run') {
        st.run(...norm(params));
        return { rows: [] };
      }
      const rows = (st.all(...norm(params)) as Record<string, unknown>[]).map((r) => Object.values(r));
      return { rows: method === 'get' ? (rows[0] ?? []) : rows };
    },
    { schema }
  );
  return {
    getDb: () => db,
    ejecutarTransaccion: async (qs: { toSQL(): { sql: string; params: unknown[] } }[]) => {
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
});

import { getDb } from '@/db';
import { creditPayments, credits, customers } from '@/db/schema';
import { procesarAbonosRechazados, RAZON_FIADO_AUSENTE, TOPE_INTENTOS_ABONO } from './sync-rescate-fiados';

async function sembrar(n: string) {
  const db = getDb();
  await db.insert(customers).values({ id: `cl-${n}`, nombre: `Cliente ${n}`, synced: true });
  await db.insert(credits).values({ id: `cr-${n}`, clienteId: `cl-${n}`, montoTotal: 10000, saldo: 7200, createdAt: new Date(), synced: true });
  await db.insert(creditPayments).values({ id: `ab-${n}`, creditId: `cr-${n}`, fecha: new Date(), monto: 2800, synced: false });
}
const cr = async (n: string) => (await getDb().select().from(credits).where(eq(credits.id, `cr-${n}`)))[0];
const cl = async (n: string) => (await getDb().select().from(customers).where(eq(customers.id, `cl-${n}`)))[0];
const ab = async (n: string) => (await getDb().select().from(creditPayments).where(eq(creditPayments.id, `ab-${n}`)))[0];

describe('fiado que la web ya no tiene', () => {
  test('"fiado no encontrado": el fiado y su cliente vuelven a subir y el intento cuenta', async () => {
    await sembrar('a');
    const n = await procesarAbonosRechazados([{ id: 'ab-a', razon: RAZON_FIADO_AUSENTE }]);
    expect(n).toBe(1);
    expect((await cr('a')).synced).toBe(false);
    expect((await cl('a')).synced).toBe(false);
    expect((await ab('a')).intentos).toBe(1);
  });

  test('los abonos viejos propios del fiado también vuelven a subir; los de la web no', async () => {
    await sembrar('v');
    const db = getDb();
    await db.insert(creditPayments).values([
      { id: 'ab-v-junio', creditId: 'cr-v', fecha: new Date(), monto: 5000, synced: true },
      { id: 'ab-v-web', creditId: 'cr-v', fecha: new Date(), monto: 1000, synced: true, origen: 'web' },
    ]);
    await procesarAbonosRechazados([{ id: 'ab-v', razon: RAZON_FIADO_AUSENTE }]);
    const fila = async (id: string) => (await db.select().from(creditPayments).where(eq(creditPayments.id, id)))[0];
    expect((await fila('ab-v-junio')).synced).toBe(false);
    expect((await fila('ab-v-web')).synced).toBe(true);
  });

  test('otra razón: no toca el fiado, solo cuenta el intento', async () => {
    await sembrar('b');
    expect(await procesarAbonosRechazados([{ id: 'ab-b', razon: 'monto en 0' }])).toBe(0);
    expect((await cr('b')).synced).toBe(true);
    expect((await ab('b')).intentos).toBe(1);
  });

  test('sin bucle: al tope ya no se vuelve a subir el fiado', async () => {
    await sembrar('c');
    for (let i = 0; i < TOPE_INTENTOS_ABONO; i++) {
      expect(await procesarAbonosRechazados([{ id: 'ab-c', razon: RAZON_FIADO_AUSENTE }])).toBe(1);
    }
    await getDb().update(credits).set({ synced: true }).where(eq(credits.id, 'cr-c'));
    expect(await procesarAbonosRechazados([{ id: 'ab-c', razon: RAZON_FIADO_AUSENTE }])).toBe(0);
    expect((await cr('c')).synced).toBe(true);
  });

  test('sin rechazos no hace nada', async () => {
    expect(await procesarAbonosRechazados([])).toBe(0);
  });
});
