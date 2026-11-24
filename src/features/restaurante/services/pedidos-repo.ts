// PRP-030 · Fase 3: la cuenta abierta de una mesa. El SQL de cada operación
// está en pedidos-sql.ts (fuente única que el servidor Rust de la fase 5 repite).
import { and, asc, eq } from 'drizzle-orm';
import { getDb, ejecutarTransaccion } from '@/db';
import { mesas, pedidoItems, pedidos, products, users } from '@/db/schema';
import { newId } from '@/shared/lib/id';
import { nombresPorId } from '@/db/consultas';
import { autorizarAdminPorPin } from '@/features/auth/services/users-repo';
import { limpiarDetalle } from '../lib/opciones';
import { limpiarNota, validarCantidad, validarMotivo, type ItemCuenta } from '../lib/mesas';
import {
  sqlAbrirCuenta,
  sqlAgregarItem,
  sqlAnular,
  sqlCantidadBorrador,
  sqlEnviar,
  sqlLiberar,
  sqlMoverCuenta,
  sqlNotaBorrador,
  sqlQuitarBorrador,
} from './pedidos-sql';

export interface CuentaMesa {
  pedidoId: string;
  mesaId: string;
  mesaNombre: string;
  meseroId: string | null;
  meseroNombre: string | null;
  abiertoAt: Date;
  /** Todos los platos, anulados incluidos (se ven tachados), en el orden en que se pidieron. */
  items: ItemCuenta[];
}

/** La cuenta abierta de una mesa, o null si está libre. */
export async function cuentaDeMesa(mesaId: string): Promise<CuentaMesa | null> {
  const db = getDb();
  const [p] = await db
    .select()
    .from(pedidos)
    .where(and(eq(pedidos.mesaId, mesaId), eq(pedidos.estado, 'abierto')));
  if (!p) return null;
  const [[mesa], filas] = await Promise.all([
    db.select({ nombre: mesas.nombre }).from(mesas).where(eq(mesas.id, mesaId)),
    db.select().from(pedidoItems).where(eq(pedidoItems.pedidoId, p.id)).orderBy(asc(pedidoItems.createdAt)),
  ]);
  const [nombres, mesero] = await Promise.all([
    nombresPorId(products, filas.map((f) => f.productId)),
    nombresPorId(users, [p.meseroId]),
  ]);
  return {
    pedidoId: p.id,
    mesaId,
    mesaNombre: mesa?.nombre ?? 'Mesa',
    meseroId: p.meseroId,
    meseroNombre: p.meseroId ? mesero.get(p.meseroId) ?? null : null,
    abiertoAt: p.abiertoAt,
    items: filas.map((f) => ({
      id: f.id,
      productId: f.productId,
      nombre: nombres.get(f.productId) ?? 'Producto',
      cantidad: f.cantidad,
      precioUnit: f.precioUnit,
      detalle: f.detalle,
      nota: f.nota,
      estado: f.estado,
    })),
  };
}

export interface PlatoAAgregar {
  mesaId: string;
  /** Quien abre la cuenta (si ya estaba abierta, se queda el primero). */
  meseroId: string | null;
  productId: string;
  cantidad: number;
  /** Precio unitario con los extras de las opciones ya sumados. */
  precioUnit: number;
  detalle: string | null;
  nota?: string | null;
}

/** Agrega un plato en 'borrador' a la mesa; abre la cuenta si estaba libre. Una transacción. */
export async function agregarPlato(p: PlatoAAgregar): Promise<string> {
  validarCantidad(p.cantidad);
  if (!Number.isFinite(p.precioUnit) || p.precioUnit < 0) throw new Error('El precio del plato no es válido.');
  const [prod] = await getDb()
    .select({ nombre: products.nombre, activo: products.activo, hoy: products.disponibleHoy })
    .from(products)
    .where(eq(products.id, p.productId));
  if (!prod || !prod.activo) throw new Error('Ese plato ya no está en la carta.');
  if (!prod.hoy) throw new Error(`Hoy no hay "${prod.nombre}" (está apagado en la Carta de hoy).`);
  const ahora = Date.now();
  const id = newId();
  await ejecutarTransaccion([
    sqlAbrirCuenta(newId(), p.mesaId, p.meseroId, ahora),
    sqlAgregarItem(
      {
        id,
        mesaId: p.mesaId,
        productId: p.productId,
        cantidad: p.cantidad,
        precioUnit: p.precioUnit,
        detalle: limpiarDetalle(p.detalle),
        nota: limpiarNota(p.nota),
      },
      ahora
    ),
  ]);
  return id;
}

