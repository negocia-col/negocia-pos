import { and, eq, inArray, sql } from 'drizzle-orm';
import { getDb, ejecutarTransaccion, type QueryConstruible } from '@/db';
import { arranqueFoto, categories, cloudLink, products, stockMovements, suppliers } from '@/db/schema';
import { newId } from '@/shared/lib/id';
import { nombresPorId } from '@/db/consultas';
import { partir } from '../lib/tandas';

/**
 * PRP-029 · Fase 3: subida del libro de movimientos de stock y arranque.
 *
 * Estados de `stock_movements.synced`: 0 pendiente · 1 subido · 2 subiendo ·
 * 3 detenido · 4 dentro de la foto del arranque.
 *
 * ARRANQUE (una vez por vínculo): antes de mandar el primer delta, la caja
 * congela en UNA transacción la foto de su stock y marca como "dentro de la
 * foto" (4) los movimientos que esa foto ya incluye. La web fija su stock al de
 * la foto (la caja manda: ahí está la mercancía física). La foto congelada se
 * reenvía igual si la subida falla a medias, y la web reconoce el reenvío por
 * su id: nunca se aplica dos veces.
 */

/** Rechazos seguidos tras los que un movimiento deja de reintentarse solo. */
export const TOPE_INTENTOS = 5;

/** Lo que viaja a la web por cada movimiento. */
export interface MovimientoSubida {
  id: string;
  productId: string;
  delta: number;
  motivo: string;
  referencia: string | null;
  fecha: Date;
}

/** Respuesta de la web a una tanda de movimientos. */
export interface RespuestaMovimientos {
  aplicados: string[];
  ya_estaban: string[];
  rechazados: { id: string; razon: string }[];
}

/** Respuesta de la web al arranque. */
export interface RespuestaArranque {
  estado: 'aplicado' | 'ya_estaba' | 'otro_arranque';
  faltantes: string[];
}

export interface FotoArranque {
  id: string;
  productos: { product_id: string; stock: number }[];
}

export interface MovimientoDetenido {
  id: string;
  productoNombre: string;
  delta: number;
  motivo: string;
  fecha: Date;
  error: string | null;
}

/** Movimientos que esperan subir (pendientes o colgados en "subiendo"). */
export async function contarMovimientosPendientes(): Promise<number> {
  const r = await getDb()
    .select({ n: sql<number>`count(*)` })
    .from(stockMovements)
    .where(inArray(stockMovements.synced, [0, 2]));
  return Number(r[0]?.n ?? 0);
}

/** Marca lo pendiente como "subiendo" y lo devuelve (mismo patrón que el colector). */
export async function recolectarMovimientos(): Promise<MovimientoSubida[]> {
  const db = getDb();
  await ejecutarTransaccion([
    db.update(stockMovements).set({ synced: 2 }).where(inArray(stockMovements.synced, [0, 2])),
  ]);
  const filas = await db.select().from(stockMovements).where(eq(stockMovements.synced, 2));
  return filas.map((m) => ({
    id: m.id,
    productId: m.productId,
    delta: m.delta,
    motivo: m.motivo,
    referencia: m.referencia,
    fecha: m.fecha,
  }));
}

/** Razón con que la web rechaza un movimiento cuyo producto ya no existe allá. */
export const RAZON_PRODUCTO_AUSENTE = 'producto no encontrado';
const esProductoAusente = (razon: string | null | undefined) =>
  (razon ?? '').toLowerCase().includes(RAZON_PRODUCTO_AUSENTE);

const listaSql = (ids: string[]) => sql.join(ids.map((i) => sql`${i}`), sql`, `);

/**
 * Deja estos productos (y su categoría y proveedor, de los que dependen) como
 * pendientes de subir: viajan en la próxima subida, ANTES de los movimientos.
 * Sirve para un producto que la web perdió (borrado antes de existir las
 * lápidas) pero que la caja sigue dando por subido.
 */
function marcarProductosPendientes(ids: string[]): QueryConstruible[] {
  if (!ids.length) return [];
  const db = getDb();
  return partir(ids).flatMap((b) => [
    db.update(categories).set({ synced: false }).where(sql`${categories.id} IN (SELECT categoria_id FROM products WHERE id IN (${listaSql(b)}))`),
    db.update(suppliers).set({ synced: false }).where(sql`${suppliers.id} IN (SELECT proveedor_id FROM products WHERE id IN (${listaSql(b)}))`),
    db.update(products).set({ synced: false }).where(inArray(products.id, b)),
  ]);
}

/**
 * Aplica la respuesta de la web: lo aplicado o que ya estaba queda subido.
 * Un rechazo NO se reintenta a ciegas: suma un intento y guarda la razón; al
 * llegar al tope queda "detenido" (3) y se ve en la pestaña Nube, con un botón
 * para reintentar. Un rechazo pasajero (p. ej. el producto aún no había subido)
 * se resuelve solo en las siguientes subidas.
 */
