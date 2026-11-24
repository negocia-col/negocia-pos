// PRP-030 · Fase 6: "Salida a cocina". Lo que la cocinera saca de la bodega
// cada día (5 kg de arroz, 3 kg de pollo) descuenta el stock del insumo y queda
// como costo de cocina del día. Sin recetas: se anota lo que salió, y ya.
//
// A la web sube SOLO el movimiento de stock, con un motivo que la web ya
// acepta ('ajuste') y referencia 'cocina:<id de la salida>' (la RPC de la web
// solo admite venta/devolucion/merma/entrada/ajuste/arranque y deltas enteros).
import { and, desc, eq, gte, inArray } from 'drizzle-orm';
import { getDb, ejecutarTransaccion, type QueryConstruible } from '@/db';
import { products, salidasCocina, users } from '@/db/schema';
import { newId } from '@/shared/lib/id';
import { nombresPorId } from '@/db/consultas';
import { inicioDeHoy } from '@/shared/lib/fechas';
import { totalVendidoHoy } from '@/features/ventas/services/sales-repo';
import { aUnidadBase, esUnidad, formatoCantidad, type Unidad } from '@/features/inventario/lib/unidades';

/** Prefijo de la referencia del movimiento de stock (la web lo verá en su libro). */
export const REF_COCINA = 'cocina:';

/** Una línea escrita en pantalla: cuánto salió, en la unidad del insumo. */
export interface LineaSalida {
  productId: string;
  cantidad: number;
}

export interface SalidaHoy {
  id: string;
  fecha: Date;
  productoNombre: string;
  unidad: Unidad;
  /** En unidad base (g, ml, und). */
  cantidad: number;
  costo: number;
  usuarioNombre: string | null;
  anulada: boolean;
}

export interface ResumenCocina {
  costoCocina: number;
  ventas: number;
  /** ventas − costo de cocina. */
  quedan: number;
}

const sentencia = (sql: string, params: unknown[]): QueryConstruible => ({ toSQL: () => ({ sql, params }) });
const segundos = (d: Date) => Math.floor(d.getTime() / 1000);

interface Insumo { id: string; nombre: string; unidad: Unidad; stock: number }

/** Los insumos de las líneas (solo los que son insumo y están activos). */
async function insumosDe(ids: string[]): Promise<Map<string, Insumo>> {
  const filas = await getDb()
    .select({ id: products.id, nombre: products.nombre, unidad: products.unidad, stock: products.stock })
    .from(products)
    .where(and(inArray(products.id, ids), eq(products.esInsumo, true), eq(products.activo, true)));
  return new Map(filas.map((f) => [f.id, { ...f, unidad: esUnidad(f.unidad) ? f.unidad : 'und' }]));
}

/**
 * Valida y pasa a unidad base, juntando el mismo insumo si viene dos veces.
 * Si a ALGUNO no le alcanza el stock, no se registra NADA (aviso con todos).
 */
async function prepararLineas(lineas: LineaSalida[]): Promise<{ productId: string; cantidad: number }[]> {
  const conAlgo = lineas.filter((l) => Number.isFinite(l.cantidad) && l.cantidad !== 0);
  if (conAlgo.length === 0) throw new Error('Escribe cuánto salió de al menos un insumo.');
  const insumos = await insumosDe([...new Set(conAlgo.map((l) => l.productId))]);
  const total = new Map<string, number>();
  for (const l of conAlgo) {
    const ins = insumos.get(l.productId);
    if (!ins) throw new Error('Uno de los insumos ya no existe o no es un insumo.');
    if (l.cantidad < 0) throw new Error(`La cantidad de "${ins.nombre}" no puede ser negativa.`);
    const base = aUnidadBase(l.cantidad, ins.unidad);
    if (base <= 0) throw new Error(`La cantidad de "${ins.nombre}" es muy pequeña.`);
    total.set(l.productId, (total.get(l.productId) ?? 0) + base);
  }
  const faltan = [...total].flatMap(([id, cant]) => {
    const ins = insumos.get(id) as Insumo;
    return cant > ins.stock
      ? [`${ins.nombre} (hay ${formatoCantidad(ins.stock, ins.unidad)}, anotaste ${formatoCantidad(cant, ins.unidad)})`]
      : [];
  });
  if (faltan.length) {
    throw new Error(`No alcanza: ${faltan.join('; ')}. No se registró nada: corrige y vuelve a intentar.`);
  }
  return [...total].map(([productId, cantidad]) => ({ productId, cantidad }));
}

/**
 * Las 3 sentencias de una línea, en este orden y dentro de la MISMA transacción:
 * 1) descuento relativo SOLO si alcanza (la condición va en el UPDATE);
 * 2) la salida, con cantidad NULL si el UPDATE no tocó una fila → el NOT NULL
 *    tumba TODA la transacción (nada a medias, nunca stock negativo);
 * 3) el movimiento de stock para la web, copiado de la salida.
 */
