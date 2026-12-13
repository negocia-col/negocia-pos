// PRP-032 (ajuste del dueño): en la confirmación de la venta, si se cobró con
// una forma que se confirma por correo, "Esperando transferencia de $Y"; con un
// abono, "Transferencia: $500 de $1.000 (falta $500)"; completa, "Transferencia
// confirmada ($500 + $500)"; con plata de más, "Pagó $X de más". Se recarga con cada cambio del
// motor de pagos (cada ~10 s con internet o al cruzar).
import { useEffect, useState } from 'react';
import { CheckCircle2, Clock } from 'lucide-react';
import { formatoCOP } from '@/shared/lib/format';
import { usePagosStore } from '../store/pagos-store';
import { estadoEsperaVenta, type EstadoEspera } from '../services/espera-repo';
import { textoResumen } from '../lib/espera-pagos';

export function EsperaTransferencia({ ventaId }: { ventaId: string }) {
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
    <div className="mt-4 flex items-center gap-2 rounded-xl bg-amber-900/30 px-4 py-3 text-sm text-amber-300">
      <Clock size={18} className="shrink-0 animate-pulse" />
      <span>{texto}</span>
    </div>
  );
}
