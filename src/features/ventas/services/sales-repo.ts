import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { getDb, ejecutarTransaccion, type QueryConstruible } from '@/db';
import { sales, saleItems, users, customers, products, credits } from '@/db/schema';
import { newId } from '@/shared/lib/id';
import { avisarVentaRegistrada } from '@/shared/lib/eventos-venta';
import { nombresPorId } from '@/db/consultas';
import { calcularTotal, subtotalLinea } from '../lib/totales';
import { exigirEntero, movimientoSiManejaStock } from '@/features/inventario/services/movimientos';
import { limpiarDetalle } from '@/features/restaurante/lib/opciones';
import { sqlCerrarCuenta, sqlPropinaDeLaCuenta, type VentaDeMesa } from '@/features/restaurante/services/pedidos-sql';
import type { TipoPago } from '@/features/negocio/services/payment-methods-repo';
import {
  sqlMarcarLiquidado,
  sqlValorDomicilioDeLaVenta,
} from '@/features/domicilios/services/domicilios-sql';

export type MetodoPago = 'efectivo' | 'transferencia' | 'credito';

/**
 * El enum viejo que le corresponde a un tipo. El puente y la historia siguen
 * leyendo `metodo_pago`, así que se sigue escribiendo mientras exista.
 */
export function metodoLegacy(tipo: TipoPago): MetodoPago {
  if (tipo === 'efectivo') return 'efectivo';
  if (tipo === 'fiado') return 'credito';
  return 'transferencia'; // transferencia y tarjeta
}

/** Una línea del carrito lista para cobrar. */
export interface ItemCarrito {
  productId: string;
  nombre: string;
  cantidad: number;
  precioUnit: number;
  /** Precio del inventario al agregar. Solo para avisar si el cajero dijo otro. */
  precioLista?: number;
  /** El precio vino de la voz o del texto dictado, no del inventario. */
  precioDicho?: boolean;
  /**
   * PRP-030: opciones escogidas y texto del día ("Fríjol · Res (+$ 2.000)").
   * Con detalle, el mismo plato con opciones distintas va en líneas distintas.
   */
  detalle?: string | null;
}

export interface NuevaVenta {
  vendedorId: string | null;
  clienteId: string | null;
  metodoPago: MetodoPago;
  metodoPagoId?: string | null;
  metodoTipo?: string | null;
  esCredito?: boolean;
  items: ItemCarrito[];
  /** PRP-030: cobro de la cuenta de una mesa (propina aparte, fuera del total). */
  mesa?: VentaDeMesa;
  /**
   * PRP-033: liquidar un domicilio. Va CON `mesa` (su pedido se cierra igual que
   * una mesa) y el valor del domicilio queda aparte del total, como la propina.
   */
  domicilio?: VentaDeDomicilio;
}

/** PRP-033: lo que la venta guarda del domicilio que liquida. */
export interface VentaDeDomicilio {
  domicilioId: string;
  domiciliarioNombre: string | null;
  /** Solo para el recibo: el guardado sale del domicilio liquidado (ver domicilios-sql 5c). */
  valorDomicilio: number;
  valorDomicilioDe: 'negocio' | 'domiciliario' | null;
  metodoPagoId: string | null;
}

/** Lo que se devuelve tras cobrar, para imprimir el recibo. */
export interface VentaRegistrada {
  id: string;
  /** Número de factura corrido (No. 000123). */
  consecutivo: number | null;
  fecha: Date;
  total: number;
  metodoPago: MetodoPago;
  items: ItemCarrito[];
  /** PRP-030: solo en ventas de mesa. La propina NO está dentro de `total`. */
  mesaNombre?: string | null;
  meseroNombre?: string | null;
  propina?: number;
  /** PRP-033: solo en domicilios. El valor del domicilio NO está dentro de `total`. */
  canal?: 'domicilio' | null;
  domiciliarioNombre?: string | null;
  valorDomicilio?: number;
  /** PRP-032 (0029): 'esperando' = se cobró con una forma que se confirma por correo. */
  estadoPago?: 'esperando' | null;
}

/**
 * PRP-032 (0029): la venta queda ESPERANDO su pago si se cobra (no fiado) con
 * una forma que se confirma por correo (ya le llegó algún pago). Un domicilio
 * cuya transferencia ya se confirmó no espera. Se decide DENTRO del INSERT.
 */
function estadoPagoAlVender(formaId: string | null, esCredito: boolean, domicilioId: string | null) {
  if (!formaId || esCredito) return null;
  const domicilioPagado = domicilioId
    ? sql` AND NOT EXISTS (SELECT 1 FROM domicilios d WHERE d.id = ${domicilioId} AND d.pago_id IS NOT NULL)`
    : sql``;
  return sql`(CASE WHEN EXISTS (SELECT 1 FROM pagos_recibidos p WHERE p.forma_pos_id = ${formaId})${domicilioPagado}
              THEN 'esperando' END)`;
}

