import { useCartStore } from '@/features/ventas/store/cart-store';
import { cajaOcupada } from '../lib/politica-sync';
import { crearMotor } from './sync-motor';
import { hayInternet } from './ping';
import { sincronizar } from './sync-uploader';
import { contarPendientes } from './sync-collector';
import { obtenerVinculo } from './link-repo';

/** El motor de sincronización de ESTA caja, con sus piezas reales. */
export const motorSync = crearMotor({
  leerVinculo: obtenerVinculo,
  hayInternet: () => hayInternet(),
  sincronizar,
  contarPendientes,
  cajaOcupada: () => {
    const c = useCartStore.getState();
    return cajaOcupada({ cobrando: c.cobrando, items: c.carrito.length, ultimoCambio: c.ultimoCambio }, Date.now());
  },
  cobroEnCurso: () => useCartStore.getState().cobrando,
  enLinea: () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false),
  escucharRed: (alConectar, alDesconectar) => {
    if (typeof window === 'undefined') return () => undefined;
    window.addEventListener('online', alConectar);
    window.addEventListener('offline', alDesconectar);
    return () => {
      window.removeEventListener('online', alConectar);
      window.removeEventListener('offline', alDesconectar);
    };
  },
});
