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

export async function crearProducto(data: DatosProducto): Promise<void> {
  const db = getDb();
  const datos = normalizar(data);
  await validarCodigoBarrasUnico(datos.codigoBarras);
  await db.insert(products).values({
    id: newId(),
    ...datos,
    activo: true,
    createdAt: new Date(),
  });
}

export async function editarProducto(id: string, data: DatosProducto): Promise<void> {
  const db = getDb();
  const datos = normalizar(data);
  await validarCodigoBarrasUnico(datos.codigoBarras, id);
  // synced=false: cualquier edición debe re-subirse a la nube.
  await db.update(products).set({ ...datos, synced: false }).where(eq(products.id, id));
}

/** Baja lógica: no se borra para no romper referencias de ventas. */
export async function desactivarProducto(id: string): Promise<void> {
  const db = getDb();
  await db.update(products).set({ activo: false, synced: false }).where(eq(products.id, id));
}

export async function reactivarProducto(id: string): Promise<void> {
  const db = getDb();
  await db.update(products).set({ activo: true, synced: false }).where(eq(products.id, id));
}
