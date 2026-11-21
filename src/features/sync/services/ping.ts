import { fetch } from '@tauri-apps/plugin-http';
import { WEB_BASE_URL } from './link-repo';

/** Si la web no contesta en este tiempo, se da por "sin internet" (internet lento o caído). */
const TIEMPO_MAXIMO = 8000;

/**
 * ¿La web de NegocIA responde? `navigator.onLine` solo dice si hay red local
 * (un router sin internet cuenta como "en línea"); esto pregunta de verdad, a
 * `/api/ping`: no lleva token ni datos y la web no consulta la base.
 * Cualquier respuesta HTTP cuenta (si la web está fallando, la sincronización
 * lo dirá con su propio mensaje). Nunca lanza.
 */
export async function hayInternet(tiempoMaximo: number = TIEMPO_MAXIMO): Promise<boolean> {
  const control = new AbortController();
  const corte = setTimeout(() => control.abort(), tiempoMaximo);
  try {
    const resp = await fetch(`${WEB_BASE_URL}/api/ping`, {
      method: 'GET',
      signal: control.signal,
      connectTimeout: tiempoMaximo,
    });
    await resp.arrayBuffer().catch(() => undefined);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(corte);
  }
}
