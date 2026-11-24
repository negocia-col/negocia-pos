// PRP-030 · Fase 3: mesas, cuentas y cobro. Corre contra una base SQLite REAL
// en un ARCHIVO temporal (se puede cerrar y reabrir: "la caja se reinició"),
// con las migraciones de verdad y llaves foráneas encendidas (como sqlx).
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';

interface BaseSqlite {
  exec(sql: string): void;
  close(): void;
  prepare(sql: string): { run(...p: unknown[]): unknown; all(...p: unknown[]): unknown[] };
}
type ModuloSqlite = { DatabaseSync: new (ruta: string) => BaseSqlite };
const sqliteNode = (): ModuloSqlite =>
  (process as unknown as { getBuiltinModule(m: string): ModuloSqlite }).getBuiltinModule('node:sqlite');

const base = vi.hoisted(() => ({ raw: null as unknown, reabrir: () => {} }));

vi.mock('@/db', async () => {
  const { drizzle } = await import('drizzle-orm/sqlite-proxy');
  const schema = await import('@/db/schema');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const ruta = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'negocia-mesas-')), 'caja.db');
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

import { getDb, ejecutarTransaccion } from '@/db';
import { comandas, pedidoItems, pedidos, saleItems, sales } from '@/db/schema';
import { crearProducto } from '@/features/inventario/services/products-repo';
import { crearVendedor, type Vendedor } from '@/features/auth/services/users-repo';
import { registrarVenta, totalVendidoHoy } from '@/features/ventas/services/sales-repo';
import { generarReporte } from '@/features/reportes/services/reports-repo';
import { registrarArqueo, resumenCajaHoy } from '@/features/caja/services/cash-repo';
import { platosAnulados } from '@/features/actividad/services/activity-repo';
import { listarCarta } from './services/carta-repo';
import { guardarOpciones } from './services/opciones-repo';
import { crearMesa, crearMesas, desactivarMesa, listarMesas, planoMesas } from './services/mesas-repo';
import {
  agregarPlato, anularPlato, cambiarCantidadBorrador, cuentaDeMesa, enviarACocina, liberarMesa, moverCuenta, quitarBorrador,
} from './services/pedidos-repo';
import { cobrarMesa, itemsACobrar } from './services/cobrar-mesa';
import { sentencia, sqlAnular, sqlComandaAnulado, sqlEnviarConComanda, type VentaDeMesa } from './services/pedidos-sql';
import { comandasDeHoy, estadoCola, reimprimir } from './services/comandas-repo';
import { armarLinea, type GrupoOpciones } from './lib/opciones';
import { nombresNuevasMesas, propinaSugerida, subtotalItems, validarPropina, vivos } from './lib/mesas';

const PIN_ADMIN = '2580';
const PIN_MESERO = '1357';
const EFECTIVO = { id: 'pm-efectivo', tipo: 'efectivo' as const };
const TRANSFERENCIA = { id: 'pm-transferencia', tipo: 'transferencia' as const };
const PROTEINA: GrupoOpciones[] = [{
  id: 'g-prot', nombre: 'Proteína', obligatorio: true, maxEscoger: 1,
  opciones: [{ id: 'o-pollo', nombre: 'Pollo', precioExtra: 0, disponibleHoy: true }, { id: 'o-res', nombre: 'Res', precioExtra: 2000, disponibleHoy: true }],
}];

let admin: Vendedor;
let mesero: Vendedor;
let almuerzo = '';
let jugo = '';
let gaseosa = '';
const mesaId = async (nombre: string) => (await listarMesas()).find((m) => m.nombre === nombre)!.id;
const ventasN = async () => (await getDb().select().from(sales)).length;
const plato = (mesa: string, productId: string, precioUnit: number, extra: Partial<Parameters<typeof agregarPlato>[0]> = {}) =>
  agregarPlato({ mesaId: mesa, meseroId: mesero.id, productId, cantidad: 1, precioUnit, detalle: null, ...extra });

