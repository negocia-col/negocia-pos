// PRP-033 · Fase 1: domicilios en la caja. Crear (con comanda a cocina),
// despachar, no entregado, anular con PIN y la lista "En la calle". El SQL de
// cada operación está en domicilios-sql.ts; liquidar está en liquidar-domicilio.ts.
import { and, asc, eq, inArray, isNotNull, isNull, ne, notInArray, or } from 'drizzle-orm';
import { getDb, ejecutarTransaccion } from '@/db';
import { customers, domicilios, pedidoItems, products, users } from '@/db/schema';
import { newId } from '@/shared/lib/id';
import { nombresPorId } from '@/db/consultas';
import { autorizarAdminPorPin } from '@/features/auth/services/users-repo';
import { avisarImpresora } from '@/features/impresoras/services/impresora-repo';
import { armarComanda } from '@/features/restaurante/lib/comanda';
import { limpiarDetalle } from '@/features/restaurante/lib/opciones';
import { limpiarNota, subtotalItems, validarCantidad, validarMotivo, type ItemCuenta } from '@/features/restaurante/lib/mesas';
import {
  calcularCambio, encabezadoDomicilio, totalACobrar, validarEntrega, validarPesos,
  type DatosEntrega, type EstadoDomicilio, type FormaPagoDomicilio, type ValorDomicilioDe,
} from '../lib/domicilios';
import {
  sqlAnular, sqlConfirmarTransferencia, sqlCrearDomicilio, sqlDespachar, sqlGuardarCliente, sqlNoEntregado,
  type ClienteDelDomicilio, type PlatoDomicilio,
} from './domicilios-sql';

/** Un domicilio como lo ve la caja. */
export interface Domicilio {
  id: string;
  pedidoId: string;
  clienteId: string | null;
  nombre: string;
  telefono: string;
  direccion: string;
  indicaciones: string | null;
  domiciliarioId: string | null;
  domiciliarioNombre: string | null;
  formaPago: FormaPagoDomicilio;
  metodoPagoId: string | null;
  pagaCon: number | null;
  baseCambio: number;
  valorDomicilio: number;
  valorDomicilioDe: ValorDomicilioDe | null;
  estado: EstadoDomicilio;
  motivo: string | null;
  pagoConfirmado: boolean;
  salioAt: Date | null;
  cuadreId: string | null;
  createdAt: Date;
  /** Los platos (anulados no: un domicilio no anula platos sueltos). */
  items: ItemCuenta[];
  /** Platos. El cliente paga subtotal + valor del domicilio. */
  subtotal: number;
  total: number;
  cambio: number | null;
}

type FilaDomicilio = typeof domicilios.$inferSelect;

async function armar(filas: FilaDomicilio[]): Promise<Domicilio[]> {
  if (filas.length === 0) return [];
  const db = getDb();
  const lineas = await db.select().from(pedidoItems)
    .where(and(inArray(pedidoItems.pedidoId, filas.map((f) => f.pedidoId)), ne(pedidoItems.estado, 'anulado')))
    .orderBy(asc(pedidoItems.createdAt));
  const [platos, quienes] = await Promise.all([
    nombresPorId(products, lineas.map((l) => l.productId)),
    nombresPorId(users, filas.map((f) => f.domiciliarioId)),
  ]);
  return filas.map((f) => {
    const items: ItemCuenta[] = lineas.filter((l) => l.pedidoId === f.pedidoId).map((l) => ({
      id: l.id, productId: l.productId, nombre: platos.get(l.productId) ?? 'Producto', cantidad: l.cantidad,
      precioUnit: l.precioUnit, detalle: l.detalle, nota: l.nota, estado: l.estado,
    }));
    const subtotal = subtotalItems(items);
    const total = totalACobrar(subtotal, f.valorDomicilio);
    return {
      id: f.id, pedidoId: f.pedidoId, clienteId: f.clienteId, nombre: f.nombre, telefono: f.telefono,
      direccion: f.direccion, indicaciones: f.indicaciones, domiciliarioId: f.domiciliarioId,
      domiciliarioNombre: f.domiciliarioId ? quienes.get(f.domiciliarioId) ?? null : null,
      formaPago: f.formaPago, metodoPagoId: f.metodoPagoId, pagaCon: f.pagaCon, baseCambio: f.baseCambio,
      valorDomicilio: f.valorDomicilio, valorDomicilioDe: f.valorDomicilioDe, estado: f.estado, motivo: f.motivo,
      pagoConfirmado: f.pagoId !== null, salioAt: f.salioAt, cuadreId: f.cuadreId, createdAt: f.createdAt,
      items, subtotal, total, cambio: f.pagaCon !== null && f.pagaCon >= total ? f.pagaCon - total : null,
    };
  });
}

