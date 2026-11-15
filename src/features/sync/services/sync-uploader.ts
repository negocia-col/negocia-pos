import { and, eq, inArray, sql } from 'drizzle-orm';
import { fetch } from '@tauri-apps/plugin-http';
import { getDb, ejecutarTransaccion, type QueryConstruible } from '@/db';
import { syncOutbox } from '@/db/schema';
import {
  WEB_BASE_URL,
  obtenerCredencial,
  marcarUltimaSync,
  obtenerCajaId,
  obtenerSerie,
  guardarSerie,
} from './link-repo';
import { recolectarPendientes, TABLAS_SYNC, type LotePendiente } from './sync-collector';
import { armarTandas, partir, TOPE_FILAS } from '../lib/tandas';
import { guardarErrorSync, borrarErrorSync, MENSAJE_NO_CONECTADA } from '../lib/estado-sync';

export interface ResultadoSync {
  subidos: number;
  sinPendientes: boolean;
}

type Confirmados = Record<string, string[]>;

/** Lo que responde la web a cada envío. `serie` la manda desde PRP-029. */
interface RespuestaTanda {
  ok: Confirmados;
  serie: string | null;
}

/**
 * Marca como subido (synced=1) lo que el servidor confirmó, en una transacción.
 * Solo pasa a 1 la fila que SIGUE en 2 ("subiendo"): si se editó mientras
 * viajaba, la app la devolvió a 0 y se queda pendiente para la próxima subida.
 */
async function confirmarSubidos(ok: Confirmados): Promise<void> {
  const db = getDb();
  const queries: QueryConstruible[] = [];
  for (const { clave, tabla } of TABLAS_SYNC) {
    for (const ids of partir(ok[clave] ?? [])) {
      queries.push(
        db
          .update(tabla)
          .set({ synced: true })
          .where(and(inArray(tabla.id, ids), sql`${tabla.synced} = 2`))
      );
    }
  }
  // Lápidas confirmadas: el payload del outbox es el id de la fila borrada.
  for (const ids of partir(ok.deletions ?? [])) {
    queries.push(
      db
        .update(syncOutbox)
        .set({ sincronizado: true })
        .where(and(eq(syncOutbox.operacion, 'delete'), inArray(syncOutbox.payload, ids)))
    );
  }
  if (queries.length) await ejecutarTransaccion(queries);
}

/** Un POST con una tanda. Devuelve los ids que el servidor guardó OK por tabla y la serie de la caja. */
async function enviarTanda(
  token: string,
  cajaId: string,
  lote: Partial<LotePendiente>
): Promise<RespuestaTanda> {
  let resp: Response;
  try {
    resp = await fetch(`${WEB_BASE_URL}/api/sync/ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ lote, caja_id: cajaId }),
    });
  } catch {
    throw new Error('No hay internet o no se pudo contactar a NegocIA.');
  }
  const data = (await resp.json().catch(() => ({}))) as {
    error?: string;
    ok?: Confirmados;
    serie?: string | null;
  };
  if (!resp.ok) {
    throw new Error(
      data.error ??
        (resp.status === 413
          ? 'El envío es demasiado grande para la nube.'
          : 'No se pudo subir la información.')
    );
  }
  return { ok: data.ok ?? {}, serie: typeof data.serie === 'string' && data.serie ? data.serie : null };
}

/**
 * La caja vinculada antes de PRP-029 no conoce su serie: la aprende de la
 * respuesta de la web. Desde ahí imprime C1-000123 en vez de No. 000123.
 */
async function aprenderSerie(serie: string | null, actual: string | null): Promise<string | null> {
  if (serie && serie !== actual) {
    await guardarSerie(serie);
    return serie;
  }
  return actual;
}

async function ejecutarSincronizacion(): Promise<ResultadoSync> {
  const cred = await obtenerCredencial();
  // Caja sin conectar: no es una falla de subida, no deja aviso.
  if (!cred) throw new Error(MENSAJE_NO_CONECTADA);

  try {
    const cajaId = await obtenerCajaId();
    let serie = await obtenerSerie();
    const { lote, total } = await recolectarPendientes();
    let subidos = 0;
    if (total > 0) {
      // Varios envíos pequeños en orden de dependencias. Tras CADA envío
      // confirmado se marca lo subido: si uno posterior falla, el avance no se pierde.
      for (const tanda of armarTandas(lote, TOPE_FILAS)) {
        const r = await enviarTanda(cred.serviceToken, cajaId, tanda.lote);
        await confirmarSubidos(r.ok);
        serie = await aprenderSerie(r.serie, serie);
        subidos += Object.values(r.ok).reduce((a, l) => a + (l?.length ?? 0), 0);
      }
      await marcarUltimaSync(new Date());
    } else if (!serie) {
      // Nada que subir pero la caja no sabe su serie: un envío vacío se la trae.
      const r = await enviarTanda(cred.serviceToken, cajaId, {});
      await aprenderSerie(r.serie, serie);
    }
    borrarErrorSync();
    return { subidos, sinPendientes: total === 0 };
  } catch (e) {
    guardarErrorSync(e instanceof Error ? e.message : String(e));
    throw e;
  }
}

/** Sincronización en curso (candado de módulo). */
let enCurso: Promise<ResultadoSync> | null = null;

/**
 * Sube a la nube lo pendiente. One-way. Se manda por tandas pequeñas (≤300
 * filas, ventas junto a sus líneas) y el POS marca synced=1 SOLO de los ids que
 * el servidor confirmó en cada tanda — así lo que el servidor aún no sepa
 * traducir se reintenta luego. Idempotente: el servidor hace upsert por id.
 * Si ya hay una sincronización corriendo (la automática o el botón), devuelve
 * esa misma promesa en vez de lanzar otra. Lanza Errores legibles que la UI
 * muestra; el último fallo queda guardado para avisar si la nube se atrasa.
 */
export function sincronizar(): Promise<ResultadoSync> {
  if (enCurso) return enCurso;
  const actual = ejecutarSincronizacion().finally(() => {
    enCurso = null;
  });
  enCurso = actual;
  return actual;
}
