import { useEffect, useState } from 'react';
import { obtenerSerie } from '../services/link-repo';

/**
 * Serie de esta caja (C1, C2…) para imprimirla en recibos, historial,
 * cotizaciones y gastos. null si la caja no está vinculada o aún no la sabe:
 * entonces los números salen como siempre (No. 000123).
 */
export function useSerieCaja(): string | null {
  const [serie, setSerie] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    obtenerSerie()
      .then((s) => {
        if (vivo) setSerie(s);
      })
      .catch(() => {
        /* sin base lista: se imprime sin serie */
      });
    return () => {
      vivo = false;
    };
  }, []);
  return serie;
}
