// PRP-030 · Fase 1: platos sin inventario. Corre contra una base SQLite REAL en
// memoria con las migraciones de verdad (igual que src/db/integracion.test.ts).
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
import { business, products, stockMovements } from '@/db/schema';
import { crearProducto, editarProducto, listarProductos } from '@/features/inventario/services/products-repo';
import { registrarVenta } from './services/sales-repo';
import { registrarDevolucion } from '@/features/devoluciones/services/returns-repo';
import { registrarMerma } from '@/features/mermas/services/wastage-repo';
import { aplicarPagina, type PaginaBajada, type ProductoWeb } from '@/features/sync/services/bajada-aplicador';
import { guardarTipoNegocio, obtenerNegocio } from '@/features/negocio/services/business-repo';
import { leerTipoNegocio } from '@/features/sync/services/sync-bajada';

let platoId = '';
let gaseosaId = '';

async function producto(id: string) {
  const [p] = await getDb().select().from(products).where(eq(products.id, id));
  return p;
}

async function movimientosDe(id: string) {
  return getDb().select().from(stockMovements).where(eq(stockMovements.productId, id));
}

function vender(productId: string, nombre: string, cantidad: number) {
  return registrarVenta({
    vendedorId: null, clienteId: null, metodoPago: 'efectivo',
    metodoPagoId: 'pm-efectivo', metodoTipo: 'efectivo', esCredito: false,
    items: [{ productId, nombre, cantidad, precioUnit: 18000 }],
  });
}

beforeAll(async () => {
  await crearProducto({ nombre: 'Bandeja paisa', costo: 9000, precio: 18000, stock: 0, stockMin: 0, manejaStock: false });
  await crearProducto({ nombre: 'Gaseosa 400 ml', costo: 1500, precio: 3000, stock: 10, stockMin: 2 });
  const todos = await listarProductos();
  platoId = todos.find((p) => p.nombre === 'Bandeja paisa')!.id;
  gaseosaId = todos.find((p) => p.nombre === 'Gaseosa 400 ml')!.id;
});

describe('platos sin inventario (maneja_stock = 0)', () => {
  test('vender un plato NO cambia su stock ni deja movimiento para la nube', async () => {
    const v = await vender(platoId, 'Bandeja paisa', 3);
    expect(v.total).toBe(54000);
    expect((await producto(platoId)).stock).toBe(0);
    expect(await movimientosDe(platoId)).toHaveLength(0);
  });

  test('vender un producto normal SÍ descuenta y deja su movimiento', async () => {
    await vender(gaseosaId, 'Gaseosa 400 ml', 4);
    expect((await producto(gaseosaId)).stock).toBe(6);
    const movs = await movimientosDe(gaseosaId);
    expect(movs.map((m) => m.delta).sort()).toEqual([-4, 10]); // alta +10, venta −4
  });

  test('un plato nunca sale en bajo stock; uno normal sí', async () => {
    await vender(gaseosaId, 'Gaseosa 400 ml', 4); // queda en 2 = mínimo
    const lista = await listarProductos();
    expect(lista.find((p) => p.id === platoId)?.bajoStock).toBe(false);
    expect(lista.find((p) => p.id === gaseosaId)?.bajoStock).toBe(true);
  });

  test('devolver o dar de baja un plato no repone ni resta stock', async () => {
    const v = await vender(platoId, 'Bandeja paisa', 2);
    await registrarDevolucion(v.id, [{ productId: platoId, cantidad: 1 }], 'frío', null);
    await registrarMerma({ productId: platoId, cantidad: 1, motivo: 'se quemó' }, null);
    expect((await producto(platoId)).stock).toBe(0);
    expect(await movimientosDe(platoId)).toHaveLength(0);
  });

  test('apagar el inventario al editar deja el stock quieto (sin ajuste que suba)', async () => {
    const antes = (await movimientosDe(gaseosaId)).length;
    await editarProducto(gaseosaId, {
      nombre: 'Gaseosa 400 ml', costo: 1500, precio: 3000, stock: 99, stockMin: 2, manejaStock: false,
    });
    const p = await producto(gaseosaId);
    expect(p.manejaStock).toBe(false);
    expect(p.stock).toBe(2);
    expect(p.synced).toBe(false); // cambió el catálogo: sube a la web
    expect(await movimientosDe(gaseosaId)).toHaveLength(antes);
  });
});

