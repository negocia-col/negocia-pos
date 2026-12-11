import { useEffect, useState } from 'react';
import { bajarFotosProductos, listarFotosProductos } from '../services/fotos-productos';

/**
 * Fotos reducidas de los productos (id → data URL). Al abrir la pantalla muestra las que ya
 * están guardadas y, en segundo plano, baja las que faltan y se refresca sola hasta terminar.
 * Si algo falla, la pantalla sigue sin fotos.
 */
export function useFotosProductos(): Map<string, string> {
  const [fotos, setFotos] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        setFotos(await listarFotosProductos());
        for (let vuelta = 0; vuelta < 10 && vivo; vuelta++) {
          if ((await bajarFotosProductos()) === 0) break;
          if (vivo) setFotos(await listarFotosProductos());
        }
      } catch {
        // sin fotos
      }
    })();
    return () => {
      vivo = false;
    };
  }, []);
  return fotos;
}
