import { useEffect, useState } from 'react';

/**
 * Segundos que faltan para poder reintentar el PIN tras un bloqueo por
 * demasiados intentos. Devuelve 0 si no hay bloqueo activo. Solo tickea
 * mientras haya una cuenta regresiva en curso.
 */
export function useSegundosBloqueo(bloqueoHasta: number | null): number {
  const [restante, setRestante] = useState(0);
  useEffect(() => {
    if (bloqueoHasta === null) {
      setRestante(0);
      return;
    }
    const tick = () => setRestante(Math.max(0, Math.ceil((bloqueoHasta - Date.now()) / 1000)));
    tick();
    const iv = setInterval(tick, 500);
    return () => clearInterval(iv);
  }, [bloqueoHasta]);
  return restante;
}
