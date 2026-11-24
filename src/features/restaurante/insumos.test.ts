// PRP-030 · Fase 6: insumos y "Salida a cocina". Corre contra una base SQLite
// REAL en memoria con las migraciones de verdad (igual que carta-opciones.test.ts).
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';

interface BaseSqlite {
  exec(sql: string): void;
  prepare(sql: string): { run(...p: unknown[]): unknown; all(...p: unknown[]): unknown[] };
}
type ModuloSqlite = { DatabaseSync: new (ruta: string) => BaseSqlite };
const sqliteNode = (): ModuloSqlite =>
  (process as unknown as { getBuiltinModule(m: string): ModuloSqlite }).getBuiltinModule('node:sqlite');

vi.mock('@/db', async () => {
  const { drizzle } = await import('drizzle-orm/sqlite-proxy');
  const schema = await import('@/db/schema');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const proc = process as unknown as { getBuiltinModule(m: string): ModuloSqlite };
  const raw = new (proc.getBuiltinModule('node:sqlite').DatabaseSync)(':memory:');
  raw.exec('PRAGMA foreign_keys = ON');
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

import { getDb, ejecutarTransaccion } from '@/db';
import { products, salidasCocina, stockMovements } from '@/db/schema';
import {
  buscarPorCodigoBarras, crearProducto, editarProducto, listarProductos, soloVendibles, type DatosProducto,
} from '@/features/inventario/services/products-repo';
import { crearVendedor, type Vendedor } from '@/features/auth/services/users-repo';
import { registrarVenta } from '@/features/ventas/services/sales-repo';
import { generarReporte } from '@/features/reportes/services/reports-repo';
import { recolectarMovimientos } from '@/features/sync/services/sync-movimientos';
import { recolectarPendientes } from '@/features/sync/services/sync-collector';
import { aplicarPagina, type PaginaBajada, type ProductoWeb } from '@/features/sync/services/bajada-aplicador';
import { aUnidadBase, costoPorBase } from '@/features/inventario/lib/unidades';
import { listarCarta } from './services/carta-repo';
import { crearMesa, listarMesas } from './services/mesas-repo';
import { agregarPlato } from './services/pedidos-repo';
import {
  REF_COCINA, anularSalida, registrarSalida, resumenCocinaHoy, salidasDeHoy, sqlLineaSalida,
} from './services/salidas-cocina-repo';

let admin: Vendedor;
let cocinera: Vendedor;
let almuerzo = '';
let arroz = '';
let aceite = '';
let pollo = '';

/** Un insumo como lo guarda el formulario: todo ya en unidad base. */
const insumo = (nombre: string, unidad: 'kg' | 'l', costoUnidad: number, minimo: number): DatosProducto => ({
  nombre, esInsumo: true, unidad, costo: costoPorBase(costoUnidad, unidad), precio: 0,
  stock: 0, stockMin: aUnidadBase(minimo, unidad),
});
const prod = async (id: string) => (await getDb().select().from(products).where(eq(products.id, id)))[0];
const movs = (id: string) => getDb().select().from(stockMovements).where(eq(stockMovements.productId, id));
const nSalidas = async () => (await getDb().select().from(salidasCocina)).length;

beforeAll(async () => {
  admin = await crearVendedor({ nombre: 'Doña Rosa', pin: '2580', rol: 'admin' });
  cocinera = await crearVendedor({ nombre: 'Marta', pin: '1357', rol: 'vendedor' });
  almuerzo = await crearProducto({ nombre: 'Almuerzo', costo: 7000, precio: 14000, stock: 0, stockMin: 0, manejaStock: false });
  arroz = await crearProducto({ ...insumo('Arroz', 'kg', 4000, 7), codigoBarras: '7701234' });
  aceite = await crearProducto({ ...insumo('Aceite', 'l', 10000, 1), stock: 3000 });
  pollo = await crearProducto({ ...insumo('Pollo', 'kg', 12000, 0), stock: 2000 });
  await crearMesa('Mesa 1');
  await crearMesa('Mesa 2');
});

describe('compra y salida a cocina', () => {
  test('comprar 10 kg a $4.000/kg y sacar 4 kg deja 6 kg', async () => {
    const a = await prod(arroz);
    const datos = { ...insumo('Arroz', 'kg', 4000, 7), codigoBarras: '7701234', stock: a.stock };
    await editarProducto(arroz, datos, aUnidadBase(10, 'kg'));
    expect((await prod(arroz)).stock).toBe(10000);
    expect((await prod(arroz)).costo).toBe(4);
    const compra = (await movs(arroz)).find((m) => m.referencia === 'compra');
    expect(compra).toMatchObject({ delta: 10000, motivo: 'entrada' });

    expect(await registrarSalida([{ productId: arroz, cantidad: 4 }], cocinera.id)).toBe(1);
    expect((await prod(arroz)).stock).toBe(6000);
    const [s] = await salidasDeHoy();
    expect(s).toMatchObject({ productoNombre: 'Arroz', cantidad: 4000, costo: 16000, usuarioNombre: 'Marta', anulada: false });
    const salida = (await movs(arroz)).find((m) => m.referencia === `${REF_COCINA}${s.id}`);
    expect(salida).toMatchObject({ delta: -4000, motivo: 'ajuste' });
  });

  test('una salida mayor al stock no registra NADA (ni las otras líneas) y no deja negativo', async () => {
    const antes = { arroz: (await prod(arroz)).stock, aceite: (await prod(aceite)).stock, n: await nSalidas() };
    // El aceite (0,5 l) sí alcanza; el arroz (7 kg de 6) no: se bloquea todo.
    await expect(
      registrarSalida([{ productId: aceite, cantidad: 0.5 }, { productId: arroz, cantidad: 7 }], cocinera.id)
    ).rejects.toThrow('No alcanza: Arroz (hay 6 kg, anotaste 7 kg)');
    expect((await prod(arroz)).stock).toBe(antes.arroz);
    expect((await prod(aceite)).stock).toBe(antes.aceite);
    expect(await nSalidas()).toBe(antes.n);
  });

  test('el mismo insumo dos veces se suma antes de revisar el stock', async () => {
    await expect(
      registrarSalida([{ productId: arroz, cantidad: 4 }, { productId: arroz, cantidad: 3 }], cocinera.id)
    ).rejects.toThrow('anotaste 7 kg');
    expect((await prod(arroz)).stock).toBe(6000);
  });

  test('la guardia va DENTRO del UPDATE: si el stock cambió después de revisar, la transacción entera se cae', async () => {
    const antes = { stock: (await prod(pollo)).stock, movs: (await movs(pollo)).length, n: await nSalidas() };
    // Como si otra salida se hubiera llevado el pollo entre la revisión y la escritura.
    const qs = sqlLineaSalida({ id: 'carrera-1', productId: pollo, cantidad: antes.stock + 1 }, 1, null);
    await expect(ejecutarTransaccion(qs)).rejects.toThrow('salidas_cocina.cantidad');
    expect((await prod(pollo)).stock).toBe(antes.stock);
    expect((await movs(pollo)).length).toBe(antes.movs);
    expect(await nSalidas()).toBe(antes.n);
  });

  test('cantidades raras se rechazan con un mensaje claro', async () => {
    await expect(registrarSalida([], cocinera.id)).rejects.toThrow('al menos un insumo');
    await expect(registrarSalida([{ productId: arroz, cantidad: 0.0001 }], null)).rejects.toThrow('muy pequeña');
    await expect(registrarSalida([{ productId: arroz, cantidad: -1 }], null)).rejects.toThrow('negativa');
    await expect(registrarSalida([{ productId: almuerzo, cantidad: 1 }], null)).rejects.toThrow('no es un insumo');
  });
});

describe('el insumo no se vende', () => {
  test('no sale en el catálogo de venta (ni voz ni búsqueda), ni en la carta, ni en una mesa', async () => {
    const nombres = (ps: { nombre: string }[]) => ps.map((p) => p.nombre);
    const todos = await listarProductos();
    expect(nombres(todos)).toContain('Arroz'); // el inventario sí lo ve
    expect(nombres(soloVendibles(todos))).toEqual(['Almuerzo']);
    expect(nombres(await listarCarta())).toEqual(['Almuerzo']);
    expect((await buscarPorCodigoBarras('7701234'))?.esInsumo).toBe(true); // la venta lo rechaza por esto
    const mesa = (await listarMesas())[1].id;
    await expect(
      agregarPlato({ mesaId: mesa, meseroId: cocinera.id, productId: arroz, cantidad: 1, precioUnit: 0, detalle: null })
    ).rejects.toThrow('ya no está en la carta');
  });

  test('alerta de mínimo y valor del inventario con el costo por gramo', async () => {
    // Arroz: 6 kg con mínimo 7 kg → alerta. Pollo: mínimo 0 con 2 kg → no.
    const ps = await listarProductos();
    expect(ps.find((p) => p.id === arroz)?.bajoStock).toBe(true);
    expect(ps.find((p) => p.id === pollo)?.bajoStock).toBe(false);
    const inv = (await generarReporte('hoy')).inventario;
    // arroz 6000 g × $4 + aceite 3000 ml × $10 + pollo 2000 g × $12
    expect(inv.valorCosto).toBe(24000 + 30000 + 24000);
    expect(inv.bajoStock).toBe(1);
  });
});

describe('costo de cocina del día y anulación', () => {
  test('costo de hoy = cantidad × costo del momento; ventas − costo = lo que queda', async () => {
    await registrarSalida([{ productId: aceite, cantidad: 0.5 }], cocinera.id); // 500 ml × $10 = 5.000
    // Subir el costo después NO cambia lo que ya salió hoy.
    await getDb().update(products).set({ costo: 50 }).where(eq(products.id, aceite));
    await registrarVenta({
      vendedorId: null, clienteId: null, metodoPago: 'efectivo', metodoPagoId: null, metodoTipo: 'efectivo',
      items: [{ productId: almuerzo, nombre: 'Almuerzo', cantidad: 2, precioUnit: 14000 }],
    });
    expect(await resumenCocinaHoy()).toEqual({ costoCocina: 16000 + 5000, ventas: 28000, quedan: 7000 });
  });

  test('anular devuelve el stock UNA vez (doble clic), sube el movimiento de vuelta y saca la salida del costo', async () => {
    const s = (await salidasDeHoy()).find((x) => x.productoNombre === 'Arroz')!;
    await expect(anularSalida(s.id, cocinera)).rejects.toThrow('Solo el administrador');
    expect((await prod(arroz)).stock).toBe(6000);
    await Promise.all([anularSalida(s.id, admin).catch(() => {}), anularSalida(s.id, admin).catch(() => {})]);
    expect((await prod(arroz)).stock).toBe(10000);
    const vuelta = (await movs(arroz)).filter((m) => m.referencia === `${REF_COCINA}${s.id}` && m.delta > 0);
    expect(vuelta).toHaveLength(1);
    expect((await salidasDeHoy()).find((x) => x.id === s.id)?.anulada).toBe(true);
    expect((await resumenCocinaHoy()).costoCocina).toBe(5000);
    await expect(anularSalida(s.id, admin)).rejects.toThrow('ya estaba anulada');
  });

  test('una salida de ayer no se anula', async () => {
    const ayer = Math.floor(Date.now() / 1000) - 2 * 86400;
    await ejecutarTransaccion(sqlLineaSalida({ id: 'ayer-1', productId: pollo, cantidad: 100 }, ayer, null));
    await expect(anularSalida('ayer-1', admin)).rejects.toThrow('Solo se pueden anular salidas de hoy');
    expect((await salidasDeHoy()).some((x) => x.id === 'ayer-1')).toBe(false);
    expect((await resumenCocinaHoy()).costoCocina).toBe(5000);
  });
});

describe('sincronización con la web (sin cambiar la web)', () => {
  // Lo que acepta hoy aplicar_movimientos_caja (negocia-web migrations/036):
  // motivo en esta lista, delta entero ≠ 0 y |delta| ≤ 1.000.000; referencia ≤ 100.
  const MOTIVOS_WEB = ['venta', 'devolucion', 'merma', 'entrada', 'ajuste', 'arranque'];

  test('los movimientos de compra, salida y anulación son los que la web acepta', async () => {
    const subida = await recolectarMovimientos();
    const deInsumos = subida.filter((m) => [arroz, aceite, pollo].includes(m.productId));
    expect(deInsumos.length).toBeGreaterThanOrEqual(6);
    for (const m of deInsumos) {
      expect(MOTIVOS_WEB).toContain(m.motivo);
      expect(Number.isInteger(m.delta) && m.delta !== 0 && Math.abs(m.delta) <= 1_000_000).toBe(true);
      expect((m.referencia ?? '').length).toBeLessThanOrEqual(100);
    }
  });

  test('el insumo sube como producto normal con stock y mínimo enteros (y lleva es_insumo/unidad para la fase 7)', async () => {
    const { lote } = await recolectarPendientes();
    const a = lote.products.find((p) => p.id === arroz);
    expect(a).toMatchObject({ precio: 0, esInsumo: true, unidad: 'kg', manejaStock: true });
    expect(Number.isInteger(a?.stockMin)).toBe(true);
  });

  test('el tope de la web (1.000 kg) se respeta al guardar', async () => {
    await expect(crearProducto({ ...insumo('Harina', 'kg', 3000, 0), stock: 1_000_001 })).rejects.toThrow('1.000 kg');
  });

  test('la bajada de la web no le apaga el inventario a un insumo', async () => {
    const pagina: PaginaBajada = {
      productos: [{
        id: pollo, nombre: 'Pollo', codigo: null, costo: 12, precio: 0, minimo: 0, categoria_id: null, proveedor_id: null,
        activo: true, variantes: false, catalogo_at: '2099-01-01T00:00:00Z', stock_base: 0, maneja_stock: false,
      }],
      categorias: [], proveedores: [], clientes: [], formas: [], movimientos: [], borrados: [],
      cursor: { catalogo: 0, stock: 0, borrados: 0, at: null }, hay_mas: false,
    };
    await aplicarPagina(pagina);
    expect((await prod(pollo)).manejaStock).toBe(true);
    expect((await prod(pollo)).esInsumo).toBe(true);
  });
});

// PRP-030 · Fase 7: la web ya conoce los insumos y los manda en la bajada.
describe('la bajada trae es_insumo y unidad (fase 7)', () => {
  let marca = Date.parse('2099-02-01T00:00:00Z');
  /** Una página con UN producto; cada llamada lleva una marca más nueva (gana la web). */
  const pagina = (p: Partial<ProductoWeb> & { id: string; nombre: string }): PaginaBajada => ({
    productos: [{
      codigo: null, costo: 4, precio: 0, minimo: 1000, categoria_id: null, proveedor_id: null,
      activo: true, variantes: false, stock_base: 0, ...p, catalogo_at: new Date((marca += 60_000)).toISOString(),
    }],
    categorias: [], proveedores: [], clientes: [], formas: [], movimientos: [], borrados: [],
    cursor: { catalogo: 0, stock: 0, borrados: 0, at: null }, hay_mas: false,
  });

  test('un insumo que sube y baja de vuelta queda IGUAL (unidad, stock, mínimo, costo)', async () => {
    const id = await crearProducto({ ...insumo('Frijol', 'kg', 6000, 2), stock: 2500 });
    const antes = await prod(id);
    await aplicarPagina(pagina({
      id, nombre: 'Frijol', costo: antes.costo, minimo: antes.stockMin, stock_base: 999,
      maneja_stock: true, es_insumo: true, unidad: 'kg',
    }));
    const despues = await prod(id);
    expect(despues).toMatchObject({ esInsumo: true, unidad: 'kg', manejaStock: true, stock: 2500, stockMin: 2000, costo: 6 });
    expect(soloVendibles(await listarProductos()).some((p) => p.id === id)).toBe(false);
  });

  test('un insumo nuevo creado en la web llega como insumo, con su stock base y fuera de la venta', async () => {
    const id = '0f7a0000-0000-4000-8000-000000000001';
    await aplicarPagina(pagina({ id, nombre: 'Leche', stock_base: 4000, minimo: 1000, es_insumo: true, unidad: 'l', maneja_stock: false }));
    expect(await prod(id)).toMatchObject({ esInsumo: true, unidad: 'l', manejaStock: true, stock: 4000 });
    expect(soloVendibles(await listarProductos()).some((p) => p.id === id)).toBe(false);
  });

  test('si el dueño lo desmarca en la web, la caja lo vuelve producto normal', async () => {
    const id = await crearProducto(insumo('Panela', 'kg', 3000, 1));
    await aplicarPagina(pagina({ id, nombre: 'Panela', es_insumo: false, unidad: 'und', maneja_stock: false, precio: 2000 }));
    expect(await prod(id)).toMatchObject({ esInsumo: false, unidad: 'und', manejaStock: false });
  });

  test('web que manda solo la unidad: cambia la unidad y conserva el "es insumo" de la caja', async () => {
    const id = await crearProducto(insumo('Azúcar', 'kg', 3500, 1));
    await aplicarPagina(pagina({ id, nombre: 'Azúcar', unidad: 'g' }));
    expect(await prod(id)).toMatchObject({ esInsumo: true, unidad: 'g', manejaStock: true });
  });

  test('una unidad que la caja no conoce no se aplica (y no tumba la página)', async () => {
    const id = await crearProducto(insumo('Sal', 'kg', 2000, 1));
    await aplicarPagina(pagina({ id, nombre: 'Sal', es_insumo: true, unidad: 'lb' }));
    expect(await prod(id)).toMatchObject({ esInsumo: true, unidad: 'kg' });
  });

  test('un cambio más viejo de la web no pisa la caja (gana el último cambio)', async () => {
    const id = await crearProducto(insumo('Lenteja', 'kg', 5000, 1));
    const p = pagina({ id, nombre: 'Lenteja', es_insumo: false, unidad: 'und' });
    p.productos[0].catalogo_at = '2000-01-01T00:00:00Z';
    await aplicarPagina(p);
    expect(await prod(id)).toMatchObject({ esInsumo: true, unidad: 'kg' });
  });
});

describe('las tiendas no cambian', () => {
  test('un producto normal nace sin insumo, en und, exige precio y stock entero', async () => {
    const id = await crearProducto({ nombre: 'Gaseosa', costo: 1500, precio: 3000, stock: 10, stockMin: 2 });
    expect(await prod(id)).toMatchObject({ esInsumo: false, unidad: 'und', manejaStock: true, stock: 10, precio: 3000 });
    await expect(crearProducto({ nombre: 'Sin precio', costo: 0, precio: 0, stock: 0, stockMin: 0 })).rejects.toThrow('El precio');
    await expect(crearProducto({ nombre: 'Medio', costo: 0, precio: 1, stock: 1.5, stockMin: 0 })).rejects.toThrow('enteras');
    // Aunque mande una unidad, un producto que no es insumo queda en 'und'.
    await editarProducto(id, { nombre: 'Gaseosa', costo: 1500, precio: 3000, stock: 10, stockMin: 2, unidad: 'kg' });
    expect((await prod(id)).unidad).toBe('und');
    expect(soloVendibles(await listarProductos()).map((p) => p.nombre)).toContain('Gaseosa');
  });
});

describe('migración 0023 sobre una caja en 0022', () => {
  test('no pierde datos: todo queda como producto normal en und, y la tabla de salidas nace vacía', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const raw = new (sqliteNode().DatabaseSync)(':memory:');
    const dir = path.resolve(process.cwd(), 'src-tauri/migrations');
    const archivos = fs.readdirSync(dir).filter((n: string) => n.endsWith('.sql')).sort();
    const nueva = archivos.findIndex((n: string) => n.startsWith('0023'));
    expect(nueva).toBeGreaterThan(0);
    for (const f of archivos.slice(0, nueva)) raw.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
    raw.exec(
      "INSERT INTO products (id, nombre, precio, stock, stock_min, created_at, maneja_stock) VALUES " +
        "('p1', 'Gaseosa', 3000, 12, 2, 1, 1), ('p2', 'Almuerzo', 14000, 0, 0, 1, 0)"
    );
    raw.exec("INSERT INTO mesas (id, nombre) VALUES ('m1', 'Mesa 1')");
    for (const f of archivos.slice(nueva)) raw.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
    expect(raw.prepare('SELECT id, stock, maneja_stock, es_insumo, unidad FROM products ORDER BY id').all()).toEqual([
      { id: 'p1', stock: 12, maneja_stock: 1, es_insumo: 0, unidad: 'und' },
      { id: 'p2', stock: 0, maneja_stock: 0, es_insumo: 0, unidad: 'und' },
    ]);
    expect(raw.prepare('SELECT count(*) AS n FROM mesas').all()).toEqual([{ n: 1 }]);
    expect(raw.prepare('SELECT count(*) AS n FROM salidas_cocina').all()).toEqual([{ n: 0 }]);
    expect(() => raw.exec("UPDATE products SET unidad = 'libras' WHERE id = 'p1'")).toThrow('CHECK');
  });
});