export async function confirmarMovimientos(r: RespuestaMovimientos): Promise<void> {
  const db = getDb();
  const queries: QueryConstruible[] = [];
  // Rechazados porque la web ya no tiene el producto: se vuelve a subir el
  // producto (la próxima subida lo manda antes que los movimientos). El intento
  // sí cuenta: si la web sigue sin aceptarlo, el tope los detiene igual.
  const ausentes = r.rechazados.filter((x) => esProductoAusente(x.razon)).map((x) => x.id);
  if (ausentes.length) {
    const filas = await db
      .select({ productId: stockMovements.productId })
      .from(stockMovements)
      .where(inArray(stockMovements.id, ausentes));
    queries.push(...marcarProductosPendientes([...new Set(filas.map((f) => f.productId))]));
  }
  for (const ids of partir([...r.aplicados, ...r.ya_estaban])) {
    queries.push(
      db
        .update(stockMovements)
        .set({ synced: 1, error: null })
        .where(and(inArray(stockMovements.id, ids), eq(stockMovements.synced, 2)))
    );
  }
  for (const { id, razon } of r.rechazados) {
    queries.push(
      db
        .update(stockMovements)
        .set({
          intentos: sql`${stockMovements.intentos} + 1`,
          error: razon.slice(0, 200),
          synced: sql`CASE WHEN ${stockMovements.intentos} + 1 >= ${TOPE_INTENTOS} THEN 3 ELSE 0 END`,
        })
        .where(and(eq(stockMovements.id, id), eq(stockMovements.synced, 2)))
    );
  }
  if (queries.length) await ejecutarTransaccion(queries);
}

/** Los detenidos, con el nombre del producto, para la pestaña Nube. */
export async function movimientosDetenidos(): Promise<MovimientoDetenido[]> {
  const db = getDb();
  const filas = await db.select().from(stockMovements).where(eq(stockMovements.synced, 3));
  const nombres = await nombresPorId(products, filas.map((f) => f.productId));
  return filas.map((f) => ({
    id: f.id,
    productoNombre: nombres.get(f.productId) ?? 'Producto',
    delta: f.delta,
    motivo: f.motivo,
    fecha: f.fecha,
    error: f.error,
  }));
}

/** Vuelve a poner en cola los detenidos (botón "Reintentar" de la pestaña Nube). */
export async function reintentarDetenidos(): Promise<void> {
  const db = getDb();
  await db.update(stockMovements).set({ synced: 0, intentos: 0 }).where(eq(stockMovements.synced, 3));
}

/** Clave (en el equipo) que recuerda que el rescate de movimientos ya se hizo. */
export const CLAVE_RESCATE_AUSENTES = 'negocia-sync-rescate-ausentes-v1';

/**
 * Rescate, UNA sola vez por equipo: los movimientos que la web rechazó porque
 * "el producto no existe" (pendientes con intentos gastados, o ya detenidos) se
 * reactivan: su producto vuelve a subir primero y sus intentos se reinician. Si
 * la web aún no lo acepta, el tope de intentos los vuelve a detener; no se
 * repite en cada subida. Devuelve cuántos movimientos reactivó.
 */
export async function rescatarMovimientosAusentes(
  almacen: Pick<Storage, 'getItem' | 'setItem'> | null = almacenLocal()
): Promise<number> {
  try {
    if (almacen?.getItem(CLAVE_RESCATE_AUSENTES)) return 0;
  } catch {
    /* sin almacenamiento: se intenta igual */
  }
  const db = getDb();
  const filas = await db
    .select({ id: stockMovements.id, productId: stockMovements.productId, error: stockMovements.error })
    .from(stockMovements)
    .where(inArray(stockMovements.synced, [0, 3]));
  const ausentes = filas.filter((f) => esProductoAusente(f.error));
  if (ausentes.length) {
    const queries: QueryConstruible[] = marcarProductosPendientes([...new Set(ausentes.map((f) => f.productId))]);
    for (const ids of partir(ausentes.map((f) => f.id))) {
      queries.push(
        db.update(stockMovements).set({ synced: 0, intentos: 0 }).where(inArray(stockMovements.id, ids))
      );
    }
    await ejecutarTransaccion(queries);
  }
  try {
    almacen?.setItem(CLAVE_RESCATE_AUSENTES, '1');
  } catch {
    /* ignorar */
  }
  return ausentes.length;
}

