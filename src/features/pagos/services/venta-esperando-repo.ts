// PRP-032 (ajuste del dueño): ventas "esperando pago". Lo que lee el panel
// lateral y las tres salidas del cajero: cobrar de otra forma, confirmar con el
// PIN de un admin y anular. El SQL está en estado-pago-sql.ts; las reglas
// puras en lib/venta-esperando.ts. Todo vive en SQLite: si la caja se reinicia,
// las ventas siguen esperando en el panel.
import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { getDb, ejecutarTransaccion } from '@/db';
import { paymentMethods, sales, ventasEsperaTono } from '@/db/schema';
import { autorizarAdminPorPin } from '@/features/auth/services/users-repo';
import { armarDevolucion, lineasDevolvibles } from '@/features/devoluciones/services/returns-repo';
import { listarFormasDeCobro, type FormaDeCobro } from '@/features/negocio/services/payment-methods-repo';
import {
  POR_QUE_SIN_OTRA_FORMA, TONO_HASTA_MS, etapaDe, formasParaOtraForma, puedeCobrarDeOtraForma, ventasParaTono,
} from '../lib/venta-esperando';
import {
  sqlAjustarEstadosPago, sqlCandadoAnular, sqlCobrarDeOtraForma, sqlConfirmarConAdmin, sqlMarcarAnulada, sqlMarcarTono,
} from './estado-pago-sql';
import { formasPorCorreo } from './espera-repo';

const YA_NO_ESPERA = 'Esta venta ya no está esperando pago (se confirmó o se anuló).';

/** Confirma solas las ventas que los pagos asignados ya cubren (y reabre las que perdieron su pago). */
export async function ajustarEstadosPago(ahora: number = Date.now()): Promise<void> {
  await ejecutarTransaccion(sqlAjustarEstadosPago(ahora));
}

async function estadoDe(ventaId: string) {
  const [v] = await getDb().select({
    estadoPago: sales.estadoPago, confirmadoPor: sales.confirmadoPor, adminId: sales.confirmadoAdminId,
    formaId: sales.metodoPagoId, confirmadoAt: sales.confirmadoAt,
    pagado: sql<number>`COALESCE((SELECT SUM(p.monto) FROM pagos_recibidos p WHERE p.venta_id = ${sql.raw('"sales"."id"')}), 0)`,
  }).from(sales).where(eq(sales.id, ventaId));
  return v ? { ...v, pagado: Number(v.pagado ?? 0) } : null;
}

/**
 * ¿Ganó MI escritura? La sentencia lleva la condición adentro; para saber si fue
 * la mía, `confirmado_at` debe ser justo mi `ahora` (otra que ganó antes dejó su hora).
 */
const fueMia = (v: { confirmadoAt: Date | null } | null, ahora: number) => v?.confirmadoAt?.getTime() === ahora;

/** Las formas a las que se puede pasar esta venta ("cobrar de otra forma"). */
export async function formasParaCambiar(ventaId: string): Promise<FormaDeCobro[]> {
  const [formas, porCorreo, v] = await Promise.all([listarFormasDeCobro(true), formasPorCorreo(), estadoDe(ventaId)]);
  return formasParaOtraForma(formas, porCorreo, v?.formaId ?? null);
}

/** "Cobrar de otra forma": la venta cambia de forma y queda confirmada. Lanza un Error legible. */
export async function cobrarDeOtraForma(ventaId: string, formaId: string, ahora: number = Date.now()): Promise<void> {
  const [forma] = await getDb().select().from(paymentMethods).where(eq(paymentMethods.id, formaId));
  if (!forma || !forma.activo || forma.tipo === 'fiado') throw new Error('Escoge una forma de cobro activa (no fiado).');
  if ((await formasPorCorreo()).has(forma.id)) {
    throw new Error('Esa forma también se confirma por correo: la venta seguiría esperando.');
  }
  if ((await estadoDe(ventaId))?.estadoPago !== 'esperando') throw new Error(YA_NO_ESPERA);
  const legacy = forma.tipo === 'efectivo' ? 'efectivo' : 'transferencia';
  await ejecutarTransaccion([sqlCobrarDeOtraForma(ventaId, { id: forma.id, tipo: forma.tipo, legacy }, ahora)]);
  const v = await estadoDe(ventaId);
  if (v?.confirmadoPor === 'otra_forma' && v.formaId === forma.id && fueMia(v, ahora)) return;
  throw new Error(v && v.estadoPago === 'esperando' && !puedeCobrarDeOtraForma(v.pagado) ? POR_QUE_SIN_OTRA_FORMA : YA_NO_ESPERA);
}

