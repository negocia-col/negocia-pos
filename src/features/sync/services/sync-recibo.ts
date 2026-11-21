import { fetch } from '@tauri-apps/plugin-http';
import { WEB_BASE_URL } from './link-repo';
import { SinConexion } from '../lib/sin-conexion';
import { obtenerNegocio } from '@/features/negocio/services/business-repo';
import { guardarReciboWeb, leerMarcaRecibo } from '@/features/negocio/services/recibo-repo';
import {
  localAWeb,
  normalizarReciboWeb,
  reciboWebVacio,
  type ReciboWeb,
} from '@/features/negocio/lib/formato-recibo';

/**
 * PRP-029 · Fase 6 — el recibo que baja con la sincronización.
 *
 * La bajada trae `recibo` SOLO cuando el formato de la web cambió (la caja
 * manda la huella que tiene). Aquí se guarda para imprimir igual que la web.
 *
 * SIEMBRA ÚNICA: si la web nunca definió su recibo (`sembrable`) y la caja sí
 * tiene datos (nombre, NIT, renglones, logo…), la caja sube el suyo convertido
 * al formato web y desde ahí manda la web. La web decide en un solo paso si
 * acepta (nunca pisa un recibo con contenido) y devuelve el que quedó.
 */

export interface BloqueRecibo {
  marca: string;
  config: ReciboWeb;
  sembrable: boolean;
}

export type ResultadoRecibo = 'sin-cambio' | 'aplicado' | 'sembrado';

/** Respuesta de la web a la siembra: el formato que quedó vigente. */
export interface RespuestaSiembra {
  sembrado: boolean;
  marca: string;
  config: ReciboWeb;
}

export type Sembrador = (config: ReciboWeb) => Promise<RespuestaSiembra>;

/** Lee el bloque `recibo` de la respuesta de la bajada (null si no vino o no sirve). */
export function leerBloqueRecibo(v: unknown): BloqueRecibo | null {
  if (!v || typeof v !== 'object') return null;
  const b = v as Record<string, unknown>;
  const config = normalizarReciboWeb(b.config);
  if (typeof b.marca !== 'string' || !b.marca || !config) return null;
  return { marca: b.marca, config, sembrable: b.sembrable === true };
}

/** Sube el formato de la caja a la web (siembra). */
export function sembradorHttp(token: string): Sembrador {
  return async (config) => {
    let resp: Response;
    try {
      resp = await fetch(`${WEB_BASE_URL}/api/sync/recibo`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ config }),
      });
    } catch {
      throw new SinConexion();
    }
    const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
    const vigente = normalizarReciboWeb(data.config);
    if (!resp.ok || typeof data.marca !== 'string' || !vigente) {
      throw new Error(typeof data.error === 'string' ? data.error : 'No se pudo subir el recibo a la web.');
    }
    return { sembrado: data.sembrado === true, marca: data.marca, config: vigente };
  };
}

/**
 * Aplica el recibo que bajó. Si falla la siembra (sin internet a mitad), no
 * guarda nada: la huella no cambia y la próxima bajada lo vuelve a traer.
 */
export async function aplicarRecibo(
  bloque: BloqueRecibo | null,
  sembrar: Sembrador
): Promise<ResultadoRecibo> {
  if (!bloque) return 'sin-cambio';
  if (bloque.marca === (await leerMarcaRecibo())) return 'sin-cambio';

  if (bloque.sembrable && reciboWebVacio(bloque.config)) {
    const propuesta = localAWeb(await obtenerNegocio());
    if (propuesta) {
      const r = await sembrar(propuesta);
      await guardarReciboWeb(r.marca, r.config);
      return r.sembrado ? 'sembrado' : 'aplicado';
    }
  }
  await guardarReciboWeb(bloque.marca, bloque.config);
  return 'aplicado';
}
