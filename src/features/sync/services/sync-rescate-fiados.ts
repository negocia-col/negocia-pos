import { inArray, sql } from 'drizzle-orm';
import { getDb, ejecutarTransaccion, type QueryConstruible } from '@/db';
import { creditPayments, credits, customers } from '@/db/schema';
import { partir } from '../lib/tandas';

/**
 * PRP-029 · Fase 7: un abono cuyo fiado la web ya no tiene (lo borró el dueño
 * antes de existir las lápidas) no queda atascado: el fiado y su cliente vuelven
 * a subir ANTES que los abonos y el abono se reintenta. Mismo patrón que los
 * productos ausentes de sync-movimientos.ts, con tope de intentos.
 */

/** Rechazos seguidos tras los que un abono deja de disparar el rescate. */
export const TOPE_INTENTOS_ABONO = 3;

/** Razón con que la web rechaza un abono cuyo fiado no existe allá. */
export const RAZON_FIADO_AUSENTE = 'fiado no encontrado';
const esFiadoAusente = (razon: string | null | undefined) =>
  (razon ?? '').toLowerCase().includes(RAZON_FIADO_AUSENTE);

export interface AbonoRechazado {
  id: string;
  razon: string;
}

/**
 * Aplica los abonos rechazados: cada uno suma un intento; los de "fiado no
 * encontrado" que aún tienen intentos dejan su fiado (y el cliente) pendientes
 * de subir. Devuelve cuántos fiados se re-subirán (0 = nada que reintentar ya).
 */
export async function procesarAbonosRechazados(rechazados: AbonoRechazado[]): Promise<number> {
  if (!rechazados.length) return 0;
  const db = getDb();
  const ids = rechazados.map((r) => r.id);
  const filas = await db
    .select({ id: creditPayments.id, creditId: creditPayments.creditId, intentos: creditPayments.intentos })
    .from(creditPayments)
    .where(inArray(creditPayments.id, ids));
  const ausentes = new Set(rechazados.filter((r) => esFiadoAusente(r.razon)).map((r) => r.id));
  const reintentables = filas.filter((f) => ausentes.has(f.id) && f.intentos < TOPE_INTENTOS_ABONO);
  const creditIds = [...new Set(reintentables.map((f) => f.creditId))];

  const queries: QueryConstruible[] = [];
  for (const b of partir(ids)) {
    queries.push(db.update(creditPayments).set({ intentos: sql`${creditPayments.intentos} + 1` }).where(inArray(creditPayments.id, b)));
  }
  for (const b of partir(creditIds)) {
    const lista = sql.join(b.map((i) => sql`${i}`), sql`, `);
    queries.push(
      db.update(customers).set({ synced: false }).where(sql`${customers.id} IN (SELECT cliente_id FROM credits WHERE id IN (${lista}))`),
      db.update(credits).set({ synced: false }).where(inArray(credits.id, b)),
      // TODOS los abonos propios de ese fiado vuelven a subir, no solo el
      // rechazado: si no, la web recibe el fiado con parte de sus abonos y le
      // muestra al cliente una deuda que ya pagó (cobro doble). Los que bajaron
      // de la web (origen 'web' o de otra caja) no se re-suben: allá ya están.
      db.update(creditPayments).set({ synced: false })
        .where(sql`${creditPayments.creditId} IN (${lista}) AND (${creditPayments.origen} IS NULL OR ${creditPayments.origen} = '')`)
    );
  }
  await ejecutarTransaccion(queries);
  return creditIds.length;
}
