// Prueba de integración: corre los servicios de plata contra una base SQLite REAL
// en memoria, con las migraciones de verdad (src-tauri/migrations). Sirve para
// atrapar SQL mal armado, que las pruebas de cálculo puro no ven.
// Usa `node:sqlite` (Node 22.13+ / 23.4+). Se corre con: npm test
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
  // Misma traducción que src/db/index.ts: filas como objetos → Object.values.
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
    // Igual que el comando Rust: todo o nada.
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
import { users, customers, products, saleItems, credits, quotes, cloudLink } from '@/db/schema';
import { crearProducto, editarProducto, listarProductos } from '@/features/inventario/services/products-repo';
import { registrarVenta, listarVentas, detalleVenta, totalVendidoHoy } from '@/features/ventas/services/sales-repo';
import { registrarAbono, listarDeudores, abonosDeCliente } from '@/features/creditos/services/credits-repo';
import { registrarDevolucion, lineasDevolvibles } from '@/features/devoluciones/services/returns-repo';
import { resumenCajaHoy, registrarArqueo, arqueosRecientes } from '@/features/caja/services/cash-repo';
import { generarReporte } from '@/features/reportes/services/reports-repo';
import { actividadPorVendedor } from '@/features/actividad/services/activity-repo';
import { registrarMerma, borrarMerma, listarMermas } from '@/features/mermas/services/wastage-repo';
import { registrarGasto, listarGastos, borrarGasto } from '@/features/gastos/services/expenses-repo';
import { crearCotizacion, convertirEnVenta, listarCotizaciones } from '@/features/cotizaciones/services/quotes-repo';
import { borrarCliente, crearCliente } from '@/features/clientes/services/customers-repo';
import { crearProveedor, borrarProveedor } from '@/features/inventario/services/suppliers-repo';
import { crearFormaDeCobro, quitarFormaDeCobro } from '@/features/negocio/services/payment-methods-repo';
import { obtenerCajaId, obtenerSerie, guardarSerie } from '@/features/sync/services/link-repo';
import { recolectarPendientes, contarPendientes } from '@/features/sync/services/sync-collector';

const VENDEDOR = 'u1';
const CLIENTE = 'c1';
let productoId = '';
let ventaContadoId = '';
let ventaFiadaId = '';

async function stock(): Promise<number> {
  const [p] = await getDb().select({ stock: products.stock }).from(products).where(eq(products.id, productoId));
  return p.stock;
}

beforeAll(async () => {
  const db = getDb();
  await db.insert(users).values({
    id: VENDEDOR, nombre: 'Marta', pinHash: 'x', rol: 'admin', activo: true, createdAt: new Date(),
  });
  await db.insert(customers).values({ id: CLIENTE, nombre: 'Don Pedro', telefono: '3001234567' });
  await crearProducto({ nombre: 'Agua 600 ml', codigoBarras: '770001', costo: 1000, precio: 2000, stock: 10, stockMin: 2 });
  productoId = (await listarProductos())[0].id;
});

