// PRP-029 · Fase 5: 3 días sin internet → 400 ventas guardadas en la caja → al
// volver el internet se sube todo con el motor REAL, el subidor REAL y una base
// SQLite REAL. El internet se corta DOS veces a mitad (la web alcanzó a guardar
// la tanda pero la respuesta no llegó). Al final todo cuadra y nada se duplica.
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

interface Movimiento { id: string; productId: string; delta: number }
interface Cuerpo { lote?: Record<string, { id: string }[]> & { stockMovements?: Movimiento[] }; arranque?: { id: string; productos: { product_id: string; stock: number }[] } }

const web = vi.hoisted(() => ({
  internet: true,
  /** Cortes pendientes: la web procesa la tanda y la respuesta se pierde. */
  cortarVentas: false,
  cortarMovimientos: false,
  tandasVentas: 0,
  recibidas: new Map<string, number>(),
  aplicados: new Set<string>(),
  stock: new Map<string, number>(),
  arranques: new Set<string>(),
}));

const CLAVES: Record<string, string> = {
  paymentMethods: 'payment_methods', categories: 'categories', suppliers: 'suppliers', customers: 'customers',
  products: 'products', sales: 'sales', saleItems: 'sale_items', credits: 'credits',
  creditPayments: 'credit_payments', expenses: 'expenses', returns: 'returns', wastage: 'wastage', quotes: 'quotes',
};

function ingest(body: Cuerpo) {
  const lote = body.lote ?? {};
  const ok: Record<string, string[]> = {};
  for (const [k, clave] of Object.entries(CLAVES)) {
    const filas = lote[k] ?? [];
    if (!filas.length) continue;
    ok[clave] = filas.map((f) => f.id);
    for (const f of filas) web.recibidas.set(`${k}:${f.id}`, (web.recibidas.get(`${k}:${f.id}`) ?? 0) + 1);
  }
  const movimientos = { aplicados: [] as string[], ya_estaban: [] as string[], rechazados: [] };
  for (const m of lote.stockMovements ?? []) {
    if (web.aplicados.has(m.id)) movimientos.ya_estaban.push(m.id);
    else {
      web.aplicados.add(m.id);
      web.stock.set(m.productId, (web.stock.get(m.productId) ?? 0) + m.delta);
      movimientos.aplicados.push(m.id);
    }
  }
  let arranque = null;
  if (body.arranque) {
    const ya = web.arranques.has(body.arranque.id);
    if (!ya) for (const p of body.arranque.productos) web.stock.set(p.product_id, p.stock);
    web.arranques.add(body.arranque.id);
    arranque = { estado: ya ? 'ya_estaba' : 'aplicado', faltantes: [] };
  }
  return { ok, serie: 'C1', movimientos, arranque };
}

vi.mock('@tauri-apps/plugin-http', () => ({
  fetch: async (url: string, init?: { body?: string }) => {
    if (!web.internet) throw new TypeError('error sending request');
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200 });
    if (url.endsWith('/api/ping')) return json({ ok: true });
    if (url.includes('/api/sync/pull')) {
      return json({ cursor: { catalogo: 0, stock: 0, borrados: 0, at: null }, hay_mas: false, empresa: 'Bess' });
    }
    if (url.endsWith('/api/sync/ingest')) {
      const body = JSON.parse(init?.body ?? '{}') as Cuerpo;
      const respuesta = ingest(body);
      if (body.lote?.sales?.length && ++web.tandasVentas === 2 && web.cortarVentas) {
        web.cortarVentas = false;
        throw new TypeError('connection reset'); // la web guardó, la caja no se enteró
      }
      if (body.lote?.stockMovements?.length && web.cortarMovimientos) {
        web.cortarMovimientos = false;
        throw new TypeError('connection reset');
      }
      return json(respuesta);
    }
    return new Response('{}', { status: 404 });
  },
}));

// Misma base en memoria que integracion.test.ts y bajada.test.ts.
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

import { eq } from 'drizzle-orm';
import { getDb } from '@/db';
import { cloudLink, products } from '@/db/schema';
import { crearProducto, listarProductos } from '@/features/inventario/services/products-repo';
import { registrarVenta } from '@/features/ventas/services/sales-repo';
import { crearMotor, type Motor } from './sync-motor';
import { hayInternet } from './ping';
import { sincronizar } from './sync-uploader';
import { contarPendientes } from './sync-collector';
import { obtenerVinculo } from './link-repo';
import { crearSyncStore } from '../store/sync-store';
import { lineaNube, textoIndicador } from '../lib/politica-sync';

