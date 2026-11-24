import { eq, and, asc, sql } from 'drizzle-orm';
import { getDb, ejecutarTransaccion } from '@/db';
import { products, categories, suppliers } from '@/db/schema';
import { newId } from '@/shared/lib/id';
import { exigirEntero, movimiento, movimientoHacia } from './movimientos';
import { esUnidad, type Unidad } from '../lib/unidades';

export interface Producto {
  id: string;
  codigoBarras: string | null;
  nombre: string;
  categoriaId: string | null;
  categoriaNombre: string | null;
  proveedorId: string | null;
  proveedorNombre: string | null;
  costo: number;
  precio: number;
  stock: number;
  stockMin: number;
  activo: boolean;
  /** PRP-030: false = plato (no lleva inventario: no descuenta ni alerta). */
  manejaStock: boolean;
  /** PRP-030 (carta del día): false = hoy no hay. Solo cuenta en modo restaurante. */
  disponibleHoy: boolean;
  /** PRP-030: "Sopa de hoy: ajiaco". */
  textoDelDia: string | null;
  /** true cuando el stock cayó al mínimo o por debajo (alerta de reposición). */
  bajoStock: boolean;
  /** PRP-030 f6: insumo de cocina. No se vende; stock y costo en unidad base. */
  esInsumo: boolean;
  /** PRP-030 f6: unidad del insumo ('und' en todo lo demás). */
  unidad: Unidad;
}

export interface DatosProducto {
  nombre: string;
  codigoBarras?: string | null;
  categoriaId?: string | null;
  proveedorId?: string | null;
  costo: number;
  precio: number;
  stock: number;
  stockMin: number;
  /** PRP-030: lleva inventario. Por defecto sí (lo de siempre). */
  manejaStock?: boolean;
  /**
   * PRP-030 f6: insumo (no se vende). Stock, mínimo y costo llegan YA en unidad
   * base (gramos/ml/und): la pantalla convierte con lib/unidades.
   */
  esInsumo?: boolean;
  unidad?: Unidad;
}

/** Tope de la web por movimiento y por stock (1.000.000): 1.000 kg o 1.000 l. */
export const TOPE_STOCK_INSUMO = 1_000_000;

/** Lo que se puede vender: todo menos los insumos de cocina. */
export function soloVendibles<T extends { esInsumo: boolean }>(productos: T[]): T[] {
  return productos.filter((p) => !p.esInsumo);
}

type ProductRow = typeof products.$inferSelect;

function esBajoStock(stock: number, stockMin: number, manejaStock: boolean): boolean {
  // Un plato no tiene stock que reponer: nunca alerta.
  return manejaStock && stock <= stockMin;
}

/** Construye mapas id→nombre para cruzar categorías y proveedores en memoria. */
async function mapasDeReferencia(): Promise<{
  cats: Map<string, string>;
  provs: Map<string, string>;
}> {
  const db = getDb();
  const [cats, provs] = await Promise.all([
    db.select().from(categories),
    db.select().from(suppliers),
  ]);
  return {
    cats: new Map(cats.map((c) => [c.id, c.nombre])),
    provs: new Map(provs.map((p) => [p.id, p.nombre])),
  };
}

function toProducto(
  row: ProductRow,
  cats: Map<string, string>,
  provs: Map<string, string>
): Producto {
  return {
    id: row.id,
    codigoBarras: row.codigoBarras,
    nombre: row.nombre,
    categoriaId: row.categoriaId,
    categoriaNombre: row.categoriaId ? cats.get(row.categoriaId) ?? null : null,
    proveedorId: row.proveedorId,
    proveedorNombre: row.proveedorId ? provs.get(row.proveedorId) ?? null : null,
    costo: row.costo,
    precio: row.precio,
    stock: row.stock,
    stockMin: row.stockMin,
    activo: row.activo,
    manejaStock: row.manejaStock,
    disponibleHoy: row.disponibleHoy,
    textoDelDia: row.textoDelDia,
    bajoStock: esBajoStock(row.stock, row.stockMin, row.manejaStock),
    esInsumo: row.esInsumo,
    unidad: esUnidad(row.unidad) ? row.unidad : 'und',
  };
}

