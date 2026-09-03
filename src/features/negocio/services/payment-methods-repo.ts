import { asc, eq, ne } from 'drizzle-orm';
import { getDb } from '@/db';
import { paymentMethods, sales, expenses } from '@/db/schema';
import { newId } from '@/shared/lib/id';

/**
 * Las formas de cobro del negocio.
 *
 * El nombre lo pone el dueño ("Nequi de Yojhan"); el TIPO es cerrado y es lo que
 * suman los reportes. Todo vive en la base local: la caja sigue funcionando sin
 * internet y sin estar vinculada.
 */

export type TipoPago = 'efectivo' | 'transferencia' | 'tarjeta' | 'fiado';

export interface FormaDeCobro {
  id: string;
  nombre: string;
  tipo: TipoPago;
  referencia: string | null;
  activo: boolean;
  predeterminado: boolean;
  orden: number;
}

/** Los 4 tipos, con la palabra que ve el dueño y qué significan para la plata. */
export const TIPOS_PAGO: { valor: TipoPago; etiqueta: string; pista: string }[] = [
  { valor: 'efectivo', etiqueta: 'Efectivo', pista: 'Entra a la caja' },
  { valor: 'transferencia', etiqueta: 'Transferencia', pista: 'Nequi, Daviplata, banco' },
  { valor: 'tarjeta', etiqueta: 'Tarjeta', pista: 'Datáfono, Bold' },
  { valor: 'fiado', etiqueta: 'Fiado', pista: 'Todavía no ha entrado' },
];

export const ETIQUETA_TIPO: Record<TipoPago, string> = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia',
  tarjeta: 'Tarjeta',
  fiado: 'Fiado',
};

export async function listarFormasDeCobro(soloActivas = false): Promise<FormaDeCobro[]> {
  const db = await getDb();
  const filas = await db
    .select()
    .from(paymentMethods)
    .orderBy(asc(paymentMethods.orden), asc(paymentMethods.nombre));

  return filas
    .filter((f) => !soloActivas || f.activo)
    .map((f) => ({
      id: f.id,
      nombre: f.nombre,
      tipo: f.tipo as TipoPago,
      referencia: f.referencia,
      activo: f.activo,
      predeterminado: f.predeterminado,
      orden: f.orden,
    }));
}

export async function crearFormaDeCobro(data: {
  nombre: string;
  tipo: TipoPago;
  referencia?: string | null;
  predeterminado?: boolean;
}): Promise<string> {
  const db = await getDb();
  const nombre = data.nombre.trim();
  if (!nombre) throw new Error('Ponle un nombre a la forma de cobro');

  const existentes = await db.select({ orden: paymentMethods.orden }).from(paymentMethods);
  const orden = existentes.reduce((max, f) => Math.max(max, f.orden), -1) + 1;

  if (data.predeterminado) await quitarPredeterminada();

  const id = newId();
  await db.insert(paymentMethods).values({
    id,
    nombre,
    tipo: data.tipo,
    referencia: data.referencia?.trim() || null,
    activo: true,
    predeterminado: data.predeterminado ?? false,
    orden,
    updatedAt: new Date(),
    synced: false,
  });
  return id;
}

export async function actualizarFormaDeCobro(
  id: string,
  data: { nombre: string; tipo: TipoPago; referencia?: string | null; activo?: boolean; predeterminado?: boolean },
): Promise<void> {
  const db = await getDb();
  const nombre = data.nombre.trim();
  if (!nombre) throw new Error('Ponle un nombre a la forma de cobro');

  if (data.predeterminado) await quitarPredeterminada(id);

  await db
    .update(paymentMethods)
    .set({
      nombre,
      tipo: data.tipo,
      referencia: data.referencia?.trim() || null,
      activo: data.activo ?? true,
      predeterminado: data.predeterminado ?? false,
      updatedAt: new Date(),
      synced: false,
    })
    .where(eq(paymentMethods.id, id));
}

/**
 * Quitar una forma de cobro.
 *
 * Si nunca se usó, se borra. Si tiene ventas o gastos, se DESACTIVA: desaparece
 * de la pantalla de cobro pero la historia sigue sabiendo cómo se pagó cada
 * venta. Esa información no se puede perder.
 */
export async function quitarFormaDeCobro(id: string): Promise<{ desactivada: boolean }> {
  const db = await getDb();

  const usadaEnVentas = await db.select({ id: sales.id }).from(sales).where(eq(sales.metodoPagoId, id)).limit(1);
  const usadaEnGastos = await db.select({ id: expenses.id }).from(expenses).where(eq(expenses.metodoPagoId, id)).limit(1);

  if (usadaEnVentas.length > 0 || usadaEnGastos.length > 0) {
    await db
      .update(paymentMethods)
      .set({ activo: false, predeterminado: false, updatedAt: new Date(), synced: false })
      .where(eq(paymentMethods.id, id));
    return { desactivada: true };
  }

  await db.delete(paymentMethods).where(eq(paymentMethods.id, id));
  return { desactivada: false };
}

export async function reordenarFormasDeCobro(idsEnOrden: string[]): Promise<void> {
  const db = await getDb();
  for (const [i, id] of idsEnOrden.entries()) {
    await db
      .update(paymentMethods)
      .set({ orden: i, updatedAt: new Date(), synced: false })
      .where(eq(paymentMethods.id, id));
  }
}

/** Solo puede haber una preferida: la base tiene un índice único que lo exige. */
async function quitarPredeterminada(exceptoId?: string) {
  const db = await getDb();
  const q = db.update(paymentMethods).set({ predeterminado: false });
  await (exceptoId ? q.where(ne(paymentMethods.id, exceptoId)) : q);
}