export async function cambiarCantidadBorrador(itemId: string, cantidad: number): Promise<void> {
  await ejecutarTransaccion([sqlCantidadBorrador(itemId, validarCantidad(cantidad))]);
}

export async function cambiarNotaBorrador(itemId: string, nota: string | null): Promise<void> {
  await ejecutarTransaccion([sqlNotaBorrador(itemId, limpiarNota(nota))]);
}

/** Quita un plato que aún no se envió a cocina (lo enviado no se toca aquí). */
export async function quitarBorrador(itemId: string): Promise<void> {
  await ejecutarTransaccion([sqlQuitarBorrador(itemId)]);
}

/**
 * Pasa los borradores de la cuenta a 'enviado' y devuelve los platos enviados.
 * PUNTO DE ENGANCHE de la fase 4: aquí se arma e imprime la comanda (primero se
 * guarda el envío, luego se imprime: un pedido nunca se pierde por el papel).
 */
export async function enviarACocina(pedidoId: string): Promise<ItemCuenta[]> {
  const ahora = Date.now();
  await ejecutarTransaccion([sqlEnviar(pedidoId, ahora)]);
  const db = getDb();
  const filas = await db
    .select()
    .from(pedidoItems)
    .where(and(eq(pedidoItems.pedidoId, pedidoId), eq(pedidoItems.enviadoAt, new Date(ahora))));
  const nombres = await nombresPorId(products, filas.map((f) => f.productId));
  return filas.map((f) => ({ ...f, nombre: nombres.get(f.productId) ?? 'Producto' }));
}

/**
 * Anula un plato YA enviado a cocina. Exige el PIN de un administrador y un
 * motivo; el plato no se borra: queda 'anulado' con quién, por qué y cuándo (Actividad).
 */
export async function anularPlato(itemId: string, pinAdmin: string, motivo: string): Promise<void> {
  const razon = validarMotivo(motivo);
  const admin = await autorizarAdminPorPin(pinAdmin);
  if (!admin) throw new Error('PIN de administrador incorrecto.');
  await ejecutarTransaccion([sqlAnular(itemId, admin.id, razon, Date.now())]);
  const [it] = await getDb()
    .select({ estado: pedidoItems.estado, por: pedidoItems.anuladoPor })
    .from(pedidoItems)
    .where(eq(pedidoItems.id, itemId));
  if (it?.estado !== 'anulado' || it.por !== admin.id) {
    throw new Error('No se pudo anular: el plato ya no está enviado o la cuenta ya se cerró.');
  }
}

/** Libera la mesa (cuenta abierta por error): solo si no tiene platos enviados vivos. */
export async function liberarMesa(pedidoId: string): Promise<void> {
  await ejecutarTransaccion([sqlLiberar(pedidoId, Date.now())]);
  const [p] = await getDb().select({ estado: pedidos.estado }).from(pedidos).where(eq(pedidos.id, pedidoId));
  if (p?.estado === 'abierto') {
    throw new Error('La mesa tiene platos enviados a cocina: cóbrala, o anúlalos con PIN de administrador.');
  }
}

/** Pasa la cuenta a otra mesa libre. */
export async function moverCuenta(pedidoId: string, mesaDestino: string): Promise<void> {
  try {
    await ejecutarTransaccion([sqlMoverCuenta(pedidoId, mesaDestino)]);
  } catch {
    throw new Error('Esa mesa ya tiene una cuenta abierta. Escoge una mesa libre.');
  }
  const [p] = await getDb().select({ mesaId: pedidos.mesaId }).from(pedidos).where(eq(pedidos.id, pedidoId));
  if (p?.mesaId !== mesaDestino) throw new Error('No se pudo cambiar de mesa: la cuenta ya se cerró.');
}