export async function listarProductos(incluirInactivos = false): Promise<Producto[]> {
  const db = getDb();
  const { cats, provs } = await mapasDeReferencia();
  const rows = incluirInactivos
    ? await db.select().from(products).orderBy(asc(products.nombre))
    : await db
        .select()
        .from(products)
        .where(eq(products.activo, true))
        .orderBy(asc(products.nombre));
  return rows.map((r) => toProducto(r, cats, provs));
}

/** Lookup exacto por código de barras (lo que envía el lector USB). Solo productos activos. */
export async function buscarPorCodigoBarras(codigo: string): Promise<Producto | null> {
  const limpio = codigo.trim();
  if (!limpio) return null;
  const db = getDb();
  const rows = await db
    .select()
    .from(products)
    .where(and(eq(products.codigoBarras, limpio), eq(products.activo, true)))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  const { cats, provs } = await mapasDeReferencia();
  return toProducto(row, cats, provs);
}

function normalizar(data: DatosProducto) {
  const nombre = data.nombre.trim();
  if (!nombre) throw new Error('El nombre del producto es obligatorio.');
  const num = (v: number, etiqueta: string, permitirCero: boolean) => {
    if (!Number.isFinite(v)) throw new Error(`${etiqueta} debe ser un número válido.`);
    if (v < 0) throw new Error(`${etiqueta} no puede ser negativo.`);
    if (!permitirCero && v <= 0) throw new Error(`${etiqueta} debe ser mayor a cero.`);
    return v;
  };
  const esInsumo = data.esInsumo ?? false;
  // Un insumo siempre lleva inventario; lo demás, lo que diga el producto.
  const manejaStock = esInsumo || (data.manejaStock ?? true);
  // La web guarda el stock en unidades enteras: la caja también.
  // Un plato no lleva inventario: su stock no se toca (se ignora lo que venga).
  const stock = manejaStock ? exigirEntero(num(data.stock, 'El stock', true), 'El stock') : 0;
  if (esInsumo && stock > TOPE_STOCK_INSUMO) {
    throw new Error('El stock de un insumo no puede pasar de 1.000 kg (o 1.000 l, o 1.000.000 und).');
  }
  return {
    nombre,
    manejaStock,
    esInsumo,
    // Solo el insumo tiene unidad: lo demás se cuenta por unidades.
    unidad: esInsumo && data.unidad && esUnidad(data.unidad) ? data.unidad : ('und' as Unidad),
    codigoBarras: data.codigoBarras?.trim() || null,
    categoriaId: data.categoriaId || null,
    proveedorId: data.proveedorId || null,
    costo: num(data.costo, 'El costo', true),
    // Un insumo no se vende: no tiene precio de venta.
    precio: esInsumo ? 0 : num(data.precio, 'El precio', false),
    stock,
    // El mínimo de un insumo también va en unidad base, entero (la web lo guarda entero).
    stockMin: esInsumo ? Math.round(num(data.stockMin, 'El stock mínimo', true)) : num(data.stockMin, 'El stock mínimo', true),
  };
}

/**
 * Lanza error si OTRO producto ya tiene ese código de barras.
 * `excepto` es el id del producto que se está editando (para no chocar consigo mismo).
 */
async function validarCodigoBarrasUnico(codigo: string | null, excepto?: string): Promise<void> {
  if (!codigo) return;
  const db = getDb();
  const otros = await db
    .select({ id: products.id, nombre: products.nombre })
    .from(products)
    .where(eq(products.codigoBarras, codigo));
  const duplicado = otros.find((p) => p.id !== excepto);
  if (duplicado) {
    throw new Error(`Ya hay otro producto con ese código de barras: "${duplicado.nombre}".`);
  }
}

