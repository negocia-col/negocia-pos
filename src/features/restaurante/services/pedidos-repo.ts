// PRP-030 · Fase 3: la cuenta abierta de una mesa. El SQL de cada operación
// está en pedidos-sql.ts (fuente única que el servidor Rust de la fase 5 repite).
import { and, asc, eq } from 'drizzle-orm';
import { getDb, ejecutarTransaccion } from '@/db';
import { comandas, mesas, pedidoItems, pedidos, products, users } from '@/db/schema';
import { newId } from '@/shared/lib/id';
import { nombresPorId } from '@/db/consultas';
import { autorizarAdminPorPin } from '@/features/auth/services/users-repo';
import { avisarImpresora } from '@/features/impresoras/services/impresora-repo';
import { limpiarDetalle } from '../lib/opciones';
import { armarComanda, tipoDeEnvio } from '../lib/comanda';
import { limpiarNota, validarCantidad, validarMotivo, type ItemCuenta } from '../lib/mesas';
import {
  sqlAbrirCuenta,
  sqlAgregarItem,
  sqlAnular,
  sqlCantidadBorrador,
  sqlComandaAnulado,
  sqlEnviarConComanda,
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
  const [p] = await getDb()
    .select()
    .from(pedidos)
    .where(and(eq(pedidos.mesaId, mesaId), eq(pedidos.estado, 'abierto')));
  return p ? armarCuenta(p) : null;
}

/** La cuenta por su id, solo si sigue abierta. */
async function cuentaAbierta(pedidoId: string): Promise<CuentaMesa | null> {
  const [p] = await getDb()
    .select()
    .from(pedidos)
    .where(and(eq(pedidos.id, pedidoId), eq(pedidos.estado, 'abierto')));
  return p ? armarCuenta(p) : null;
}

async function armarCuenta(p: typeof pedidos.$inferSelect): Promise<CuentaMesa> {
  const db = getDb();
  const [[mesa], filas] = await Promise.all([
    // PRP-033: un domicilio no tiene mesa (no se abre por aquí, pero no debe romper).
    db.select({ nombre: mesas.nombre }).from(mesas).where(eq(mesas.id, p.mesaId ?? '')),
    db.select().from(pedidoItems).where(eq(pedidoItems.pedidoId, p.id)).orderBy(asc(pedidoItems.createdAt)),
  ]);
  const [nombres, mesero] = await Promise.all([
    nombresPorId(products, filas.map((f) => f.productId)),
    nombresPorId(users, [p.meseroId]),
  ]);
  return {
    pedidoId: p.id,
    mesaId: p.mesaId ?? '',
    mesaNombre: mesa?.nombre ?? (p.tipo === 'domicilio' ? 'Domicilio' : 'Mesa'),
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
    .select({ nombre: products.nombre, activo: products.activo, hoy: products.disponibleHoy, insumo: products.esInsumo })
    .from(products)
    .where(eq(products.id, p.productId));
  // PRP-030 f6: un insumo de cocina no es un plato.
  if (!prod || !prod.activo || prod.insumo) throw new Error('Ese plato ya no está en la carta.');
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

/** Los choques esperados de las guardias (ver pedidos-sql.ts 3 y 4) en palabras. */
function siCambioLaCuenta(e: unknown): never {
  const msg = e instanceof Error ? e.message : String(e);
  if (/FOREIGN KEY|NOT NULL/i.test(msg)) {
    throw new Error('La cuenta cambió mientras se enviaba a cocina. Revisa los platos y vuelve a enviar.');
  }
  throw e;
}

/**
 * Envía a cocina los platos sin enviar: en UNA transacción los pasa a 'enviado'
 * y encola la comanda con su texto (nueva o adición). Primero se guarda, luego
 * se imprime (el trabajador en Rust): un pedido nunca se pierde por el papel.
 * Sin borradores no hace nada. Devuelve los platos que salieron.
 */
export async function enviarACocina(pedidoId: string): Promise<ItemCuenta[]> {
  const cuenta = await cuentaAbierta(pedidoId);
  if (!cuenta) throw new Error('Esta cuenta ya se cerró.');
  const nuevos = cuenta.items.filter((it) => it.estado === 'borrador');
  if (nuevos.length === 0) return [];
  const ahora = Date.now();
  const comandaId = newId();
  const tipo = tipoDeEnvio(cuenta.items.some((it) => it.estado !== 'borrador'));
  const texto = armarComanda({
    tipo, mesa: cuenta.mesaNombre, mesero: cuenta.meseroNombre, fecha: new Date(ahora), platos: nuevos,
  });
  await ejecutarTransaccion(sqlEnviarConComanda({ pedidoId, comandaId, tipo, texto, platos: nuevos }, ahora)).catch(
    siCambioLaCuenta
  );
  const [c] = await getDb().select({ id: comandas.id }).from(comandas).where(eq(comandas.id, comandaId));
  if (!c) throw new Error('No se pudo enviar a cocina: la cuenta cambió o ya se cerró.');
  avisarImpresora();
  return nuevos.map((it) => ({ ...it, estado: 'enviado' }));
}

/** Texto de la comanda 'anulado' de un plato enviado (null si ya no está en una cuenta abierta). */
async function comandaDeAnulado(itemId: string, motivo: string, autorizo: string, ahora: number) {
  const [it] = await getDb().select({ pedidoId: pedidoItems.pedidoId }).from(pedidoItems).where(eq(pedidoItems.id, itemId));
  const cuenta = it ? await cuentaAbierta(it.pedidoId) : null;
  const plato = cuenta?.items.find((x) => x.id === itemId);
  if (!cuenta || !plato) return null;
  return armarComanda({
    tipo: 'anulado', mesa: cuenta.mesaNombre, mesero: cuenta.meseroNombre, fecha: new Date(ahora),
    platos: [plato], motivo, autorizo,
  });
}

/**
 * Anula un plato YA enviado a cocina. Exige el PIN de un administrador y un
 * motivo; el plato no se borra: queda 'anulado' con quién, por qué y cuándo
 * (Actividad). En la misma transacción se encola la comanda "ANULADO".
 */
export async function anularPlato(itemId: string, pinAdmin: string, motivo: string): Promise<void> {
  const razon = validarMotivo(motivo);
  const admin = await autorizarAdminPorPin(pinAdmin);
  if (!admin) throw new Error('PIN de administrador incorrecto.');
  const ahora = Date.now();
  const texto = await comandaDeAnulado(itemId, razon, admin.nombre, ahora);
  await ejecutarTransaccion([
    sqlAnular(itemId, admin.id, razon, ahora),
    ...(texto ? [sqlComandaAnulado(newId(), itemId, admin.id, texto, ahora)] : []),
  ]);
  const [it] = await getDb()
    .select({ estado: pedidoItems.estado, por: pedidoItems.anuladoPor })
    .from(pedidoItems)
    .where(eq(pedidoItems.id, itemId));
  if (it?.estado !== 'anulado' || it.por !== admin.id) {
    throw new Error('No se pudo anular: el plato ya no está enviado o la cuenta ya se cerró.');
  }
  avisarImpresora();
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
