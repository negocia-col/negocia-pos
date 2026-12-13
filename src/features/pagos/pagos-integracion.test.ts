// PRP-032 · Fase 5b: los pagos recibidos con el código REAL de la caja sobre una
// base SQLite REAL (migraciones de verdad, llaves foráneas prendidas) y una web
// FALSA (GET/POST /api/sync/pagos según el contrato). Cubre: cruce solo, pago
// antes que la venta, monto distinto, dos ventas iguales, venta que sigue
// esperando, 409 de la web, sin internet y el domicilio que espera transferencia.
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';

interface BaseSqlite {
  exec(sql: string): void;
  prepare(sql: string): { run(...p: unknown[]): unknown; all(...p: unknown[]): unknown[] };
}
type ModuloSqlite = { DatabaseSync: new (ruta: string) => BaseSqlite };

interface PagoFalso { id: string; monto: number; remitente: string; recibido_en: string; forma_pos_id: string | null; venta: string | null }

const web = vi.hoisted(() => ({
  internet: true,
  pagos: [] as PagoFalso[],
  posts: [] as { pago_id: string; venta: string; asignado_por: string }[],
  /** pago_id → venta que otra caja ya le asignó (la web responde 409). */
  ocupados: new Map<string, string>(),
  dicho: [] as string[],
}));

vi.mock('@/features/pagos/lib/hablar', () => ({ hablar: (t: string) => web.dicho.push(t) }));

vi.mock('@tauri-apps/plugin-http', () => ({
  fetch: async (url: string, init?: { method?: string; body?: string; headers?: Record<string, string> }) => {
    if (!web.internet) throw new TypeError('error sending request');
    if (init?.headers?.Authorization !== 'Bearer token-caja') return new Response('{}', { status: 401 });
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status });
    if (url.includes('/api/sync/pagos') && init?.method === 'GET') {
      const pagos = web.pagos.map((p) => ({ banco: 'lulo', fuente: 'correo', referencia: '1801', asignado_por: null, origen_caja: null, ...p }));
      return json({ pagos, cursor: web.pagos.length });
    }
    if (url.endsWith('/api/sync/pagos') && init?.method === 'POST') {
      const b = JSON.parse(init.body ?? '{}') as { pago_id: string; venta: string; asignado_por: string };
      web.posts.push(b);
      const otra = web.ocupados.get(b.pago_id);
      if (otra && otra !== b.venta) return json({ ok: false, venta_actual: otra }, 409);
      return json({ ok: true });
    }
    return json({}, 404);
  },
}));