export function sqlLineaSalida(
  l: { id: string; productId: string; cantidad: number },
  fecha: number,
  usuarioId: string | null
): QueryConstruible[] {
  return [
    sentencia('UPDATE products SET stock = stock - ? WHERE id = ? AND es_insumo = 1 AND stock >= ?', [
      l.cantidad, l.productId, l.cantidad,
    ]),
    sentencia(
      'INSERT INTO salidas_cocina (id, product_id, cantidad, costo_unit, fecha, usuario_id) VALUES ' +
        '(?, ?, CASE WHEN changes() = 1 THEN ? END, (SELECT costo FROM products WHERE id = ?), ?, ?)',
      [l.id, l.productId, l.cantidad, l.productId, fecha, usuarioId]
    ),
    sentencia(
      'INSERT INTO stock_movements (id, product_id, delta, motivo, referencia, fecha, synced, intentos) ' +
        "SELECT ?, product_id, -cantidad, 'ajuste', ? || id, fecha, 0, 0 FROM salidas_cocina WHERE id = ?",
      [newId(), REF_COCINA, l.id]
    ),
  ];
}

/** Registra la salida de hoy: todas las líneas o ninguna. Devuelve cuántas quedaron. */
export async function registrarSalida(lineas: LineaSalida[], usuarioId: string | null): Promise<number> {
  const listas = await prepararLineas(lineas);
  const fecha = segundos(new Date());
  const qs = listas.flatMap((l) => sqlLineaSalida({ id: newId(), ...l }, fecha, usuarioId));
  try {
    await ejecutarTransaccion(qs);
  } catch (e) {
    if (String(e).includes('salidas_cocina.cantidad')) {
      throw new Error('El stock cambió mientras anotabas (otra salida o una venta). No se registró nada: revisa y vuelve a intentar.');
    }
    throw e;
  }
  return listas.length;
}

/** Salidas de hoy (hora del computador de la caja), las más nuevas primero. */
export async function salidasDeHoy(ahora: Date = new Date()): Promise<SalidaHoy[]> {
  const filas = await getDb()
    .select({ s: salidasCocina, nombre: products.nombre, unidad: products.unidad })
    .from(salidasCocina)
    .innerJoin(products, eq(products.id, salidasCocina.productId))
    .where(gte(salidasCocina.fecha, inicioDeHoy(ahora)))
    .orderBy(desc(salidasCocina.fecha));
  const nombres = await nombresPorId(users, filas.map((f) => f.s.usuarioId));
  return filas.map(({ s, nombre, unidad }) => ({
    id: s.id,
    fecha: s.fecha,
    productoNombre: nombre,
    unidad: esUnidad(unidad) ? unidad : 'und',
    cantidad: s.cantidad,
    costo: s.cantidad * s.costoUnit,
    usuarioNombre: s.usuarioId ? nombres.get(s.usuarioId) ?? null : null,
    anulada: s.anulada,
  }));
}

/**
 * Anula una salida de HOY y devuelve el stock (solo administrador). Una
 * transacción; cada paso exige que el anterior haya tocado su fila, así un
 * doble clic no devuelve el stock dos veces.
 */
export async function anularSalida(id: string, usuario: { id: string; rol: string }): Promise<void> {
  if (usuario.rol !== 'admin') throw new Error('Solo el administrador puede anular una salida.');
  const [s] = await getDb().select().from(salidasCocina).where(eq(salidasCocina.id, id));
  if (!s) throw new Error('Esa salida no existe.');
  if (s.anulada) throw new Error('Esa salida ya estaba anulada.');
  const hoy = segundos(inicioDeHoy());
  if (segundos(s.fecha) < hoy) throw new Error('Solo se pueden anular salidas de hoy.');
  const movId = newId();
  await ejecutarTransaccion([
    sentencia(
      'UPDATE salidas_cocina SET anulada = 1, anulada_por = ?, anulada_at = ? WHERE id = ? AND anulada = 0 AND fecha >= ?',
      [usuario.id, Date.now(), id, hoy]
    ),
    sentencia(
      'INSERT INTO stock_movements (id, product_id, delta, motivo, referencia, fecha, synced, intentos) ' +
        "SELECT ?, product_id, cantidad, 'ajuste', ? || id, ?, 0, 0 FROM salidas_cocina WHERE id = ? AND changes() = 1",
      [movId, REF_COCINA, segundos(new Date()), id]
    ),
    sentencia(
      'UPDATE products SET stock = stock + (SELECT cantidad FROM salidas_cocina WHERE id = ?) ' +
        'WHERE id = (SELECT product_id FROM salidas_cocina WHERE id = ?) ' +
        'AND EXISTS (SELECT 1 FROM stock_movements WHERE id = ?)',
      [id, id, movId]
    ),
  ]);
}

/** Costo de los insumos que salieron hoy (sin anuladas) vs. lo vendido hoy. */
export async function resumenCocinaHoy(ahora: Date = new Date()): Promise<ResumenCocina> {
  const filas = await getDb()
    .select({ cantidad: salidasCocina.cantidad, costoUnit: salidasCocina.costoUnit })
    .from(salidasCocina)
    .where(and(gte(salidasCocina.fecha, inicioDeHoy(ahora)), eq(salidasCocina.anulada, false)));
  const costoCocina = Math.round(filas.reduce((a, f) => a + f.cantidad * f.costoUnit, 0));
  const ventas = await totalVendidoHoy();
  return { costoCocina, ventas, quedan: ventas - costoCocina };
}