/** Confirmar a mano: SOLO con el PIN de un dueño o administrador. Devuelve quién confirmó. */
export async function confirmarConPin(ventaId: string, pin: string, ahora: number = Date.now()): Promise<string> {
  const admin = await autorizarAdminPorPin(pin.trim());
  if (!admin) throw new Error('Ese PIN no es de un dueño o administrador.');
  // Aviso rápido; la condición que manda va dentro del UPDATE.
  if ((await estadoDe(ventaId))?.estadoPago !== 'esperando') throw new Error(YA_NO_ESPERA);
  await ejecutarTransaccion([sqlConfirmarConAdmin(ventaId, admin.id, ahora)]);
  const v = await estadoDe(ventaId);
  if (v?.confirmadoPor !== 'admin' || v.adminId !== admin.id || !fueMia(v, ahora)) throw new Error(YA_NO_ESPERA);
  return admin.nombre;
}

/**
 * Anular: el flujo de devolución de siempre (devuelve TODO lo que queda por
 * devolver y repone el stock) en UNA transacción con el candado: si la venta ya
 * no espera (o ya se anuló), no se guarda nada y el stock no se toca.
 */
export async function anularVentaEsperando(
  ventaId: string, vendedorId: string | null, motivo: string | null, ahora: number = Date.now()
): Promise<void> {
  const razon = motivo?.trim() || 'No llegó el pago';
  const items = (await lineasDevolvibles(ventaId))
    .filter((l) => l.devolvible > 0)
    .map((l) => ({ saleItemId: l.saleItemId, productId: l.productId, cantidad: l.devolvible }));
  const devolucion = items.length > 0 ? await armarDevolucion(ventaId, items, razon, vendedorId) : [];
  try {
    await ejecutarTransaccion([sqlCandadoAnular(ventaId, ahora, vendedorId, razon), sqlMarcarAnulada(ventaId, ahora), ...devolucion]);
  } catch (e) {
    if ((await estadoDe(ventaId))?.estadoPago !== 'esperando') throw new Error(YA_NO_ESPERA);
    throw e;
  }
}

/** Cuántas ventas cumplieron 5 min esperando y aún no sonaron; quedan marcadas (el tono suena una vez). */
export async function tomarParaTono(ahora: number = Date.now()): Promise<number> {
  const filas = await getDb().select({ id: sales.id, fecha: sales.fecha }).from(sales)
    .where(and(eq(sales.estadoPago, 'esperando'), gte(sales.fecha, new Date(ahora - TONO_HASTA_MS))));
  if (filas.length === 0) return 0;
  const sonadas = await getDb().select({ id: ventasEsperaTono.ventaId }).from(ventasEsperaTono)
    .where(inArray(ventasEsperaTono.ventaId, filas.map((f) => f.id)));
  const para = ventasParaTono(filas.map((f) => ({ id: f.id, fecha: f.fecha.getTime() })), new Set(sonadas.map((s) => s.id)), ahora);
  if (para.length > 0) await ejecutarTransaccion(para.map((v) => sqlMarcarTono(v.id, ahora)));
  return para.length;
}

/** Cuántas ventas esperan pago y cuántas pasaron los 10 min (para el botón "Pagos"). */
export async function contarEsperando(ahora: number = Date.now()): Promise<{ cantidad: number; enAlerta: number }> {
  const filas = await getDb().select({ fecha: sales.fecha }).from(sales).where(eq(sales.estadoPago, 'esperando'));
  return {
    cantidad: filas.length,
    enAlerta: filas.filter((f) => etapaDe({ fecha: f.fecha.getTime(), estadoPago: 'esperando' }, ahora) === 'alerta').length,
  };
}