/**
 * Los domicilios vivos: en preparación, en la calle o de vuelta, y los que ya
 * terminaron pero falta cuadrar con el domiciliario.
 */
export async function listarDomicilios(): Promise<Domicilio[]> {
  const filas = await getDb().select().from(domicilios)
    .where(or(
      notInArray(domicilios.estado, ['liquidado', 'anulado']),
      // Terminado y sin cuadrar. Un anulado antes de salir no espera cuadre.
      and(isNull(domicilios.cuadreId), isNotNull(domicilios.salioAt)),
    ))
    .orderBy(asc(domicilios.createdAt));
  return armar(filas);
}

export async function obtenerDomicilio(id: string): Promise<Domicilio | null> {
  const filas = await getDb().select().from(domicilios).where(eq(domicilios.id, id));
  return (await armar(filas))[0] ?? null;
}

export interface PlatoNuevo {
  productId: string;
  nombre: string;
  cantidad: number;
  precioUnit: number;
  detalle: string | null;
  nota?: string | null;
}

export interface DatosNuevoDomicilio extends DatosEntrega {
  /** Cliente escogido en el autocompletar (null = buscarlo por teléfono o crearlo). */
  clienteId: string | null;
  tomadoPor: { id: string; nombre: string } | null;
  platos: PlatoNuevo[];
  valorDomicilio: number;
  formaPago: FormaPagoDomicilio;
  metodoPagoId: string | null;
  pagaCon: number | null;
  baseCambio: number;
  domiciliarioId: string | null;
}

/** Platos limpios y vigentes en la carta de hoy (el SQL lo vuelve a exigir). */
async function validarPlatos(platos: PlatoNuevo[]): Promise<PlatoDomicilio[]> {
  if (platos.length === 0) throw new Error('El domicilio no tiene platos.');
  const ids = [...new Set(platos.map((p) => p.productId))];
  const filas = await getDb()
    .select({ id: products.id, activo: products.activo, hoy: products.disponibleHoy, insumo: products.esInsumo })
    .from(products).where(inArray(products.id, ids));
  return platos.map((p) => {
    const f = filas.find((x) => x.id === p.productId);
    if (!f || !f.activo || f.insumo) throw new Error(`"${p.nombre}" ya no está en la carta.`);
    if (!f.hoy) throw new Error(`Hoy no hay "${p.nombre}" (está apagado en la Carta de hoy).`);
    if (!Number.isFinite(p.precioUnit) || p.precioUnit < 0) throw new Error(`El precio de "${p.nombre}" no es válido.`);
    return {
      id: newId(), productId: p.productId, cantidad: validarCantidad(p.cantidad), precioUnit: p.precioUnit,
      detalle: limpiarDetalle(p.detalle), nota: limpiarNota(p.nota),
    };
  });
}

/** El cliente escogido, el que ya tenía ese teléfono, o uno nuevo. */
async function clienteDe(d: DatosNuevoDomicilio, entrega: ReturnType<typeof validarEntrega>): Promise<ClienteDelDomicilio> {
  const datos = { nombre: entrega.nombre, telefono: entrega.telefono, direccion: entrega.direccion };
  if (d.clienteId) return { id: d.clienteId, nuevo: false, ...datos };
  const [existente] = await getDb().select({ id: customers.id }).from(customers)
    .where(eq(customers.telefono, entrega.telefono)).limit(1);
  return existente ? { id: existente.id, nuevo: false, ...datos } : { id: newId(), nuevo: true, ...datos };
}

/**
 * Crea el domicilio y manda la comanda "DOMICILIO · María · 12:41" a cocina, en
 * UNA transacción (primero se guarda, luego imprime el trabajador en Rust).
 */
export async function crearDomicilio(d: DatosNuevoDomicilio): Promise<string> {
  const entrega = validarEntrega(d);
  const platos = await validarPlatos(d.platos);
  const valor = validarPesos(d.valorDomicilio, 'El valor del domicilio');
  const total = totalACobrar(subtotalItems(platos), valor);
  const pagaCon = d.formaPago === 'efectivo' ? d.pagaCon : null;
  calcularCambio(total, pagaCon);
  const cliente = await clienteDe(d, entrega);
  const ahora = Date.now();
  const texto = armarComanda({
    tipo: 'nueva', mesa: encabezadoDomicilio(entrega.nombre, new Date(ahora)), mesero: d.tomadoPor?.nombre ?? null,
    etiquetaMesero: 'Tomó', fecha: new Date(ahora),
    platos: platos.map((p, i) => ({ cantidad: p.cantidad, nombre: d.platos[i].nombre, detalle: p.detalle, nota: p.nota })),
  });
  const id = newId();
  await ejecutarTransaccion([
    sqlGuardarCliente(cliente, ahora),
    ...sqlCrearDomicilio({
      id, pedidoId: newId(), comandaId: newId(), tomadoPor: d.tomadoPor?.id ?? null, clienteId: cliente.id,
      ...entrega, domiciliarioId: d.domiciliarioId, formaPago: d.formaPago, metodoPagoId: d.metodoPagoId,
      pagaCon, baseCambio: validarPesos(d.baseCambio, 'La base para el cambio'), valorDomicilio: valor, texto, platos,
    }, ahora),
  ]).catch(siCambioLaCarta);
  avisarImpresora();
  return id;
}

