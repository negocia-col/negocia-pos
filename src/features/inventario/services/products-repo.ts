import { eq, and, asc } from 'drizzle-orm';
import { getDb } from '@/db';
import { products, categories, suppliers } from '@/db/schema';
import { newId } from '@/shared/lib/id';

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
  /** true cuando el stock cayó al mínimo o por debajo (alerta de reposición). */
  bajoStock: boolean;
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
}

type ProductRow = typeof products.$inferSelect;

function esBajoStock(stock: number, stockMin: number): boolean {
  return stock <= stockMin;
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
    bajoStock: esBajoStock(row.stock, row.stockMin),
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

/** Productos activos en o por debajo del stock mínimo (alerta de reposición). */
export async function listarBajoStock(): Promise<Producto[]> {
  const activos = await listarProductos(false);
  return activos.filter((p) => p.bajoStock);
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
  return {
    nombre,
    codigoBarras: data.codigoBarras?.trim() || null,
    categoriaId: data.categoriaId || null,
    proveedorId: data.proveedorId || null,
    costo: num(data.costo, 'El costo', true),
    precio: num(data.precio, 'El precio', false),
    stock: num(data.stock, 'El stock', true),
    stockMin: num(data.stockMin, 'El stock mínimo', true),
  };
}

export async function crearProducto(data: DatosProducto): Promise<void> {
  const db = getDb();
  await db.insert(products).values({
    id: newId(),
    ...normalizar(data),
    activo: true,
    createdAt: new Date(),
  });
}

export async function editarProducto(id: string, data: DatosProducto): Promise<void> {
  const db = getDb();
  // synced=false: cualquier edición debe re-subirse a la nube.
  await db.update(products).set({ ...normalizar(data), synced: false }).where(eq(products.id, id));
}

/**
 * Ajusta el stock sumando `delta` (negativo descuenta, positivo repone).
 * Lee el valor actual y escribe el nuevo. App de un solo cajero por instalación:
 * las operaciones son secuenciales, no hay carrera entre usuarios.
 */
export async function ajustarStock(id: string, delta: number): Promise<void> {
  const db = getDb();
  const rows = await db
    .select({ stock: products.stock })
    .from(products)
    .where(eq(products.id, id))
    .limit(1);
  const actual = rows[0]?.stock ?? 0;
  // El stock nunca queda negativo: si una venta intenta descontar más de lo que hay,
  // se ajusta a 0 (evita inventario fantasma y reportes con números imposibles).
  const nuevo = actual + delta;
  // synced=false: el stock cambió → re-subir el producto a la nube.
  await db.update(products).set({ stock: nuevo < 0 ? 0 : nuevo, synced: false }).where(eq(products.id, id));
}

/** Baja lógica: no se borra para no romper referencias de ventas. */
export async function desactivarProducto(id: string): Promise<void> {
  const db = getDb();
  await db.update(products).set({ activo: false }).where(eq(products.id, id));
}

export async function reactivarProducto(id: string): Promise<void> {
  const db = getDb();
  await db.update(products).set({ activo: true }).where(eq(products.id, id));
}
