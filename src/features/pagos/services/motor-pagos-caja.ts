import { obtenerCredencial } from '@/features/sync/services/link-repo';
import { alRegistrarVenta } from '@/shared/lib/eventos-venta';
import { crearMotorPagos } from './motor-pagos';
import { procesarLocal, vueltaDePagos } from './ciclo-pagos';
import { marcarRed } from '../store/pagos-store';

/** El motor de pagos recibidos de ESTA caja, con sus piezas reales (mismo token que la sincronización). */
export const motorPagos = crearMotorPagos({
  token: async () => (await obtenerCredencial())?.serviceToken ?? null,
  enLinea: () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false),
  vuelta: (token) => vueltaDePagos(token),
  local: () => procesarLocal(),
  escucharRed: (alConectar) => {
    if (typeof window === 'undefined') return () => undefined;
    window.addEventListener('online', alConectar);
    return () => window.removeEventListener('online', alConectar);
  },
  escucharVentas: (alVender) => alRegistrarVenta(() => alVender()),
  alCambiarRed: marcarRed,
});