function siCambioLaCarta(e: unknown): never {
  if (/NOT NULL constraint failed: comandas\.texto/.test(String(e))) {
    throw new Error('Un plato salió de la carta mientras se tomaba el domicilio. Revisa los platos.');
  }
  throw e;
}

/** Sale a la calle. Congela de quién es el valor del domicilio (fijo → negocio, externo → domiciliario). */
export async function despacharDomicilio(id: string, domiciliarioId: string, baseCambio: number): Promise<void> {
  const base = validarPesos(baseCambio, 'La base para el cambio');
  const ahora = Date.now();
  try {
    await ejecutarTransaccion([sqlDespachar(id, domiciliarioId, base, ahora)]);
  } catch (e) {
    if (/CHECK constraint failed/.test(String(e))) {
      throw new Error('Esa persona no está marcada como domiciliario (o está inactiva). Márcala en Negocio → Domicilios.');
    }
    throw e;
  }
  const [f] = await getDb().select({ salio: domicilios.salioAt, quien: domicilios.domiciliarioId })
    .from(domicilios).where(eq(domicilios.id, id));
  if (f?.salio?.getTime() !== ahora || f.quien !== domiciliarioId) throw new Error('Este domicilio ya había salido o se anuló.');
}

/** El cliente no recibió: el domiciliario vuelve con el pedido. Se anula luego con PIN. */
export async function marcarNoEntregado(id: string, motivo: string): Promise<void> {
  const razon = validarMotivo(motivo);
  await ejecutarTransaccion([sqlNoEntregado(id, razon)]);
  const [f] = await getDb().select({ estado: domicilios.estado }).from(domicilios).where(eq(domicilios.id, id));
  if (f?.estado !== 'no_entregado') throw new Error('Solo se marca "no entregado" un domicilio que salió.');
}

/**
 * Anula un domicilio con el PIN de un administrador y un motivo. Si aún no
 * había salido, la cocina recibe la comanda "ANULADO". No crea venta.
 */
export async function anularDomicilio(id: string, pinAdmin: string, motivo: string): Promise<void> {
  const razon = validarMotivo(motivo);
  const admin = await autorizarAdminPorPin(pinAdmin);
  if (!admin) throw new Error('PIN de administrador incorrecto.');
  const d = await obtenerDomicilio(id);
  if (!d) throw new Error('Ese domicilio no existe.');
  const ahora = Date.now();
  const texto = d.estado === 'preparando' && d.items.length > 0
    ? armarComanda({
        tipo: 'anulado', mesa: encabezadoDomicilio(d.nombre, d.createdAt), mesero: null, etiquetaMesero: 'Tomó',
        fecha: new Date(ahora), platos: d.items, motivo: razon, autorizo: admin.nombre,
      })
    : null;
  await ejecutarTransaccion(sqlAnular(id, admin.id, razon, texto, newId(), ahora));
  const [f] = await getDb().select({ estado: domicilios.estado, por: domicilios.anuladoPor })
    .from(domicilios).where(eq(domicilios.id, id));
  if (f?.estado !== 'anulado' || f.por !== admin.id) {
    throw new Error('No se pudo anular: el domicilio ya se liquidó o ya estaba anulado.');
  }
  if (texto) avisarImpresora();
}

/**
 * Enganche del PRP-032: la bandeja "Pagos recibidos" llama esto cuando un pago
 * del confirmador corresponde a ESTA transferencia. Un pago confirma una sola
 * cosa (pago_id UNIQUE). En la fase 1 nadie la llama.
 */
export async function confirmarTransferencia(id: string, pagoId: string, por: 'auto' | 'domiciliario' | 'cajero') {
  try {
    await ejecutarTransaccion([sqlConfirmarTransferencia(id, pagoId, por)]);
  } catch (e) {
    if (/UNIQUE constraint failed: domicilios\.pago_id/.test(String(e))) {
      throw new Error('Ese pago ya confirmó otro domicilio.');
    }
    throw e;
  }
  const [f] = await getDb().select({ pago: domicilios.pagoId }).from(domicilios).where(eq(domicilios.id, id));
  if (f?.pago !== pagoId) throw new Error('No se pudo confirmar: el domicilio no es por transferencia o ya tenía pago.');
}
