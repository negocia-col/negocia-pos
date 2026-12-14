// PRP-032 · Fase 5b: botón "Pagos" del encabezado, con el número de pagos de hoy
// que esperan al cajero. Solo sale con la caja conectada a la nube. Si una
// venta lleva más de 10 min esperando su transferencia (0029), se pone rojo en
// cualquier pantalla.
import { Landmark } from 'lucide-react';
import { useSyncStore } from '@/features/sync/store/sync-store';
import { abrirBandeja, usePagosStore } from '../store/pagos-store';

export function BotonPagos() {
  const vinculada = useSyncStore((s) => s.vinculada);
  const sinVenta = usePagosStore((s) => s.sinVenta);
  const enAlerta = usePagosStore((s) => s.esperando.enAlerta);
  if (!vinculada) return null;
  const estilo = enAlerta > 0
    ? 'animate-pulse bg-red-600/30 text-red-200 ring-1 ring-red-500 hover:bg-red-600/40'
    : sinVenta > 0 ? 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30' : 'bg-gray-800 text-gray-300 hover:bg-gray-700';
  return (
    <button onClick={() => abrirBandeja()}
      title={enAlerta > 0 ? `${enAlerta} venta(s) llevan más de 10 min sin pago` : 'Pagos recibidos por transferencia'}
      className={`relative flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm ${estilo}`}>
      <Landmark size={15} /> Pagos
      {sinVenta > 0 && (
        <span className="ml-0.5 rounded-full bg-amber-500 px-1.5 text-xs font-bold text-ink">{sinVenta}</span>
      )}
      {enAlerta > 0 && <span className="ml-0.5 rounded-full bg-red-500 px-1.5 text-xs font-bold text-white">{enAlerta}</span>}
    </button>
  );
}