/** PRP-033: columnas de la venta de un domicilio (el valor, solo si quedó liquidado por ESTA venta). */
function camposDomicilio(d: VentaDeDomicilio, saleId: string) {
  return {
    canal: 'domicilio' as const,
    domiciliarioNombre: d.domiciliarioNombre,
    valorDomicilio: sqlValorDomicilioDeLaVenta(d.domicilioId, saleId),
    valorDomicilioDe: d.valorDomicilioDe,
    mesaNombre: null,
    meseroNombre: null,
  };
}

export interface Venta {
  id: string;
  consecutivo: number | null;
  fecha: Date;
  vendedorId: string | null;
  vendedorNombre: string | null;
  clienteId: string | null;
  clienteNombre: string | null;
  total: number;
  metodoPago: string;
  /** Tipo de la forma de cobro (null en ventas muy viejas, anteriores al catálogo). */
  metodoTipo: string | null;
  esCredito: boolean;
  numItems: number;
  /** PRP-030: venta de mesa (null = mostrador) y su propina (fuera de total). */
  mesaNombre: string | null;
  meseroNombre: string | null;
  propina: number;
  /** PRP-032 (0029): null = normal; 'esperando' | 'confirmada' | 'anulada'. */
  estadoPago: string | null;
}

export interface LineaVenta {
  nombre: string;
  detalle: string | null;
  cantidad: number;
  precioUnit: number;
  subtotal: number;
}

/** Líneas de la venta + descuento de stock (y su movimiento) de cada una. */
function queriesDeLineas(saleId: string, items: ItemCarrito[]): QueryConstruible[] {
  const db = getDb();
  return items.flatMap((it) => [
    db.insert(saleItems).values({
      id: newId(),
      saleId,
      productId: it.productId,
      cantidad: it.cantidad,
      precioUnit: it.precioUnit,
      // Costo de hoy congelado en la línea: la ganancia histórica no cambia si el costo sube.
      costoUnit: sql`(SELECT costo FROM products WHERE id = ${it.productId})`,
      subtotal: subtotalLinea(it),
      detalle: limpiarDetalle(it.detalle),
    }),
    // Descuento relativo en SQL (no leer-luego-escribir): el stock nunca baja de 0.
    // El producto NO se marca para re-subir: a la nube viaja el movimiento.
    // PRP-030: un plato (maneja_stock = 0) no descuenta ni deja movimiento; la
    // condición va dentro de la misma sentencia.
    db
      .update(products)
      .set({ stock: sql`MAX(0, ${products.stock} - ${it.cantidad})` })
      .where(and(eq(products.id, it.productId), eq(products.manejaStock, true))),
    movimientoSiManejaStock(it.productId, -it.cantidad, 'venta', saleId),
  ]);
}

/**
 * Registra una venta: inserta la venta, sus líneas y descuenta el stock de cada producto.
 * Devuelve los datos para el recibo. Un solo cajero por instalación → operaciones secuenciales.
 * PRP-030: con `data.mesa` es el cobro de una mesa: la cuenta se cierra en la
 * MISMA transacción y, si otro ya la cobró, la venta no se crea (ver pedidos-sql.ts).
 */
