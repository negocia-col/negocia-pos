// PRP-032 (ajuste del dueño, 0029): ventas "esperando pago" con el código REAL
// de la caja sobre SQLite REAL (migraciones de verdad, llaves foráneas). Los
// pagos se guardan como si hubieran bajado de la web (sqlGuardarPago) y se
// procesa lo local (cruce + confirmación), que es lo que corre sin internet.
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';

const voz = vi.hoisted(() => ({ dicho: [] as string[] }));
vi.mock('@/features/pagos/lib/hablar', () => ({ hablar: (t: string) => voz.dicho.push(t) }));
// Sin internet: cualquier llamada a la web falla como sin conexión.
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: async () => { throw new TypeError('error sending request'); } }));
vi.mock('@/db', async () => (await import('@/features/pagos/test/db-memoria')).crearDbMemoria());

import { ejecutarTransaccion, getDb } from '@/db';
import { business, cloudLink, pagosRecibidos, paymentMethods, products, returns, sales } from '@/db/schema';
import { crearProducto } from '@/features/inventario/services/products-repo';
import { crearVendedor, type Vendedor } from '@/features/auth/services/users-repo';
import { registrarVenta } from '@/features/ventas/services/sales-repo';
import { resumenCajaHoy } from '@/features/caja/services/cash-repo';
import { generarReporte } from '@/features/reportes/services/reports-repo';
import { SinConexion } from '@/features/sync/lib/sin-conexion';
import { procesarLocal, vueltaDePagos } from './services/ciclo-pagos';
import { asignarPagoAVenta } from './services/pagos-repo';
import { sqlGuardarPago, sqlRespetarWeb } from './services/pagos-sql';
import { listarPagosDeHoy } from './services/bandeja-repo';
import { estadoEsperaVenta } from './services/espera-repo';
import { listarPanel } from './services/panel-espera-repo';
import { cierresSinTransferencia } from './services/espera-actividad-repo';
import {
  ajustarEstadosPago, anularVentaEsperando, cobrarDeOtraForma, confirmarConPin, contarEsperando, formasParaCambiar,
  tomarParaTono,
} from './services/venta-esperando-repo';
import { POR_QUE_SIN_OTRA_FORMA, TONO_MS, VERDE_MS } from './lib/venta-esperando';

const MIN = 60_000;
const DIA = 24 * 60 * MIN;
let admin: Vendedor;
let vendedor: Vendedor;
let varios: string;
let n = 0;

/** Una cuenta que "se confirma por correo": ya le llegó un pago (viejo, fuera de toda ventana). */
async function formaPorCorreo(nombre: string): Promise<string> {
  const id = `pm-${nombre}`;
  await getDb().insert(paymentMethods).values({ id, nombre, tipo: 'transferencia' });
  await llegaPago(1, id, 'PAGO VIEJO', Date.now() - 2 * DIA);
  return id;
}

async function llegaPago(monto: number, forma: string, remitente = 'Yojhan Gonzalo Castro Sanchez', cuando = Date.now() - 5000) {
  const id = `pago-${++n}`;
  await ejecutarTransaccion([sqlGuardarPago({
    id, banco: 'lulo', fuente: 'correo', referencia: null, monto, remitente, recibidoEn: cuando, formaPosId: forma,
    venta: null, asignadoPor: null,
  }, Date.now())]);
  return id;
}

async function vender(total: number, forma: string, productId = varios, cantidad = 1) {
  return registrarVenta({
    vendedorId: vendedor.id, clienteId: null, metodoPago: 'transferencia', metodoPagoId: forma, metodoTipo: 'transferencia',
    items: [{ productId, nombre: 'Producto', cantidad, precioUnit: total / cantidad }],
  });
}

async function venta(id: string) {
  const [f] = await getDb().select().from(sales).where(eq(sales.id, id));
  return f;
}

const pagoDe = async (id: string) => (await getDb().select().from(pagosRecibidos).where(eq(pagosRecibidos.id, id)))[0];
const tarjeta = async (id: string, ahora?: number) => (await listarPanel(ahora)).find((t) => t.id === id);