beforeAll(async () => {
  admin = await crearVendedor({ nombre: 'Doña Rosa', pin: PIN_ADMIN, rol: 'admin' });
  mesero = await crearVendedor({ nombre: 'Juan', pin: PIN_MESERO, rol: 'vendedor' });
  almuerzo = await crearProducto({ nombre: 'Almuerzo', costo: 7000, precio: 14000, stock: 0, stockMin: 0, manejaStock: false });
  jugo = await crearProducto({ nombre: 'Jugo de mora', costo: 1000, precio: 4000, stock: 0, stockMin: 0, manejaStock: false });
  gaseosa = await crearProducto({ nombre: 'Gaseosa', costo: 1500, precio: 3000, stock: 10, stockMin: 1 });
  await guardarOpciones(almuerzo, PROTEINA);
  await crearMesas(6);
  await crearMesa('Para llevar');
});

describe('reglas puras', () => {
  test('Mesa 1…N sigue después de la más alta; la propina se valida', () => {
    expect(nombresNuevasMesas(['Mesa 3', 'Barra 1', 'mesa 7'], 2)).toEqual(['Mesa 8', 'Mesa 9']);
    expect(() => nombresNuevasMesas([], 0)).toThrow('de 1 a 50');
    expect(propinaSugerida(46000, 10)).toBe(4600);
    expect(propinaSugerida(46000, 0)).toBe(0);
    expect(() => validarPropina(1000, 46000, true)).toThrow('fiada no lleva propina');
    expect(() => validarPropina(460000, 46000, false)).toThrow('mayor que la cuenta');
    expect(() => validarPropina(10.5, 46000, false)).toThrow('sin decimales');
  });
});

describe('mesas y cuentas', () => {
  test('una sola cuenta abierta por mesa: dos aperturas a la vez → una gana', async () => {
    const m2 = await mesaId('Mesa 2'); // nunca la primera mesa
    await Promise.all([plato(m2, jugo, 4000), plato(m2, gaseosa, 3000, { meseroId: admin.id })]);
    const abiertas = await getDb().select().from(pedidos).where(eq(pedidos.mesaId, m2));
    expect(abiertas).toHaveLength(1);
    const cuenta = await cuentaDeMesa(m2);
    expect(cuenta?.items.map((i) => i.nombre).sort()).toEqual(['Gaseosa', 'Jugo de mora']);
    // La base misma no deja una segunda cuenta abierta en la mesa.
    await expect(ejecutarTransaccion([{ toSQL: () => ({
      sql: "INSERT INTO pedidos (id, mesa_id, estado, abierto_at) VALUES ('otra', ?, 'abierto', 1)", params: [m2],
    }) }])).rejects.toThrow(/UNIQUE/);
    // Mesa inactiva: no se le puede abrir cuenta (falla toda la transacción).
    const m6 = await mesaId('Mesa 6');
    await desactivarMesa(m6);
    await expect(plato(m6, jugo, 4000)).rejects.toThrow(/NOT NULL/);
    expect(await getDb().select().from(pedidos).where(eq(pedidos.mesaId, m6))).toHaveLength(0);
  });

  test('reinicio: 3 mesas abiertas siguen igual al reabrir la caja', async () => {
    const [m3, m4, llevar] = [await mesaId('Mesa 3'), await mesaId('Mesa 4'), await mesaId('Para llevar')];
    await plato(m3, almuerzo, 16000, { detalle: 'Res (+$ 2.000)', nota: 'sin cebolla' });
    await plato(m4, jugo, 4000, { cantidad: 2 });
    await enviarACocina((await cuentaDeMesa(m4))!.pedidoId);
    await plato(llevar, gaseosa, 3000);
    const antes = await planoMesas();
    base.reabrir();
    const despues = await planoMesas();
    expect(despues).toEqual(antes);
    expect(despues.filter((m) => m.pedidoId).map((m) => [m.nombre, m.total])).toEqual([
      ['Mesa 2', 7000], ['Mesa 3', 16000], ['Mesa 4', 8000], ['Para llevar', 3000],
    ]);
    expect((await cuentaDeMesa(m3))?.items[0]).toMatchObject({ nota: 'sin cebolla', estado: 'borrador', precioUnit: 16000 });
    expect((await cuentaDeMesa(m4))?.items[0].estado).toBe('enviado');
  });

  test('cambiar de mesa: solo a una libre', async () => {
    const [m3, m4, m5] = [await mesaId('Mesa 3'), await mesaId('Mesa 4'), await mesaId('Mesa 5')];
    const cuenta = (await cuentaDeMesa(m3))!;
    await expect(moverCuenta(cuenta.pedidoId, m4)).rejects.toThrow('ya tiene una cuenta abierta');
    await moverCuenta(cuenta.pedidoId, m5);
    expect(await cuentaDeMesa(m3)).toBeNull();
    expect((await cuentaDeMesa(m5))?.pedidoId).toBe(cuenta.pedidoId);
    await moverCuenta(cuenta.pedidoId, m3);
  });
});

