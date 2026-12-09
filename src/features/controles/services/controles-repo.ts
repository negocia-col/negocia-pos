import { and, asc, eq, inArray, like, sql, type SQL } from 'drizzle-orm';
import { getDb, ejecutarTransaccion } from '@/db';
import { products, equiposControl, controlEquipo, controlIntentos, controlProducto } from '@/db/schema';
import { newId } from '@/shared/lib/id';
import { sentencia } from '@/features/restaurante/services/pedidos-sql';
import { crearProducto } from '@/features/inventario/services/products-repo';
import { crearCategoria, listarCategorias } from '@/features/inventario/services/categories-repo';
import { parsearEquipos, tokens } from '../lib/normalizar';

/**
 * PRP-034 — Controles remoto en la caja. Un control ES un producto del inventario.
 * Lo que "sirvió / falló" se muestra como base (lo que dijo la web) + intentos de
 * esta caja que la web aún no confirmó, así reenviar nunca suma doble.
 */

const CATEGORIA = 'Controles';
const MAX_EQUIPOS_BUSQUEDA = 6;

/** `foto` = data URL reducida (o null si la web no tiene foto o aún no se bajó); `mayorista` baja de la web. */
export interface ProductoControl { id: string; nombre: string; stock: number; precio: number; mayorista: number; foto: string | null }
export interface ControlEnEquipo extends ProductoControl {
  equipoId: string;
  sirvio: number;
  fallo: number;
  tambienSirveA: string[];
}
export interface SeccionEquipo { equipoId: string; equipo: string; controles: ControlEnEquipo[] }
export interface ControlConEquipos extends ProductoControl { equipos: { id: string; nombre: string }[] }
export interface ResultadoBusqueda { equipos: SeccionEquipo[]; controles: ControlConEquipos[] }

type Par = { productId: string; equipoId: string };
const clave = (p: Par) => `${p.productId}|${p.equipoId}`;

/** Los mejores primero: más aciertos menos fallos; a igualdad, el de más aciertos. */
export function ordenarControles(a: { sirvio: number; fallo: number }, b: { sirvio: number; fallo: number }): number {
  return b.sirvio - b.fallo - (a.sirvio - a.fallo) || b.sirvio - a.sirvio;
}

/** Intentos de esta caja que la web todavía no confirmó, sumados por (control, equipo). */
async function intentosPendientes(filtro?: SQL): Promise<Map<string, { s: number; f: number }>> {
  const filas = await getDb()
    .select({ productId: controlIntentos.productId, equipoId: controlIntentos.equipoId, sirvio: controlIntentos.sirvio })
    .from(controlIntentos)
    .where(filtro ? and(eq(controlIntentos.synced, false), filtro) : eq(controlIntentos.synced, false));
  const m = new Map<string, { s: number; f: number }>();
  for (const r of filas) {
    const k = clave(r);
    const v = m.get(k) ?? { s: 0, f: 0 };
    if (r.sirvio) v.s++; else v.f++;
    m.set(k, v);
  }
  return m;
}

