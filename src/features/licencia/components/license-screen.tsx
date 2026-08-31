import { useState } from 'react';
import { Logo } from '@/shared/components/logo';
import { activarLicencia } from '../services/license-repo';

/**
 * Pantalla bloqueante cuando la prueba terminó y el programa no está activado.
 * Los datos del negocio NO se pierden: al activar, todo sigue donde iba.
 */
export function LicenseScreen({ onActivada }: { onActivada: () => void }) {
  const [codigo, setCodigo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [activando, setActivando] = useState(false);

  const activar = async () => {
    setActivando(true);
    setError(null);
    const r = await activarLicencia(codigo);
    setActivando(false);
    if (r.error) setError(r.error);
    else onActivada();
  };

  return (
    <div className="flex h-screen items-center justify-center bg-gray-950 p-6">
      <div className="w-full max-w-md rounded-2xl bg-gray-900 p-8 text-center">
        <div className="mb-4 flex justify-center">
          <Logo size={48} color="currentColor" dotColor="#84A66B" className="text-gray-200" />
        </div>
        <h1 className="text-xl font-extrabold tracking-tight text-white">
          Negoc<span className="text-green-400">IA</span>{' '}
          <span className="font-semibold text-gray-400">POS</span>
        </h1>
        <p className="mt-3 text-sm text-gray-300">
          El periodo de prueba terminó. Activa el programa para seguir usándolo.
        </p>
        <p className="mt-1 text-xs text-gray-500">
          Tus ventas, inventario y fiados están guardados — no se pierde nada al activar.
        </p>

        <input
          value={codigo}
          onChange={(e) => setCodigo(e.target.value)}
          placeholder="Pega aquí tu código de activación"
          className="mt-5 w-full rounded-xl bg-gray-800 px-3 py-3 text-center text-sm text-gray-200 outline-none focus:ring-1 focus:ring-green-500"
          onKeyDown={(e) => e.key === 'Enter' && codigo.trim() && activar()}
        />
        {error && <p className="mt-2 text-sm text-red-400">{error}</p>}

        <button
          onClick={activar}
          disabled={!codigo.trim() || activando}
          className="mt-4 w-full rounded-xl bg-green-600 py-3 font-semibold text-ink hover:bg-green-500 disabled:opacity-40"
        >
          {activando ? 'Activando…' : 'Activar programa'}
        </button>

        <p className="mt-4 text-xs text-gray-500">
          ¿No tienes código? Contacta a quien te instaló NegocIA POS.
        </p>
      </div>
    </div>
  );
}
