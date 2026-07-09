import { getDb } from '@/db';
import { syncOutbox } from '@/db/schema';
import { newId } from '@/shared/lib/id';

/** Tablas de la WEB donde el puente puede propagar borrados. */
export type TablaBorrable = 'categories' | 'wastage' | 'quotations';

/**
 * Deja una lápida en el outbox: la fila ya se borró en el POS y la próxima
 * sincronización le pide a la web borrarla también. Idempotente del lado del
 * servidor (borrar algo que ya no existe cuenta como éxito).
 */
export async function registrarLapida(tabla: TablaBorrable, filaId: string): Promise<void> {
  const db = getDb();
  await db.insert(syncOutbox).values({
    id: newId(),
    tabla,
    operacion: 'delete',
    payload: filaId,
    createdAt: new Date(),
    sincronizado: false,
  });
}
