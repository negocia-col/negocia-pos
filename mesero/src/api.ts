// PRP-030 · Fase 5: hablar con la caja. La sesión va en una cookie HttpOnly
// que pone la caja (la página nunca ve el token).
import { mensajeDeError, type Cuenta, type MesaPlano } from './lib/cuenta';
import type { PlatoCarta } from './lib/carta';

/** Con mala señal se corta a los 10 s y se ofrece reintentar. */
const ESPERA_MS = 10_000;

export class ErrorCaja extends Error {
  constructor(mensaje: string, readonly estado: number) {
    super(mensaje);
  }
}

/** Avisa a la app que la sesión se perdió (la caja se reinició o venció). */
let alPerderSesion: () => void = () => {};
export const cuandoSePierdaLaSesion = (f: () => void) => {
  alPerderSesion = f;
};

async function pedir<T>(metodo: string, ruta: string, cuerpo?: unknown): Promise<T> {
  const ctrl = new AbortController();
  const reloj = setTimeout(() => ctrl.abort(), ESPERA_MS);
  let r: Response;
  try {
    r = await fetch(ruta, {
      method: metodo,
      headers: cuerpo === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
      credentials: 'same-origin',
      cache: 'no-store',
      signal: ctrl.signal,
    });
  } catch {
    throw new ErrorCaja(mensajeDeError(0, null), 0);
  } finally {
    clearTimeout(reloj);
  }
  if (r.status === 204) return undefined as T;
  const datos: unknown = await r.json().catch(() => null);
  if (r.status === 401 && ruta !== '/api/entrar') alPerderSesion();
  if (!r.ok) throw new ErrorCaja(mensajeDeError(r.status, datos), r.status);
  return datos as T;
}

export const api = {
  sesion: () => pedir<{ nombre: string }>('GET', '/api/sesion'),
  entrar: (pin: string) => pedir<{ nombre: string }>('POST', '/api/entrar', { pin }),
  salir: () => pedir<void>('POST', '/api/salir'),
  mesas: () => pedir<MesaPlano[]>('GET', '/api/mesas'),
  carta: () => pedir<PlatoCarta[]>('GET', '/api/carta'),
  cuenta: (mesa: string) => pedir<Cuenta>('GET', `/api/mesas/${encodeURIComponent(mesa)}/cuenta`),
  agregar: (mesa: string, p: { id: string; productId: string; cantidad: number; opciones: string[]; nota: string | null }) =>
    pedir<Cuenta>('POST', `/api/mesas/${encodeURIComponent(mesa)}/platos`, p),
  enviar: (mesa: string) => pedir<{ enviados: number }>('POST', `/api/mesas/${encodeURIComponent(mesa)}/enviar`),
  cantidad: (item: string, cantidad: number) =>
    pedir<void>('POST', `/api/platos/${encodeURIComponent(item)}/cantidad`, { cantidad }),
  nota: (item: string, nota: string | null) => pedir<void>('POST', `/api/platos/${encodeURIComponent(item)}/nota`, { nota }),
  quitar: (item: string) => pedir<void>('DELETE', `/api/platos/${encodeURIComponent(item)}`),
};

export const textoError = (e: unknown): string => (e instanceof Error ? e.message : String(e));