export async function buscarCompatibilidad(texto: string): Promise<ResultadoBusqueda> {
  const palabras = tokens(texto).slice(0, 6);
  if (palabras.length === 0) return { equipos: [], controles: [] };
  const db = getDb();

  const equipos = await db
    .select({ id: equiposControl.id, nombre: equiposControl.nombre })
    .from(equiposControl)
    .where(and(...palabras.map((p) => like(equiposControl.nombreNorm, `%${p}%`))))
    .orderBy(asc(equiposControl.nombre))
    .limit(MAX_EQUIPOS_BUSQUEDA);

  const productos = await db
    .selectDistinct({ id: products.id, nombre: products.nombre, stock: products.stock, precio: products.precio,
      mayorista: controlProducto.mayorista, foto: controlProducto.imagenData })
    .from(products)
    .innerJoin(controlEquipo, eq(controlEquipo.productId, products.id))
    .leftJoin(controlProducto, eq(controlProducto.productId, products.id))
    .where(and(eq(products.activo, true), ...palabras.map((p) => like(sql`lower(${products.nombre})`, `%${p}%`))))
    .limit(10);

  const idsEquipos = equipos.map((e) => e.id);
  const enlaces = idsEquipos.length
    ? await db
        .select({
          productId: controlEquipo.productId, equipoId: controlEquipo.equipoId,
          baseSirvio: controlEquipo.baseSirvio, baseFallo: controlEquipo.baseFallo,
          nombre: products.nombre, stock: products.stock, precio: products.precio, activo: products.activo,
          mayorista: controlProducto.mayorista, foto: controlProducto.imagenData,
        })
        .from(controlEquipo)
        .innerJoin(products, eq(products.id, controlEquipo.productId))
        .leftJoin(controlProducto, eq(controlProducto.productId, products.id))
        .where(inArray(controlEquipo.equipoId, idsEquipos))
    : [];

  const idsControles = Array.from(new Set([...enlaces.map((e) => e.productId), ...productos.map((p) => p.id)]));
  const todosLosEquipos = idsControles.length
    ? await db
        .select({ productId: controlEquipo.productId, equipoId: equiposControl.id, nombre: equiposControl.nombre })
        .from(controlEquipo)
        .innerJoin(equiposControl, eq(equiposControl.id, controlEquipo.equipoId))
        .where(inArray(controlEquipo.productId, idsControles))
    : [];
  const pend = await intentosPendientes(idsControles.length ? inArray(controlIntentos.productId, idsControles) : undefined);

  const secciones: SeccionEquipo[] = equipos.map((eq_) => ({
    equipoId: eq_.id,
    equipo: eq_.nombre,
    controles: enlaces
      .filter((l) => l.equipoId === eq_.id && l.activo)
      .map((l) => {
        const p = pend.get(clave(l)) ?? { s: 0, f: 0 };
        return {
          id: l.productId, nombre: l.nombre, stock: l.stock, precio: l.precio, equipoId: eq_.id,
          mayorista: l.mayorista ?? 0, foto: l.foto ?? null,
          sirvio: l.baseSirvio + p.s, fallo: l.baseFallo + p.f,
          tambienSirveA: todosLosEquipos.filter((t) => t.productId === l.productId && t.equipoId !== eq_.id).map((t) => t.nombre),
        };
      })
      .sort(ordenarControles),
  }));

  return {
    equipos: secciones,
    controles: productos.map((p) => ({
      id: p.id, nombre: p.nombre, stock: p.stock, precio: p.precio, mayorista: p.mayorista ?? 0, foto: p.foto ?? null,
      equipos: todosLosEquipos.filter((t) => t.productId === p.id).map((t) => ({ id: t.equipoId, nombre: t.nombre })),
    })),
  };
}

/** Buscador del control al cargar: cualquier producto vendible por nombre. */
export async function buscarProductosParaControl(texto: string): Promise<ProductoControl[]> {
  const palabras = tokens(texto).slice(0, 5);
  if (palabras.length === 0) return [];
  const filas = await getDb()
    .select({ id: products.id, nombre: products.nombre, stock: products.stock, precio: products.precio,
      mayorista: controlProducto.mayorista, foto: controlProducto.imagenData })
    .from(products)
    .leftJoin(controlProducto, eq(controlProducto.productId, products.id))
    .where(and(eq(products.activo, true), eq(products.esInsumo, false), ...palabras.map((p) => like(sql`lower(${products.nombre})`, `%${p}%`))))
    .orderBy(asc(products.nombre))
    .limit(12);
  return filas.map((f) => ({ ...f, mayorista: f.mayorista ?? 0, foto: f.foto ?? null }));
}