function almacenLocal(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Lo que sigue sin subir tras una sincronización, para decirlo con la verdad. */
export interface RestoSinSubir {
  /** Movimientos que esperan otro intento. */
  esperando: number;
  /** Movimientos detenidos (no se reintentan solos). */
  detenidos: number;
  /** Razón corta más común entre ellos. */
  razon: string | null;
}

export async function restoSinSubir(): Promise<RestoSinSubir> {
  const filas = await getDb()
    .select({ synced: stockMovements.synced, error: stockMovements.error })
    .from(stockMovements)
    .where(inArray(stockMovements.synced, [0, 2, 3]));
  const razones = new Map<string, number>();
  for (const f of filas) if (f.error) razones.set(f.error, (razones.get(f.error) ?? 0) + 1);
  const razon = [...razones.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return {
    esperando: filas.filter((f) => f.synced !== 3).length,
    detenidos: filas.filter((f) => f.synced === 3).length,
    razon,
  };
}

// ── Arranque ────────────────────────────────────────────────────────────────

/** true si la web ya confirmó el arranque de este vínculo. */
export async function arranqueHecho(): Promise<boolean> {
  const filas = await getDb().select({ at: cloudLink.arranqueAt }).from(cloudLink).limit(1);
  return Boolean(filas[0]?.at);
}

/**
 * Devuelve la foto congelada; si no la hay, la congela ahora. Congelar es UNA
 * transacción: la foto y la marca de los movimientos que ya incluye no pueden
 * separarse (una venta en medio quedaría contada dos veces o ninguna).
 */
export async function congelarArranque(): Promise<FotoArranque> {
  const db = getDb();
  const [link] = await db.select({ arranqueId: cloudLink.arranqueId }).from(cloudLink).limit(1);
  if (!link) throw new Error('Esta caja no está conectada a la nube.');

  let id = link.arranqueId;
  if (!id) {
    // La web guarda el stock en unidades enteras: no se adivina un redondeo.
    const conDecimales = await db
      .select({ nombre: products.nombre })
      .from(products)
      .where(sql`${products.stock} <> CAST(${products.stock} AS INTEGER)`);
    if (conDecimales.length) {
      const lista = conDecimales.slice(0, 5).map((p) => p.nombre).join(', ');
      throw new Error(
        `Antes de conectar el inventario con la nube, deja en unidades enteras el stock de: ${lista}` +
          (conDecimales.length > 5 ? ` y ${conDecimales.length - 5} más` : '') +
          ' (Inventario → Editar).'
      );
    }
    id = newId();
    await ejecutarTransaccion([
      db.delete(arranqueFoto),
      {
        toSQL: () => ({
          sql: 'INSERT INTO arranque_foto (product_id, stock) SELECT id, stock FROM products',
          params: [],
        }),
      },
      // Incluye un 4 que haya quedado de un vínculo anterior a medio arrancar.
      db.update(stockMovements).set({ synced: 4 }).where(inArray(stockMovements.synced, [0, 2, 4])),
      db.update(cloudLink).set({ arranqueId: id }).where(eq(cloudLink.id, 1)),
    ]);
  }
  const foto = await db.select().from(arranqueFoto);
  return { id, productos: foto.map((f) => ({ product_id: f.productId, stock: f.stock })) };
}

/**
 * Cierra el arranque con lo que respondió la web, en una transacción.
 * - aplicado / ya_estaba: lo que estaba dentro de la foto queda subido. Los
 *   productos que la web aún no tenía (faltantes) reciben su stock de la foto
 *   como un movimiento 'arranque' pendiente: cuando el producto suba (en 0),
 *   ese movimiento le pone su stock. El id es fijo: reintentar no duplica.
 * - otro_arranque: esta empresa ya había arrancado con esta caja (re-vinculada).
 *   La web conserva su stock; lo de la foto vuelve a pendiente y viaja como
 *   deltas normales.
 */
export async function cerrarArranque(foto: FotoArranque, r: RespuestaArranque): Promise<void> {
  const db = getDb();
  const queries: QueryConstruible[] = [];
  if (r.estado === 'otro_arranque') {
    queries.push(db.update(stockMovements).set({ synced: 0 }).where(eq(stockMovements.synced, 4)));
  } else {
    queries.push(db.update(stockMovements).set({ synced: 1 }).where(eq(stockMovements.synced, 4)));
    const stockDe = new Map(foto.productos.map((p) => [p.product_id, p.stock]));
    const conStock: string[] = [];
    for (const productId of r.faltantes) {
      const stock = stockDe.get(productId);
      if (!stock) continue; // no está en la foto o su stock es 0: nada que fijar
      conStock.push(productId);
      queries.push(
        db
          .insert(stockMovements)
          .values({
            id: `${foto.id}:${productId}`,
            productId,
            delta: stock,
            motivo: 'arranque',
            referencia: 'arranque',
            fecha: new Date(),
          })
          .onConflictDoNothing()
      );
    }
    // Si la web no los tiene aunque la caja los daba por subidos, se vuelven a
    // subir (antes que el movimiento 'arranque', que necesita el producto).
    queries.push(...marcarProductosPendientes(conStock));
  }
  queries.push(
    db.delete(arranqueFoto),
    db.update(cloudLink).set({ arranqueAt: new Date() }).where(eq(cloudLink.id, 1))
  );
  await ejecutarTransaccion(queries);
}
