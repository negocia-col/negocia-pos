import { and, desc, eq, sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { quotes } from '@/db/schema';
import { newId } from '@/shared/lib/id';
import { registrarVenta } from '@/features/ventas/services/sales-repo';
import { calcularTotal } from '@/features/ventas/lib/totales';
import { registrarLapida } from '@/features/sync/services/sync-tombstones';

/** Una línea de la cotización: el precio se "congela" al momento de cotizar. */
export interface ItemCotizacion {
  productId: string;
  nombre: string;
  cantidad: number;
  precioUnit: number;
}

export interface NuevaCotizacion {
  clienteNombre: string | null;
  items: ItemCotizacion[];
  /** Días que la cotización sigue siendo válida. 0 o ausente = sin vencimiento. */
  diasVigencia?: number;
}

export interface Cotizacion {
  id: string;
  /** Numeración corrida propia (COT-0001). */
  consecutivo: number | null;
  clienteNombre: string | null;
  items: ItemCotizacion[];
  total: number;
  fecha: Date;
  vigencia: Date | null;
  convertidaASale: boolean;
}

function parseItems(raw: string): ItemCotizacion[] {
  try {
    const arr = JSON.parse(raw) as unknown;
    return Array.isArray(arr) ? (arr as ItemCotizacion[]) : [];
  } catch {
    return [];
  }
}

/**
 * Crea una cotización. NO toca el stock: es solo una oferta de precio al cliente.
 * Los ítems se guardan como JSON para conservar el precio del día aunque el
 * producto cambie de precio más adelante.
 */
export async function crearCotizacion(data: NuevaCotizacion): Promise<Cotizacion> {
  if (data.items.length === 0) throw new Error('La cotización no tiene productos');
  const db = getDb();
  const fecha = new Date();
  const total = calcularTotal(data.items);
  const id = newId();
  const dias = data.diasVigencia ?? 0;
  const vigencia = dias > 0 ? new Date(fecha.getTime() + dias * 86_400_000) : null;

  await db.insert(quotes).values({
    id,
    // Serie propia de cotizaciones, independiente de la de ventas.
    consecutivo: sql`(SELECT COALESCE(MAX(consecutivo), 0) + 1 FROM quotes)`,
    clienteNombre: data.clienteNombre,
    items: JSON.stringify(data.items),
    total,
    fecha,
    vigencia,
    convertidaASale: false,
  });
  const [fila] = await db.select({ consecutivo: quotes.consecutivo }).from(quotes).where(eq(quotes.id, id));

  return { id, consecutivo: fila?.consecutivo ?? null, clienteNombre: data.clienteNombre, items: data.items, total, fecha, vigencia, convertidaASale: false };
}

/** Lista las cotizaciones (más recientes primero), con sus ítems ya parseados. */
export async function listarCotizaciones(limite = 100): Promise<Cotizacion[]> {
  const db = getDb();
  const filas = await db.select().from(quotes).orderBy(desc(quotes.fecha)).limit(limite);
  return filas.map((f) => ({
    id: f.id,
    consecutivo: f.consecutivo,
    clienteNombre: f.clienteNombre,
    items: parseItems(f.items),
    total: f.total,
    fecha: f.fecha,
    vigencia: f.vigencia,
    convertidaASale: f.convertidaASale ?? false,
  }));
}

/**
 * Convierte la cotización en una venta real en efectivo: descuenta el stock y la
 * marca como convertida para que no se cobre dos veces.
 */
export async function convertirEnVenta(cotizacionId: string, vendedorId: string | null): Promise<void> {
  const db = getDb();
  const rows = await db.select().from(quotes).where(eq(quotes.id, cotizacionId)).limit(1);
  const cot = rows[0];
  if (!cot) throw new Error('La cotización no existe');
  if (cot.convertidaASale) throw new Error('Esta cotización ya se convirtió en venta');

  const items = parseItems(cot.items);
  if (items.length === 0) throw new Error('La cotización no tiene productos');

  // La venta y el marcado de la cotización van en UNA transacción: si se corta
  // a medias no queda cobrada dos veces ni sin marcar.
  await registrarVenta(
    {
      vendedorId,
      clienteId: null,
      metodoPago: 'efectivo',
      // 'pm-efectivo' es el id fijo sembrado en la migración 0009.
      metodoPagoId: 'pm-efectivo',
      metodoTipo: 'efectivo',
      esCredito: false,
      items: items.map((it) => ({
        productId: it.productId,
        nombre: it.nombre,
        cantidad: it.cantidad,
        precioUnit: it.precioUnit,
      })),
    },
    [
      // synced=false: el estado cambió → re-subir para que la web la marque aceptada.
      db
        .update(quotes)
        .set({ convertidaASale: true, synced: false })
        .where(and(eq(quotes.id, cotizacionId), eq(quotes.convertidaASale, false))),
    ]
  );
}

/** Borra una cotización. No afecta el stock (nunca lo tocó). */
export async function borrarCotizacion(id: string): Promise<void> {
  const db = getDb();
  await db.delete(quotes).where(eq(quotes.id, id));
  await registrarLapida('quotations', id);
}
