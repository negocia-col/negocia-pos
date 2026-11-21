// PRP-029 · Fase 7: fiados y abonos en las dos vías, contra una base SQLite
// REAL en memoria con las migraciones de verdad (igual que bajada.test.ts).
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
import { cloudLink, creditPayments, credits, customers } from '@/db/schema';
import { crearCliente } from '@/features/clientes/services/customers-repo';
import { listarDeudores, registrarAbono, abonosDeCliente } from './services/credits-repo';
import { resumenCajaHoy } from '@/features/caja/services/cash-repo';
import { recolectarPendientes } from '@/features/sync/services/sync-collector';
import { aplicarPagina, type PaginaBajada } from '@/features/sync/services/bajada-aplicador';
import type { FiadoWeb } from '@/features/sync/services/bajada-fiados';
import { avisoSaldoSinCruzar, etiquetaOrigen } from './lib/origen-abono';

const FIADO_CAJA = 'aaaaaaaa-0000-4000-8000-000000000001';
const FIADO_WEB = 'bbbbbbbb-0000-4000-8000-000000000002';
const FIADO_WEB_2 = 'bbbbbbbb-0000-4000-8000-000000000003';
let rosa = '';
let maria = '';
const ahora = () => new Date().toISOString();

function pagina(p: Partial<PaginaBajada>): PaginaBajada {
  return {
    productos: [], categorias: [], proveedores: [], clientes: [], formas: [], movimientos: [], borrados: [],
    cursor: { catalogo: 0, stock: 0, borrados: 0, at: null }, hay_mas: false, ...p,
  };
}

function fiadoWeb(id: string, extra: Partial<FiadoWeb>): FiadoWeb {
  return {
    id, cliente_id: null, cliente: 'Cliente', telefono: null, descripcion: null, total: 0,
    abonado_previo: 0, pagado: 0, origen: 'web', creado: ahora(), abonos: [], ...extra,
  };
}

async function credito(id: string) {
  const [c] = await getDb().select().from(credits).where(eq(credits.id, id));
  return c;
}

beforeAll(async () => {
  await getDb().insert(cloudLink).values({
    id: 1, companyId: 'empresa', companyName: 'Bess', serviceToken: 't', vinculadoAt: new Date(), ultimaSync: null,
  });
  rosa = (await crearCliente({ nombre: 'Doña Rosa' })).id;
  maria = (await crearCliente({ nombre: 'María Pérez' })).id;
  // Fiado de 100.000 hecho en la caja (ya subido a la web).
  await getDb().insert(credits).values({
    id: FIADO_CAJA, clienteId: rosa, saleId: null, montoTotal: 100000, saldo: 100000,
    estado: 'activo', createdAt: new Date(), synced: true,
  });
  await getDb().update(customers).set({ synced: true });
});

