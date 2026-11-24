// PRP-030 · Fase 2: carta del día y platos con opciones. Corre contra una base
// SQLite REAL en memoria con las migraciones de verdad (igual que maneja-stock.test.ts).
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';

interface BaseSqlite {
  exec(sql: string): void;
  prepare(sql: string): { run(...p: unknown[]): unknown; all(...p: unknown[]): unknown[] };
}
type ModuloSqlite = { DatabaseSync: new (ruta: string) => BaseSqlite };
const abrirSqlite = (): BaseSqlite => {
  const proc = process as unknown as { getBuiltinModule(m: string): ModuloSqlite };
  return new (proc.getBuiltinModule('node:sqlite').DatabaseSync)(':memory:');
};

vi.mock('@/db', async () => {
  const { drizzle } = await import('drizzle-orm/sqlite-proxy');
  const schema = await import('@/db/schema');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const proc = process as unknown as { getBuiltinModule(m: string): ModuloSqlite };
  const raw = new (proc.getBuiltinModule('node:sqlite').DatabaseSync)(':memory:');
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
import { credits, customers, products, saleItems } from '@/db/schema';
import { crearProducto, listarProductos } from '@/features/inventario/services/products-repo';
import { registrarVenta, detalleVenta, type ItemCarrito } from '@/features/ventas/services/sales-repo';
import { agregarAlCarrito } from '@/features/ventas/lib/carrito';
import { lineasDevolvibles, registrarDevolucion } from '@/features/devoluciones/services/returns-repo';
import { aplicarPagina, type PaginaBajada, type ProductoWeb } from '@/features/sync/services/bajada-aplicador';
import { recolectarPendientes } from '@/features/sync/services/sync-collector';
import { gruposDe, guardarOpciones } from './services/opciones-repo';
import { guardarTextoDelDia, listarCarta, marcarOpcionHoy, marcarPlatoHoy, todoDisponible } from './services/carta-repo';
import { armarLinea, errorDeSeleccion, tocarOpcion, validarGrupos, type GrupoOpciones } from './lib/opciones';

const op = (id: string, nombre: string, precioExtra = 0) => ({ id, nombre, precioExtra, disponibleHoy: true });
const ALMUERZO: GrupoOpciones[] = [
  { id: 'g-sopa', nombre: 'Sopa', obligatorio: true, maxEscoger: 1, opciones: [op('o-ajiaco', 'Ajiaco'), op('o-sin', 'Sin sopa')] },
  { id: 'g-princ', nombre: 'Principio', obligatorio: true, maxEscoger: 1, opciones: [op('o-frijol', 'Fríjol'), op('o-lenteja', 'Lenteja')] },
  {
    id: 'g-prot', nombre: 'Proteína', obligatorio: true, maxEscoger: 1,
    opciones: [op('o-pollo', 'Pollo'), op('o-res', 'Res', 2000), op('o-cerdo', 'Cerdo', 2000)],
  },
  { id: 'g-beb', nombre: 'Bebida', obligatorio: false, maxEscoger: 1, opciones: [op('o-mora', 'Mora'), op('o-limonada', 'Limonada')] },
];
const conRes = { 'g-sopa': ['o-ajiaco'], 'g-princ': ['o-frijol'], 'g-prot': ['o-res'] };
const conPollo = { 'g-sopa': ['o-sin'], 'g-princ': ['o-lenteja'], 'g-prot': ['o-pollo'], 'g-beb': ['o-mora'] };

let almuerzoId = '';
let gaseosaId = '';

async function producto(id: string) {
  const [p] = await getDb().select().from(products).where(eq(products.id, id));
  return p;
}
const lineaCarrito = (precioUnit: number, detalle: string | null, cantidad = 1): ItemCarrito => ({
  productId: almuerzoId, nombre: 'Almuerzo del día', cantidad, precioUnit, precioLista: precioUnit, precioDicho: false,
  ...(detalle && { detalle }),
});
function vender(items: ItemCarrito[], clienteId: string | null = null) {
  return registrarVenta({
    vendedorId: null, clienteId, metodoPago: clienteId ? 'credito' : 'efectivo',
    metodoPagoId: null, metodoTipo: clienteId ? 'fiado' : 'efectivo', esCredito: clienteId !== null, items,
  });
}

beforeAll(async () => {
  almuerzoId = await crearProducto({ nombre: 'Almuerzo del día', costo: 7000, precio: 14000, stock: 0, stockMin: 0, manejaStock: false });
  gaseosaId = await crearProducto({ nombre: 'Gaseosa', costo: 1500, precio: 3000, stock: 10, stockMin: 1 });
  await guardarOpciones(almuerzoId, ALMUERZO);
});

describe('selección de opciones', () => {
  test('los grupos obligatorios que faltan bloquean', () => {
    expect(errorDeSeleccion(ALMUERZO, { 'g-sopa': ['o-ajiaco'] })).toBe('Falta escoger "Principio".');
    expect(() => armarLinea({ precio: 14000 }, ALMUERZO, {})).toThrow('Falta escoger "Sopa".');
    // La bebida es opcional: sin ella pasa.
    expect(errorDeSeleccion(ALMUERZO, conRes)).toBeNull();
  });

  test('max_escoger se respeta (y con tope 1 tocar otra la reemplaza)', () => {
    expect(errorDeSeleccion(ALMUERZO, { ...conRes, 'g-prot': ['o-res', 'o-pollo'] })).toBe('En "Proteína" se escogen máximo 1.');
    const prot = ALMUERZO[2];
    expect(tocarOpcion({ 'g-prot': ['o-res'] }, prot, 'o-pollo')).toEqual({ 'g-prot': ['o-pollo'] });
    const dos = { ...prot, maxEscoger: 2 };
    const sel = tocarOpcion(tocarOpcion({}, dos, 'o-res'), dos, 'o-pollo');
    expect(tocarOpcion(sel, dos, 'o-cerdo')).toEqual(sel); // lleno: no entra la tercera
  });

  test('precio con extra y detalle en el orden del plato', () => {
    expect(armarLinea({ precio: 14000, textoDelDia: 'Sopa de hoy: ajiaco' }, ALMUERZO, conRes)).toEqual({
      precioUnit: 16000,
      detalle: 'Sopa de hoy: ajiaco · Ajiaco · Fríjol · Res (+$ 2.000)',
    });
  });

  test('el dueño no puede guardar grupos mal armados', () => {
    expect(() => validarGrupos([{ ...ALMUERZO[0], maxEscoger: 3 }])).toThrow('solo hay 2 opciones');
    expect(() => validarGrupos([{ ...ALMUERZO[0], nombre: '  ' }])).toThrow('necesita un nombre');
    expect(() => validarGrupos([{ ...ALMUERZO[0], opciones: [] }])).toThrow('no tiene opciones');
    expect(() => validarGrupos([{ ...ALMUERZO[2], opciones: [op('x', 'Res', -1)] }])).toThrow('negativo');
  });
});

describe('carta de hoy', () => {
  test('las opciones se guardan en orden y se leen igual', async () => {
    const g = await gruposDe(almuerzoId);
    expect(g.map((x) => x.nombre)).toEqual(['Sopa', 'Principio', 'Proteína', 'Bebida']);
    expect(g[2].opciones.map((o) => [o.nombre, o.precioExtra])).toEqual([['Pollo', 0], ['Res', 2000], ['Cerdo', 2000]]);
  });

  test('opción apagada hoy no se puede escoger; reeditar el plato no la prende', async () => {
    await marcarOpcionHoy('o-cerdo', false);
    const g = await gruposDe(almuerzoId);
    expect(() => armarLinea({ precio: 14000 }, g, { ...conRes, 'g-prot': ['o-cerdo'] })).toThrow('Hoy no hay "Cerdo".');
    await guardarOpciones(almuerzoId, g); // el dueño guarda el plato otra vez
    expect((await gruposDe(almuerzoId))[2].opciones.find((o) => o.id === 'o-cerdo')?.disponibleHoy).toBe(false);
  });

  test('plato apagado, texto del día y "Todo disponible"', async () => {
    await marcarPlatoHoy(almuerzoId, false);
    expect(await guardarTextoDelDia(almuerzoId, '  Sopa de hoy:   ajiaco ')).toBe('Sopa de hoy: ajiaco');
    expect((await listarProductos()).find((p) => p.id === almuerzoId)).toMatchObject({
      disponibleHoy: false, textoDelDia: 'Sopa de hoy: ajiaco',
    });
    const antes = await producto(almuerzoId);
    expect(antes.synced).toBe(false); // nació sin subir; la carta no lo cambia
    await todoDisponible();
    const carta = await listarCarta();
    const plato = carta.find((p) => p.id === almuerzoId)!;
    expect(plato.disponibleHoy).toBe(true);
    expect(plato.grupos.flatMap((g) => g.opciones).every((o) => o.disponibleHoy)).toBe(true);
    expect(plato.textoDelDia).toBe('Sopa de hoy: ajiaco'); // el texto se queda
    expect((await producto(almuerzoId)).catalogoAt).toEqual(antes.catalogoAt); // no es cambio de catálogo
  });
});

describe('vender platos con opciones', () => {
  test('el carrito: opciones distintas = líneas distintas; mismas = suma cantidad', () => {
    const res = armarLinea({ precio: 14000 }, ALMUERZO, conRes);
    const pollo = armarLinea({ precio: 14000 }, ALMUERZO, conPollo);
    let carrito = agregarAlCarrito([], lineaCarrito(res.precioUnit, res.detalle));
    carrito = agregarAlCarrito(carrito, lineaCarrito(pollo.precioUnit, pollo.detalle));
    carrito = agregarAlCarrito(carrito, lineaCarrito(res.precioUnit, res.detalle, 2));
    expect(carrito.map((it) => [it.precioUnit, it.cantidad])).toEqual([[16000, 3], [14000, 1]]);
  });

  test('modo tienda sin cambios: sin detalle la línea es por producto y suma igual que antes', () => {
    const base: ItemCarrito = { productId: gaseosaId, nombre: 'Gaseosa', cantidad: 1, precioUnit: 3000, precioLista: 3000, precioDicho: false };
    const carrito = agregarAlCarrito(agregarAlCarrito([], base), { ...base, cantidad: 2, precioUnit: 2500, precioDicho: true });
    expect(carrito).toEqual([{ ...base, cantidad: 3, precioUnit: 2500, precioDicho: true }]);
    expect(carrito[0]).not.toHaveProperty('detalle');
  });

  test('precio con extra en el total y en sale_items; dos líneas del mismo plato', async () => {
    const res = armarLinea({ precio: 14000 }, ALMUERZO, conRes);
    const pollo = armarLinea({ precio: 14000 }, ALMUERZO, conPollo);
    const v = await vender([lineaCarrito(res.precioUnit, res.detalle, 2), lineaCarrito(pollo.precioUnit, pollo.detalle)]);
    expect(v.total).toBe(46000);
    const filas = await getDb().select().from(saleItems).where(eq(saleItems.saleId, v.id));
    expect(filas.map((f) => [f.precioUnit, f.subtotal, f.detalle]).sort()).toEqual([
      [14000, 14000, 'Sin sopa · Lenteja · Pollo · Mora'],
      [16000, 32000, 'Ajiaco · Fríjol · Res (+$ 2.000)'],
    ]);
    expect((await detalleVenta(v.id)).map((l) => l.detalle).sort()).toEqual([
      'Ajiaco · Fríjol · Res (+$ 2.000)', 'Sin sopa · Lenteja · Pollo · Mora',
    ]);
  });

  test('venta de tienda guarda detalle null', async () => {
    const v = await registrarVenta({
      vendedorId: null, clienteId: null, metodoPago: 'efectivo',
      items: [{ productId: gaseosaId, nombre: 'Gaseosa', cantidad: 1, precioUnit: 3000 }],
    });
    const [fila] = await getDb().select().from(saleItems).where(eq(saleItems.saleId, v.id));
    expect(fila.detalle).toBeNull();
    expect((await producto(gaseosaId)).stock).toBe(9);
  });
});

describe('devolución por línea con dos líneas del mismo plato', () => {
  test('cada línea tiene su tope y el fiado baja por el precio de ESA línea', async () => {
    await getDb().insert(customers).values({ id: 'cli-1', nombre: 'Doña Marta' });
    const res = armarLinea({ precio: 14000 }, ALMUERZO, conRes);
    const pollo = armarLinea({ precio: 14000 }, ALMUERZO, conPollo);
    // La línea que se devuelve va de SEGUNDA: repartir "por producto" caería en la primera.
    const v = await vender([lineaCarrito(pollo.precioUnit, pollo.detalle), lineaCarrito(res.precioUnit, res.detalle)], 'cli-1');
    const lineas = await lineasDevolvibles(v.id);
    expect(lineas).toHaveLength(2);
    const lRes = lineas.find((l) => l.precioUnit === 16000)!;
    const lPollo = lineas.find((l) => l.precioUnit === 14000)!;

    await registrarDevolucion(v.id, [{ saleItemId: lRes.saleItemId, productId: almuerzoId, cantidad: 1 }], 'frío');
    const [credito] = await getDb().select().from(credits).where(eq(credits.saleId, v.id));
    expect(credito.montoTotal).toBe(30000 - 16000);
    const despues = await lineasDevolvibles(v.id);
    expect(despues.find((l) => l.saleItemId === lRes.saleItemId)?.devolvible).toBe(0);
    expect(despues.find((l) => l.saleItemId === lPollo.saleItemId)?.devolvible).toBe(1);

    // La de res ya se devolvió; la de pollo sí se puede.
    await expect(
      registrarDevolucion(v.id, [{ saleItemId: lRes.saleItemId, productId: almuerzoId, cantidad: 1 }], null)
    ).rejects.toThrow('No puedes devolver más de lo vendido');
    await registrarDevolucion(v.id, [{ saleItemId: lPollo.saleItemId, productId: almuerzoId, cantidad: 1 }], null);
    expect((await lineasDevolvibles(v.id)).every((l) => l.devolvible === 0)).toBe(true);
  });
});

describe('sincronización', () => {
  const pagina = (productos: ProductoWeb[]): PaginaBajada => ({
    productos, categorias: [], proveedores: [], clientes: [], formas: [], movimientos: [], borrados: [],
    cursor: { catalogo: 0, stock: 0, borrados: 0, at: null }, hay_mas: false,
  });

  test('la bajada desde la web no pisa disponible_hoy ni texto_del_dia', async () => {
    await marcarPlatoHoy(almuerzoId, false);
    await guardarTextoDelDia(almuerzoId, 'Sopa de hoy: sancocho');
    await aplicarPagina(pagina([{
      id: almuerzoId, nombre: 'Almuerzo ejecutivo', codigo: null, costo: 7000, precio: 15000, minimo: 0,
      categoria_id: null, proveedor_id: null, activo: true, variantes: false, catalogo_at: '2030-01-01T00:00:00Z',
      stock_base: 0, maneja_stock: false,
    }]));
    const p = await producto(almuerzoId);
    expect(p.nombre).toBe('Almuerzo ejecutivo'); // la web sí ganó en el catálogo
    expect(p.precio).toBe(15000);
    expect(p.disponibleHoy).toBe(false);
    expect(p.textoDelDia).toBe('Sopa de hoy: sancocho');
    expect(await gruposDe(almuerzoId)).toHaveLength(4); // las opciones siguen ahí
  });

  test('la subida no manda la carta del día; la línea sí lleva su detalle', async () => {
    const { lote } = await recolectarPendientes();
    expect(lote.products.length).toBeGreaterThan(0);
    for (const p of lote.products) {
      expect(p).not.toHaveProperty('disponibleHoy');
      expect(p).not.toHaveProperty('textoDelDia');
    }
    expect(lote.saleItems.some((l) => l.detalle === 'Ajiaco · Fríjol · Res (+$ 2.000)')).toBe(true);
    // Devolución: el precio es el de su línea (16.000), no el de la otra línea del mismo plato.
    expect(lote.returns.find((r) => r.motivo === 'frío')?.precioUnit).toBe(16000);
  });
});

describe('migración 0019 sobre una caja en 0018', () => {
  test('no pierde datos y deja todo disponible', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const raw = abrirSqlite();
    const dir = path.resolve(process.cwd(), 'src-tauri/migrations');
    const archivos = fs.readdirSync(dir).filter((n: string) => n.endsWith('.sql')).sort();
    const nueva = archivos.findIndex((n: string) => n.startsWith('0019'));
    expect(archivos[nueva - 1]).toMatch(/^0018/);
    for (const f of archivos.slice(0, nueva)) raw.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
    raw.exec(
      "INSERT INTO products (id, nombre, precio, stock, stock_min, created_at, maneja_stock) VALUES " +
        "('p1', 'Bandeja paisa', 18000, 0, 0, 1, 0), ('p2', 'Gaseosa', 3000, 7, 1, 1, 1);" +
        "INSERT INTO sales (id, fecha, total, metodo_pago) VALUES ('s1', 1, 18000, 'efectivo');" +
        "INSERT INTO sale_items (id, sale_id, product_id, cantidad, precio_unit, subtotal) VALUES ('i1', 's1', 'p1', 1, 18000, 18000);" +
        "INSERT INTO returns (id, sale_id, product_id, cantidad, fecha) VALUES ('r1', 's1', 'p1', 1, 2);"
    );
    for (const f of archivos.slice(nueva)) raw.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
    expect(raw.prepare('SELECT id, stock, maneja_stock, disponible_hoy, texto_del_dia FROM products ORDER BY id').all()).toEqual([
      { id: 'p1', stock: 0, maneja_stock: 0, disponible_hoy: 1, texto_del_dia: null },
      { id: 'p2', stock: 7, maneja_stock: 1, disponible_hoy: 1, texto_del_dia: null },
    ]);
    expect(raw.prepare('SELECT id, subtotal, detalle FROM sale_items').all()).toEqual([{ id: 'i1', subtotal: 18000, detalle: null }]);
    expect(raw.prepare('SELECT id, sale_item_id FROM returns').all()).toEqual([{ id: 'r1', sale_item_id: null }]);
    expect(() => raw.exec("INSERT INTO grupos_opciones (id, product_id, nombre, max_escoger) VALUES ('g', 'p1', 'X', 0)")).toThrow();
  });
});
