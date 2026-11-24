// PRP-033 · Fase 1: un turno de 8 domicilios con 2 domiciliarios (uno FIJO y
// uno EXTERNO) con el código REAL de la caja sobre una base SQLite REAL en un
// ARCHIVO temporal (se cierra y se reabre: "la caja se reinició"), con las
// migraciones de verdad y llaves foráneas encendidas (como sqlx).
// Efectivo, transferencia (sin confirmar y confirmada), uno no entregado, el
// cuadre de cada domiciliario y el arqueo de la caja, al peso.
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';

interface BaseSqlite {
  exec(sql: string): void;
  close(): void;
  prepare(sql: string): { run(...p: unknown[]): unknown; all(...p: unknown[]): unknown[] };
}
type ModuloSqlite = { DatabaseSync: new (ruta: string) => BaseSqlite };

const base = vi.hoisted(() => ({ raw: null as unknown, reabrir: () => {} }));

vi.mock('@/db', async () => {
  const { drizzle } = await import('drizzle-orm/sqlite-proxy');
  const schema = await import('@/db/schema');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const ruta = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'negocia-domicilios-')), 'caja.db');
  const { DatabaseSync } = (process as unknown as { getBuiltinModule(m: string): ModuloSqlite }).getBuiltinModule('node:sqlite');
  const abrir = () => {
    const db = new DatabaseSync(ruta);
    db.exec('PRAGMA foreign_keys = ON');
    base.raw = db;
    return db;
  };
  const primera = abrir();
  const dir = path.resolve(process.cwd(), 'src-tauri/migrations');
  for (const f of fs.readdirSync(dir).filter((n: string) => n.endsWith('.sql')).sort()) {
    primera.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
  }
  base.reabrir = () => {
    (base.raw as BaseSqlite).close();
    abrir();
  };
  const raw = () => base.raw as BaseSqlite;
  const norm = (p: unknown[]) => p.map((v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v));
  const db = drizzle(
    async (sql: string, params: unknown[], method: string) => {
      const st = raw().prepare(sql);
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
      raw().exec('BEGIN');
      try {
        for (const q of qs) {
          const c = q.toSQL();
          raw().prepare(c.sql).run(...norm(c.params));
        }
        raw().exec('COMMIT');
      } catch (e) {
        raw().exec('ROLLBACK');
        throw e;
      }
    },
  };
});

import { getDb } from '@/db';
import { business, cashCounts, comandas, customers, products, saleItems, sales } from '@/db/schema';
import { crearProducto } from '@/features/inventario/services/products-repo';
import { crearVendedor, type Vendedor } from '@/features/auth/services/users-repo';
import { registrarVenta } from '@/features/ventas/services/sales-repo';
import { guardarBaseDefault, registrarArqueo, resumenCajaHoy } from '@/features/caja/services/cash-repo';
import { generarReporte } from '@/features/reportes/services/reports-repo';
import { recolectarPendientes } from '@/features/sync/services/sync-collector';
import { crearMesas, listarMesas } from '@/features/restaurante/services/mesas-repo';
import { agregarPlato, cuentaDeMesa, enviarACocina } from '@/features/restaurante/services/pedidos-repo';
import { cobrarMesa } from '@/features/restaurante/services/cobrar-mesa';
import { comandasDeHoy } from '@/features/restaurante/services/comandas-repo';
import {
  anularDomicilio, confirmarTransferencia, crearDomicilio, despacharDomicilio, listarDomicilios, marcarNoEntregado,
  obtenerDomicilio, type DatosNuevoDomicilio, type PlatoNuevo,
} from './services/domicilios-repo';
import { liquidarDomicilio } from './services/liquidar-domicilio';
import { cuadrarDomiciliario, porCuadrar } from './services/cuadre-repo';
import {
  buscarClientesPorTelefono, guardarValorDomicilio, listarDomiciliarios, marcarDomiciliario, obtenerValorDomicilio,
} from './services/ajustes-domicilios-repo';
import { calcularCambio, calcularCuadre } from './lib/domicilios';

const PIN_ADMIN = '2580';
const EFECTIVO = { id: 'pm-efectivo', tipo: 'efectivo' as const };
const TRANSFERENCIA = { id: 'pm-transferencia', tipo: 'transferencia' as const };

