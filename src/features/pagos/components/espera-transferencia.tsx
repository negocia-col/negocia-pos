// PRP-032 (ajuste del dueño): en la confirmación de la venta, si se cobró con
// una forma que se confirma por correo, "Esperando transferencia de $Y"; con un
// abono, "Transferencia: $500 de $1.000 (falta $500)"; completa, "Transferencia
// confirmada ($500 + $500)"; con plata de más, "Pagó $X de más". Se recarga con
// cada cambio del motor de pagos (cada ~10 s con internet o al cruzar).
// Mientras espera se puede MINIMIZAR: el modal se cierra y la venta sigue en el
// panel "Esperando pago" (0029), así el cajero empieza otra venta.
import { useEffect, useState } from 'react';
import { CheckCircle2, Clock, Minimize2 } from 'lucide-react';
import { formatoCOP } from '@/shared/lib/format';
import { usePagosStore } from '../store/pagos-store';
import { estadoEsperaVenta, type EstadoEspera } from '../services/espera-repo';
import { textoResumen } from '../lib/espera-pagos';

export function EsperaTransferencia({ ventaId, onMinimizar }: { ventaId: string; onMinimizar?: () => void }) {
  const version = usePagosStore((s) => s.version);
  const [estado, setEstado] = useState<EstadoEspera>({ tipo: 'no_espera' });

  useEffect(() => {
    let vivo = true;
    estadoEsperaVenta(ventaId).then((e) => vivo && setEstado(e)).catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [ventaId, version]);

  if (estado.tipo === 'no_espera') return null;
  if (estado.tipo === 'cerrada') {
    return <div className="mt-4 rounded-xl bg-gray-800 px-4 py-3 text-sm text-gray-300">{estado.texto}</div>;
  }
  const r = estado.resumen;
  const texto = textoResumen(r, formatoCOP);
  if (r.tipo === 'completa' || r.tipo === 'de_mas') {
    return (
      <div className={`mt-4 flex items-center gap-2 rounded-xl px-4 py-3 text-sm ${
        r.tipo === 'de_mas' ? 'bg-amber-900/30 text-amber-200' : 'bg-green-900/40 text-green-300'
      }`}>
        <CheckCircle2 size={18} className="shrink-0" />
        <span>{texto}{r.pagos.length === 1 && estado.remitente ? ` · ${estado.remitente}` : ''}</span>
      </div>
    );
  }
  return (
    <div className="mt-4 rounded-xl bg-amber-900/30 px-4 py-3 text-sm text-amber-300">
      <div className="flex items-center gap-2">
        <Clock size={18} className="shrink-0 animate-pulse" />
        <span>{texto}</span>
      </div>
      {estado.esperando && onMinimizar && (
        <button onClick={onMinimizar}
          className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg bg-amber-500/20 py-2 text-sm font-medium text-amber-100 hover:bg-amber-500/30">
          <Minimize2 size={15} /> Minimizar y seguir vendiendo
        </button>
      )}
    </div>
  );
}
