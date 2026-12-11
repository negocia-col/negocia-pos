// PRP-029 · Fase 4: la caja aplica la BAJADA de la web contra una base SQLite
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
import { cloudLink, customers, movimientosWeb, paymentMethods, products, productoFoto } from '@/db/schema';
import {
  crearProducto, editarProducto, listarProductos, buscarPorCodigoBarras,
} from '@/features/inventario/services/products-repo';
import { listarFormasDeCobro } from '@/features/negocio/services/payment-methods-repo';
import { listarClientes } from '@/features/clientes/services/customers-repo';
import { recolectarPendientes } from './sync-collector';
import { contarMovimientosPendientes } from './sync-movimientos';
import { aplicarPagina, type PaginaBajada, type ProductoWeb } from './bajada-aplicador';

const WEB_NUEVO = '11111111-1111-4111-8111-111111111111';
const WEB_VARIANTES = '22222222-2222-4222-8222-222222222222';
let local = '';

function pagina(p: Partial<PaginaBajada>): PaginaBajada {
  return {
    productos: [], categorias: [], proveedores: [], clientes: [], formas: [], movimientos: [], borrados: [],
    cursor: { catalogo: 0, stock: 0, borrados: 0, at: null }, hay_mas: false, ...p,
  };
}

function productoWeb(id: string, extra: Partial<ProductoWeb>): ProductoWeb {
  return {
    id, nombre: 'Gaseosa', codigo: null, costo: 1000, precio: 2000, minimo: 1,
    categoria_id: null, proveedor_id: null, activo: true, variantes: false,
    catalogo_at: new Date().toISOString(), stock_base: 0, ...extra,
  };
}

async function fila(id: string) {
  const [p] = await getDb().select().from(products).where(eq(products.id, id));
  return p;
}

beforeAll(async () => {
  await getDb().insert(cloudLink).values({
    id: 1, companyId: 'empresa', companyName: 'Bess', serviceToken: 't', vinculadoAt: new Date(), ultimaSync: null,
  });
  await crearProducto({ nombre: 'Agua 600 ml', codigoBarras: '770001', costo: 1000, precio: 2000, stock: 10, stockMin: 2 });
  local = (await listarProductos())[0].id;
  // Lo creado en la caja ya subió (la web lo tiene).
  await getDb().update(products).set({ synced: true });
});

