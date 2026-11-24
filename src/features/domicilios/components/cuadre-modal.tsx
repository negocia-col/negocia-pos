// PRP-033 · Fase 1: cuadre de un domiciliario. Base + efectivo cobrado − su
// pago (solo externos) = efectivo a entregar. El cajero escribe lo que contó y
// queda la diferencia. Las transferencias sin confirmar salen en rojo.
import { useState } from 'react';
import { formatoCOP } from '@/shared/lib/format';
import { useAuthStore } from '@/features/auth/store/auth-store';
import { cuadrarDomiciliario, type PorCuadrar } from '../services/cuadre-repo';

interface Props {
  grupo: PorCuadrar;
  onListo: () => void;
  onCancelar: () => void;
}

function Fila({ etiqueta, valor, fuerte, rojo }: { etiqueta: string; valor: string; fuerte?: boolean; rojo?: boolean }) {
  return (
    <div className={`flex justify-between ${fuerte ? 'pt-1 text-xl font-bold text-white' : 'text-gray-300'} ${rojo ? 'text-red-400' : ''}`}>
      <span>{etiqueta}</span>
      <span>{valor}</span>
    </div>
  );
}

function Transferencias({ grupo }: { grupo: PorCuadrar }) {
  const ts = grupo.domicilios.filter((d) => d.estado === 'liquidado' && d.formaPago === 'transferencia');
  if (ts.length === 0) return null;
  return (
    <div className="mt-3 space-y-1 text-sm">
      <p className="text-xs uppercase tracking-wide text-gray-500">Transferencias (no son plata en su mano)</p>
      {ts.map((d) => (
        <div key={d.id} className={`flex justify-between rounded-lg px-3 py-1.5 ${d.pagoConfirmado ? 'bg-gray-800 text-gray-300' : 'bg-red-900/30 text-red-300'}`}>
          <span>{d.nombre} · {d.pagoConfirmado ? 'confirmada' : 'SIN CONFIRMAR'}</span>
          <span>{formatoCOP(d.total)}</span>
        </div>
      ))}
    </div>
  );
}

export function CuadreModal({ grupo, onListo, onCancelar }: Props) {
  const cajero = useAuthStore((s) => s.vendedorActivo);
  const c = grupo.cuadre;
  const [contado, setContado] = useState(String(c.efectivoEsperado));
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const diferencia = Number(contado || '0') - c.efectivoEsperado;

  async function cuadrar() {
    setOcupado(true);
    setError(null);
    try {
      await cuadrarDomiciliario(grupo.domiciliarioId, Number(contado || '0'), cajero?.id ?? null);
      onListo();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setOcupado(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6" onClick={onCancelar}>
      <div className="max-h-[92vh] w-full max-w-md overflow-auto rounded-2xl bg-gray-900 p-6" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-lg font-semibold text-white">Cuadre · {grupo.domiciliarioNombre}</h3>
        <p className="mt-1 text-sm text-gray-400">{c.domicilios} domicilio(s){grupo.pendientes > 0 ? ` · ${grupo.pendientes} sin terminar (no entran)` : ''}</p>
        <div className="mt-4 space-y-1 rounded-xl bg-gray-800 px-4 py-3 text-sm">
          <Fila etiqueta="Base para el cambio" valor={formatoCOP(c.base)} />
          <Fila etiqueta="+ Efectivo cobrado" valor={formatoCOP(c.efectivoCobrado)} />
          {c.pagoDomiciliario > 0 && <Fila etiqueta="− Su pago por domicilios" valor={formatoCOP(c.pagoDomiciliario)} />}
          <Fila etiqueta="Efectivo a entregar" valor={formatoCOP(c.efectivoEsperado)} fuerte />
        </div>
        <Transferencias grupo={grupo} />
        <label className="mt-4 block text-xs text-gray-400">¿Cuánto entregó? (negativo si la caja le paga)</label>
        <input inputMode="numeric" value={contado} onChange={(e) => setContado(e.target.value.replace(/[^\d-]/g, ''))}
          className="mt-1 w-full rounded-xl bg-gray-800 px-3 py-2 text-right text-lg text-white outline-none focus:ring-2 focus:ring-green-500" />
        {diferencia !== 0 && <Fila etiqueta={diferencia > 0 ? 'Sobra' : 'Falta'} valor={formatoCOP(Math.abs(diferencia))} rojo={diferencia < 0} />}
        {error && <p className="mt-3 text-sm text-red-400">{error}</p>}
        <div className="mt-5 flex gap-2">
          <button onClick={onCancelar} className="flex-1 rounded-xl bg-gray-800 py-3 text-gray-200 hover:bg-gray-700">Cancelar</button>
          <button onClick={cuadrar} disabled={ocupado || c.domicilios === 0}
            className="flex-1 rounded-xl bg-green-600 py-3.5 font-semibold text-ink hover:bg-green-500 disabled:opacity-40">
            {ocupado ? 'Guardando…' : 'Cuadrado'}
          </button>
        </div>
      </div>
    </div>
  );
}