let cajera: Vendedor;
let pedro: Vendedor; // externo: el valor del domicilio es suyo
let luis: Vendedor; // fijo: el valor del domicilio es del negocio
const id: Record<string, string> = {};
const d: Record<number, string> = {};

const alm = (): PlatoNuevo => ({ productId: id.almuerzo, nombre: 'Almuerzo', cantidad: 1, precioUnit: 14000, detalle: 'Proteína: res' });
const jugo = (cantidad = 1): PlatoNuevo => ({ productId: id.jugo, nombre: 'Jugo de mora', cantidad, precioUnit: 4000, detalle: null });
const gaseosa = (): PlatoNuevo => ({ productId: id.gaseosa, nombre: 'Gaseosa', cantidad: 1, precioUnit: 3000, detalle: null });

function pedido(p: Partial<DatosNuevoDomicilio> & Pick<DatosNuevoDomicilio, 'platos'>): DatosNuevoDomicilio {
  return {
    nombre: 'María Gómez', telefono: '300 111 2233', direccion: 'Calle 8 # 5-20', indicaciones: 'Portón verde',
    clienteId: null, tomadoPor: { id: cajera.id, nombre: cajera.nombre }, valorDomicilio: 3000,
    formaPago: 'efectivo', metodoPagoId: null, pagaCon: null, baseCambio: 0, domiciliarioId: null, ...p,
  };
}
const ventasN = async () => (await getDb().select().from(sales)).length;

beforeAll(async () => {
  await getDb().insert(business).values({ nombre: 'Sazón de Fusa', tipoNegocio: 'restaurant' });
  cajera = await crearVendedor({ nombre: 'Doña Rosa', pin: PIN_ADMIN, rol: 'admin' });
  pedro = await crearVendedor({ nombre: 'Pedro', pin: '1357', rol: 'vendedor' });
  luis = await crearVendedor({ nombre: 'Luis', pin: '2468', rol: 'vendedor' });
  id.almuerzo = await crearProducto({ nombre: 'Almuerzo', costo: 7000, precio: 14000, stock: 0, stockMin: 0, manejaStock: false });
  id.jugo = await crearProducto({ nombre: 'Jugo de mora', costo: 1000, precio: 4000, stock: 0, stockMin: 0, manejaStock: false });
  id.gaseosa = await crearProducto({ nombre: 'Gaseosa', costo: 1500, precio: 3000, stock: 20, stockMin: 2 });
  await crearMesas(2);
  await guardarBaseDefault(100000);
});

describe('reglas puras', () => {
  test('cambio y cuadre', () => {
    expect(calcularCambio(31000, 50000)).toBe(19000);
    expect(calcularCambio(31000, null)).toBeNull();
    expect(() => calcularCambio(31000, 20000)).toThrow('no alcanza');
    const c = calcularCuadre([
      { estado: 'liquidado', formaPago: 'efectivo', baseCambio: 20000, subtotal: 28000, valorDomicilio: 3000, valorDomicilioDe: 'domiciliario', pagoConfirmado: false },
      { estado: 'liquidado', formaPago: 'transferencia', baseCambio: 0, subtotal: 36000, valorDomicilio: 3000, valorDomicilioDe: 'domiciliario', pagoConfirmado: false },
      { estado: 'anulado', formaPago: 'efectivo', baseCambio: 5000, subtotal: 14000, valorDomicilio: 3000, valorDomicilioDe: 'domiciliario', pagoConfirmado: false },
    ]);
    expect(c).toEqual({
      domicilios: 3, base: 25000, efectivoCobrado: 31000, pagoDomiciliario: 6000, efectivoEsperado: 50000,
      transferencias: 39000, transferenciasSinConfirmar: 1,
    });
  });
});