vi.mock('@/db', async () => {
  const { drizzle } = await import('drizzle-orm/sqlite-proxy');
  const schema = await import('@/db/schema');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { DatabaseSync } = (process as unknown as { getBuiltinModule(m: string): ModuloSqlite }).getBuiltinModule('node:sqlite');
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON');
  const dir = path.resolve(process.cwd(), 'src-tauri/migrations');
  for (const f of fs.readdirSync(dir).filter((n: string) => n.endsWith('.sql')).sort()) raw.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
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
import { business, cloudLink, pagosRecibidos, paymentMethods } from '@/db/schema';
import { crearProducto } from '@/features/inventario/services/products-repo';
import { crearVendedor, type Vendedor } from '@/features/auth/services/users-repo';
import { registrarVenta } from '@/features/ventas/services/sales-repo';
import { crearDomicilio, despacharDomicilio, obtenerDomicilio } from '@/features/domicilios/services/domicilios-repo';
import { liquidarDomicilio } from '@/features/domicilios/services/liquidar-domicilio';
import { marcarDomiciliario } from '@/features/domicilios/services/ajustes-domicilios-repo';
import { SinConexion } from '@/features/sync/lib/sin-conexion';
import { procesarLocal, vueltaDePagos } from './services/ciclo-pagos';
import { asignarPagoAVenta } from './services/pagos-repo';
import { listarPagosDeHoy, listarVentasEsperando } from './services/bandeja-repo';
import { estadoEsperaVenta } from './services/espera-repo';
import { usePagosStore } from './store/pagos-store';

const TOKEN = 'token-caja';
const TRANSF = 'pm-transferencia';
const LULO = 'pm-lulo';
const MIN = 60_000;
let producto: string;
let cajera: Vendedor;
let n = 0;

function llegaPago(monto: number, remitente = 'Yojhan Gonzalo Castro Sanchez', forma = TRANSF): string {
  const id = `pago-${++n}`;
  web.pagos.push({ id, monto, remitente, recibido_en: new Date(Date.now() - 5000).toISOString(), forma_pos_id: forma, venta: null });
  return id;
}

async function vender(total: number, forma = TRANSF): Promise<string> {
  const v = await registrarVenta({
    vendedorId: cajera.id, clienteId: null, metodoPago: 'transferencia', metodoPagoId: forma, metodoTipo: 'transferencia',
    items: [{ productId: producto, nombre: 'Varios', cantidad: 1, precioUnit: total }],
  });
  return v.id;
}

async function pago(id: string) {
  const [f] = await getDb().select().from(pagosRecibidos).where(eq(pagosRecibidos.id, id));
  return f;
}

const ultimoAviso = () => usePagosStore.getState().avisos.at(-1);

beforeAll(async () => {
  await getDb().insert(business).values({ nombre: 'Tienda de Fusa', tipoNegocio: 'restaurant' });
  await getDb().insert(cloudLink).values({ id: 1, companyId: 'empresa', serviceToken: TOKEN, vinculadoAt: new Date() });
  cajera = await crearVendedor({ nombre: 'Rosa', pin: '2580', rol: 'admin' });
  producto = await crearProducto({ nombre: 'Varios', costo: 0, precio: 1000, stock: 0, stockMin: 0, manejaStock: false });
});

describe('pagos recibidos en la caja', () => {
  test('una venta esperando y llega el monto exacto → se cruza sola, avisa y sube', async () => {
    const v = await vender(25000);
    const p = llegaPago(25000);
    await vueltaDePagos(TOKEN);
    expect(await pago(p)).toMatchObject({ ventaId: v, asignadoPor: 'auto', asignadoSubido: true, anunciado: true });
    expect(web.posts.at(-1)).toEqual({ pago_id: p, venta: v, asignado_por: 'auto' });
    expect(web.dicho).toEqual(['Llegó la transferencia de 25000 pesos de Yojhan Castro']);
    expect(ultimoAviso()).toMatchObject({ tono: 'ok', texto: 'Llegó la transferencia de $ 25.000 de Yojhan Castro' });
    expect(await estadoEsperaVenta(v)).toEqual({
      tipo: 'transferencia', resumen: { tipo: 'completa', monto: 25000, pagos: [25000] }, remitente: 'Yojhan Castro',
    });
  });

  test('la web repite el pago: no se anuncia otra vez ni se duplica', async () => {
    await vueltaDePagos(TOKEN);
    await vueltaDePagos(TOKEN);
    expect(web.dicho).toHaveLength(1);
    expect(await getDb().select().from(pagosRecibidos)).toHaveLength(1);
  });

  test('el pago llega ANTES que la venta: bandeja, y se cruza al registrar la venta', async () => {
    const p = llegaPago(9000, 'ANA MARIA GOMEZ RUIZ');
    await vueltaDePagos(TOKEN);
    expect((await pago(p)).ventaId).toBeNull();
    expect(web.dicho.at(-1)).toBe('Recibiste 9000 pesos de Ana Gomez');
    expect(usePagosStore.getState().sinVenta).toBe(1);
    const v = await vender(9000);
    // Antes del cruce, la venta ya sabe que espera su transferencia.
    expect(await estadoEsperaVenta(v)).toMatchObject({ resumen: { tipo: 'esperando', monto: 9000 } });
    await procesarLocal();
    expect(await pago(p)).toMatchObject({ ventaId: v, asignadoPor: 'auto', asignadoSubido: false });
    expect(usePagosStore.getState().avisos.find((a) => a.pagoId === p)).toMatchObject({ tono: 'ok', porAsignar: false });
    expect(usePagosStore.getState().sinVenta).toBe(0);
    await vueltaDePagos(TOKEN);
    expect((await pago(p)).asignadoSubido).toBe(true);
  });

  test('llega un monto DISTINTO: aviso destacado, no se cruza; el cajero lo asigna igual', async () => {
    const v = await vender(18000);
    const p = llegaPago(20000);
    await vueltaDePagos(TOKEN);
    expect((await pago(p)).ventaId).toBeNull();
    expect(web.dicho.at(-1)).toBe('Recibiste 20000 pesos de Yojhan Castro, pero la venta era de 18000 pesos');
    // Pago MAYOR que el saldo: nunca se asigna solo; en la bandeja, "Asignar igual".
    expect(ultimoAviso()).toMatchObject({ tono: 'atencion', porAsignar: true });
    const enBandeja = (await listarPagosDeHoy()).find((x) => x.id === p);
    expect(enBandeja).toMatchObject({ estado: 'pendiente', sugerida: { tipo: 'mayor', id: v, monto: 18000, saldo: 18000 } });
    await asignarPagoAVenta(p, v);
    await vueltaDePagos(TOKEN);
    expect(web.posts.at(-1)).toEqual({ pago_id: p, venta: v, asignado_por: 'cajero' });
    expect(await estadoEsperaVenta(v)).toMatchObject({ resumen: { tipo: 'de_mas', sobra: 2000 } });
    expect((await listarPagosDeHoy()).find((x) => x.id === p)?.estadoVenta).toBe('Transferencia confirmada. Pagó $ 2.000 de más');
  });

  test('dos ventas iguales: bandeja; una venta ya asignada no se reusa', async () => {
    const v1 = await vender(5000);
    const v2 = await vender(5000);
    const p = llegaPago(5000);
    await vueltaDePagos(TOKEN);
    expect((await pago(p)).ventaId).toBeNull();
    expect((await listarVentasEsperando()).map((v) => v.id)).toEqual(expect.arrayContaining([v1, v2]));
    await asignarPagoAVenta(p, v1);
    const otro = llegaPago(5000);
    await vueltaDePagos(TOKEN);
    // v1 ya tiene pago: el nuevo de 5.000 solo puede ser de v2, y se cruza.
    expect((await pago(otro)).ventaId).toBe(v2);
    // A mano tampoco: una venta con pago no recibe otro.
    const tercero = llegaPago(5000);
    await vueltaDePagos(TOKEN);
    await expect(asignarPagoAVenta(tercero, v1)).rejects.toThrow('Esa venta ya está pagada completa.');
    await asignarPagoAVenta(tercero, v1).catch(() => undefined);
  });

  test('venta que sigue esperando a los 10 min: aviso suave, una sola vez, sin voz', async () => {
    const v = await vender(3300);
    const dichos = web.dicho.length;
    await procesarLocal(Date.now() + 11 * MIN);
    expect(usePagosStore.getState().avisos.find((a) => a.clave === `venta:${v}`)).toMatchObject({ tono: 'suave' });
    expect(ultimoAviso()?.texto).toMatch(/^La venta de \$ 3\.300 \(.+\) sigue sin transferencia confirmada$/);
    const avisos = usePagosStore.getState().avisos.length;
    await procesarLocal(Date.now() + 12 * MIN);
    expect(usePagosStore.getState().avisos.length).toBe(avisos);
    expect(web.dicho.length).toBe(dichos);
  });

  test('409: otra caja ya lo asignó a otra venta → gana la web', async () => {
    const v = await vender(7000);
    const p = llegaPago(7000);
    web.ocupados.set(p, 'venta-de-otra-caja');
    await vueltaDePagos(TOKEN);
    expect(await pago(p)).toMatchObject({ ventaId: 'venta-de-otra-caja', asignadoSubido: true });
    expect(await estadoEsperaVenta(v)).toMatchObject({ resumen: { tipo: 'esperando', monto: 7000 } });
  });

  test('sin internet: no pasa nada; al volver sube lo asignado', async () => {
    const p = llegaPago(4000);
    await vueltaDePagos(TOKEN);
    web.internet = false;
    const v = await vender(4000);
    await expect(vueltaDePagos(TOKEN)).rejects.toBeInstanceOf(SinConexion);
    await procesarLocal();
    expect(await pago(p)).toMatchObject({ ventaId: v, asignadoSubido: false });
    web.internet = true;
    await vueltaDePagos(TOKEN);
    expect(await pago(p)).toMatchObject({ ventaId: v, asignadoSubido: true });
  });

  test('caso real: venta de $1.000, llega $500 (abono a mano) y luego el resto → venta completa', async () => {
    // Otra cuenta (Lulo), para que las ventas que quedaron esperando en las pruebas de arriba no se mezclen.
    await getDb().insert(paymentMethods).values({ id: LULO, nombre: 'Lulo', tipo: 'transferencia' });
    const v = await vender(1000, LULO);
    const p1 = llegaPago(500, undefined, LULO);
    await vueltaDePagos(TOKEN);
    expect((await pago(p1)).ventaId).toBeNull();
    expect(web.dicho.at(-1)).toBe('Recibiste 500 pesos de Yojhan Castro. La venta era de 1000 pesos: faltan 500 pesos');
    expect(ultimoAviso()).toMatchObject({ tono: 'atencion', porAsignar: true });
    expect((await listarPagosDeHoy()).find((x) => x.id === p1))
      .toMatchObject({ sugerida: { tipo: 'abono', id: v, monto: 1000, saldo: 1000 } });
    // El cajero: "Es un abono de esta venta".
    await asignarPagoAVenta(p1, v);
    await vueltaDePagos(TOKEN);
    expect(web.posts.at(-1)).toEqual({ pago_id: p1, venta: v, asignado_por: 'cajero' });
    expect(await estadoEsperaVenta(v)).toMatchObject({ resumen: { tipo: 'parcial', pagado: 500, falta: 500 } });
    expect((await listarVentasEsperando()).find((x) => x.id === v)).toMatchObject({ pagado: 500, saldo: 500 });
    // El cliente manda el resto: se cruza solo.
    const p2 = llegaPago(500, undefined, LULO);
    await vueltaDePagos(TOKEN);
    expect(await pago(p2)).toMatchObject({ ventaId: v, asignadoPor: 'auto', asignadoSubido: true });
    expect(web.posts.at(-1)).toEqual({ pago_id: p2, venta: v, asignado_por: 'auto' });
    expect(web.dicho.at(-1)).toBe('Llegaron 500 pesos de Yojhan Castro. Venta de 1000 pesos completa');
    expect(await estadoEsperaVenta(v)).toMatchObject({ resumen: { tipo: 'completa', pagos: [500, 500] } });
    expect((await listarPagosDeHoy()).find((x) => x.id === p2)?.estadoVenta)
      .toBe('Transferencia confirmada ($ 500 + $ 500)');
    expect((await listarVentasEsperando()).some((x) => x.id === v)).toBe(false);
  });

  test('caso real: venta de $1.000, llegan $700 y $300 de la misma persona → se juntan solos', async () => {
    const NEQUI = 'pm-nequi';
    await getDb().insert(paymentMethods).values({ id: NEQUI, nombre: 'Nequi', tipo: 'transferencia' });
    const v = await vender(1000, NEQUI);
    const p1 = llegaPago(700, undefined, NEQUI);
    await vueltaDePagos(TOKEN);
    expect((await pago(p1)).ventaId).toBeNull();
    expect(web.dicho.at(-1)).toBe('Recibiste 700 pesos de Yojhan Castro. La venta era de 1000 pesos: faltan 300 pesos');
    const p2 = llegaPago(300, 'YOJHAN GONZALO CASTRO SANCHEZ', NEQUI);
    await vueltaDePagos(TOKEN);
    expect(await pago(p1)).toMatchObject({ ventaId: v, asignadoPor: 'auto', asignadoSubido: true });
    expect(await pago(p2)).toMatchObject({ ventaId: v, asignadoPor: 'auto', asignadoSubido: true });
    expect(web.posts.slice(-2)).toEqual(expect.arrayContaining([
      { pago_id: p1, venta: v, asignado_por: 'auto' }, { pago_id: p2, venta: v, asignado_por: 'auto' },
    ]));
    expect(web.dicho.at(-1)).toBe('Llegaron 300 pesos de Yojhan Castro. Venta de 1000 pesos completa');
    // El aviso viejo de los $700 ya no pide asignar.
    expect(usePagosStore.getState().avisos.find((a) => a.pagoId === p1))
      .toMatchObject({ tono: 'ok', porAsignar: false, texto: 'Con el otro pago de la misma persona, la venta quedó completa' });
    expect(await estadoEsperaVenta(v)).toMatchObject({ resumen: { tipo: 'completa', pagos: expect.arrayContaining([700, 300]) } });
  });

  test('$700 y $300 de DOS personas distintas no se juntan', async () => {
    const DAVI = 'pm-davi';
    await getDb().insert(paymentMethods).values({ id: DAVI, nombre: 'Daviplata', tipo: 'transferencia' });
    await vender(1000, DAVI);
    const p1 = llegaPago(700, undefined, DAVI);
    const p2 = llegaPago(300, 'ANA MARIA GOMEZ RUIZ', DAVI);
    await vueltaDePagos(TOKEN);
    expect((await pago(p1)).ventaId).toBeNull();
    expect((await pago(p2)).ventaId).toBeNull();
  });

  test('domicilio esperando transferencia: se confirma el domicilio y luego su venta', async () => {
    const domi = await crearVendedor({ nombre: 'Luis', pin: '2468', rol: 'vendedor' });
    await marcarDomiciliario(domi.id, 'fijo');
    const id = await crearDomicilio({
      nombre: 'María', telefono: '3001112233', direccion: 'Calle 8', indicaciones: null, clienteId: null,
      tomadoPor: { id: cajera.id, nombre: cajera.nombre }, valorDomicilio: 3000, formaPago: 'transferencia',
      metodoPagoId: TRANSF, pagaCon: null, baseCambio: 0, domiciliarioId: null,
      platos: [{ productId: producto, nombre: 'Varios', cantidad: 1, precioUnit: 14000, detalle: null }],
    });
    const p = llegaPago(17000);
    await vueltaDePagos(TOKEN);
    expect((await obtenerDomicilio(id))?.pagoConfirmado).toBe(true);
    expect(web.dicho.at(-1)).toBe('Llegó la transferencia de 17000 pesos de Yojhan Castro');
    await despacharDomicilio(id, domi.id, 0);
    const venta = await liquidarDomicilio({ domicilioId: id, vendedorId: cajera.id, forma: { id: TRANSF, tipo: 'transferencia' } });
    await vueltaDePagos(TOKEN);
    expect(await pago(p)).toMatchObject({ ventaId: venta.id, asignadoPor: 'auto', asignadoSubido: true });
  });
});

