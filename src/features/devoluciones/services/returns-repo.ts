import { and, eq, sql } from 'drizzle-orm';
import { getDb, ejecutarTransaccion, type QueryConstruible } from '@/db';
import { returns, saleItems, products, credits } from '@/db/schema';
import { newId } from '@/shared/lib/id';
import { nombresPorId } from '@/db/consultas';
import { subtotalLinea } from '@/features/ventas/lib/totales';
import { calcularTopes, validarDevolucion } from '../lib/tope-devolucion';
import { calcularAjusteCredito } from '../lib/ajuste-credito';
import { exigirEntero, movimientoSiManejaStock } from '@/features/inventario/services/movimientos';
import { recalcularSaldo } from '@/features/creditos/services/saldo-sql';

/** Una línea de una venta con cuánto se puede aún devolver. */
export interface LineaDevolvible {
  /** PRP-030: id de la línea vendida (el mismo plato puede venir en dos líneas). */
  saleItemId: string;
  productId: string;
  nombre: string;
  /** Opciones escogidas ("Fríjol · Res (+$ 2.000)"), null si no tiene. */
  detalle: string | null;
  vendidas: number;
  devueltas: number;
  /** vendidas − devueltas: el tope que el cajero puede devolver de esta línea. */
  devolvible: number;
  precioUnit: number;
}

/** Producto a devolver dentro de una devolución. Con `saleItemId` va a esa línea. */
export interface ItemDevolucion {
  saleItemId?: string;
  productId: string;
  cantidad: number;
}

/**
 * Líneas de una venta con el saldo devolvible (lo vendido menos lo ya devuelto).
 * Evita devolver más de lo que se vendió.
 */
export async function lineasDevolvibles(saleId: string): Promise<LineaDevolvible[]> {
  const db = getDb();
  const [lineas, devs] = await Promise.all([
    db.select().from(saleItems).where(eq(saleItems.saleId, saleId)),
    db.select().from(returns).where(eq(returns.saleId, saleId)),
  ]);
  const nombres = await nombresPorId(products, lineas.map((l) => l.productId));

  return calcularTopes(lineas, devs).map((t, i) => ({
    saleItemId: lineas[i].id,
    productId: t.productId,
    nombre: nombres.get(t.productId) ?? 'Producto',
    detalle: lineas[i].detalle,
    vendidas: t.vendidas,
    devueltas: t.devueltas,
    devolvible: t.devolvible,
    precioUnit: t.precioUnit,
  }));
}

/**
 * Registra una devolución de una venta: guarda cada línea devuelta y repone el stock.
 * El motivo aplica a toda la devolución. No deja devolver más de lo vendido.
 * Si la venta fue fiada, baja la deuda por el valor devuelto en la misma transacción.
 * LÍMITE: si lo devuelto supera el saldo (el cliente ya había pagado esa parte),
 * el excedente no se resta de ningún lado ni se registra como reembolso.
 */
export async function registrarDevolucion(
  saleId: string,
  items: ItemDevolucion[],
  motivo: string | null,
  vendedorId: string | null = null
): Promise<void> {
  await ejecutarTransaccion(await armarDevolucion(saleId, items, motivo, vendedorId));
}

/**
 * Las sentencias de una devolución, sin ejecutarlas (para meterlas en otra
 * transacción, p. ej. anular una venta que esperaba su pago: PRP-032).
 */
export async function armarDevolucion(
  saleId: string,
  items: ItemDevolucion[],
  motivo: string | null,
  vendedorId: string | null = null
): Promise<QueryConstruible[]> {
  // Releemos el saldo devolvible para no pasarnos (otra devolución pudo ocurrir antes).
  const devolvibles = await lineasDevolvibles(saleId);
  const aDevolver = validarDevolucion(devolvibles, items);
  for (const it of aDevolver) exigirEntero(it.cantidad, 'La cantidad a devolver');

  const db = getDb();
  const fecha = new Date();
  const limpio = motivo?.trim() || null;
  // Registro de cada devolución + reposición de stock, todo en una transacción.
  const queries: QueryConstruible[] = [];
  for (const it of aDevolver) {
    const returnId = newId();
    queries.push(
      db.insert(returns).values({
        id: returnId,
        saleId,
        productId: it.productId,
        saleItemId: it.saleItemId ?? null,
        cantidad: it.cantidad,
        fecha,
        motivo: limpio,
        vendedorId,
      }),
      db
        .update(products)
        // A la nube viaja el movimiento, no el producto.
        .set({ stock: sql`${products.stock} + ${it.cantidad}` })
        // PRP-030: un plato devuelto no vuelve al inventario (no lo maneja).
        .where(and(eq(products.id, it.productId), eq(products.manejaStock, true))),
      movimientoSiManejaStock(it.productId, it.cantidad, 'devolucion', returnId)
    );
  }
  queries.push(...(await ajusteDelFiado(saleId, devolvibles, aDevolver)));
  return queries;
}

/** Venta fiada: lo devuelto baja la deuda (precio de la línea vendida × cantidad). */
async function ajusteDelFiado(
  saleId: string,
  devolvibles: LineaDevolvible[],
  aDevolver: ItemDevolucion[]
): Promise<QueryConstruible[]> {
  const db = getDb();
  const precios = new Map(devolvibles.map((l) => [l.saleItemId, l.precioUnit]));
  const valorDevuelto = aDevolver.reduce(
    (a, it) => a + subtotalLinea({ cantidad: it.cantidad, precioUnit: precios.get(it.saleItemId ?? '') ?? 0 }),
    0
  );
  const [credito] = await db.select().from(credits).where(eq(credits.saleId, saleId));
  const ajuste = calcularAjusteCredito(valorDevuelto, credito ?? null);
  if (!credito || !ajuste || ajuste.aplicado <= 0) return [];
  // Baja el total del fiado; saldo, saldo a favor y estado se recalculan de
  // los abonos (lo pagado no cambia). El total sí viaja a la web.
  return [
    db
      .update(credits)
      .set({ montoTotal: sql`${credits.montoTotal} - ${ajuste.aplicado}`, synced: false })
      .where(eq(credits.id, credito.id)),
    recalcularSaldo(credito.id),
  ];
}

/** Ids de ventas que tienen al menos una devolución (para marcarlas en el historial). */
export async function idsVentasConDevolucion(): Promise<Set<string>> {
  const db = getDb();
  const filas = await db.select({ saleId: returns.saleId }).from(returns);
  return new Set(filas.map((f) => f.saleId));
}