describe('bajada: lo de la web llega a la caja', () => {
  test('la caja marca su catálogo al editar, pero NO por mover stock', async () => {
    const antes = (await fila(local)).catalogoAt;
    expect(antes).toBeInstanceOf(Date);
    await new Promise((r) => setTimeout(r, 5));
    await editarProducto(local, { nombre: 'Agua 600 ml', codigoBarras: '770001', costo: 1000, precio: 2000, stock: 12, stockMin: 2 });
    expect((await fila(local)).catalogoAt?.getTime()).toBe(antes?.getTime()); // solo cambió el stock
    await editarProducto(local, { nombre: 'Agua 600 ml', codigoBarras: '770001', costo: 1000, precio: 2100, stock: 12, stockMin: 2 });
    expect((await fila(local)).catalogoAt!.getTime()).toBeGreaterThan(antes!.getTime());
    await getDb().update(products).set({ synced: true });
  });

  test('precio más nuevo de la web pisa; más viejo no; el stock no se toca', async () => {
    const marcaLocal = (await fila(local)).catalogoAt!.getTime();
    await aplicarPagina(pagina({
      productos: [productoWeb(local, { nombre: 'Agua 600 ml', precio: 1500, stock_base: 99, catalogo_at: new Date(marcaLocal - 60_000).toISOString() })],
    }));
    expect((await fila(local)).precio).toBe(2100); // la web era más vieja

    await aplicarPagina(pagina({
      productos: [productoWeb(local, { nombre: 'Agua 600 ml', codigo: '770001', precio: 2500, stock_base: 99, catalogo_at: new Date(marcaLocal + 60_000).toISOString() })],
    }));
    const p = await fila(local);
    expect(p.precio).toBe(2500);
    expect(p.stock).toBe(12); // el catálogo nunca toca el stock de lo que ya existe
    expect(p.synced).toBe(true); // lo que baja no vuelve a subir
  });

  test('producto nuevo de la web: nace con stock_base y sale en el buscador', async () => {
    await aplicarPagina(pagina({
      productos: [productoWeb(WEB_NUEVO, { nombre: 'Galletas', codigo: '880001', stock_base: 7 })],
    }));
    expect((await fila(WEB_NUEVO)).stock).toBe(7);
    expect((await buscarPorCodigoBarras('880001'))?.nombre).toBe('Galletas');
    const { lote } = await recolectarPendientes();
    expect(lote.products.map((x) => x.id)).not.toContain(WEB_NUEVO);
  });

  test('movimiento de la web suma una sola vez aunque llegue dos veces, y no se re-sube', async () => {
    const mov = { id: 'web-mov-1', product_id: WEB_NUEVO, delta: -3, seq: 40 };
    const pendientesAntes = await contarMovimientosPendientes(); // los de la caja (alta, ajuste)
    await aplicarPagina(pagina({ movimientos: [mov], cursor: { catalogo: 5, stock: 40, borrados: 0, at: '2026-11-20T10:00:00Z' } }));
    await aplicarPagina(pagina({ movimientos: [mov] })); // la ventana hacia atrás lo relee
    expect((await fila(WEB_NUEVO)).stock).toBe(4);
    expect(await contarMovimientosPendientes()).toBe(pendientesAntes); // nada nuevo por subir
    expect(await getDb().select().from(movimientosWeb)).toHaveLength(1);
    // Nunca por debajo de 0.
    await aplicarPagina(pagina({ movimientos: [{ id: 'web-mov-2', product_id: WEB_NUEVO, delta: -50, seq: 41 }] }));
    expect((await fila(WEB_NUEVO)).stock).toBe(0);
  });

  test('movimiento de un producto que la caja no tiene: se ignora sin anotarlo', async () => {
    await aplicarPagina(pagina({ movimientos: [{ id: 'web-mov-x', product_id: 'no-existe', delta: 5, seq: 42 }] }));
    const anotados = await getDb().select().from(movimientosWeb).where(eq(movimientosWeb.id, 'web-mov-x'));
    expect(anotados).toHaveLength(0);
  });

  test('borrado de producto en la web: lo desactiva (sale de la venta), no lo borra', async () => {
    await aplicarPagina(pagina({ borrados: [{ tabla: 'products', id: WEB_NUEVO, seq: 3 }] }));
    const p = await fila(WEB_NUEVO);
    expect(p).toBeDefined();
    expect(p.activo).toBe(false);
    expect((await listarProductos()).map((x) => x.id)).not.toContain(WEB_NUEVO);
  });

  test('producto con variantes: no baja; si ya estaba, se desactiva', async () => {
    await aplicarPagina(pagina({ productos: [productoWeb(WEB_VARIANTES, { variantes: true, stock_base: 5 })] }));
    expect(await fila(WEB_VARIANTES)).toBeUndefined();
    await aplicarPagina(pagina({ productos: [productoWeb(local, { variantes: true })] }));
    expect((await fila(local)).activo).toBe(false);
  });

  test('formas de cobro y clientes nuevos de la web aparecen; un nombre repetido no tumba la página', async () => {
    const r = await aplicarPagina(pagina({
      formas: [
        { id: '33333333-3333-4333-8333-333333333333', nombre: 'Nequi tienda', tipo: 'transferencia', referencia: '300', activo: true, orden: 5, catalogo_at: new Date().toISOString() },
        { id: '44444444-4444-4444-8444-444444444444', nombre: 'Efectivo', tipo: 'efectivo', referencia: null, activo: true, orden: 0, catalogo_at: new Date().toISOString() },
      ],
      clientes: [{ id: '55555555-5555-4555-8555-555555555555', nombre: 'Doña Rosa', telefono: '311', notas: null, catalogo_at: new Date().toISOString() }],
      cursor: { catalogo: 77, stock: 41, borrados: 3, at: '2026-11-20T10:01:00Z' },
    }));
    expect(r.formasEnConflicto).toEqual(['Efectivo']); // la caja ya tiene 'pm-efectivo'
    expect((await listarFormasDeCobro(true)).map((f) => f.nombre)).toContain('Nequi tienda');
    expect((await listarClientes()).map((c) => c.nombre)).toContain('Doña Rosa');
    const [pm] = await getDb().select().from(paymentMethods).where(eq(paymentMethods.nombre, 'Nequi tienda'));
    expect(pm.synced).toBe(true);
    const [c] = await getDb().select().from(customers).where(eq(customers.nombre, 'Doña Rosa'));
    expect(c.synced).toBe(true);
    const [link] = await getDb().select().from(cloudLink);
    expect([link.bajadaCatalogo, link.bajadaStock, link.bajadaBorrados, link.bajadaAt]).toEqual([77, 41, 3, '2026-11-20T10:01:00Z']);
  });

  test('lo que sube lleva su marca de catálogo', async () => {
    await editarProducto(WEB_NUEVO, { nombre: 'Galletas x6', codigoBarras: '880001', costo: 1000, precio: 2000, stock: 0, stockMin: 1 });
    const { lote } = await recolectarPendientes();
    const g = lote.products.find((x) => x.id === WEB_NUEVO);
    expect(g?.catalogoAt).toBeInstanceOf(Date);
    expect(JSON.parse(JSON.stringify(g)).catalogoAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  test('la foto del producto baja como URL: la web vieja no la toca, null la borra', async () => {
    const url = 'https://krvdgasbhvchdnjccyer.supabase.co/storage/v1/object/public/product-images/a.jpg';
    const foto = async () =>
      (await getDb().select().from(productoFoto).where(eq(productoFoto.productId, WEB_NUEVO)))[0];
    await aplicarPagina(pagina({ productos: [productoWeb(WEB_NUEVO, { nombre: 'Galletas', codigo: '880001', imagen: url })] }));
    expect((await foto()).imagenUrl).toBe(url);
    // Ya descargada (la baja otro proceso): una web vieja que no manda `imagen` no la pierde.
    await getDb().update(productoFoto).set({ imagenData: 'data:image/jpeg;base64,AAA', imagenDe: url })
      .where(eq(productoFoto.productId, WEB_NUEVO));
    await aplicarPagina(pagina({ productos: [productoWeb(WEB_NUEVO, { nombre: 'Galletas', codigo: '880001', catalogo_at: new Date(Date.now() + 60_000).toISOString() })] }));
    expect((await foto()).imagenData).toBe('data:image/jpeg;base64,AAA');
    // La web le quitó la foto: se borra también la copia.
    await aplicarPagina(pagina({ productos: [productoWeb(WEB_NUEVO, { nombre: 'Galletas', codigo: '880001', imagen: null, catalogo_at: new Date(Date.now() + 120_000).toISOString() })] }));
    const f = await foto();
    expect(f.imagenUrl).toBeNull();
    expect(f.imagenData).toBeNull();
  });
});
