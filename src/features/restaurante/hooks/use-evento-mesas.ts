// PRP-030 · Fase 5: la pantalla de la caja se refresca al instante cuando un
// mesero escribe desde el celular (evento `mesas-cambio` del servidor en Rust).
import { useEffect } from 'react';
import { listen } from '@tauri-apps/api/event';

export const EVENTO_MESAS = 'mesas-cambio';

/** Corre `cb` cada vez que un mesero cambia algo (agregar, quitar, enviar). */
export function useEventoMesas(cb: () => void): void {
  useEffect(() => {
    let soltar: (() => void) | null = null;
    let vivo = true;
    listen(EVENTO_MESAS, () => cb())
      .then((u) => (vivo ? (soltar = u) : u()))
      .catch(() => {});
    return () => {
      vivo = false;
      soltar?.();
    };
  }, [cb]);
}
