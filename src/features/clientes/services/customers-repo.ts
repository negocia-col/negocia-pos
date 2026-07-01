import { eq, asc } from 'drizzle-orm';
import { getDb } from '@/db';
import { customers, sales } from '@/db/schema';
import { newId } from '@/shared/lib/id';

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
  await db.insert(customers).values(row);
  return row;
}

export async function editarCliente(id: string, data: DatosCliente): Promise<void> {
  const db = getDb();
  await db.update(customers).set(normalizar(data)).where(eq(customers.id, id));
}

/** Borra el cliente. Las ventas que lo referenciaban quedan sin cliente (cliente_id = null). */
export async function borrarCliente(id: string): Promise<void> {
  const db = getDb();
  await db.update(sales).set({ clienteId: null }).where(eq(sales.clienteId, id));
  await db.delete(customers).where(eq(customers.id, id));
}