describe('anular un plato enviado', () => {
  test('borrador se quita libre; enviado solo con PIN de admin y queda en Actividad', async () => {
    const m1 = await mesaId('Mesa 1');
    const borrador = await plato(m1, gaseosa, 3000);
    const enviadoPrimero = await plato(m1, jugo, 4000);
    const objetivo = await plato(m1, almuerzo, 14000); // el que se anula va de segundo/tercero
    await quitarBorrador(borrador);
    const { pedidoId } = (await cuentaDeMesa(m1))!;
    expect((await enviarACocina(pedidoId)).map((i) => i.nombre).sort()).toEqual(['Almuerzo', 'Jugo de mora']);

    await quitarBorrador(objetivo); // enviado: "quitar" no lo toca
    await expect(anularPlato(objetivo, PIN_MESERO, 'el cliente lo cambió')).rejects.toThrow('PIN de administrador incorrecto');
    await expect(anularPlato(objetivo, '9999', 'el cliente lo cambió')).rejects.toThrow('PIN de administrador incorrecto');
    await expect(anularPlato(objetivo, PIN_ADMIN, ' ')).rejects.toThrow('por qué');
    // Aunque alguien salte el PIN, la base exige que quien anula sea admin.
    await ejecutarTransaccion([sqlAnular(objetivo, mesero.id, 'sin permiso', Date.now())]);
    const estado = async () => (await getDb().select().from(pedidoItems).where(eq(pedidoItems.id, objetivo)))[0];
    expect((await estado()).estado).toBe('enviado');

    await anularPlato(objetivo, PIN_ADMIN, 'el cliente lo cambió');
    expect(await estado()).toMatchObject({ estado: 'anulado', anuladoPor: admin.id, motivoAnulacion: 'el cliente lo cambió' });
    expect((await estado()).anuladoAt).toBeInstanceOf(Date);
    expect((await getDb().select().from(pedidoItems).where(eq(pedidoItems.id, enviadoPrimero)))[0].estado).toBe('enviado');
    expect(await platosAnulados('hoy')).toEqual([expect.objectContaining({
      mesaNombre: 'Mesa 1', plato: 'Almuerzo', valor: 14000, motivo: 'el cliente lo cambió', autorizo: 'Doña Rosa',
    })]);
    // Con un plato enviado vivo la mesa no se puede liberar.
    await expect(liberarMesa(pedidoId)).rejects.toThrow('platos enviados');
  });
});

