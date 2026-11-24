import { eq, and } from 'drizzle-orm';
import { getDb } from '@/db';
import { users } from '@/db/schema';
import { newId } from '@/shared/lib/id';
import { hashPin, verifyPin, pinDebil } from '../lib/pin';

export type Rol = 'admin' | 'vendedor';

export interface Vendedor {
  id: string;
  nombre: string;
  rol: Rol;
  activo: boolean;
  createdAt: Date;
}

export interface NuevoVendedor {
  nombre: string;
  pin: string;
  rol: Rol;
}

function toVendedor(row: typeof users.$inferSelect): Vendedor {
  return {
    id: row.id,
    nombre: row.nombre,
    rol: row.rol,
    activo: row.activo,
    createdAt: row.createdAt,
  };
}

/** ¿Existe al menos un usuario? Si no, hay que crear el primer admin. */
export async function hayUsuarios(): Promise<boolean> {
  const db = getDb();
  const rows = await db.select({ id: users.id }).from(users).limit(1);
  return rows.length > 0;
}

export async function listarVendedores(incluirInactivos = false): Promise<Vendedor[]> {
  const db = getDb();
  const rows = incluirInactivos
    ? await db.select().from(users)
    : await db.select().from(users).where(eq(users.activo, true));
  return rows.map(toVendedor);
}

export async function crearVendedor(data: NuevoVendedor): Promise<Vendedor> {
  const debil = pinDebil(data.pin);
  if (debil) throw new Error(debil);
  const db = getDb();
  const row = {
    id: newId(),
    nombre: data.nombre.trim(),
    pinHash: await hashPin(data.pin),
    rol: data.rol,
    activo: true,
    createdAt: new Date(),
    tipoDomiciliario: null,
  };
  await db.insert(users).values(row);
  return toVendedor(row);
}

/**
 * Lanza error si el usuario es el ÚNICO administrador activo:
 * sin admin nadie puede volver a entrar a configurar el negocio.
 */
async function validarNoEsUltimoAdmin(id: string): Promise<void> {
  const db = getDb();
  const [actual] = await db
    .select({ rol: users.rol, activo: users.activo })
    .from(users)
    .where(eq(users.id, id))
    .limit(1);
  if (!actual || actual.rol !== 'admin' || !actual.activo) return;
  const admins = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.rol, 'admin'), eq(users.activo, true)));
  if (admins.length <= 1) throw new Error('Debe quedar al menos un administrador activo.');
}

export async function editarVendedor(
  id: string,
  data: { nombre?: string; rol?: Rol; pin?: string }
): Promise<void> {
  const db = getDb();
  const patch: Partial<typeof users.$inferInsert> = {};
  if (data.nombre !== undefined) patch.nombre = data.nombre.trim();
  if (data.rol !== undefined) patch.rol = data.rol;
  if (data.pin) {
    const debil = pinDebil(data.pin);
    if (debil) throw new Error(debil);
    patch.pinHash = await hashPin(data.pin);
  }
  if (Object.keys(patch).length === 0) return;
  if (data.rol === 'vendedor') await validarNoEsUltimoAdmin(id);
  await db.update(users).set(patch).where(eq(users.id, id));
}

/** Baja lógica: no se borra para no romper referencias de ventas/gastos. */
export async function desactivarVendedor(id: string): Promise<void> {
  const db = getDb();
  await validarNoEsUltimoAdmin(id);
  await db.update(users).set({ activo: false }).where(eq(users.id, id));
}

export async function reactivarVendedor(id: string): Promise<void> {
  const db = getDb();
  await db.update(users).set({ activo: true }).where(eq(users.id, id));
}

/** Verifica el PIN contra un vendedor activo. Devuelve el vendedor o null. */
export async function autenticarPorPin(id: string, pin: string): Promise<Vendedor | null> {
  const db = getDb();
  const rows = await db
    .select()
    .from(users)
    .where(and(eq(users.id, id), eq(users.activo, true)))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  const ok = await verifyPin(pin, row.pinHash);
  return ok ? toVendedor(row) : null;
}

/**
 * PRP-030: autorización de un administrador con su PIN (sin elegir nombre):
 * prueba el PIN contra cada admin activo. Devuelve el admin o null.
 */
export async function autorizarAdminPorPin(pin: string): Promise<Vendedor | null> {
  if (!/^\d{4,6}$/.test(pin)) return null;
  const admins = await getDb()
    .select()
    .from(users)
    .where(and(eq(users.rol, 'admin'), eq(users.activo, true)));
  for (const row of admins) {
    if (await verifyPin(pin, row.pinHash)) return toVendedor(row);
  }
  return null;
}