export async function registrarVenta(
  data: NuevaVenta,
  /** Queries extra que se aplican dentro de la MISMA transacción (p. ej. marcar una cotización). */
  extras: QueryConstruible[] = []
): Promise<VentaRegistrada> {
  if (data.items.length === 0) throw new Error('La venta no tiene productos');
  for (const it of data.items) exigirEntero(it.cantidad, `La cantidad de "${it.nombre}"`);
  const db = getDb();
  const fecha = new Date();
  const total = calcularTotal(data.items);
  const saleId = newId();
  const mesa = data.mesa;
  const dom = mesa ? data.domicilio : undefined;

  // Todo en una sola transacción: (cuenta de la mesa) + venta + líneas + stock
  // (+ crédito si es fiada). Si algo falla a medias, no se guarda nada (rollback en Rust).
  const queries: QueryConstruible[] = [
    ...(mesa ? sqlCerrarCuenta(mesa, saleId, fecha.getTime()) : []),
    ...(dom ? [sqlMarcarLiquidado(dom.domicilioId, saleId, dom.metodoPagoId, fecha.getTime())] : []),
    db.insert(sales).values({
      id: saleId,
      // Numeración corrida asignada por la base dentro de la misma transacción.
      consecutivo: sql`(SELECT COALESCE(MAX(consecutivo), 0) + 1 FROM sales)`,
      fecha,
      vendedorId: data.vendedorId,
      clienteId: data.clienteId,
      total,
      metodoPago: data.metodoPago,
      metodoPagoId: data.metodoPagoId ?? null,
      metodoTipo: (data.metodoTipo ?? null) as 'efectivo' | 'transferencia' | 'tarjeta' | 'fiado' | null,
      esCredito: data.esCredito ?? false,
      estadoPago: estadoPagoAlVender(data.metodoPagoId ?? null, data.esCredito ?? false, dom?.domicilioId ?? null),
      ...(mesa && {
        mesaNombre: mesa.mesaNombre,
        meseroNombre: mesa.meseroNombre,
        propina: sqlPropinaDeLaCuenta(mesa.pedidoId, saleId, mesa.propina),
      }),
      ...(dom && camposDomicilio(dom, saleId)),
    }),
    ...queriesDeLineas(saleId, data.items),
  ];

  // Venta fiada: abre el crédito del cliente con el saldo completo por cobrar.
  if ((data.esCredito ?? false) && data.clienteId) {
    queries.push(
      db.insert(credits).values({
        id: newId(), clienteId: data.clienteId, saleId, montoTotal: total, saldo: total, estado: 'activo', createdAt: fecha,
      })
    );
  }
  queries.push(...extras);
  await ejecutarTransaccion(queries);
  // PRP-032: el cruce con los pagos recibidos corre también al registrar la venta.
  avisarVentaRegistrada(saleId);

  // El número quedó asignado dentro de la transacción: se lee para el recibo.
  const [fila] = await db.select({ consecutivo: sales.consecutivo, estadoPago: sales.estadoPago })
    .from(sales).where(eq(sales.id, saleId));
  return {
    id: saleId,
    consecutivo: fila?.consecutivo ?? null,
    fecha,
    total,
    metodoPago: data.metodoPago,
    items: data.items,
    estadoPago: fila?.estadoPago === 'esperando' ? 'esperando' : null,
    ...(mesa && !dom && { mesaNombre: mesa.mesaNombre, meseroNombre: mesa.meseroNombre, propina: mesa.propina }),
    ...(dom && { canal: 'domicilio' as const, domiciliarioNombre: dom.domiciliarioNombre, valorDomicilio: dom.valorDomicilio }),
  };
}

/** Historial de ventas (más recientes primero) con el nombre del vendedor y del cliente. */
export async function listarVentas(limite = 100): Promise<Venta[]> {
  const db = getDb();
  const filas = await db.select().from(sales).orderBy(desc(sales.fecha)).limit(limite);
  if (filas.length === 0) return [];

  const [vendedores, clientes, items] = await Promise.all([
    nombresPorId(users, filas.map((f) => f.vendedorId)),
    nombresPorId(customers, filas.map((f) => f.clienteId)),
    db
      .select({ saleId: saleItems.saleId })
      .from(saleItems)
      .where(inArray(saleItems.saleId, filas.map((f) => f.id))),
  ]);

  const conteo = new Map<string, number>();
  for (const it of items) conteo.set(it.saleId, (conteo.get(it.saleId) ?? 0) + 1);

  return filas.map((f) => ({
    id: f.id,
    consecutivo: f.consecutivo,
    fecha: f.fecha,
    vendedorId: f.vendedorId,
    vendedorNombre: f.vendedorId ? vendedores.get(f.vendedorId) ?? null : null,
    clienteId: f.clienteId,
    clienteNombre: f.clienteId ? clientes.get(f.clienteId) ?? null : null,
    total: f.total,
    metodoPago: f.metodoPago,
    metodoTipo: f.metodoTipo,
    esCredito: f.esCredito,
    numItems: conteo.get(f.id) ?? 0,
    mesaNombre: f.mesaNombre,
    meseroNombre: f.meseroNombre,
    propina: f.propina,
    estadoPago: f.estadoPago,
  }));
}

/** Total vendido desde las 00:00 (hora local) de hoy, sobre TODAS las ventas del día. */
export async function totalVendidoHoy(): Promise<number> {
  const db = getDb();
  const inicioDeHoy = new Date();
  inicioDeHoy.setHours(0, 0, 0, 0);
  const [fila] = await db
    .select({ total: sql<number>`COALESCE(SUM(${sales.total}), 0)` })
    .from(sales)
    .where(gte(sales.fecha, inicioDeHoy));
  return Number(fila?.total ?? 0);
}

/** Líneas de una venta con el nombre del producto, para reimprimir el recibo. */
export async function detalleVenta(saleId: string): Promise<LineaVenta[]> {
  const db = getDb();
  const lineas = await db.select().from(saleItems).where(eq(saleItems.saleId, saleId));
  if (lineas.length === 0) return [];
  const nombres = await nombresPorId(products, lineas.map((l) => l.productId));
  return lineas.map((l) => ({
    nombre: nombres.get(l.productId) ?? 'Producto',
    detalle: l.detalle,
    cantidad: l.cantidad,
    precioUnit: l.precioUnit,
    subtotal: l.subtotal,
  }));
}