describe('cobrar la mesa', () => {
  test('UNA venta con las líneas de la cuenta (extras, detalle, nota) y la propina fuera del total', async () => {
    const m3 = await mesaId('Mesa 3'); // ya tiene Almuerzo con Res + nota (borrador)
    const res = armarLinea({ precio: 14000 }, PROTEINA, { 'g-prot': ['o-res'] });
    await plato(m3, almuerzo, res.precioUnit, { detalle: res.detalle });
    await plato(m3, gaseosa, 3000, { cantidad: 2 });
    const cuenta = (await cuentaDeMesa(m3))!;
    await enviarACocina(cuenta.pedidoId);
    await plato(m3, jugo, 4000); // borrador sin enviar: se cobra porque se pidió
    const antes = await ventasN();
    const hoyAntes = await totalVendidoHoy();

    const v = await cobrarMesa({ mesaId: m3, vendedorId: admin.id, forma: EFECTIVO, clienteId: null, propina: 4200, incluirBorradores: true });
    expect(await ventasN()).toBe(antes + 1);
    expect(v.total).toBe(16000 + 16000 + 6000 + 4000);
    expect(v.propina).toBe(4200);
    const [fila] = await getDb().select().from(sales).where(eq(sales.id, v.id));
    expect(fila).toMatchObject({ total: 42000, propina: 4200, mesaNombre: 'Mesa 3', meseroNombre: 'Juan', metodoTipo: 'efectivo' });
    const lineas = await getDb().select().from(saleItems).where(eq(saleItems.saleId, v.id));
    expect(lineas.map((l) => [l.precioUnit, l.cantidad, l.detalle]).sort()).toEqual([
      [16000, 1, 'Res (+$ 2.000)'],
      [16000, 1, 'Res (+$ 2.000) · Nota: sin cebolla'],
      [3000, 2, null],
      [4000, 1, null],
    ]);
    const [ped] = await getDb().select().from(pedidos).where(eq(pedidos.id, cuenta.pedidoId));
    expect(ped).toMatchObject({ estado: 'cobrado', ventaId: v.id });
    expect((await planoMesas()).find((m) => m.id === m3)?.pedidoId).toBeNull(); // la mesa quedó libre
    expect(await totalVendidoHoy()).toBe(hoyAntes + 42000); // ventas del día SIN propina
  });

  test('"no cobrar lo no enviado": el borrador se quita y no entra a la venta', async () => {
    const llevar = await mesaId('Para llevar'); // Gaseosa en borrador
    await plato(llevar, jugo, 4000);
    await enviarACocina((await cuentaDeMesa(llevar))!.pedidoId);
    await plato(llevar, almuerzo, 14000); // borrador
    const { pedidoId } = (await cuentaDeMesa(llevar))!;
    const v = await cobrarMesa({ mesaId: llevar, vendedorId: admin.id, forma: TRANSFERENCIA, clienteId: null, propina: 300, incluirBorradores: false });
    expect(v.total).toBe(3000 + 4000);
    expect(v.items.map((i) => i.nombre).sort()).toEqual(['Gaseosa', 'Jugo de mora']);
    const quedan = await getDb().select().from(pedidoItems).where(eq(pedidoItems.pedidoId, pedidoId));
    expect(quedan.map((r) => r.estado).sort()).toEqual(['enviado', 'enviado']);
  });

  test('cobrar dos veces la misma cuenta: la segunda falla y NO crea venta', async () => {
    const m4 = await mesaId('Mesa 4');
    const cuenta = (await cuentaDeMesa(m4))!;
    const cobrables = itemsACobrar(cuenta.items, true);
    const mesa: VentaDeMesa = {
      pedidoId: cuenta.pedidoId, mesaNombre: cuenta.mesaNombre, meseroNombre: 'Juan', propina: 800,
      conteo: vivos(cuenta.items).length, subtotal: subtotalItems(cobrables), incluirBorradores: true,
    };
    const venta = () => registrarVenta({
      vendedorId: admin.id, clienteId: null, metodoPago: 'efectivo', metodoPagoId: 'pm-efectivo', metodoTipo: 'efectivo',
      items: cobrables.map((i) => ({ productId: i.productId, nombre: i.nombre, cantidad: i.cantidad, precioUnit: i.precioUnit })),
      mesa,
    });
    const antes = await ventasN();
    // Dos cajeros leyeron la misma cuenta: el primero cobra, el segundo choca.
    await venta();
    await expect(venta()).rejects.toThrow(/NOT NULL constraint failed: sales\.propina/);
    expect(await ventasN()).toBe(antes + 1);

    // Y por la función de la pantalla: dos cobros a la vez → uno solo pasa.
    const m2 = await mesaId('Mesa 2');
    const cobro = () => cobrarMesa({ mesaId: m2, vendedorId: admin.id, forma: EFECTIVO, clienteId: null, propina: 0, incluirBorradores: true });
    const r = await Promise.allSettled([cobro(), cobro()]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    const fallo = r.find((x): x is PromiseRejectedResult => x.status === 'rejected');
    expect(String(fallo?.reason)).toMatch(/ya fue cobrada|no tiene una cuenta abierta/);
    expect(await ventasN()).toBe(antes + 2);
  });

  test('si la cuenta cambió desde que se leyó, el cobro no pasa', async () => {
    const m5 = await mesaId('Mesa 5');
    await plato(m5, gaseosa, 3000);
    await enviarACocina((await cuentaDeMesa(m5))!.pedidoId);
    const jugoId = await plato(m5, jugo, 4000); // borrador
    const leida = (await cuentaDeMesa(m5))!;
    const cobrarLoLeido = (incluirBorradores: boolean) => {
      const cobrables = itemsACobrar(leida.items, incluirBorradores);
      return registrarVenta({
        vendedorId: null, clienteId: null, metodoPago: 'efectivo',
        items: cobrables.map((i) => ({ productId: i.productId, nombre: i.nombre, cantidad: i.cantidad, precioUnit: i.precioUnit })),
        mesa: {
          pedidoId: leida.pedidoId, mesaNombre: 'Mesa 5', meseroNombre: null, propina: 0,
          conteo: vivos(leida.items).length, subtotal: subtotalItems(cobrables), incluirBorradores,
        },
      });
    };
    const antes = await ventasN();
    // (a) Le cambiaron la cantidad a un borrador: mismos platos, otra suma.
    await cambiarCantidadBorrador(jugoId, 3);
    await expect(cobrarLoLeido(true)).rejects.toThrow();
    await cambiarCantidadBorrador(jugoId, 1);
    // (b) Llegó un plato nuevo sin enviar y se cobra "solo lo enviado": la suma
    // cobrada no cambia, pero el plato nuevo se borraría sin que nadie lo viera.
    await plato(m5, almuerzo, 14000);
    await expect(cobrarLoLeido(false)).rejects.toThrow();
    expect(await ventasN()).toBe(antes);
    expect((await cuentaDeMesa(m5))?.items).toHaveLength(3);
  });
});

describe('propina fuera de ventas, dentro del cajón', () => {
  test('reporte del día sin propina; arqueo con propina en efectivo aparte', async () => {
    const todas = await getDb().select().from(sales);
    const ventasHoy = todas.reduce((a, s) => a + s.total, 0);
    const propinasEfectivo = todas.filter((s) => s.metodoPago === 'efectivo').reduce((a, s) => a + s.propina, 0);
    expect(propinasEfectivo).toBe(4200 + 800); // la de transferencia no está en el cajón
    const reporte = await generarReporte('hoy');
    expect(reporte.ventas.total).toBe(ventasHoy);

    const caja = await resumenCajaHoy();
    expect(caja.propinasEfectivoHoy).toBe(5000);
    expect(caja.ventasEfectivoHoy).toBe(todas.filter((s) => s.metodoPago === 'efectivo').reduce((a, s) => a + s.total, 0));
    expect(caja.efectivoEsperado).toBe(caja.baseHoy + caja.ventasEfectivoHoy + 5000 + caja.abonosEfectivoHoy - caja.gastosHoy - caja.devolucionesHoy);
    expect(await registrarArqueo(caja.efectivoEsperado, admin.id)).toBe(0);
    const [arqueo] = (base.raw as BaseSqlite).prepare('SELECT propinas, esperado FROM cash_counts').all() as { propinas: number }[];
    expect(arqueo.propinas).toBe(5000);
  });

  test('modo tienda sin cambios: venta de mostrador sin mesa ni propina', async () => {
    const v = await registrarVenta({
      vendedorId: null, clienteId: null, metodoPago: 'efectivo',
      items: [{ productId: gaseosa, nombre: 'Gaseosa', cantidad: 1, precioUnit: 3000 }],
    });
    const [fila] = await getDb().select().from(sales).where(eq(sales.id, v.id));
    expect(fila).toMatchObject({ total: 3000, propina: 0, mesaNombre: null, meseroNombre: null });
    expect(v).not.toHaveProperty('propina');
    expect((await listarCarta()).length).toBeGreaterThan(0);
  });
});

describe('comandas de cocina (fase 4)', () => {
  const deCuenta = async (pedidoId: string) =>
    (await getDb().select().from(comandas).where(eq(comandas.pedidoId, pedidoId))).sort((a, b) => +a.createdAt - +b.createdAt);
  const items = async (pedidoId: string) => getDb().select().from(pedidoItems).where(eq(pedidoItems.pedidoId, pedidoId));
  let m7 = '';
  let pedido7 = '';

  test('enviar a cocina encola UNA comanda en la misma transacción, solo con lo nuevo', async () => {
    const enCola = (await estadoCola()).pendientes;
    await crearMesa('Mesa 7');
    m7 = await mesaId('Mesa 7');
    await plato(m7, jugo, 4000);
    await plato(m7, almuerzo, 16000, { cantidad: 2, detalle: 'Sopa: ajiaco · Res (+$ 2.000)', nota: 'sin cebolla' });
    pedido7 = (await cuentaDeMesa(m7))!.pedidoId;
    expect(await enviarACocina(pedido7)).toHaveLength(2);
    const [primera] = await deCuenta(pedido7);
    expect(primera).toMatchObject({ tipo: 'nueva', impresa: false, intentos: 0 });
    expect(primera.texto).toContain('## MESA 7\nMesero: Juan');
    expect(primera.texto).toContain('## 2 x Almuerzo\n  Sopa: ajiaco\n  Res\n!! NOTA: sin cebolla');
    expect((await items(pedido7)).map((i) => i.comandaId)).toEqual([primera.id, primera.id]);

    await plato(m7, gaseosa, 3000);
    await enviarACocina(pedido7);
    const [, adicion] = await deCuenta(pedido7);
    expect(adicion.tipo).toBe('adicion');
    expect(adicion.texto.split('\n')[0]).toBe('## ADICIÓN MESA 7');
    expect(adicion.texto).toContain('## 1 x Gaseosa');
    expect(adicion.texto).not.toContain('Jugo');
    // Sin borradores no hay comanda.
    expect(await enviarACocina(pedido7)).toEqual([]);
    expect(await deCuenta(pedido7)).toHaveLength(2);
    expect(await estadoCola()).toMatchObject({ hayImpresora: false, pendientes: enCola + 2, ultimoError: null });
  });

  test('si lo leído cambió antes de guardar, no sale nada (cada guardia por separado)', async () => {
    await crearMesa('Mesa 8');
    const m8 = await mesaId('Mesa 8');
    await plato(m8, jugo, 4000);
    const segundo = await plato(m8, gaseosa, 3000); // el que cambia nunca va de primero
    const { pedidoId, items: leidos } = (await cuentaDeMesa(m8))!;
    const envio = (tipo: 'nueva' | 'adicion' = 'nueva') => {
      const comandaId = `c-${Math.random()}`;
      return { comandaId, q: sqlEnviarConComanda({ pedidoId, comandaId, tipo, texto: 'X', platos: leidos }, Date.now()) };
    };
    const intentar = async (cambio: string, params: unknown[], tipo?: 'nueva' | 'adicion') => {
      if (cambio) await ejecutarTransaccion([sentencia(cambio, params)]);
      await expect(ejecutarTransaccion(envio(tipo).q)).rejects.toThrow();
    };
    await intentar('UPDATE pedido_items SET cantidad = 3 WHERE id = ?', [segundo]);
    await intentar('UPDATE pedido_items SET cantidad = 1, nota = ? WHERE id = ?', ['sin hielo', segundo]);
    await ejecutarTransaccion([sentencia('UPDATE pedido_items SET nota = NULL WHERE id = ?', [segundo])]);
    await intentar('', [], 'adicion'); // la cocina no ha recibido nada: no es adición
    expect(await deCuenta(pedidoId)).toHaveLength(0);
    expect((await items(pedidoId)).every((i) => i.estado === 'borrador' && !i.comandaId)).toBe(true);
    // Un plato que llega DESPUÉS de leer se queda en borrador para el siguiente envío.
    const tarde = await plato(m8, almuerzo, 14000);
    const { comandaId, q } = envio();
    await ejecutarTransaccion(q);
    const despues = await items(pedidoId);
    expect(despues.filter((i) => i.comandaId === comandaId)).toHaveLength(2);
    expect(despues.find((i) => i.id === tarde)?.estado).toBe('borrador');
  });

  test('anular un plato enviado encola ANULADO; un intento fallido no encola nada', async () => {
    const gas = (await items(pedido7)).find((i) => i.productId === gaseosa)!;
    await expect(anularPlato(gas.id, PIN_MESERO, 'se pidió por error')).rejects.toThrow('PIN');
    await ejecutarTransaccion([sqlAnular(gas.id, mesero.id, 'sin permiso', 5), sqlComandaAnulado('c-x', gas.id, mesero.id, 'X', 5)]);
    expect(await deCuenta(pedido7)).toHaveLength(2);
    await anularPlato(gas.id, PIN_ADMIN, 'se pidió por error');
    const anulada = (await deCuenta(pedido7))[2];
    expect(anulada.tipo).toBe('anulado');
    expect(anulada.texto.split('\n')).toEqual(expect.arrayContaining([
      '## ANULADO MESA 7', '## 1 x Gaseosa', '!! MOTIVO: se pidió por error', 'Autorizó: Doña Rosa',
    ]));
  });

  test('reimprimir: una copia, solo si ese papel no está esperando en la cola', async () => {
    const [primera] = await deCuenta(pedido7);
    expect(await reimprimir(primera.id)).toBe(false); // aún no sale: no se duplica
    await ejecutarTransaccion([sentencia('UPDATE comandas SET impresa = 1, impresa_at = 1 WHERE id = ?', [primera.id])]);
    expect(await reimprimir(primera.id)).toBe(true);
    expect(await reimprimir(primera.id)).toBe(false); // doble clic
    const copias = (await comandasDeHoy()).filter((c) => c.esCopia);
    expect(copias).toHaveLength(1);
    expect(copias[0]).toMatchObject({ mesa: 'Mesa 7', texto: primera.texto, impresa: false });
  });
});

describe('migración 0020 sobre una caja en 0019', () => {
  test('no pierde datos: ventas con propina 0, negocio con 10 %, sin mesas', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const raw = new (sqliteNode().DatabaseSync)(':memory:');
    const dir = path.resolve(process.cwd(), 'src-tauri/migrations');
    const archivos = fs.readdirSync(dir).filter((n: string) => n.endsWith('.sql')).sort();
    const nueva = archivos.findIndex((n: string) => n.startsWith('0020'));
    expect(archivos[nueva - 1]).toMatch(/^0019/);
    for (const f of archivos.slice(0, nueva)) raw.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
    raw.exec(
      "INSERT INTO business (nombre, tipo_negocio) VALUES ('Corrientazo Doña Rosa', 'restaurant');" +
        "INSERT INTO products (id, nombre, precio, stock, stock_min, created_at, maneja_stock) VALUES ('p1', 'Bandeja', 18000, 0, 0, 1, 0);" +
        "INSERT INTO sales (id, fecha, total, metodo_pago) VALUES ('s1', 1, 18000, 'efectivo');" +
        "INSERT INTO sale_items (id, sale_id, product_id, cantidad, precio_unit, subtotal, detalle) VALUES ('i1', 's1', 'p1', 1, 18000, 18000, 'Res');" +
        "INSERT INTO cash_counts (id, fecha, base, ventas_efectivo, gastos, esperado, contado, diferencia, created_at) VALUES ('c1', 1, 0, 18000, 0, 18000, 18000, 0, 1);"
    );
    for (const f of archivos.slice(nueva)) raw.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
    expect(raw.prepare('SELECT id, total, propina, mesa_nombre, mesero_nombre FROM sales').all()).toEqual([
      { id: 's1', total: 18000, propina: 0, mesa_nombre: null, mesero_nombre: null },
    ]);
    expect(raw.prepare('SELECT detalle FROM sale_items').all()).toEqual([{ detalle: 'Res' }]);
    expect(raw.prepare('SELECT nombre, tipo_negocio, propina_sugerida_pct FROM business').all()).toEqual([
      { nombre: 'Corrientazo Doña Rosa', tipo_negocio: 'restaurant', propina_sugerida_pct: 10 },
    ]);
    expect(raw.prepare('SELECT propinas FROM cash_counts').all()).toEqual([{ propinas: 0 }]);
    expect(raw.prepare('SELECT COUNT(*) AS n FROM mesas').all()).toEqual([{ n: 0 }]);
    expect(() => raw.exec("UPDATE sales SET propina = -1")).toThrow(/CHECK/);
    raw.close();
  });
});
