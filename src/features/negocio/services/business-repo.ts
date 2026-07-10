import { eq } from 'drizzle-orm';
import { getDb } from '@/db';
import { business } from '@/db/schema';

/** Renglones editables del recibo: 5 de encabezado y 3 de pie. */
export interface ConfigRecibo {
  arriba: string[];
  abajo: string[];
}

export interface Negocio {
  nombre: string;
  nit: string | null;
  direccion: string | null;
  telefono: string | null;
  /** Logo como data-URL base64 (viaja dentro de la base → sobrevive respaldos). */
  logo: string | null;
  recibo: ConfigRecibo;
}

export const RENGLONES_ARRIBA = 5;
export const RENGLONES_ABAJO = 3;

const RECIBO_VACIO: ConfigRecibo = {
  arriba: Array(RENGLONES_ARRIBA).fill(''),
  abajo: Array(RENGLONES_ABAJO).fill(''),
};

/** Normaliza a la longitud fija (5/3) rellenando con vacíos. */
function normalizarRecibo(cfg: Partial<ConfigRecibo> | null): ConfigRecibo {
  const arriba = [...(cfg?.arriba ?? [])].slice(0, RENGLONES_ARRIBA);
  const abajo = [...(cfg?.abajo ?? [])].slice(0, RENGLONES_ABAJO);
  while (arriba.length < RENGLONES_ARRIBA) arriba.push('');
  while (abajo.length < RENGLONES_ABAJO) abajo.push('');
  return { arriba, abajo };
}

/**
 * Lee la configuración del negocio (fila única). Si aún no existe, devuelve
 * valores por defecto sensatos sin crear nada (se crea al guardar).
 */
export async function obtenerNegocio(): Promise<Negocio> {
  const db = getDb();
  const filas = await db.select().from(business).limit(1);
  const f = filas[0];
  if (!f) {
    return {
      nombre: '',
      nit: null,
      direccion: null,
      telefono: null,
      logo: null,
      recibo: normalizarRecibo(null),
    };
  }
  let recibo: ConfigRecibo = RECIBO_VACIO;
  try {
    recibo = normalizarRecibo(f.reciboConfig ? JSON.parse(f.reciboConfig) : null);
  } catch {
    recibo = normalizarRecibo(null);
  }
  return {
    nombre: f.nombre ?? '',
    nit: f.nit,
    direccion: f.direccion,
    telefono: f.telefono,
    logo: f.logoUrl,
    recibo,
  };
}

/** Guarda (upsert de la fila única) los datos del negocio y el formato del recibo. */
export async function guardarNegocio(n: Negocio): Promise<void> {
  const db = getDb();
  const valores = {
    nombre: n.nombre.trim() || 'Mi Negocio',
    nit: n.nit?.trim() || null,
    direccion: n.direccion?.trim() || null,
    telefono: n.telefono?.trim() || null,
    logoUrl: n.logo,
    reciboConfig: JSON.stringify(normalizarRecibo(n.recibo)),
  };
  const filas = await db.select().from(business).limit(1);
  if (filas[0]) {
    await db.update(business).set(valores).where(eq(business.id, filas[0].id));
  } else {
    await db.insert(business).values(valores);
  }
}
