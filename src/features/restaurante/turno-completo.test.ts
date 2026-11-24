// PRP-030 · Fase 7: un turno completo de restaurante con el código REAL de la
// caja (mesas, cuentas, adiciones, anulación con PIN, cobros con y sin propina,
// un fiado, salida a cocina y una devolución de UNA línea) sobre una base
// SQLite REAL en memoria. Al final arma el lote que la caja subiría a la web.
//
// Con TURNO_SALIDA=/ruta/turno.json escribe ese lote y los números esperados:
// la web lo pasa por su ingest real (negocia-web, prueba de punta a punta).
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';

interface BaseSqlite {
  exec(sql: string): void;
  prepare(sql: string): { run(...p: unknown[]): unknown; all(...p: unknown[]): unknown[] };
}
type ModuloSqlite = { DatabaseSync: new (ruta: string) => BaseSqlite };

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

import { getDb } from '@/db';
import { products, saleItems, sales } from '@/db/schema';
import { crearProducto } from '@/features/inventario/services/products-repo';
import { aUnidadBase, costoPorBase } from '@/features/inventario/lib/unidades';
import { crearVendedor, type Vendedor } from '@/features/auth/services/users-repo';
import { crearCliente } from '@/features/clientes/services/customers-repo';
import { registrarDevolucion, lineasDevolvibles } from '@/features/devoluciones/services/returns-repo';
import { recolectarPendientes } from '@/features/sync/services/sync-collector';
import { recolectarMovimientos } from '@/features/sync/services/sync-movimientos';
import { crearMesas, listarMesas } from './services/mesas-repo';
import { agregarPlato, anularPlato, cuentaDeMesa, enviarACocina } from './services/pedidos-repo';
import { cobrarMesa } from './services/cobrar-mesa';
import { registrarSalida } from './services/salidas-cocina-repo';

const PIN_ADMIN = '2580';
const FORMAS = {
  efectivo: { id: 'pm-efectivo', tipo: 'efectivo' as const },
  transferencia: { id: 'pm-transferencia', tipo: 'transferencia' as const },
  fiado: { id: 'pm-fiado', tipo: 'fiado' as const },
};

let cajera: Vendedor;
let juan: Vendedor;
let ana: Vendedor;
const id: Record<string, string> = {};

beforeAll(async () => {
  cajera = await crearVendedor({ nombre: 'Doña Rosa', pin: PIN_ADMIN, rol: 'admin' });
  juan = await crearVendedor({ nombre: 'Juan', pin: '1357', rol: 'vendedor' });
  ana = await crearVendedor({ nombre: 'Ana', pin: '2468', rol: 'vendedor' });
  id.almuerzo = await crearProducto({ nombre: 'Almuerzo del día', costo: 7000, precio: 14000, stock: 0, stockMin: 0, manejaStock: false });
  id.bandeja = await crearProducto({ nombre: 'Bandeja paisa', costo: 9000, precio: 22000, stock: 0, stockMin: 0, manejaStock: false });
  id.jugo = await crearProducto({ nombre: 'Jugo de mora', costo: 1000, precio: 4000, stock: 0, stockMin: 0, manejaStock: false });
  id.gaseosa = await crearProducto({ nombre: 'Gaseosa', costo: 1500, precio: 3000, stock: 48, stockMin: 6 });
  // Compra de insumos: 10 kg de arroz a $4.000/kg y 8 kg de pollo a $12.000/kg.
  id.arroz = await crearProducto({
    nombre: 'Arroz', esInsumo: true, unidad: 'kg', costo: costoPorBase(4000, 'kg'), precio: 0,
    stock: aUnidadBase(10, 'kg'), stockMin: aUnidadBase(3, 'kg'),
  });
  id.pollo = await crearProducto({
    nombre: 'Pollo', esInsumo: true, unidad: 'kg', costo: costoPorBase(12000, 'kg'), precio: 0,
    stock: aUnidadBase(8, 'kg'), stockMin: aUnidadBase(2, 'kg'),
  });
  await crearMesas(10);
});

const mesa = async (n: number) => (await listarMesas()).find((m) => m.nombre === `Mesa ${n}`)!.id;
const pedir = (m: string, mesero: Vendedor, productId: string, precioUnit: number, detalle: string | null = null, cantidad = 1) =>
  agregarPlato({ mesaId: m, meseroId: mesero.id, productId, cantidad, precioUnit, detalle });
const enviar = async (m: string) => enviarACocina((await cuentaDeMesa(m))!.pedidoId);

const RES = 'Sopa: ajiaco · Principio: fríjol · Proteína: res (+$ 2.000)';
const POLLO = 'Sopa: ajiaco · Principio: lenteja · Proteína: pollo';