const store = crearSyncStore();
let alConectar: () => void = () => undefined;
let motor: Motor;
let productoId = '';

beforeAll(async () => {
  vi.useFakeTimers();
  await getDb().insert(cloudLink).values({
    id: 1, companyId: 'empresa', companyName: 'Bess', serviceToken: 't', vinculadoAt: new Date(), ultimaSync: null,
  });
  await crearProducto({ nombre: 'Gaseosa', codigoBarras: '7701', costo: 1000, precio: 2000, stock: 1000, stockMin: 1 });
  productoId = (await listarProductos())[0].id;
  motor = crearMotor(
    {
      leerVinculo: obtenerVinculo,
      hayInternet: () => hayInternet(),
      sincronizar,
      contarPendientes,
      cajaOcupada: () => false,
      cobroEnCurso: () => false,
      enLinea: () => true,
      escucharRed: (on) => {
        alConectar = on;
        return () => undefined;
      },
    },
    store
  );
});

afterAll(() => {
  motor.detener();
  vi.useRealTimers();
});

describe('3 días sin internet con cortes a mitad', () => {
  test('primera sincronización: arranque con el stock de la caja', async () => {
    motor.iniciar();
    await vi.advanceTimersByTimeAsync(6_000);
    expect(store.getState().estado).toBe('al_dia');
    expect(web.stock.get(productoId)).toBe(1000);
  });

  test('sin internet la caja vende normal y lo pendiente se cuenta', async () => {
    web.internet = false;
    for (let i = 0; i < 400; i++) {
      await registrarVenta({
        vendedorId: null, clienteId: null, metodoPago: 'efectivo',
        items: [{ productId: productoId, nombre: 'Gaseosa', cantidad: 1, precioUnit: 2000 }],
      });
    }
    await vi.advanceTimersByTimeAsync(2 * 60_000 + 1_000);
    const s = store.getState();
    expect(s.estado).toBe('sin_internet');
    expect(s.error).toBeNull();
    expect(textoIndicador(s, Date.now())?.texto).toBe('Sin internet · 1.200 pendientes');
    // Sigue esperando con calma (sin errores) durante "días".
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(store.getState().estado).toBe('sin_internet');
  });

  test('vuelve el internet: sube todo en tandas con progreso, sobrevive a 2 cortes y no duplica', async () => {
    const lineas: string[] = [];
    const porCiclo: number[][] = [[]];
    const quitar = store.subscribe((s, antes) => {
      if (s.progreso?.fase === 'subiendo' && s.progreso !== antes.progreso) {
        lineas.push(lineaNube(s, Date.now()));
        porCiclo[porCiclo.length - 1].push(s.progreso.hechos / (s.progreso.total ?? 1));
      }
      if (antes.estado === 'sincronizando' && s.estado !== 'sincronizando') porCiclo.push([]);
    });
    web.internet = true;
    web.cortarVentas = true;
    web.cortarMovimientos = true;
    alConectar(); // aviso "online" del sistema
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    quitar();

    expect(store.getState().estado).toBe('al_dia');
    expect(store.getState().pendientes).toBe(0);
    expect(await contarPendientes()).toBe(0);
    expect(lineas[0]).toBe('Subiendo 0 de 1.200 (0%)…');
    expect(lineas).toContain('Subiendo 300 de 1.200 (25%)…');
    // En cada ciclo el progreso solo avanza; el último llega al 100 %.
    const ciclos = porCiclo.filter((c) => c.length);
    for (const c of ciclos) expect([...c].sort((a, b) => a - b)).toEqual(c);
    expect(ciclos.at(-1)?.at(-1)).toBe(1);
    expect(ciclos.length).toBe(3); // corte en ventas, corte en movimientos, el bueno

    // La web tiene cada venta y cada línea una vez (las reenviadas son upsert por id)…
    const tipos = [...web.recibidas.keys()].map((k) => k.split(':')[0]);
    expect(tipos.filter((t) => t === 'sales').length).toBe(400);
    expect(tipos.filter((t) => t === 'saleItems').length).toBe(400);
    expect([...web.recibidas.values()].some((n) => n > 1)).toBe(true); // hubo reenvíos de verdad
    // …y el stock cuadra: ningún movimiento se sumó dos veces.
    const [local] = await getDb().select({ stock: products.stock }).from(products).where(eq(products.id, productoId));
    expect(local.stock).toBe(600);
    expect(web.stock.get(productoId)).toBe(600);
  });
});
