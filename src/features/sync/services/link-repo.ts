import { eq } from 'drizzle-orm';
import { fetch } from '@tauri-apps/plugin-http';
import { getDb } from '@/db';
import { cloudLink, cajaIdentidad } from '@/db/schema';
import { newId } from '@/shared/lib/id';

/**
 * Vinculación del local con su empresa en la nube (PRP-014, Fase A).
 * Canjea un código de conexión por un token de servicio y lo guarda en
 * `cloud_link`. El token NO se expone a la UI; solo lo usa el subidor.
 */

// Dominio de la web NegocIA (producción). En desarrollo: 'http://localhost:3000'.
// Ojo: en desarrollo, además de cambiar esta URL, hay que volver a permitir
// http://localhost:3000/* en src-tauri/capabilities/default.json (se quitó para producción).
export const WEB_BASE_URL = 'https://negocia-col.vercel.app';

export interface Vinculo {
  companyId: string;
  companyName: string | null;
  vinculadoAt: Date;
  ultimaSync: Date | null;
  /** Serie de esta caja (C1, C2…). null si aún no la conoce. */
  serie: string | null;
}

/** Lee el vínculo guardado (sin exponer el token), o null si no hay. */
export async function obtenerVinculo(): Promise<Vinculo | null> {
  const db = getDb();
  const filas = await db.select().from(cloudLink).limit(1);
  const f = filas[0];
  if (!f) return null;
  return {
    companyId: f.companyId,
    companyName: f.companyName,
    vinculadoAt: f.vinculadoAt,
    ultimaSync: f.ultimaSync,
    serie: f.serie ?? null,
  };
}

/**
 * Id estable de esta caja. Lo crea la migración 0012; si la fila faltara (base
 * restaurada de una versión vieja), se crea aquí.
 */
export async function obtenerCajaId(): Promise<string> {
  const db = getDb();
  const filas = await db.select().from(cajaIdentidad).limit(1);
  if (filas[0]) return filas[0].cajaId;
  const cajaId = newId().replace(/-/g, '');
  await db.insert(cajaIdentidad).values({ id: 1, cajaId }).onConflictDoNothing();
  const releida = await db.select().from(cajaIdentidad).limit(1);
  return releida[0]?.cajaId ?? cajaId;
}

/** Serie de la caja vinculada (C1, C2…), o null si no está vinculada o aún no la sabe. */
export async function obtenerSerie(): Promise<string | null> {
  const db = getDb();
  const filas = await db.select({ serie: cloudLink.serie }).from(cloudLink).limit(1);
  return filas[0]?.serie ?? null;
}

/** Guarda la serie que devolvió la web (al vincular o en una subida). */
export async function guardarSerie(serie: string): Promise<void> {
  const db = getDb();
  await db.update(cloudLink).set({ serie }).where(eq(cloudLink.id, 1));
}

/**
 * Conecta esta caja a la empresa del dueño usando el código generado en la web.
 * Reemplaza cualquier vínculo previo. Lanza un Error legible si el código es
 * inválido/expirado o no hay internet.
 */
export async function vincular(codigo: string, deviceName?: string): Promise<Vinculo> {
  const limpio = codigo.trim().toUpperCase();
  if (!limpio) throw new Error('Escribe el código de conexión.');

  // Con este id la web reconoce a la caja si se vuelve a vincular.
  const cajaId = await obtenerCajaId();
  let resp: Response;
  try {
    resp = await fetch(`${WEB_BASE_URL}/api/sync/link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: limpio,
        device_name: deviceName ?? null,
        caja_id: cajaId,
      }),
    });
  } catch {
    throw new Error('No hay internet o no se pudo contactar a NegocIA. Intenta de nuevo.');
  }

  const data = (await resp.json().catch(() => ({}))) as {
    company_id?: string;
    company_name?: string | null;
    service_token?: string;
    serie?: string | null;
    error?: string;
  };
  if (!resp.ok || !data.company_id || !data.service_token) {
    throw new Error(data.error ?? 'No se pudo conectar con NegocIA.');
  }

  const db = getDb();
  await db.delete(cloudLink); // 1 sola fila (id=1)
  const vinculadoAt = new Date();
  // Una web vieja no manda serie: la caja la aprende en la siguiente subida.
  const serie = typeof data.serie === 'string' && data.serie ? data.serie : null;
  await db.insert(cloudLink).values({
    id: 1,
    companyId: data.company_id,
    companyName: data.company_name ?? null,
    serviceToken: data.service_token,
    vinculadoAt,
    ultimaSync: null,
    serie,
  });

  return {
    companyId: data.company_id,
    companyName: data.company_name ?? null,
    vinculadoAt,
    ultimaSync: null,
    serie,
  };
}

/** Desconecta la caja (borra el vínculo y el token local). */
export async function desvincular(): Promise<void> {
  const db = getDb();
  await db.delete(cloudLink);
}

/** Credencial para subir. Uso interno del subidor — NO exponer a la UI. */
export async function obtenerCredencial(): Promise<{
  companyId: string;
  serviceToken: string;
} | null> {
  const db = getDb();
  const filas = await db.select().from(cloudLink).limit(1);
  const f = filas[0];
  if (!f) return null;
  return { companyId: f.companyId, serviceToken: f.serviceToken };
}

/** Marca la última sincronización exitosa (para mostrar "hace X" en la UI). */
export async function marcarUltimaSync(fecha: Date): Promise<void> {
  const db = getDb();
  await db.update(cloudLink).set({ ultimaSync: fecha }).where(eq(cloudLink.id, 1));
}