beforeAll(async () => {
  await getDb().insert(business).values({ nombre: 'Tienda de Fusa', tipoNegocio: 'tienda' });
  await getDb().insert(cloudLink).values({ id: 1, companyId: 'empresa', serviceToken: 'tk', vinculadoAt: new Date() });
  admin = await crearVendedor({ nombre: 'Rosa', pin: '2580', rol: 'admin' });
  vendedor = await crearVendedor({ nombre: 'Pedro', pin: '1357', rol: 'vendedor' });
  varios = await crearProducto({ nombre: 'Varios', costo: 0, precio: 1000, stock: 0, stockMin: 0, manejaStock: false });
});

describe('ventas esperando pago', () => {
  test('esperando → no cuenta en el cuadre ni en lo cobrado → llega el pago → confirmada sola → ya cuenta', async () => {
    const NEQUI = await formaPorCorreo('Nequi');
    const efectivo = await registrarVenta({
      vendedorId: vendedor.id, clienteId: null, metodoPago: 'efectivo', metodoPagoId: 'pm-efectivo', metodoTipo: 'efectivo',
      items: [{ productId: varios, nombre: 'Varios', cantidad: 1, precioUnit: 500 }],
    });
    expect(efectivo.estadoPago).toBeNull();
    const [caja0, rep0] = await Promise.all([resumenCajaHoy(), generarReporte('hoy')]);

    const v = await vender(12000, NEQUI);
    expect(v.estadoPago).toBe('esperando');
    expect(v.consecutivo).toBeGreaterThan(0);
    const [caja1, rep1] = await Promise.all([resumenCajaHoy(), generarReporte('hoy')]);
    expect(caja1.efectivoEsperado).toBe(caja0.efectivoEsperado);
    expect(caja1.pendientesConfirmar).toEqual({ cantidad: caja0.pendientesConfirmar.cantidad + 1, monto: caja0.pendientesConfirmar.monto + 12000 });
    expect(rep1.ingresos.contado).toBe(rep0.ingresos.contado);
    expect(rep1.ingresos.porConfirmar.monto).toBe(rep0.ingresos.porConfirmar.monto + 12000);
    expect(rep1.ventas.total).toBe(rep0.ventas.total + 12000); // despachada sí
    expect(await tarjeta(v.id)).toMatchObject({ estadoPago: 'esperando', monto: 12000, falta: 12000, texto: 'Esperando transferencia de $ 12.000' });
    expect(await tarjeta(efectivo.id)).toBeUndefined();

    await llegaPago(12000, NEQUI);
    await procesarLocal();
    expect(await venta(v.id)).toMatchObject({ estadoPago: 'confirmada', confirmadoPor: 'auto', synced: false });
    expect(voz.dicho.at(-1)).toBe('Llegó la transferencia de 12000 pesos de Yojhan Castro');
    const [caja2, rep2] = await Promise.all([resumenCajaHoy(), generarReporte('hoy')]);
    expect(caja2.pendientesConfirmar).toEqual(caja0.pendientesConfirmar);
    expect(rep2.ingresos.contado).toBe(rep0.ingresos.contado + 12000);
    // Verde unos segundos y sale del panel.
    expect(await tarjeta(v.id)).toMatchObject({ estadoPago: 'confirmada', texto: 'Transferencia confirmada' });
    expect(await tarjeta(v.id, Date.now() + VERDE_MS + 1000)).toBeUndefined();
    // La voz no se repite.
    const dichos = voz.dicho.length;
    await procesarLocal();
    expect(voz.dicho.length).toBe(dichos);
  });

  test('pagos en partes de la misma persona: se juntan solos y la venta queda confirmada', async () => {
    const DAVI = await formaPorCorreo('Daviplata');
    const v = await vender(1000, DAVI);
    await llegaPago(700, DAVI);
    await procesarLocal();
    expect((await venta(v.id)).estadoPago).toBe('esperando');
    await llegaPago(300, DAVI, 'YOJHAN GONZALO CASTRO SANCHEZ');
    await procesarLocal();
    expect(await venta(v.id)).toMatchObject({ estadoPago: 'confirmada', confirmadoPor: 'auto' });
  });

  test('un abono NO la confirma: la tarjeta dice cuánto falta; sin cobro partido no hay "otra forma"', async () => {
    const BANCO = await formaPorCorreo('Bancolombia');
    const v = await vender(1000, BANCO);
    const abono = await llegaPago(400, BANCO);
    await procesarLocal();
    await asignarPagoAVenta(abono, v.id);
    expect((await venta(v.id)).estadoPago).toBe('esperando');
    expect(await tarjeta(v.id)).toMatchObject({ pagado: 400, falta: 600, texto: 'Transferencia: $ 400 de $ 1.000 (falta $ 600)' });
    await expect(cobrarDeOtraForma(v.id, 'pm-efectivo')).rejects.toThrow(POR_QUE_SIN_OTRA_FORMA);
    await llegaPago(600, BANCO);
    await procesarLocal();
    // Uno de los pagos lo asignó el cajero.
    expect(await venta(v.id)).toMatchObject({ estadoPago: 'confirmada', confirmadoPor: 'cajero' });
  });

  test('dos ventas del mismo monto: el cruce no adivina; en la bandeja se asigna y se confirma la correcta', async () => {
    const BBVA = await formaPorCorreo('BBVA');
    const v1 = await vender(5000, BBVA);
    const v2 = await vender(5000, BBVA);
    const p = await llegaPago(5000, BBVA);
    await procesarLocal();
    expect((await pagoDe(p)).ventaId).toBeNull();
    expect((await listarPagosDeHoy()).find((x) => x.id === p)?.estado).toBe('pendiente');
    await asignarPagoAVenta(p, v2.id);
    expect(await venta(v2.id)).toMatchObject({ estadoPago: 'confirmada', confirmadoPor: 'cajero' });
    expect((await venta(v1.id)).estadoPago).toBe('esperando');
  });

  test('pago de más ("Asignar igual"): confirmada, con el aviso de que pagó de más', async () => {
    const NU = await formaPorCorreo('Nu');
    const v = await vender(18000, NU);
    const p = await llegaPago(20000, NU);
    await procesarLocal();
    expect((await venta(v.id)).estadoPago).toBe('esperando');
    await asignarPagoAVenta(p, v.id);
    expect((await venta(v.id)).estadoPago).toBe('confirmada');
    expect(await tarjeta(v.id)).toMatchObject({ texto: 'Transferencia confirmada. Pagó $ 2.000 de más' });
    expect(await estadoEsperaVenta(v.id)).toMatchObject({ resumen: { tipo: 'de_mas', sobra: 2000 }, esperando: false });
  });

  test('confirmar a mano: con PIN de vendedor NO; con PIN de admin sí, y queda quién y cuándo', async () => {
    const LULO = await formaPorCorreo('Lulo');
    const v = await vender(4200, LULO);
    await expect(confirmarConPin(v.id, '1357')).rejects.toThrow('Ese PIN no es de un dueño o administrador.');
    await expect(confirmarConPin(v.id, '9999')).rejects.toThrow('Ese PIN no es de un dueño o administrador.');
    expect((await venta(v.id)).estadoPago).toBe('esperando');
    const antes = Date.now();
    expect(await confirmarConPin(v.id, '2580')).toBe('Rosa');
    const f = await venta(v.id);
    expect(f).toMatchObject({ estadoPago: 'confirmada', confirmadoPor: 'admin', confirmadoAdminId: admin.id });
    expect(f.confirmadoAt?.getTime()).toBeGreaterThanOrEqual(antes);
    await expect(confirmarConPin(v.id, '2580')).rejects.toThrow('ya no está esperando pago');
    expect(await estadoEsperaVenta(v.id)).toMatchObject({ tipo: 'cerrada' });
    expect((await cierresSinTransferencia('hoy')).find((c) => c.id === v.id))
      .toMatchObject({ como: 'Confirmada a mano con PIN', quien: 'Rosa', monto: 4200 });
  });

  test('anular: el stock vuelve UNA sola vez y un pago posterior no se le pega', async () => {
    const PSE = await formaPorCorreo('PSE');
    const gorra = await crearProducto({ nombre: 'Gorra', costo: 1000, precio: 3000, stock: 10, stockMin: 0 });
    const v = await vender(6000, PSE, gorra, 2);
    const stock = async () => (await getDb().select().from(products).where(eq(products.id, gorra)))[0].stock;
    expect(await stock()).toBe(8);
    const rep0 = await generarReporte('hoy');
    // Dos anulaciones a la vez: solo una gana.
    const r = await Promise.allSettled([
      anularVentaEsperando(v.id, vendedor.id, ''), anularVentaEsperando(v.id, vendedor.id, 'otra vez'),
    ]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(await stock()).toBe(10);
    await expect(anularVentaEsperando(v.id, vendedor.id, null)).rejects.toThrow('ya no está esperando pago');
    expect(await stock()).toBe(10);
    expect(await getDb().select().from(returns).where(eq(returns.saleId, v.id))).toHaveLength(1);
    expect((await venta(v.id)).estadoPago).toBe('anulada');
    expect(await tarjeta(v.id)).toBeUndefined();
    const rep1 = await generarReporte('hoy');
    expect(rep1.ingresos.total).toBe(rep0.ingresos.total);
    expect(rep1.ingresos.porConfirmar.monto).toBe(rep0.ingresos.porConfirmar.monto - 6000);
    const p = await llegaPago(6000, PSE);
    await procesarLocal();
    expect((await pagoDe(p)).ventaId).toBeNull();
    expect((await cierresSinTransferencia('hoy')).find((c) => c.id === v.id))
      .toMatchObject({ como: 'Anulada: No llegó el pago', quien: 'Pedro' });
  });

  test('cobrar de otra forma: cambia la forma, queda confirmada y entra al cajón', async () => {
    const MOVII = await formaPorCorreo('Movii');
    const v = await vender(7000, MOVII);
    const formas = (await formasParaCambiar(v.id)).map((f) => f.id);
    expect(formas).toContain('pm-efectivo');
    expect(formas).not.toContain('pm-fiado');
    expect(formas).not.toContain(MOVII);
    expect(formas).not.toContain('pm-Nequi'); // también se confirma por correo
    await expect(cobrarDeOtraForma(v.id, 'pm-fiado')).rejects.toThrow('no fiado');
    const caja0 = await resumenCajaHoy();
    await cobrarDeOtraForma(v.id, 'pm-efectivo');
    expect(await venta(v.id)).toMatchObject({
      estadoPago: 'confirmada', confirmadoPor: 'otra_forma', metodoPagoId: 'pm-efectivo', metodoPago: 'efectivo',
      metodoTipo: 'efectivo', formaEsperadaId: MOVII, synced: false,
    });
    const caja1 = await resumenCajaHoy();
    expect(caja1.efectivoEsperado).toBe(caja0.efectivoEsperado + 7000);
    expect(caja1.pendientesConfirmar.cantidad).toBe(caja0.pendientesConfirmar.cantidad - 1);
    await expect(cobrarDeOtraForma(v.id, 'pm-efectivo')).rejects.toThrow('ya no está esperando pago');
    expect(await estadoEsperaVenta(v.id)).toEqual({ tipo: 'no_espera' });
  });

  test('sin internet: siguen esperando (todo en SQLite); el tono de los 5 min suena una vez', async () => {
    const RAPPI = await formaPorCorreo('RappiPay');
    const v = await vender(2500, RAPPI);
    await expect(vueltaDePagos('tk')).rejects.toBeInstanceOf(SinConexion);
    await procesarLocal();
    expect((await venta(v.id)).estadoPago).toBe('esperando');
    // "Reiniciar": el panel se arma solo desde la base.
    expect(await tarjeta(v.id)).toMatchObject({ estadoPago: 'esperando' });
    expect(await tomarParaTono(Date.now() + TONO_MS - 5000)).toBe(0);
    expect(await tomarParaTono(Date.now() + TONO_MS + 1000)).toBeGreaterThan(0);
    expect(await tomarParaTono(Date.now() + TONO_MS + 2000)).toBe(0);
    expect((await contarEsperando(Date.now() + 11 * MIN)).enAlerta).toBeGreaterThan(0);
  });

  test('la web dice que el pago era de otra venta (409): la venta vuelve a esperar', async () => {
    const ALIA = await formaPorCorreo('Alia');
    const v = await vender(3100, ALIA);
    const p = await llegaPago(3100, ALIA);
    await procesarLocal();
    expect((await venta(v.id)).estadoPago).toBe('confirmada');
    await ejecutarTransaccion([sqlRespetarWeb(p, 'venta-de-otra-caja')]);
    await ajustarEstadosPago();
    expect(await venta(v.id)).toMatchObject({ estadoPago: 'esperando', confirmadoPor: null });
  });
});