describe('flujo de plata contra SQLite real', () => {
  test('venta de contado: descuenta stock, numera y congela el costo', async () => {
    const v = await registrarVenta({
      vendedorId: VENDEDOR, clienteId: null, metodoPago: 'efectivo',
      metodoPagoId: 'pm-efectivo', metodoTipo: 'efectivo', esCredito: false,
      items: [{ productId: productoId, nombre: 'Agua 600 ml', cantidad: 2, precioUnit: 2000 }],
    });
    ventaContadoId = v.id;
    expect(v.consecutivo).toBe(1);
    expect(v.total).toBe(4000);
    expect(await stock()).toBe(8);
    const [linea] = await getDb().select().from(saleItems).where(eq(saleItems.saleId, v.id));
    expect(linea.costoUnit).toBe(1000);
  });

  test('venta fiada: abre el crédito por el total', async () => {
    const v = await registrarVenta({
      vendedorId: VENDEDOR, clienteId: CLIENTE, metodoPago: 'credito',
      metodoPagoId: 'pm-fiado', metodoTipo: 'fiado', esCredito: true,
      items: [{ productId: productoId, nombre: 'Agua 600 ml', cantidad: 3, precioUnit: 2000 }],
    });
    ventaFiadaId = v.id;
    expect(v.consecutivo).toBe(2);
    const deudores = await listarDeudores();
    expect(deudores).toHaveLength(1);
    expect(deudores[0]).toMatchObject({ clienteNombre: 'Don Pedro', telefono: '3001234567', saldoTotal: 6000 });
  });

  test('abono: baja el saldo y queda en el historial con el vendedor', async () => {
    await registrarAbono(CLIENTE, 2000, VENDEDOR);
    expect((await listarDeudores())[0].saldoTotal).toBe(4000);
    const abonos = await abonosDeCliente(CLIENTE);
    expect(abonos).toHaveLength(1);
    expect(abonos[0]).toMatchObject({ monto: 2000, vendedorNombre: 'Marta' });
  });

  test('devolución de venta fiada: repone stock y BAJA la deuda', async () => {
    const lineas = await lineasDevolvibles(ventaFiadaId);
    expect(lineas[0]).toMatchObject({ nombre: 'Agua 600 ml', vendidas: 3, devolvible: 3, precioUnit: 2000 });
    await registrarDevolucion(ventaFiadaId, [{ productId: productoId, cantidad: 1 }], 'dañado', VENDEDOR);
    expect(await stock()).toBe(6); // 10 − 2 − 3 + 1
    const [cr] = await getDb().select().from(credits).where(eq(credits.saleId, ventaFiadaId));
    expect(cr.saldo).toBe(2000); // 4000 − 2000 devueltos
    expect(cr.montoTotal).toBe(4000); // lo pagado (montoTotal − saldo) sigue siendo 2000
    expect(cr.estado).toBe('activo');
    expect((await lineasDevolvibles(ventaFiadaId))[0].devolvible).toBe(2);
    await expect(
      registrarDevolucion(ventaFiadaId, [{ productId: productoId, cantidad: 3 }], null, VENDEDOR)
    ).rejects.toThrow();
  });

  test('historial: nombres, tipo de pago y vendido hoy', async () => {
    const ventas = await listarVentas();
    expect(ventas).toHaveLength(2);
    const fiada = ventas.find((v) => v.id === ventaFiadaId)!;
    expect(fiada).toMatchObject({ vendedorNombre: 'Marta', clienteNombre: 'Don Pedro', metodoTipo: 'fiado', numItems: 1 });
    expect((await detalleVenta(ventaContadoId))[0]).toMatchObject({ nombre: 'Agua 600 ml', cantidad: 2, subtotal: 4000 });
    expect(await totalVendidoHoy()).toBe(10000);
  });

  test('gasto y caja: el efectivo esperado cuadra', async () => {
    await registrarGasto({ categoria: 'Servicios', monto: 500, descripcion: 'luz' }, VENDEDOR);
    const gastos = await listarGastos();
    expect(gastos[0]).toMatchObject({ monto: 500, consecutivo: 1, vendedorNombre: 'Marta' });
    const caja = await resumenCajaHoy();
    expect(caja).toMatchObject({ ventasEfectivoHoy: 4000, abonosEfectivoHoy: 2000, gastosHoy: 500, devolucionesHoy: 0 });
    expect(caja.efectivoEsperado).toBe(5500);
    expect(await registrarArqueo(5500, VENDEDOR, 'cierre')).toBe(0);
    expect((await arqueosRecientes())[0]).toMatchObject({ contado: 5500, diferencia: 0, vendedorNombre: 'Marta' });
  });

  test('reporte: cambiar el costo hoy NO cambia la ganancia de lo ya vendido', async () => {
    const antes = await generarReporte('hoy');
    // contado: 2 × (2000 − 1000) = 2000 · abono 2000 con margen 50 % = 1000
    expect(antes.gananciaBruta).toBe(3000);
    expect(antes.ventas).toMatchObject({ total: 10000, efectivo: 4000, numVentas: 2 });
    expect(antes.ingresos).toMatchObject({ contado: 4000, abonos: 2000, total: 6000 });
    expect(antes.gastos.total).toBe(500);
    expect(antes.creditos).toMatchObject({ porCobrar: 2000, numDeudores: 1 });

    await editarProducto(productoId, { nombre: 'Agua 600 ml', codigoBarras: '770001', costo: 1800, precio: 2000, stock: 6, stockMin: 2 });
    const despues = await generarReporte('hoy');
    expect(despues.gananciaBruta).toBe(3000);
    // El histórico completo carga por otro camino y debe dar lo mismo.
    expect((await generarReporte('todo')).gananciaBruta).toBe(3000);
    expect((await generarReporte('mes')).utilidadNeta).toBe(2500);
  });

  test('actividad por vendedor', async () => {
    const [a] = await actividadPorVendedor('hoy');
    expect(a).toMatchObject({ nombre: 'Marta', ventasNum: 2, ventasMonto: 10000, abonosMonto: 2000, gastosMonto: 500, devolucionesNum: 1, cierresNum: 1 });
  });

  test('merma: descuenta y, al borrarla, devuelve el stock', async () => {
    await registrarMerma({ productId: productoId, cantidad: 2, motivo: 'Vencido' }, VENDEDOR);
    expect(await stock()).toBe(4);
    const [m] = await listarMermas();
    expect(m).toMatchObject({ productoNombre: 'Agua 600 ml', cantidad: 2, vendedorNombre: 'Marta' });
    await borrarMerma(m.id);
    expect(await stock()).toBe(6);
    expect(await listarMermas()).toHaveLength(0);
  });

  test('cotización → venta: una sola vez y con forma de cobro', async () => {
    const cot = await crearCotizacion({
      clienteNombre: 'Doña Ana',
      items: [{ productId: productoId, nombre: 'Agua 600 ml', cantidad: 1, precioUnit: 2000 }],
    });
    await convertirEnVenta(cot.id, VENDEDOR);
    expect(await stock()).toBe(5);
    const [q] = await getDb().select().from(quotes).where(eq(quotes.id, cot.id));
    expect(q.convertidaASale).toBe(true);
    expect((await listarCotizaciones())[0].convertidaASale).toBe(true);
    await expect(convertirEnVenta(cot.id, VENDEDOR)).rejects.toThrow();
    expect(await stock()).toBe(5);
    const nueva = (await listarVentas()).find((v) => v.consecutivo === 3)!;
    expect(nueva.metodoTipo).toBe('efectivo');
  });

  test('un cliente con fiados no se puede borrar', async () => {
    await expect(borrarCliente(CLIENTE)).rejects.toThrow(/fiados/);
  });

  test('código de barras duplicado se rechaza', async () => {
    await expect(
      crearProducto({ nombre: 'Otra agua', codigoBarras: '770001', costo: 1, precio: 2, stock: 1, stockMin: 0 })
    ).rejects.toThrow(/código de barras/);
  });

  test('nube: recolecta lo pendiente con nombres y lo deja contado', async () => {
    const pendientesAntes = await contarPendientes();
    expect(pendientesAntes).toBeGreaterThan(0);
    const { lote, total } = await recolectarPendientes();
    expect(total).toBeGreaterThan(0);
    expect(lote.sales).toHaveLength(3);
    expect(lote.sales[0].vendedorNombre).toBe('Marta');
    expect(lote.saleItems).toHaveLength(3);
    expect(lote.saleItems[0].productoNombre).toBe('Agua 600 ml');
    expect(lote.credits[0]).toMatchObject({ clienteNombre: 'Don Pedro', saldo: 2000, montoTotal: 4000 });
    expect(lote.returns[0]).toMatchObject({ productoNombre: 'Agua 600 ml', precioUnit: 2000 });
    // Marcado como "subiendo": sigue contando como pendiente hasta que el servidor confirme.
    expect(await contarPendientes()).toBe(pendientesAntes);
  });
});

