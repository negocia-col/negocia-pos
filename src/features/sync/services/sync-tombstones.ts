import { getDb, type QueryConstruible } from '@/db';
import { syncOutbox } from '@/db/schema';
import { newId } from '@/shared/lib/id';

/**
 * Tablas de la WEB donde el puente puede propagar borrados.
 * PRP-029 sumó gastos, clientes, proveedores y formas de cobro (auditoría POS 3.3).
 * Para formas de cobro el id es el de la caja ('pm-…'): la web lo empareja por
 * su pos_method_id.
 */
export type TablaBorrable =
  | 'categories'
  | 'wastage'
  | 'quotations'
  | 'expenses'
  | 'customers'
  | 'suppliers'
  | 'payment_methods';

/**
 * La query que deja una lápida en el outbox, para meterla en la MISMA
 * transacción del borrado: si el borrado se aplica, la lápida también, y si
 * falla, no queda una lápida de algo que sigue existiendo.
 */
export function consultaLapida(tabla: TablaBorrable, filaId: string): QueryConstruible {
  return getDb().insert(syncOutbox).values(valoresLapida(tabla, filaId));
}

function valoresLapida(tabla: TablaBorrable, filaId: string) {
  return {
    id: newId(),
    tabla,
    operacion: 'delete' as const,
    payload: filaId,
    createdAt: new Date(),
    sincronizado: false,
  };
}

/**
 * Deja una lápida en el outbox: la fila ya se borró en el POS y la próxima
 * sincronización le pide a la web borrarla también. Idempotente del lado del
 * servidor (borrar algo que ya no existe cuenta como éxito).
 */
export async function registrarLapida(tabla: TablaBorrable, filaId: string): Promise<void> {
  await getDb().insert(syncOutbox).values(valoresLapida(tabla, filaId));
}
