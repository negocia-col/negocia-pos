import { desc, eq, inArray, sql } from 'drizzle-orm';
import { getDb, ejecutarTransaccion, type QueryConstruible } from '@/db';
import { sales, saleItems, users, customers, products, credits } from '@/db/schema';
import { newId } from '@/shared/lib/id';

export type MetodoPago = 'efectivo' | 'transferencia' | 'credito';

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
}

export interface NuevaVenta {
  vendedorId: string | null;
  clienteId: string | null;
  metodoPago: MetodoPago;
  metodoPagoId?: string | null;
  metodoTipo?: string | null;
  esCredito?: boolean;
  items: ItemCarrito[];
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
  esCredito: boolean;
  numItems: number;
}

export interface LineaVenta {
  nombre: string;
  cantidad: number;
  precioUnit: number;
  subtotal: number;
}

/** Redondea a pesos enteros: evita totales con decimales fantasma por floats. */
function redondear(n: number): number {
  return Math.round(n);
}

function calcularTotal(items: ItemCarrito[]): number {
  return redondear(items.reduce((acc, it) => acc + redondear(it.cantidad * it.precioUnit), 0));
}

/**
 * Registra una venta: inserta la venta, sus líneas y descuenta el stock de cada producto.
 * Devuelve los datos para el recibo. Un solo cajero por instalación → operaciones secuenciales.
 */
export async function registrarVenta(data: NuevaVenta): Promise<VentaRegistrada> {
  if (data.items.length === 0) throw new Error('La venta no tiene productos');
  const db = getDb();
  const fecha = new Date();
  const total = calcularTotal(data.items);
  const saleId = newId();

  // Todo en una sola transacción: venta + líneas + descuento de stock (+ crédito
  // si es fiada). Si algo falla a medias, no se guarda nada (rollback en Rust).
  const queries: QueryConstruible[] = [
    db.insert(sales).values({
      id: saleId,
      // Numeración corrida asignada por la base dentro de la misma transacción
      // (un solo cajero por instalación → sin carreras).
      consecutivo: sql`(SELECT COALESCE(MAX(consecutivo), 0) + 1 FROM sales)`,
      fecha,
      vendedorId: data.vendedorId,
      clienteId: data.clienteId,
      total,
      metodoPago: data.metodoPago,
      metodoPagoId: data.metodoPagoId ?? null,
      metodoTipo: (data.metodoTipo ?? null) as 'efectivo' | 'transferencia' | 'tarjeta' | 'fiado' | null,
      esCredito: data.esCredito ?? false,
    }),
  ];

  for (const it of data.items) {
    queries.push(
      db.insert(saleItems).values({
        id: newId(),
        saleId,
        productId: it.productId,
        cantidad: it.cantidad,
        precioUnit: it.precioUnit,
        subtotal: redondear(it.cantidad * it.precioUnit),
      })
    );
    // Descuento relativo en SQL (no leer-luego-escribir): el stock nunca baja de 0.
    // synced=false: el stock cambió → el producto debe re-subirse a la nube.
    queries.push(
      db
        .update(products)
        .set({ stock: sql`MAX(0, ${products.stock} - ${it.cantidad})`, synced: false })
        .where(eq(products.id, it.productId))
    );
  }

  // Venta fiada: abre el crédito del cliente con el saldo completo por cobrar.
  if ((data.esCredito ?? false) && data.clienteId) {
    queries.push(
      db.insert(credits).values({
        id: newId(),
        clienteId: data.clienteId,
        saleId,
        montoTotal: total,
        saldo: total,
        estado: 'activo',
        createdAt: fecha,
      })
    );
  }

  await ejecutarTransaccion(queries);

  // El número quedó asignado dentro de la transacción: se lee para el recibo.
  const [fila] = await db
    .select({ consecutivo: sales.consecutivo })
    .from(sales)
    .where(eq(sales.id, saleId));

  return {
    id: saleId,
    consecutivo: fila?.consecutivo ?? null,
    fecha,
    total,
    metodoPago: data.metodoPago,
    items: data.items,
  };
}

/** Historial de ventas (más recientes primero) con el nombre del vendedor y del cliente. */
export async function listarVentas(limite = 100): Promise<Venta[]> {
  const db = getDb();
  const filas = await db.select().from(sales).orderBy(desc(sales.fecha)).limit(limite);
  if (filas.length === 0) return [];

  const [us, cs, items] = await Promise.all([
    db.select().from(users),
    db.select().from(customers),
    db
      .select({ saleId: saleItems.saleId })
      .from(saleItems)
      .where(inArray(saleItems.saleId, filas.map((f) => f.id))),
  ]);

  const vendedores = new Map(us.map((u) => [u.id, u.nombre]));
  const clientes = new Map(cs.map((c) => [c.id, c.nombre]));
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
    esCredito: f.esCredito,
    numItems: conteo.get(f.id) ?? 0,
  }));
}

/** Líneas de una venta con el nombre del producto, para reimprimir el recibo. */
export async function detalleVenta(saleId: string): Promise<LineaVenta[]> {
  const db = getDb();
  const lineas = await db.select().from(saleItems).where(eq(saleItems.saleId, saleId));
  if (lineas.length === 0) return [];
  const prods = await db.select().from(products);
  const nombres = new Map(prods.map((p) => [p.id, p.nombre]));
  return lineas.map((l) => ({
    nombre: nombres.get(l.productId) ?? 'Producto',
    cantidad: l.cantidad,
    precioUnit: l.precioUnit,
    subtotal: l.subtotal,
  }));
}
