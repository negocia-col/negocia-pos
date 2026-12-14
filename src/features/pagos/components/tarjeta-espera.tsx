// PRP-032 (ajuste del dueño): una venta en el panel "Esperando pago". Monto (y
// lo que falta si hay abonos), mesa o cliente, cuánto lleva (contador vivo) y
// el estado. A los 5 min amarilla; a los 10 min roja, con las tres salidas a la
// vista. Antes de eso, las salidas están en "Opciones" (el cliente puede decir
// "mejor en efectivo" al minuto 1). Confirmada: verde unos segundos y sale.
import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, MoreHorizontal } from 'lucide-react';
import { formatoCOP } from '@/shared/lib/format';
import {
  POR_QUE_SIN_OTRA_FORMA, etapaDe, puedeCobrarDeOtraForma, transcurrido, type Etapa,
} from '../lib/venta-esperando';
import type { TarjetaEspera as Tarjeta } from '../services/panel-espera-repo';
import type { Accion } from './acciones-espera';

const ESTILO: Record<Etapa, string> = {
  esperando: 'border-gray-700 bg-gray-900',
  demorada: 'border-amber-500 bg-amber-950/60',
  alerta: 'border-red-500 bg-red-950/70 ring-2 ring-red-500/70',
  confirmada: 'border-green-500 bg-green-950/70',
};

function Icono({ etapa }: { etapa: Etapa }) {
  if (etapa === 'confirmada') return <CheckCircle2 size={16} className="text-green-400" />;
  if (etapa === 'alerta') return <AlertTriangle size={16} className="animate-pulse text-red-400" />;
  return <Clock size={16} className={etapa === 'demorada' ? 'text-amber-400' : 'text-gray-400'} />;
}

function Salidas({ t, onAccion }: { t: Tarjeta; onAccion: (a: Accion) => void }) {
  const otraForma = puedeCobrarDeOtraForma(t.pagado);
  const boton = 'w-full rounded-lg px-3 py-2 text-left text-sm font-medium';
  return (
    <div className="mt-2 space-y-1.5">
      {otraForma && (
        <button onClick={() => onAccion('otra_forma')} className={`${boton} bg-green-600 text-ink hover:bg-green-500`}>
          Cobrar de otra forma
        </button>
      )}
      <button onClick={() => onAccion('pin')} className={`${boton} bg-amber-500 text-ink hover:bg-amber-400`}>
        Confirmar a mano (PIN admin)
      </button>
      <button onClick={() => onAccion('anular')} className={`${boton} bg-gray-800 text-red-300 hover:bg-gray-700`}>
        Anular venta
      </button>
      {!otraForma && <p className="text-xs text-gray-400">{POR_QUE_SIN_OTRA_FORMA}</p>}
    </div>
  );
}

export function TarjetaEspera({ t, ahora, onAccion }: { t: Tarjeta; ahora: number; onAccion: (a: Accion) => void }) {
  const [abierta, setAbierta] = useState(false);
  const etapa = etapaDe(t, ahora) ?? 'esperando';
  const esperando = etapa !== 'confirmada';
  const quien = [t.mesa, t.cliente].filter(Boolean).join(' · ');
  return (
    <div className={`rounded-xl border px-3 py-2.5 transition-colors ${ESTILO[etapa]}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-xs text-gray-400">
            <Icono etapa={etapa} /> {t.numero}{quien && ` · ${quien}`}
          </p>
          <p className="mt-0.5 text-xl font-bold text-white">{formatoCOP(t.monto)}</p>
          {esperando && t.pagado > 0 && (
            <p className="text-sm font-semibold text-amber-300">Falta {formatoCOP(t.falta)}</p>
          )}
        </div>
        {esperando && (
          <div className="flex shrink-0 flex-col items-end gap-1">
            <span className={`font-mono text-sm tabular-nums ${etapa === 'alerta' ? 'font-bold text-red-300' : 'text-gray-300'}`}>
              {transcurrido(ahora - t.fecha)}
            </span>
            {etapa !== 'alerta' && (
              <button onClick={() => setAbierta(!abierta)} title="Opciones"
                className="rounded-md p-1 text-gray-400 hover:bg-white/10 hover:text-white">
                <MoreHorizontal size={16} />
              </button>
            )}
          </div>
        )}
      </div>
      <p className={`mt-1 text-xs ${etapa === 'confirmada' ? 'text-green-300' : etapa === 'alerta' ? 'text-red-200' : 'text-gray-400'}`}>
        {etapa === 'alerta' ? `Lleva más de 10 min sin pago completo. ${t.texto}` : t.texto}
      </p>
      {esperando && (etapa === 'alerta' || abierta) && <Salidas t={t} onAccion={onAccion} />}
    </div>
  );
}
