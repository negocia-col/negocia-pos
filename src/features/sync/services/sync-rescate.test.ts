// PRP-029: productos que la web perdió (rescate) y resumen de lo que queda, contra una base SQLite
// REAL en memoria, con las migraciones de verdad (igual que integracion.test.ts).
import { beforeAll, describe, expect, test, vi } from 'vitest';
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
import { categories, products, stockMovements } from '@/db/schema';
import {
  cerrarArranque,
  confirmarMovimientos,
  rescatarMovimientosAusentes,
  restoSinSubir,
  TOPE_INTENTOS,
} from './sync-movimientos';

const AUSENTE = 'producto no encontrado';

async function crear(id: string, cat: string | null) {
  const db = getDb();
  if (cat) await db.insert(categories).values({ id: cat, nombre: `cat-${cat}`, synced: true }).onConflictDoNothing();
  await db.insert(products).values({ id, nombre: id, categoriaId: cat, precio: 1000, stock: 5, createdAt: new Date(), synced: true });
}
async function mov(id: string, productId: string, synced: number, intentos = 0, error: string | null = null) {
  await getDb().insert(stockMovements).values({ id, productId, delta: 5, motivo: 'arranque', referencia: null, fecha: new Date(), synced, intentos, error });
}
const prod = async (id: string) => (await getDb().select().from(products).where(eq(products.id, id)))[0];
const mv = async (id: string) => (await getDb().select().from(stockMovements).where(eq(stockMovements.id, id)))[0];
const almacen = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe('producto que la web ya no tiene', () => {
  test('rechazo "producto no encontrado": el producto y su categoría vuelven a subir; el intento cuenta', async () => {
    await crear('p1', 'c1');
    await mov('m1', 'p1', 2);
    await confirmarMovimientos({ aplicados: [], ya_estaban: [], rechazados: [{ id: 'm1', razon: AUSENTE }] });
    expect((await prod('p1')).synced).toBe(false);
    expect((await getDb().select().from(categories).where(eq(categories.id, 'c1')))[0].synced).toBe(false);
    const m = await mv('m1');
    expect([m.synced, m.intentos]).toEqual([0, 1]);
  });

  test('si la web sigue sin aceptarlo, no hay bucle: al tope queda detenido', async () => {
    await crear('p2', null);
    await mov('m2', 'p2', 2, TOPE_INTENTOS - 1);
    await confirmarMovimientos({ aplicados: [], ya_estaban: [], rechazados: [{ id: 'm2', razon: AUSENTE }] });
    expect((await mv('m2')).synced).toBe(3);
  });

  test('otro rechazo no toca el producto', async () => {
    await crear('p3', null);
    await mov('m3', 'p3', 2);
    await confirmarMovimientos({ aplicados: [], ya_estaban: [], rechazados: [{ id: 'm3', razon: 'stock negativo' }] });
    expect((await prod('p3')).synced).toBe(true);
  });

  test('arranque con faltantes: el producto con stock vuelve a subir y nace su movimiento', async () => {
    await crear('p4', 'c4');
    await cerrarArranque({ id: 'foto1', productos: [{ product_id: 'p4', stock: 5 }] }, { estado: 'aplicado', faltantes: ['p4'] });
    expect((await prod('p4')).synced).toBe(false);
    expect((await mv('foto1:p4')).delta).toBe(5);
  });

  test('rescate: reactiva pendientes agotados y detenidos, UNA sola vez', async () => {
    await getDb().delete(stockMovements);
    await crear('p5', null);
    await mov('m5a', 'p5', 0, 4, AUSENTE);
    await mov('m5b', 'p5', 3, 5, AUSENTE);
    await mov('m5c', 'p5', 3, 5, 'otra razón');
    const alm = almacen();
    expect(await rescatarMovimientosAusentes(alm)).toBe(2);
    expect((await prod('p5')).synced).toBe(false);
    expect([(await mv('m5a')).intentos, (await mv('m5b')).synced]).toEqual([0, 0]);
    expect((await mv('m5c')).synced).toBe(3); // otra razón: no se toca
    // Segunda vez: no hace nada, aunque vuelvan a quedar detenidos.
    await getDb().update(stockMovements).set({ synced: 3, intentos: 5 }).where(eq(stockMovements.id, 'm5b'));
    expect(await rescatarMovimientosAusentes(alm)).toBe(0);
    expect((await mv('m5b')).synced).toBe(3);
  });

  test('restoSinSubir separa esperando y detenidos y da la razón', async () => {
    const r = await restoSinSubir();
    expect(r.detenidos).toBeGreaterThan(0);
    expect(r.esperando).toBeGreaterThan(0);
    expect(r.razon).toBeTruthy();
  });
});
