import { useEffect } from 'react';
import { useAuthStore } from '../store/auth-store';

/** Cualquier uso del equipo cuenta como actividad. */
const EVENTOS_ACTIVIDAD = ['mousedown', 'keydown', 'touchstart', 'wheel'] as const;

/**
 * Bloquea la pantalla tras `minutos` sin actividad del cajero.
 * Cada clic, tecla, toque o giro de rueda reinicia el conteo.
 */
export function useAutoBloqueo(minutos = 10) {
  useEffect(() => {
    let temporizador: number | null = null;

    const reiniciar = () => {
      if (temporizador !== null) window.clearTimeout(temporizador);
      temporizador = window.setTimeout(() => {
        temporizador = null;
        useAuthStore.getState().bloquear();
      }, minutos * 60_000);
    };

    EVENTOS_ACTIVIDAD.forEach((evento) =>
      window.addEventListener(evento, reiniciar, { passive: true })
    );
    reiniciar();

    return () => {
      EVENTOS_ACTIVIDAD.forEach((evento) => window.removeEventListener(evento, reiniciar));
      if (temporizador !== null) window.clearTimeout(temporizador);
    };
  }, [minutos]);
}