describe('PRP-029: serie de la caja y lápidas de borrado', () => {
  test('la caja tiene un id estable, que no cambia al leerlo otra vez', async () => {
    const id = await obtenerCajaId();
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(await obtenerCajaId()).toBe(id);
  });

  test('la serie se guarda en el vínculo; sin vínculo no hay serie', async () => {
    expect(await obtenerSerie()).toBeNull();
    await getDb().insert(cloudLink).values({
      id: 1, companyId: 'empresa', companyName: 'Bess', serviceToken: 't', vinculadoAt: new Date(), ultimaSync: null,
    });
    expect(await obtenerSerie()).toBeNull(); // caja vinculada antes de PRP-029
    await guardarSerie('C1');
    expect(await obtenerSerie()).toBe('C1');
  });

  test('borrar gasto, cliente, proveedor y forma de cobro deja su lápida', async () => {
    await registrarGasto({ categoria: 'Aseo', monto: 900 }, VENDEDOR);
    const gasto = (await listarGastos()).find((g) => g.categoria === 'Aseo')!;
    const cliente = await crearCliente({ nombre: 'Cliente de paso' });
    const proveedor = await crearProveedor({ nombre: 'Postobón' });
    const forma = await crearFormaDeCobro({ nombre: 'Nequi prueba', tipo: 'transferencia' });

    await borrarGasto(gasto.id);
    await borrarCliente(cliente.id);
    await borrarProveedor(proveedor.id);
    expect(await quitarFormaDeCobro(forma)).toEqual({ desactivada: false });

    const { lote } = await recolectarPendientes();
    expect(lote.deletions).toEqual(
      expect.arrayContaining([
        { tabla: 'expenses', id: gasto.id },
        { tabla: 'customers', id: cliente.id },
        { tabla: 'suppliers', id: proveedor.id },
        { tabla: 'payment_methods', id: forma },
      ])
    );
  });

  test('una forma de cobro con ventas se desactiva: sin lápida', async () => {
    const antes = (await recolectarPendientes()).lote.deletions.length;
    expect(await quitarFormaDeCobro('pm-efectivo')).toEqual({ desactivada: true });
    expect((await recolectarPendientes()).lote.deletions).toHaveLength(antes);
  });

  test('un cliente con fiados no se borra ni deja lápida', async () => {
    await expect(borrarCliente(CLIENTE)).rejects.toThrow(/fiados/);
    const { lote } = await recolectarPendientes();
    expect(lote.deletions.some((d) => d.id === CLIENTE)).toBe(false);
  });
});
