import { eq, asc } from 'drizzle-orm';
import { getDb, ejecutarTransaccion } from '@/db';
import { customers, sales, credits } from '@/db/schema';
import { newId } from '@/shared/lib/id';
import { consultaLapida } from '@/features/sync/services/sync-tombstones';

export interface Cliente {
  id: string;
  nombre: string;
  telefono: string | null;
  direccion: string | null;
  notas: string | null;
}

export interface DatosCliente {
  nombre: string;
  telefono?: string;
  direccion?: string;
  notas?: string;
}

export async function listarClientes(): Promise<Cliente[]> {
  const db = getDb();
  return db.select().from(customers).orderBy(asc(customers.nombre));
}

function normalizar(data: DatosCliente) {
  return {
    nombre: data.nombre.trim(),
    telefono: data.telefono?.trim() || null,
    direccion: data.direccion?.trim() || null,
    notas: data.notas?.trim() || null,
  };
}

export async function crearCliente(data: DatosCliente): Promise<Cliente> {
  const db = getDb();
  const row = { id: newId(), ...normalizar(data) };
  // catalogoAt: "gana el último cambio" con la web (PRP-029 fase 4).
  await db.insert(customers).values({ ...row, catalogoAt: new Date() });
  return row;
}

export async function editarCliente(id: string, data: DatosCliente): Promise<void> {
  const db = getDb();
  // synced=false: la edición debe re-subirse a la nube.
  await db
    .update(customers)
    .set({ ...normalizar(data), catalogoAt: new Date(), synced: false })
    .where(eq(customers.id, id));
}

/**
 * Borra el cliente. Las ventas que lo referenciaban quedan sin cliente (cliente_id = null).
 * Si tiene fiados, no se borra: el crédito necesita saber a quién le debe la plata.
 */
export async function borrarCliente(id: string): Promise<void> {
  const db = getDb();
  const fiados = await db
    .select({ id: credits.id })
    .from(credits)
    .where(eq(credits.clienteId, id))
    .limit(1);
  if (fiados.length > 0) {
    throw new Error('Este cliente tiene fiados registrados y no se puede borrar.');
  }
  // Una sola transacción: no puede quedar la venta desvinculada sin que el
  // cliente se borre. La lápida va en la misma: la web lo borra al subir.
  await ejecutarTransaccion([
    db.update(sales).set({ clienteId: null, synced: false }).where(eq(sales.clienteId, id)),
    db.delete(customers).where(eq(customers.id, id)),
    consultaLapida('customers', id),
  ]);
}
