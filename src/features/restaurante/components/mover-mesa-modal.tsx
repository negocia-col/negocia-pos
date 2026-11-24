// PRP-030 · Fase 3: pasar la cuenta a otra mesa libre ("se cambiaron de mesa").
import { useEffect, useState } from 'react';
import { planoMesas, type MesaEnPlano } from '../services/mesas-repo';

interface Props {
  desde: string;
  onElegir: (mesa: MesaEnPlano) => void;
  onCancelar: () => void;
}

export function MoverMesaModal({ desde, onElegir, onCancelar }: Props) {
  const [libres, setLibres] = useState<MesaEnPlano[] | null>(null);
  useEffect(() => {
    planoMesas().then((ms) => setLibres(ms.filter((m) => !m.pedidoId && m.id !== desde)));
  }, [desde]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6" onClick={onCancelar}>
      <div className="w-full max-w-md rounded-2xl bg-gray-900 p-6" onClick={(e) => e.stopPropagation()}>
        <h3 className="mb-4 text-lg font-semibold text-white">¿A qué mesa pasa la cuenta?</h3>
        {libres === null ? (
          <p className="text-sm text-gray-500">Cargando…</p>
        ) : libres.length === 0 ? (
          <p className="text-sm text-gray-500">No hay mesas libres.</p>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            {libres.map((m) => (
              <button key={m.id} onClick={() => onElegir(m)} className="rounded-xl bg-gray-800 px-3 py-4 text-sm font-semibold text-white hover:bg-gray-700">
                {m.nombre}
              </button>
            ))}
          </div>
        )}
        <button onClick={onCancelar} className="mt-4 w-full rounded-xl bg-gray-800 py-3 text-gray-200 hover:bg-gray-700">
          Cancelar
        </button>
      </div>
    </div>
  );
}
