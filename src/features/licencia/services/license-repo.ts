import { eq } from 'drizzle-orm';
import { getDb } from '@/db';
import { license } from '@/db/schema';
import { DIAS_PRUEBA, verificarCodigo } from '../lib/licencia';

export type EstadoLicencia =
  | { tipo: 'activada'; cliente: string }
  | { tipo: 'prueba'; diasRestantes: number }
  | { tipo: 'vencida' };

/**
 * Lee (y si es primera vez, siembra) el estado de la licencia.
 * Sin activar: prueba de DIAS_PRUEBA días desde el primer uso.
 */
export async function obtenerEstadoLicencia(): Promise<EstadoLicencia> {
  const db = getDb();
  const filas = await db.select().from(license).where(eq(license.id, 1));
  let fila = filas[0];
  if (!fila) {
    const ahora = new Date();
    await db.insert(license).values({ id: 1, primerUso: ahora });
    fila = { id: 1, codigo: null, cliente: null, activadaAt: null, primerUso: ahora };
  }
  if (fila.codigo && verificarCodigo(fila.codigo)) {
    return { tipo: 'activada', cliente: fila.cliente ?? 'Cliente' };
  }
  const transcurridos = Math.floor((Date.now() - fila.primerUso.getTime()) / 86_400_000);
  const diasRestantes = DIAS_PRUEBA - transcurridos;
  if (diasRestantes > 0) return { tipo: 'prueba', diasRestantes };
  return { tipo: 'vencida' };
}

/** Activa el programa con un código firmado. Devuelve error legible si no sirve. */
export async function activarLicencia(codigo: string): Promise<{ error: string | null }> {
  const datos = verificarCodigo(codigo);
  if (!datos) {
    return { error: 'El código no es válido. Revísalo o escríbenos para ayudarte.' };
  }
  const db = getDb();
  const filas = await db.select().from(license).where(eq(license.id, 1));
  const valores = {
    codigo: codigo.trim(),
    cliente: datos.cliente,
    activadaAt: new Date(),
  };
  if (filas[0]) {
    await db.update(license).set(valores).where(eq(license.id, 1));
  } else {
    await db.insert(license).values({ id: 1, primerUso: new Date(), ...valores });
  }
  return { error: null };
}