describe('turno de 10 mesas', () => {
  test('pedidos, adiciones, anulación, cobros, fiado, salida a cocina y devolución', async () => {
    // Pedidos: mesas impares Juan, pares Ana. Cada mesa: 2 almuerzos con opciones + jugos.
    for (let n = 1; n <= 10; n++) {
      const m = await mesa(n);
      const mesero = n % 2 ? juan : ana;
      await pedir(m, mesero, id.almuerzo, 16000, RES);
      await pedir(m, mesero, id.almuerzo, 14000, POLLO);
      await pedir(m, mesero, id.jugo, 4000, null, 2);
      await enviar(m);
      // Adición en las mesas 2, 4, 6, 8, 10: una bandeja y una gaseosa.
      if (n % 2 === 0) {
        await pedir(m, mesero, id.bandeja, 22000);
        await pedir(m, mesero, id.gaseosa, 3000, null, 2);
        await enviar(m);
      }
    }
    // Mesa 3: el cliente cambió de idea, se anula el jugo enviado (PIN de admin).
    const c3 = (await cuentaDeMesa(await mesa(3)))!;
    const jugo3 = c3.items.find((i) => i.productId === id.jugo)!;
    await anularPlato(jugo3.id, PIN_ADMIN, 'el cliente no lo quiso');

    // Cobros: 10 % de propina en 1, 2, 4, 5, 8, 9; sin propina en 3, 6, 10; la 7, fiada (sin propina).
    const cliente = await crearCliente({ nombre: 'Pedro Fiado', telefono: '3001234567' });
    const conPropina = new Set([1, 2, 4, 5, 8, 9]);
    for (let n = 1; n <= 10; n++) {
      const m = await mesa(n);
      const cuenta = (await cuentaDeMesa(m))!;
      const subtotal = cuenta.items.filter((i) => i.estado === 'enviado').reduce((s, i) => s + i.precioUnit * i.cantidad, 0);
      const fiada = n === 7;
      await cobrarMesa({
        mesaId: m, vendedorId: cajera.id, clienteId: fiada ? cliente.id : null,
        forma: fiada ? FORMAS.fiado : n % 3 === 0 ? FORMAS.transferencia : FORMAS.efectivo,
        propina: conPropina.has(n) ? Math.round(subtotal * 0.1) : 0, incluirBorradores: false,
      });
    }

    // Salida a cocina: 3,5 kg de arroz y 2 kg de pollo.
    await registrarSalida([{ productId: id.arroz, cantidad: 3.5 }, { productId: id.pollo, cantidad: 2 }], cajera.id);

    // Devolución de la SEGUNDA línea de almuerzo de la mesa 5 (el de pollo, $14.000).
    const venta5 = (await getDb().select().from(sales).where(eq(sales.mesaNombre, 'Mesa 5')))[0];
    const devolvibles = await lineasDevolvibles(venta5.id);
    const segunda = devolvibles.filter((l) => l.productId === id.almuerzo).find((l) => l.precioUnit === 14000)!;
    await registrarDevolucion(venta5.id, [{ saleItemId: segunda.saleItemId, productId: id.almuerzo, cantidad: 1 }], 'frío', cajera.id);

    // ── Lo que dice la caja ──
    const ventas = await getDb().select().from(sales);
    const lineas = await getDb().select().from(saleItems);
    expect(ventas).toHaveLength(10);
    const totalVentas = ventas.reduce((s, v) => s + v.total, 0);
    const totalLineas = lineas.reduce((s, l) => s + l.subtotal, 0);
    expect(totalLineas).toBe(totalVentas); // la propina NO está en el total
    const propinas: Record<string, number> = {};
    for (const v of ventas) if (v.propina > 0) propinas[v.meseroNombre!] = (propinas[v.meseroNombre!] ?? 0) + v.propina;
    const platos: Record<string, { qty: number; revenue: number }> = {};
    for (const l of lineas) {
      const p = (platos[l.productId] ??= { qty: 0, revenue: 0 });
      p.qty += l.cantidad;
      p.revenue += l.subtotal;
    }
    const stock = async (pid: string) => (await getDb().select().from(products).where(eq(products.id, pid)))[0].stock;
    const esperado = {
      totalVentas,
      propinaTotal: ventas.reduce((s, v) => s + v.propina, 0),
      propinas,
      platos,
      stock: { arroz: await stock(id.arroz), pollo: await stock(id.pollo), gaseosa: await stock(id.gaseosa) },
      ids: id,
      lineaDevuelta: segunda.saleItemId,
    };
    // Cuentas a mano: 10 × (16.000 + 14.000 + 8.000) − 8.000 (jugos anulados en la 3) + 5 × (22.000 + 6.000).
    expect(totalVentas).toBe(10 * 38000 - 8000 + 5 * 28000);
    expect(esperado.stock).toEqual({ arroz: 6500, pollo: 6000, gaseosa: 38 });
    expect(platos[id.almuerzo]).toEqual({ qty: 20, revenue: 300000 });
    expect(Object.keys(propinas).sort()).toEqual(['Ana', 'Juan']);

    // ── El lote que subiría ──
    const { lote } = await recolectarPendientes();
    const stockMovements = await recolectarMovimientos();
    expect(lote.sales).toHaveLength(10);
    expect(lote.sales.find((v) => v.mesaNombre === 'Mesa 1')).toMatchObject({ meseroNombre: 'Juan', vendedorNombre: 'Doña Rosa' });
    expect(lote.saleItems.filter((l) => l.detalle === RES)).toHaveLength(10);
    expect(lote.products.find((p) => p.id === id.arroz)).toMatchObject({ esInsumo: true, unidad: 'kg' });
    expect(lote.returns[0]).toMatchObject({ saleItemId: segunda.saleItemId, precioUnit: 14000 });

    const salida = process.env.TURNO_SALIDA;
    if (salida) {
      const fs = await import('node:fs');
      fs.writeFileSync(salida, JSON.stringify({ lote: { ...lote, stockMovements }, esperado }, null, 1));
    }
  });
});
