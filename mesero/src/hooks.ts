import { useEffect, useRef } from 'preact/hooks';

/** Corre `cb` ya y cada `ms` mientras la página está a la vista (ahorra batería y datos). */
export function useCadaRato(cb: () => void, ms: number): void {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => {
    const correr = () => {
      if (document.visibilityState === 'visible') ref.current();
    };
    correr();
    const t = setInterval(correr, ms);
    document.addEventListener('visibilitychange', correr);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', correr);
    };
  }, [ms]);
}
