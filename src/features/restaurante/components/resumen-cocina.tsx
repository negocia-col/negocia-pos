import { useEffect, useState } from 'react';
import { resumenCocinaHoy, type ResumenCocina } from '../services/salidas-cocina-repo';
import { formatoCOP } from '@/shared/lib/format';

/**
 * PRP-030 f6: "Costo de cocina hoy vs. ventas de hoy → te quedan". Se usa en
 * "Salida a cocina" y en Caja. `version` cambia para releer (tras registrar).
 */
export function ResumenCocinaHoy({ version = 0 }: { version?: number }) {
  const [r, setR] = useState<ResumenCocina | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    resumenCocinaHoy().then(setR, (e: unknown) => setError(String(e)));
  }, [version]);

  if (error) return <p className="text-sm text-red-400">{error}</p>;
  if (!r) return null;
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <Dato titulo="Ventas de hoy" valor={formatoCOP(r.ventas)} clase="text-white" />
      <Dato
        titulo="Costo de cocina hoy"
        valor={formatoCOP(r.costoCocina)}
        clase="text-amber-400"
        nota="Insumos que salieron a cocina"
      />
      <Dato
        titulo="Te quedan"
        valor={formatoCOP(r.quedan)}
        clase={r.quedan >= 0 ? 'text-green-400' : 'text-red-400'}
        nota="Ventas − costo de cocina (sin gastos)"
      />
    </div>
  );
}

function Dato({ titulo, valor, clase, nota }: { titulo: string; valor: string; clase: string; nota?: string }) {
  return (
    <div className="rounded-xl border border-gray-800 bg-gray-900 p-4">
      <p className="text-xs uppercase tracking-wide text-gray-500">{titulo}</p>
      <p className={`mt-1 text-2xl font-bold ${clase}`}>{valor}</p>
      {nota && <p className="mt-1 text-xs text-gray-500">{nota}</p>}
    </div>
  );
}
