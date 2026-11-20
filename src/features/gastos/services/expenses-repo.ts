import { desc, eq, sql } from 'drizzle-orm';
import { getDb, ejecutarTransaccion } from '@/db';
import { expenses, users } from '@/db/schema';
import { newId } from '@/shared/lib/id';
import { nombresPorId } from '@/db/consultas';
import { consultaLapida } from '@/features/sync/services/sync-tombstones';

/** Categorías de gasto sugeridas para un negocio de barrio. */
export const CATEGORIAS_GASTO = [
  'Arriendo',
  'Servicios',
  'Mercancía',
  'Nómina',
  'Transporte',
  'Otros',
] as const;

/** Un egreso del negocio. */
export interface Gasto {
  id: string;
  /** Numeración corrida propia (G-0001). */
  consecutivo: number | null;
  fecha: Date;
  categoria: string;
  monto: number;
  descripcion: string | null;
  vendedorNombre: string | null;
}

/** Datos para registrar un gasto nuevo. */
export interface DatosGasto {
  categoria: string;
  monto: number;
  descripcion?: string;
}

/** Registra un egreso, asociado al vendedor que lo captura. */
export async function registrarGasto(
  data: DatosGasto,
  vendedorId: string | null
): Promise<void> {
  const categoria = data.categoria.trim();
  if (!categoria) throw new Error('El gasto necesita una categoría');
  if (!data.monto || data.monto <= 0) throw new Error('El monto debe ser mayor a cero');
  const db = getDb();
  await db.insert(expenses).values({
    id: newId(),
    consecutivo: sql`(SELECT COALESCE(MAX(consecutivo), 0) + 1 FROM expenses)`,
    fecha: new Date(),
    categoria,
    monto: data.monto,
    descripcion: data.descripcion?.trim() || null,
    vendedorId,
    // Por ahora todo gasto sale de la caja en efectivo (forma sembrada en la migración 0009).
    metodoPagoId: 'pm-efectivo',
    metodoTipo: 'efectivo',
  });
}

/** Historial de gastos, más recientes primero, con el nombre del vendedor. */
export async function listarGastos(limite = 200): Promise<Gasto[]> {
  const db = getDb();
  const filas = await db.select().from(expenses).orderBy(desc(expenses.fecha)).limit(limite);
  if (filas.length === 0) return [];

  // El nombre del vendedor se cruza en memoria (el sqlite-proxy colisiona JOINs con columnas repetidas).
  const nombres = await nombresPorId(users, filas.map((f) => f.vendedorId));

  return filas.map((f) => ({
    id: f.id,
    consecutivo: f.consecutivo,
    fecha: f.fecha,
    categoria: f.categoria,
    monto: f.monto,
    descripcion: f.descripcion,
    vendedorNombre: f.vendedorId ? nombres.get(f.vendedorId) ?? null : null,
  }));
}

/** Borra un gasto (para corregir un registro equivocado). La web lo borra en la próxima subida. */
export async function borrarGasto(id: string): Promise<void> {
  const db = getDb();
  await ejecutarTransaccion([
    db.delete(expenses).where(eq(expenses.id, id)),
    consultaLapida('expenses', id),
  ]);
}