/** Crea el producto y devuelve su id (para guardarle opciones después). */
export async function crearProducto(data: DatosProducto): Promise<string> {
  const db = getDb();
  const datos = normalizar(data);
  await validarCodigoBarrasUnico(datos.codigoBarras);
  const id = newId();
  // El stock inicial entra como movimiento 'entrada' en la misma transacción:
  // la web crea el producto en 0 y le suma este movimiento.
  await ejecutarTransaccion([
    db.insert(products).values({ id, ...datos, activo: true, createdAt: new Date(), catalogoAt: new Date() }),
    ...(datos.stock !== 0 ? [movimiento(id, datos.stock, 'entrada', 'alta')] : []),
  ]);
  return id;
}

/**
 * `compra` (PRP-030 f6, insumos): lo que llegó ahora, en unidad base. Se SUMA
 * al stock en la misma transacción (relativo, no "llevar a N") y sube como
 * movimiento 'entrada' con referencia 'compra'.
 */
export async function editarProducto(id: string, data: DatosProducto, compra = 0): Promise<void> {
  const db = getDb();
  const datos = normalizar(data);
  exigirEntero(compra, 'La compra');
  if (compra < 0) throw new Error('La compra no puede ser negativa.');
  if (compra > 0 && !datos.manejaStock) throw new Error('Este producto no lleva inventario.');
  if (datos.esInsumo && datos.stock + compra > TOPE_STOCK_INSUMO) {
    throw new Error('El stock de un insumo no puede pasar de 1.000 kg (o 1.000 l, o 1.000.000 und).');
  }
  await validarCodigoBarrasUnico(datos.codigoBarras, id);
  // Una sola transacción: primero el movimiento (su delta lo calcula SQLite con
  // el stock de ese instante), después el producto. El producto solo queda
  // pendiente de subir si cambió su CATÁLOGO; si solo cambió el stock, a la
  // nube viaja el movimiento 'ajuste' y nada más. (En un SET, SQLite compara
  // contra los valores de ANTES; `IS` iguala también los null.)
  const mismoCatalogo = sql`(${products.nombre} IS ${datos.nombre}
    AND ${products.codigoBarras} IS ${datos.codigoBarras}
    AND ${products.categoriaId} IS ${datos.categoriaId}
    AND ${products.proveedorId} IS ${datos.proveedorId}
    AND ${products.costo} IS ${datos.costo}
    AND ${products.precio} IS ${datos.precio}
    AND ${products.stockMin} IS ${datos.stockMin}
    AND ${products.manejaStock} IS ${datos.manejaStock ? 1 : 0}
    AND ${products.esInsumo} IS ${datos.esInsumo ? 1 : 0}
    AND ${products.unidad} IS ${datos.unidad})`;
  // PRP-030: con el inventario apagado el stock se deja como está (sin ajuste
  // que suba a la nube); solo se guarda el resto del producto.
  const { stock, ...resto } = datos;
  await ejecutarTransaccion([
    ...(datos.manejaStock ? [movimientoHacia(id, stock, 'ajuste', 'edicion')] : []),
    db
      .update(products)
      .set({
        ...(datos.manejaStock ? datos : resto),
        synced: sql`CASE WHEN ${mismoCatalogo} THEN ${products.synced} ELSE 0 END`,
        // La marca de catálogo solo se mueve si cambió el catálogo (nunca por stock).
        catalogoAt: sql`CASE WHEN ${mismoCatalogo} THEN ${products.catalogoAt} ELSE ${Date.now()} END`,
      })
      .where(eq(products.id, id)),
    ...(compra > 0
      ? [
          movimiento(id, compra, 'entrada', 'compra'),
          db.update(products).set({ stock: sql`${products.stock} + ${compra}` }).where(eq(products.id, id)),
        ]
      : []),
  ]);
}

/** Baja lógica: no se borra para no romper referencias de ventas. */
export async function desactivarProducto(id: string): Promise<void> {
  const db = getDb();
  await db.update(products).set({ activo: false, catalogoAt: new Date(), synced: false }).where(eq(products.id, id));
}

export async function reactivarProducto(id: string): Promise<void> {
  const db = getDb();
  await db.update(products).set({ activo: true, catalogoAt: new Date(), synced: false }).where(eq(products.id, id));
}