export interface DatosCarga {
  productId?: string;
  nombreNuevo?: string;
  stock?: number;
  /** Precio de compra. */
  costo?: number;
  /** Venta minorista (obligatorio en un control nuevo: la caja no crea productos en $0). */
  precio?: number;
  equipos: string;
}

/**
 * Un control (existente o nuevo) con la lista de equipos a los que sirve.
 * Repetir lo mismo no duplica ni suma aciertos: lo cargado aquí cuenta como 1.
 */
export async function cargarControl(d: DatosCarga): Promise<{ enlacesNuevos: number; equipos: number }> {
  const equipos = parsearEquipos(d.equipos);
  if (equipos.length === 0) throw new Error('Escribe al menos un equipo al que le sirva');
  const db = getDb();

  let productId = d.productId;
  if (productId) {
    const [existe] = await db.select({ id: products.id }).from(products).where(eq(products.id, productId)).limit(1);
    if (!existe) throw new Error('Ese control no existe en el inventario');
  } else {
    const nombre = (d.nombreNuevo ?? '').trim();
    if (nombre.length < 2) throw new Error('Escribe el nombre del control nuevo');
    const cats = await listarCategorias();
    const cat = cats.find((c) => c.nombre.toLowerCase() === CATEGORIA.toLowerCase()) ?? (await crearCategoria(CATEGORIA));
    productId = await crearProducto({
      nombre, categoriaId: cat.id, costo: Math.max(0, d.costo ?? 0), precio: Math.max(0, d.precio ?? 0), stock: Math.max(0, d.stock ?? 0), stockMin: 0,
    });
  }

  const antes = await db
    .select({ n: sql<number>`count(*)` })
    .from(controlEquipo)
    .where(eq(controlEquipo.productId, productId));
  const sentencias = [
    ...equipos.map((e) =>
      sentencia('INSERT OR IGNORE INTO equipos_control (id, nombre, nombre_norm, marca, pendiente) VALUES (?, ?, ?, ?, 1)',
        [newId(), e.nombre, e.nombre_norm, e.marca])),
    ...equipos.map((e) =>
      sentencia(
        'INSERT OR IGNORE INTO control_equipo (product_id, equipo_id, base_sirvio, base_fallo, pendiente) ' +
          'SELECT ?, id, 1, 0, 1 FROM equipos_control WHERE nombre_norm = ?',
        [productId, e.nombre_norm])),
  ];
  await ejecutarTransaccion(sentencias);
  const [despues] = await db
    .select({ n: sql<number>`count(*)` })
    .from(controlEquipo)
    .where(eq(controlEquipo.productId, productId));
  return { enlacesNuevos: Number(despues?.n ?? 0) - Number(antes[0]?.n ?? 0), equipos: equipos.length };
}

/** "Le sirvió / No le sirvió": queda el intento; la web lo suma al sincronizar. */
export async function registrarResultado(productId: string, equipoId: string, sirvio: boolean): Promise<{ sirvio: number; fallo: number }> {
  await ejecutarTransaccion([
    sentencia(
      'INSERT INTO control_intentos (id, product_id, equipo_id, sirvio, at, synced) ' +
        'SELECT ?, product_id, equipo_id, ?, ?, 0 FROM control_equipo WHERE product_id = ? AND equipo_id = ?',
      [newId(), sirvio ? 1 : 0, Date.now(), productId, equipoId]),
  ]);
  const [l] = await getDb()
    .select({ s: controlEquipo.baseSirvio, f: controlEquipo.baseFallo })
    .from(controlEquipo)
    .where(and(eq(controlEquipo.productId, productId), eq(controlEquipo.equipoId, equipoId)));
  if (!l) throw new Error('Ese control ya no está enlazado a ese equipo');
  const filtro = and(eq(controlIntentos.productId, productId), eq(controlIntentos.equipoId, equipoId));
  const p = (await intentosPendientes(filtro)).get(`${productId}|${equipoId}`) ?? { s: 0, f: 0 };
  return { sirvio: l.s + p.s, fallo: l.f + p.f };
}
