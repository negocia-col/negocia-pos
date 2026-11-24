// PRP-030 · Fase 3: anular un plato ya enviado a cocina. Pide el PIN de un
// administrador y el motivo; queda en Actividad (quién, qué, cuándo, por qué).
import { useState } from 'react';
import { PinPad } from '@/features/auth/components/pin-pad';
import { formatoCOP } from '@/shared/lib/format';
import { anularPlato } from '../services/pedidos-repo';
import { MAX_MOTIVO, type ItemCuenta } from '../lib/mesas';

interface Props {
  item: ItemCuenta;
  onListo: () => void;
  onCancelar: () => void;
}

const RAPIDOS = ['El cliente lo cambió', 'Se pidió por error', 'Demorado, el cliente se fue'];

export function AnularPlatoModal({ item, onListo, onCancelar }: Props) {
  const [motivo, setMotivo] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [anulando, setAnulando] = useState(false);

  async function confirmar() {
    setAnulando(true);
    setError(null);
    try {
      await anularPlato(item.id, pin, motivo);
      onListo();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPin('');
    } finally {
      setAnulando(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6" onClick={onCancelar}>
      <div className="w-full max-w-md rounded-2xl bg-gray-900 p-6" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-lg font-semibold text-white">Anular plato enviado</h3>
        <p className="mt-1 text-sm text-gray-400">
          {item.cantidad} × {item.nombre} · {formatoCOP(item.cantidad * item.precioUnit)}
        </p>

        <label className="mt-4 block text-xs text-gray-400">¿Por qué se anula?</label>
        <input
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          maxLength={MAX_MOTIVO}
          placeholder="Ej: el cliente lo cambió"
          className="mt-1 w-full rounded-xl bg-gray-800 px-3 py-2 text-sm text-white outline-none focus:ring-2 focus:ring-green-500"
        />
        <div className="mt-2 flex flex-wrap gap-1.5">
          {RAPIDOS.map((r) => (
            <button key={r} onClick={() => setMotivo(r)} className="rounded-full bg-gray-800 px-3 py-1 text-xs text-gray-300 hover:bg-gray-700">
              {r}
            </button>
          ))}
        </div>

        <p className="mb-3 mt-5 text-center text-sm text-gray-300">PIN del administrador</p>
        <PinPad pin={pin} onChange={setPin} error={!!error} />
        {error && <p className="mt-3 text-center text-sm text-red-400">{error}</p>}

        <div className="mt-5 flex gap-2">
          <button onClick={onCancelar} className="flex-1 rounded-xl bg-gray-800 py-3 text-gray-200 hover:bg-gray-700">
            Cancelar
          </button>
          <button
            onClick={confirmar}
            disabled={anulando || pin.length < 4 || motivo.trim().length < 3}
            className="flex-1 rounded-xl bg-red-600 py-3 font-semibold text-white hover:bg-red-500 disabled:opacity-40"
          >
            {anulando ? 'Revisando…' : 'Anular plato'}
          </button>
        </div>
      </div>
    </div>
  );
}