describe('fiados en las dos vías', () => {
  test('abono de 30.000 en la web y de 20.000 en la caja → saldo 50.000; repetir la bajada no cambia nada', async () => {
    await registrarAbono(rosa, 20000, null);
    expect((await credito(FIADO_CAJA)).saldo).toBe(80000);
    // El abono de la caja no re-sube el fiado: viaja el abono.
    const { lote } = await recolectarPendientes();
    expect(lote.credits.map((c) => c.id)).not.toContain(FIADO_CAJA);
    expect(lote.creditPayments).toHaveLength(1);

    const p = pagina({
      fiados: [fiadoWeb(FIADO_CAJA, {
        cliente: 'Doña Rosa', total: 100000, pagado: 50000, origen: 'C1',
        abonos: [{ id: 'web-abono-1', monto: 30000, origen: 'web', fecha: ahora() }],
      })],
      cursor: { catalogo: 0, stock: 0, borrados: 0, at: null, fiados: 77 },
    });
    await aplicarPagina(p);
    await aplicarPagina(p);
    const c = await credito(FIADO_CAJA);
    expect(c.saldo).toBe(50000);
    expect(c.montoTotal).toBe(100000); // la caja es la dueña del total de su fiado
    expect(await getDb().select().from(creditPayments)).toHaveLength(2);
    const [link] = await getDb().select().from(cloudLink);
    expect(link.bajadaFiados).toBe(77);
    // El abono de la web no vuelve a subir y se marca como de la web.
    const { lote: lote2 } = await recolectarPendientes();
    expect(lote2.creditPayments.map((x) => x.id)).not.toContain('web-abono-1');
    const abonos = await abonosDeCliente(rosa);
    expect(abonos.find((a) => a.id === 'web-abono-1')?.origen).toBe('web');
    expect(etiquetaOrigen('web', 'Abono')).toBe('Abono registrado en la web');
  });

  test('una web vieja (sin cursor de fiados) no borra el cursor de la caja', async () => {
    await aplicarPagina(pagina({}));
    const [link] = await getDb().select().from(cloudLink);
    expect(link.bajadaFiados).toBe(77);
  });

  test('el tope de la caja cuenta los abonos de la web', async () => {
    await expect(registrarAbono(rosa, 60000, null)).rejects.toThrow(/supera/);
  });

  test('caja (sin internet) y web cobran el resto a la vez → pagado, los dos abonos quedan y "pagó de más" visible', async () => {
    await registrarAbono(rosa, 50000, null); // la caja cobra el resto
    await aplicarPagina(pagina({
      fiados: [fiadoWeb(FIADO_CAJA, {
        cliente: 'Doña Rosa', total: 100000, pagado: 150000, origen: 'C1',
        abonos: [
          { id: 'web-abono-1', monto: 30000, origen: 'web', fecha: ahora() },
          { id: 'web-abono-2', monto: 50000, origen: 'web', fecha: ahora() }, // la web también
        ],
      })],
    }));
    const c = await credito(FIADO_CAJA);
    expect(c.estado).toBe('pagado');
    expect(c.saldo).toBe(0);
    expect(c.aFavor).toBe(50000);
    expect(await getDb().select().from(creditPayments)).toHaveLength(4); // nada se recortó
    const d = (await listarDeudores()).find((x) => x.clienteId === rosa);
    expect(d?.aFavor).toBe(50000);
    expect(d?.saldoTotal).toBe(0);
  });

  test('los abonos que bajan de la web NO suman al efectivo de la caja', async () => {
    const r = await resumenCajaHoy();
    expect(r.abonosEfectivoHoy).toBe(70000); // 20.000 + 50.000 cobrados aquí; los 80.000 de la web no
  });

  test('fiado creado en la web aparece en la caja con la deuda completa', async () => {
    const p = pagina({
      fiados: [
        fiadoWeb(FIADO_WEB, {
          cliente: 'Don Julio', telefono: '300 111', descripcion: 'Mercado de la semana', total: 80000,
          abonado_previo: 10000, pagado: 15000,
          abonos: [{ id: 'web-abono-3', monto: 5000, origen: 'web', fecha: ahora() }],
        }),
        // Mismo cliente que ya existe en la caja (sin tildes ni mayúsculas).
        fiadoWeb(FIADO_WEB_2, { cliente: 'maria perez', total: 40000 }),
        // Ya pagado en la web y sin excedente: no hay nada que cobrar aquí.
        fiadoWeb('cccccccc-0000-4000-8000-000000000004', { cliente: 'Pagado', total: 1000, pagado: 1000 }),
      ],
    });
    await aplicarPagina(p);
    await aplicarPagina(p); // idempotente
    const julio = await credito(FIADO_WEB);
    expect(julio.saldo).toBe(65000);
    expect(julio.origen).toBe('web');
    expect(julio.descripcion).toBe('Mercado de la semana');
    expect((await credito(FIADO_WEB_2)).clienteId).toBe(maria);
    expect(await credito('cccccccc-0000-4000-8000-000000000004')).toBeUndefined();
    const deudores = await listarDeudores();
    expect(deudores.find((x) => x.clienteNombre === 'Don Julio')?.saldoTotal).toBe(65000);
    const clientes = await getDb().select().from(customers);
    expect(clientes.filter((c) => c.nombre === 'Don Julio')).toHaveLength(1);
    // El cliente nuevo sube a la web (las ventas de la caja a él no quedan huérfanas); el fiado no.
    const { lote } = await recolectarPendientes();
    expect(lote.customers.map((c) => c.nombre)).toContain('Don Julio');
    expect(lote.credits.map((c) => c.id)).not.toContain(FIADO_WEB);
    // El cajero le abona al fiado de la web y ese abono sí sube (contra el fiado de la web).
    const juliId = julio.clienteId;
    await registrarAbono(juliId, 15000, null);
    expect((await credito(FIADO_WEB)).saldo).toBe(50000);
    const { lote: l2 } = await recolectarPendientes();
    expect(l2.creditPayments.some((x) => x.creditId === FIADO_WEB && x.monto === 15000)).toBe(true);
  });

  test('fiado borrado en la web: se anula en la caja y deja de cobrarse', async () => {
    await aplicarPagina(pagina({ borrados: [{ tabla: 'credits', id: FIADO_WEB_2, seq: 1 }] }));
    const c = await credito(FIADO_WEB_2);
    expect(c.anuladoAt).not.toBeNull();
    expect(c.estado).toBe('pagado');
    expect((await listarDeudores()).find((x) => x.clienteId === maria)).toBeUndefined();
  });

  test('aviso antes de cobrar si la caja lleva rato sin cruzar con la web', () => {
    const t = Date.now();
    expect(avisoSaldoSinCruzar(false, null, t)).toBeNull();
    expect(avisoSaldoSinCruzar(true, t - 60_000, t)).toBeNull();
    expect(avisoSaldoSinCruzar(true, t - 2 * 86_400_000, t)).toMatch(/hace 2 días/);
  });
});