describe('turno de 8 domicilios', () => {
  test('ajustes: domiciliarios fijo y externo, valor por defecto', async () => {
    await marcarDomiciliario(pedro.id, 'externo');
    await marcarDomiciliario(luis.id, 'fijo');
    await guardarValorDomicilio(3000);
    expect(await obtenerValorDomicilio()).toBe(3000);
    expect((await listarDomiciliarios()).map((x) => [x.nombre, x.tipo])).toEqual([['Luis', 'fijo'], ['Pedro', 'externo']]);
  });

  test('ventas de mostrador y de mesa del mismo turno', async () => {
    await registrarVenta({
      vendedorId: cajera.id, clienteId: null, metodoPago: 'efectivo', metodoPagoId: EFECTIVO.id, metodoTipo: 'efectivo',
      items: [{ productId: id.gaseosa, nombre: 'Gaseosa', cantidad: 2, precioUnit: 3000 }],
    });
    const m1 = (await listarMesas())[0].id;
    await agregarPlato({ mesaId: m1, meseroId: cajera.id, productId: id.almuerzo, cantidad: 1, precioUnit: 14000, detalle: null });
    await enviarACocina((await cuentaDeMesa(m1))!.pedidoId);
    await cobrarMesa({ mesaId: m1, vendedorId: cajera.id, forma: EFECTIVO, clienteId: null, propina: 1000, incluirBorradores: false });
  });

  test('crear: cliente nuevo y frecuente, comanda DOMICILIO a cocina', async () => {
    d[1] = await crearDomicilio(pedido({ platos: [{ ...alm(), cantidad: 2 }], pagaCon: 50000, baseCambio: 20000, domiciliarioId: pedro.id }));
    // Cliente frecuente: sale con el teléfono y no se duplica.
    const [maria] = await buscarClientesPorTelefono('300111');
    expect(maria).toMatchObject({ nombre: 'María Gómez', telefono: '3001112233', direccion: 'Calle 8 # 5-20' });
    d[2] = await crearDomicilio(pedido({ clienteId: maria.id, platos: [alm(), jugo()], pagaCon: 21000, domiciliarioId: pedro.id }));
    d[3] = await crearDomicilio(pedido({ nombre: 'Andrés', telefono: '3105550000', platos: [{ ...alm(), cantidad: 2 }, jugo(2)], formaPago: 'transferencia', metodoPagoId: TRANSFERENCIA.id, domiciliarioId: pedro.id }));
    d[4] = await crearDomicilio(pedido({ nombre: 'Camila', telefono: '3127770000', platos: [alm()], pagaCon: 20000, baseCambio: 5000, domiciliarioId: pedro.id }));
    d[5] = await crearDomicilio(pedido({ nombre: 'Jorge', telefono: '3138880000', platos: [alm(), gaseosa()], pagaCon: 50000, baseCambio: 30000, domiciliarioId: luis.id }));
    d[6] = await crearDomicilio(pedido({ telefono: '3001112233', platos: [jugo(3)], pagaCon: 20000, domiciliarioId: luis.id }));
    d[7] = await crearDomicilio(pedido({ nombre: 'Sofía', telefono: '3149990000', platos: [alm()], formaPago: 'transferencia', metodoPagoId: TRANSFERENCIA.id, domiciliarioId: luis.id }));
    d[8] = await crearDomicilio(pedido({ nombre: 'Pablo', telefono: '3151230000', platos: [{ ...alm(), cantidad: 2 }], valorDomicilio: 4000, pagaCon: 32000, domiciliarioId: luis.id }));

    expect((await getDb().select().from(customers)).filter((c) => c.telefono === '3001112233')).toHaveLength(1);
    const papeles = await getDb().select().from(comandas);
    const deDomicilio = papeles.filter((c) => c.texto.startsWith('## DOMICILIO · '));
    expect(deDomicilio).toHaveLength(8);
    expect(deDomicilio.some((c) => /^## DOMICILIO · MARÍA · \d\d:\d\d\nTomó: Doña Rosa/.test(c.texto))).toBe(true);
    // "Comandas de hoy" también las muestra (un domicilio no tiene mesa).
    expect((await comandasDeHoy()).filter((c) => c.mesa === 'Domicilio')).toHaveLength(8);
    expect(await ventasN()).toBe(2); // un domicilio NO es venta hasta liquidarlo
    expect(() => calcularCambio(17000, 10000)).toThrow();
    await expect(crearDomicilio(pedido({ platos: [alm()], pagaCon: 10000 }))).rejects.toThrow('no alcanza');
  });

  test('despachar: congela de quién es el valor; la base sale del cajón', async () => {
    const antes = await resumenCajaHoy();
    await expect(despacharDomicilio(d[1], cajera.id, 20000)).rejects.toThrow('no está marcada como domiciliario');
    for (const n of [1, 2, 3, 4]) await despacharDomicilio(d[n], pedro.id, (await obtenerDomicilio(d[n]))!.baseCambio);
    for (const n of [5, 6, 7, 8]) await despacharDomicilio(d[n], luis.id, (await obtenerDomicilio(d[n]))!.baseCambio);
    await expect(despacharDomicilio(d[1], pedro.id, 0)).rejects.toThrow('ya había salido');
    // Luis pasa a externo DESPUÉS de salir: lo despachado no cambia.
    await marcarDomiciliario(luis.id, 'externo');
    expect((await obtenerDomicilio(d[8]))!.valorDomicilioDe).toBe('negocio');
    await marcarDomiciliario(luis.id, 'fijo');
    expect((await obtenerDomicilio(d[1]))!.valorDomicilioDe).toBe('domiciliario');
    const despues = await resumenCajaHoy();
    expect(despues.domiciliosHoy).toBe(-(20000 + 5000 + 30000));
    expect(despues.efectivoEsperado).toBe(antes.efectivoEsperado - 55000);
  });

  test('la caja se reinicia con domicilios en la calle: siguen igual', async () => {
    const antes = await listarDomicilios();
    expect(antes.filter((x) => x.estado === 'en_calle')).toHaveLength(8);
    base.reabrir();
    expect(await listarDomicilios()).toEqual(antes);
  });

  test('liquidar = venta normal; dos veces no duplica; no entregado se anula con PIN', async () => {
    const v1 = await liquidarDomicilio({ domicilioId: d[1], vendedorId: cajera.id, forma: EFECTIVO });
    expect(v1).toMatchObject({ total: 28000, canal: 'domicilio', domiciliarioNombre: 'Pedro', valorDomicilio: 3000 });
    await expect(liquidarDomicilio({ domicilioId: d[1], vendedorId: cajera.id, forma: EFECTIVO })).rejects.toThrow('ya se liquidó');
    await expect(liquidarDomicilio({ domicilioId: d[3], vendedorId: cajera.id, forma: EFECTIVO })).rejects.toThrow('transferencia');
    for (const n of [2, 5]) await liquidarDomicilio({ domicilioId: d[n], vendedorId: cajera.id, forma: EFECTIVO });
    for (const n of [3, 7]) await liquidarDomicilio({ domicilioId: d[n], vendedorId: cajera.id, forma: TRANSFERENCIA });
    // Dos cajeros liquidan el mismo a la vez: una sola venta.
    const dobles = await Promise.allSettled([6, 6].map((n) => liquidarDomicilio({ domicilioId: d[n], vendedorId: cajera.id, forma: EFECTIVO })));
    expect(dobles.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    await liquidarDomicilio({ domicilioId: d[8], vendedorId: cajera.id, forma: EFECTIVO });

    await marcarNoEntregado(d[4], 'no estaba en la casa');
    await expect(liquidarDomicilio({ domicilioId: d[4], vendedorId: cajera.id, forma: EFECTIVO })).rejects.toThrow('se entregó');
    await expect(anularDomicilio(d[4], '1357', 'no estaba')).rejects.toThrow('PIN de administrador');
    await anularDomicilio(d[4], PIN_ADMIN, 'no estaba en la casa');
    expect((await obtenerDomicilio(d[4]))!.estado).toBe('anulado');

    // Enganche PRP-032: un pago confirma UNA sola transferencia.
    await confirmarTransferencia(d[7], 'pago-nequi-1', 'cajero');
    await expect(confirmarTransferencia(d[3], 'pago-nequi-1', 'cajero')).rejects.toThrow('ya confirmó otro');

    const ventas = await getDb().select().from(sales);
    expect(ventas).toHaveLength(2 + 7);
    const doms = ventas.filter((v) => v.canal === 'domicilio');
    expect(doms).toHaveLength(7);
    expect(new Set(ventas.map((v) => v.consecutivo)).size).toBe(9);
    expect(doms.every((v) => v.consecutivo !== null && v.mesaNombre === null && v.propina === 0)).toBe(true);
    expect(doms.filter((v) => v.valorDomicilioDe === 'domiciliario').map((v) => v.domiciliarioNombre)).toEqual(['Pedro', 'Pedro', 'Pedro']);
    const stock = (await getDb().select().from(products).where(eq(products.id, id.gaseosa)))[0].stock;
    expect(stock).toBe(20 - 2 - 1); // mostrador 2 + domicilio de Jorge 1
  });

  test('cuadre por domiciliario y arqueo al peso', async () => {
    const grupos = await porCuadrar();
    const dePedro = grupos.find((g) => g.domiciliarioId === pedro.id)!;
    const deLuis = grupos.find((g) => g.domiciliarioId === luis.id)!;
    // Pedro (externo): base 20.000 + 5.000; efectivo 31.000 + 21.000; se le pagan 3 × 3.000.
    expect(dePedro.cuadre).toEqual({
      domicilios: 4, base: 25000, efectivoCobrado: 52000, pagoDomiciliario: 9000, efectivoEsperado: 68000,
      transferencias: 39000, transferenciasSinConfirmar: 1,
    });
    // Luis (fijo): entrega todo (los 13.000 de domicilios son del negocio).
    expect(deLuis.cuadre).toEqual({
      domicilios: 4, base: 30000, efectivoCobrado: 20000 + 15000 + 32000, pagoDomiciliario: 0, efectivoEsperado: 97000,
      transferencias: 17000, transferenciasSinConfirmar: 0,
    });
    expect(await cuadrarDomiciliario(pedro.id, 67000, cajera.id)).toBe(-1000); // faltaron $1.000
    expect(await cuadrarDomiciliario(luis.id, 97000, cajera.id)).toBe(0);
    await expect(cuadrarDomiciliario(luis.id, 97000, cajera.id)).rejects.toThrow('no tiene domicilios');
    expect(await listarDomicilios()).toEqual([]);

    // El cajón, contado a mano: base + mostrador + mesa con propina − bases que salieron + lo entregado.
    const cajon = 100000 + 6000 + (14000 + 1000) - 55000 + 67000 + 97000;
    const resumen = await resumenCajaHoy();
    expect(resumen.ventasEfectivoHoy).toBe(6000 + 14000); // los domicilios no: entran con el cuadre
    expect(resumen.domiciliosHoy).toBe(67000 + 97000 - 55000);
    expect(resumen.efectivoEsperado).toBe(cajon);
    expect(await registrarArqueo(cajon, cajera.id)).toBe(0);
    const [cierre] = await getDb().select().from(cashCounts);
    expect(cierre.domicilios).toBe(109000);
  });

  test('reportes de la caja: el valor del fijo suma en ventas y utilidad; el del externo no', async () => {
    const r = await generarReporte('hoy');
    const platos = 28000 + 18000 + 36000 + 17000 + 12000 + 14000 + 28000;
    expect(r.ventas.total).toBe(6000 + 14000 + platos + 13000);
    expect(r.ventas.numVentas).toBe(9);
    expect(r.ventas.domicilios).toEqual({ cantidad: 7, delNegocio: 3000 + 3000 + 3000 + 4000, deDomiciliarios: 9000 });
    const lineas = await getDb().select().from(saleItems);
    const margen = lineas.reduce((a, l) => a + (l.precioUnit - (l.costoUnit ?? 0)) * l.cantidad, 0);
    expect(r.gananciaBruta).toBe(margen + 13000);
    expect(r.utilidadNeta).toBe(r.gananciaBruta);
    expect(r.ingresos.contado).toBe(r.ventas.total);
  });

  test('sube a la web con canal, domiciliario y valor del domicilio', async () => {
    const { lote } = await recolectarPendientes();
    const doms = lote.sales.filter((v) => v.canal === 'domicilio');
    expect(doms).toHaveLength(7);
    expect(doms.find((v) => v.valorDomicilio === 4000)).toMatchObject({
      domiciliarioNombre: 'Luis', valorDomicilioDe: 'negocio', total: 28000,
    });
    // Mostrador y mesa: igual que antes (sin canal, sin valor de domicilio).
    expect(lote.sales.filter((v) => v.canal === null).every((v) => v.valorDomicilio === 0 && v.valorDomicilioDe === null)).toBe(true);
    expect(lote.sales.find((v) => v.mesaNombre)).toMatchObject({ propina: 1000, canal: null });
  });

  test('anular antes de salir avisa a cocina; sin salir no espera cuadre', async () => {
    const x = await crearDomicilio(pedido({ platos: [alm()], pagaCon: 20000 }));
    await anularDomicilio(x, PIN_ADMIN, 'el cliente canceló');
    const anulados = (await getDb().select().from(comandas)).filter((c) => c.tipo === 'anulado');
    expect(anulados).toHaveLength(1);
    expect(anulados[0].texto).toMatch(/^## ANULADO DOMICILIO · MARÍA/);
    expect(await listarDomicilios()).toEqual([]);
    expect(await porCuadrar()).toEqual([]);
  });
});
