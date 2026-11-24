import { eq } from 'drizzle-orm';
import { getDb, ejecutarTransaccion } from '@/db';
import { business } from '@/db/schema';
import { validarPorcentajePropina } from '@/features/restaurante/lib/mesas';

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
  /** PRP-030: 'store' (tienda) | 'restaurant' | lo que mande la web ('bakery'…). */
  tipoNegocio: string;
  /** PRP-030: propina voluntaria sugerida en % (restaurante). 0 = apagada. */
  propinaSugeridaPct: number;
}

/** Tipos que se eligen en la caja sin vincular. Vinculada, el tipo lo manda la web. */
export const TIPOS_NEGOCIO_CAJA = [
  { valor: 'store', nombre: 'Tienda' },
  { valor: 'restaurant', nombre: 'Restaurante' },
] as const;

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
      tipoNegocio: 'store',
      propinaSugeridaPct: 10,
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
    tipoNegocio: f.tipoNegocio,
    propinaSugeridaPct: f.propinaSugeridaPct,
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
    tipoNegocio: n.tipoNegocio || 'store',
    // Quien no manda el % (llamadas viejas) no lo cambia.
    ...(n.propinaSugeridaPct !== undefined && { propinaSugeridaPct: validarPorcentajePropina(n.propinaSugeridaPct) }),
  };
  const filas = await db.select().from(business).limit(1);
  if (filas[0]) {
    await db.update(business).set(valores).where(eq(business.id, filas[0].id));
  } else {
    await db.insert(business).values(valores);
  }
}

/**
 * PRP-030: guarda el tipo de negocio que manda la web (bajada). Si la caja aún
 * no tiene la fila del negocio, la crea con el nombre por defecto ('Mi Negocio'
 * no entra al recibo ni lo siembra en la web). Una sola transacción, sin leer antes.
 */
export async function guardarTipoNegocio(tipo: string): Promise<void> {
  const db = getDb();
  await ejecutarTransaccion([
    {
      toSQL: () => ({
        sql: "INSERT INTO business (nombre, tipo_negocio) SELECT 'Mi Negocio', ? WHERE NOT EXISTS (SELECT 1 FROM business)",
        params: [tipo],
      }),
    },
    db.update(business).set({ tipoNegocio: tipo }),
  ]);
}

/** PRP-030: solo el tipo de negocio (consulta liviana, sin el logo). 'store' si no hay fila. */
export async function obtenerTipoNegocio(): Promise<string> {
  const [f] = await getDb().select({ tipo: business.tipoNegocio }).from(business).limit(1);
  return f?.tipo ?? 'store';
}

/** PRP-030: % de propina sugerida (10 si aún no hay fila del negocio). */
export async function obtenerPropinaSugerida(): Promise<number> {
  const [f] = await getDb().select({ pct: business.propinaSugeridaPct }).from(business).limit(1);
  return f?.pct ?? 10;
}
