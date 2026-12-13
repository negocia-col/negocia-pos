// PRP-032 · Fase 5b: los avisos flotantes de pagos recibidos (abajo a la
// derecha, encima de todo). Verde = quedó en su venta; ámbar fuerte = llegó por
// otro monto; gris = va a la bandeja; suave = una venta sigue esperando.
import { useEffect } from 'react';
import { AlertTriangle, BadgeDollarSign, CheckCircle2, Clock, X } from 'lucide-react';
import type { Tono } from '../lib/espera-pagos';
import { abrirBandeja, cerrarAviso, usePagosStore, type AvisoPago } from '../store/pagos-store';

/** Cuánto dura cada aviso en pantalla. Lo que pide al cajero dura más. */
const DURA: Record<Tono, number> = { ok: 12_000, normal: 30_000, atencion: 60_000, suave: 20_000 };

const ESTILO: Record<Tono, string> = {
  ok: 'border-green-500 bg-green-950 text-green-100',
  normal: 'border-gray-600 bg-gray-900 text-gray-100',
  atencion: 'border-amber-400 bg-amber-950 text-amber-100 ring-2 ring-amber-400/60',
  suave: 'border-gray-700 bg-gray-900/95 text-gray-300',
};

function Icono({ tono }: { tono: Tono }) {
  if (tono === 'ok') return <CheckCircle2 size={22} className="shrink-0 text-green-400" />;
  if (tono === 'atencion') return <AlertTriangle size={22} className="shrink-0 text-amber-400" />;
  if (tono === 'suave') return <Clock size={18} className="shrink-0 text-gray-500" />;
  return <BadgeDollarSign size={22} className="shrink-0 text-sky-400" />;
}

function Aviso({ a }: { a: AvisoPago }) {
  useEffect(() => {
    const t = setTimeout(() => cerrarAviso(a.clave), DURA[a.tono]);
    return () => clearTimeout(t);
  }, [a.clave, a.tono]);
  const grande = a.tono !== 'suave';
  return (
    <div className={`pointer-events-auto flex items-start gap-3 rounded-2xl border px-4 py-3 shadow-2xl ${ESTILO[a.tono]}`}>
      <Icono tono={a.tono} />
      <div className="min-w-0 flex-1">
        <p className={grande ? 'text-base font-semibold' : 'text-sm'}>{a.texto}</p>
        {a.porAsignar && (
          <button onClick={() => { abrirBandeja(a.pagoId); cerrarAviso(a.clave); }}
            className="mt-2 rounded-lg bg-white/10 px-3 py-1.5 text-sm font-medium hover:bg-white/20">
            {a.tono === 'atencion' ? 'Revisar en Pagos' : 'Asignar a una venta'}
          </button>
        )}
        {a.tono === 'suave' && (
          <button onClick={() => { abrirBandeja(); cerrarAviso(a.clave); }} className="mt-1 text-xs text-gray-400 underline hover:text-gray-200">
            Ver pagos
          </button>
        )}
      </div>
      <button onClick={() => cerrarAviso(a.clave)} className="text-gray-400 hover:text-white" title="Cerrar">
        <X size={16} />
      </button>
    </div>
  );
}

export function AvisosPagos() {
  const avisos = usePagosStore((s) => s.avisos);
  if (avisos.length === 0) return null;
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[24rem] max-w-[calc(100vw-2rem)] flex-col gap-2">
      {avisos.map((a) => <Aviso key={a.clave} a={a} />)}
    </div>
  );
}