describe('bajada de la web', () => {
  const base: Omit<ProductoWeb, 'id' | 'nombre'> = {
    codigo: null, costo: 0, precio: 15000, minimo: 0, categoria_id: null, proveedor_id: null,
    activo: true, variantes: false, catalogo_at: '2030-01-01T00:00:00Z', stock_base: 0,
  };
  const pagina = (productos: ProductoWeb[]): PaginaBajada => ({
    productos, categorias: [], proveedores: [], clientes: [], formas: [], movimientos: [], borrados: [],
    cursor: { catalogo: 0, stock: 0, borrados: 0, at: null }, hay_mas: false,
  });

  test('guarda maneja_stock si viene; si no viene, nuevo = 1 y existente conserva el suyo', async () => {
    await aplicarPagina(pagina([
      { ...base, id: 'web-ajiaco', nombre: 'Ajiaco', maneja_stock: false },
      { ...base, id: 'web-agua', nombre: 'Agua' },
      { ...base, id: platoId, nombre: 'Bandeja paisa' },
    ]));
    expect((await producto('web-ajiaco')).manejaStock).toBe(false);
    expect((await producto('web-agua')).manejaStock).toBe(true);
    expect((await producto(platoId)).manejaStock).toBe(false);
  });

  test('tipo de negocio: crea la fila si no existe y la actualiza', async () => {
    expect(leerTipoNegocio('restaurant')).toBe('restaurant');
    expect(leerTipoNegocio('<script>')).toBeNull();
    expect(leerTipoNegocio(undefined)).toBeNull();
    expect((await obtenerNegocio()).tipoNegocio).toBe('store');
    await guardarTipoNegocio('restaurant');
    expect((await obtenerNegocio()).tipoNegocio).toBe('restaurant');
    await guardarTipoNegocio('store');
    expect(await getDb().select().from(business)).toHaveLength(1);
  });
});

describe('migración 0018 sobre una caja vieja', () => {
  test('no pierde datos: productos y negocio quedan como tienda que maneja stock', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { DatabaseSync } = (process as any).getBuiltinModule('node:sqlite');
    const raw = new DatabaseSync(':memory:');
    const dir = path.resolve(process.cwd(), 'src-tauri/migrations');
    const archivos = fs.readdirSync(dir).filter((n: string) => n.endsWith('.sql')).sort();
    const nueva = archivos.findIndex((n: string) => n.startsWith('0018'));
    expect(nueva).toBeGreaterThan(0);
    // Caja vieja: hasta la 0017, con datos.
    for (const f of archivos.slice(0, nueva)) raw.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
    raw.exec("INSERT INTO business (nombre, nit) VALUES ('Tienda Doña Marta', '900')");
    raw.exec(
      "INSERT INTO products (id, nombre, precio, stock, stock_min, created_at) VALUES " +
        "('p1', 'Arroz', 3000, 12, 2, 1), ('p2', 'Aceite', 9000, 0, 1, 1)"
    );
    // Llega la actualización.
    for (const f of archivos.slice(nueva)) raw.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
    expect(raw.prepare('SELECT id, nombre, stock, maneja_stock FROM products ORDER BY id').all()).toEqual([
      { id: 'p1', nombre: 'Arroz', stock: 12, maneja_stock: 1 },
      { id: 'p2', nombre: 'Aceite', stock: 0, maneja_stock: 1 },
    ]);
    expect(raw.prepare('SELECT nombre, nit, tipo_negocio FROM business').all()).toEqual([
      { nombre: 'Tienda Doña Marta', nit: '900', tipo_negocio: 'store' },
    ]);
  });
});
