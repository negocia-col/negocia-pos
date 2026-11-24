// PRP-033 · Fase 1: ajustes de domicilios (solo restaurante) y el autocompletar
// del cliente por teléfono. El domiciliario es un vendedor con una marca propia
// (no un rol nuevo): entra con su PIN de siempre.
import { and, asc, eq, isNotNull, like } from 'drizzle-orm';
import { getDb } from '@/db';
import { business, customers, users } from '@/db/schema';
import { limpiarTelefono, validarPesos, type TipoDomiciliario } from '../lib/domicilios';

export interface Domiciliario {
  id: string;
  nombre: string;
  tipo: TipoDomiciliario | null;
  activo: boolean;
}

/** Vendedores activos con su marca de domiciliario (para Ajustes). */
export async function listarVendedoresConMarca(): Promise<Domiciliario[]> {
  const filas = await getDb()
    .select({ id: users.id, nombre: users.nombre, tipo: users.tipoDomiciliario, activo: users.activo })
    .from(users).where(eq(users.activo, true)).orderBy(asc(users.nombre));
  return filas;
}

/** Solo los domiciliarios activos (para asignar un domicilio). */
export async function listarDomiciliarios(): Promise<Domiciliario[]> {
  return getDb()
    .select({ id: users.id, nombre: users.nombre, tipo: users.tipoDomiciliario, activo: users.activo })
    .from(users).where(and(eq(users.activo, true), isNotNull(users.tipoDomiciliario))).orderBy(asc(users.nombre));
}

/**
 * Marca (o desmarca con null) a un vendedor como domiciliario fijo o externo.
 * Lo ya despachado no cambia: cada domicilio congeló de quién es su valor al salir.
 */
export async function marcarDomiciliario(userId: string, tipo: TipoDomiciliario | null): Promise<void> {
  await getDb().update(users).set({ tipoDomiciliario: tipo }).where(eq(users.id, userId));
}

/** Valor del domicilio por defecto (0 si aún no hay fila del negocio). */
export async function obtenerValorDomicilio(): Promise<number> {
  const [f] = await getDb().select({ v: business.valorDomicilio }).from(business).limit(1);
  return f?.v ?? 0;
}

export async function guardarValorDomicilio(valor: number): Promise<void> {
  const v = validarPesos(valor, 'El valor del domicilio');
  const db = getDb();
  const [f] = await db.select({ id: business.id }).from(business).limit(1);
  if (!f) throw new Error('Primero guarda los datos del negocio.');
  await db.update(business).set({ valorDomicilio: v }).where(eq(business.id, f.id));
}

export interface ClienteDomicilio {
  id: string;
  nombre: string;
  telefono: string | null;
  direccion: string | null;
}

/** Clientes cuyo teléfono empieza por lo escrito (desde 3 dígitos). */
export async function buscarClientesPorTelefono(texto: string, limite = 6): Promise<ClienteDomicilio[]> {
  const tel = limpiarTelefono(texto);
  if (tel.replace('+', '').length < 3) return [];
  return getDb()
    .select({ id: customers.id, nombre: customers.nombre, telefono: customers.telefono, direccion: customers.direccion })
    .from(customers).where(like(customers.telefono, `${tel}%`)).orderBy(asc(customers.nombre)).limit(limite);
}
