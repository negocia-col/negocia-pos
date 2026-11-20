import { eq, asc } from 'drizzle-orm';
import { getDb, ejecutarTransaccion } from '@/db';
import { suppliers, products } from '@/db/schema';
import { newId } from '@/shared/lib/id';
import { consultaLapida } from '@/features/sync/services/sync-tombstones';

export interface Proveedor {
  id: string;
  nombre: string;
  telefono: string | null;
  contacto: string | null;
  notas: string | null;
}

export interface DatosProveedor {
  nombre: string;
  telefono?: string;
  contacto?: string;
  notas?: string;
}

export async function listarProveedores(): Promise<Proveedor[]> {
  const db = getDb();
  return db.select().from(suppliers).orderBy(asc(suppliers.nombre));
}

export async function crearProveedor(data: DatosProveedor): Promise<Proveedor> {
  const db = getDb();
  const row = {
    id: newId(),
    nombre: data.nombre.trim(),
    telefono: data.telefono?.trim() || null,
    contacto: data.contacto?.trim() || null,
    notas: data.notas?.trim() || null,
  };
  // catalogoAt: "gana el último cambio" con la web (PRP-029 fase 4).
  await db.insert(suppliers).values({ ...row, catalogoAt: new Date() });
  return row;
}

export async function editarProveedor(id: string, data: DatosProveedor): Promise<void> {
  const db = getDb();
  await db
    .update(suppliers)
    .set({
      nombre: data.nombre.trim(),
      telefono: data.telefono?.trim() || null,
      contacto: data.contacto?.trim() || null,
      notas: data.notas?.trim() || null,
      catalogoAt: new Date(),
      synced: false,
    })
    .where(eq(suppliers.id, id));
}

/**
 * Borra el proveedor. Los productos que lo usaban quedan sin proveedor
 * (proveedor_id = null) y se re-suben. Todo en una transacción, con la lápida
 * para que la web también lo borre.
 */
export async function borrarProveedor(id: string): Promise<void> {
  const db = getDb();
  await ejecutarTransaccion([
    db
      .update(products)
      .set({ proveedorId: null, catalogoAt: new Date(), synced: false })
      .where(eq(products.proveedorId, id)),
    db.delete(suppliers).where(eq(suppliers.id, id)),
    consultaLapida('suppliers', id),
  ]);
}
