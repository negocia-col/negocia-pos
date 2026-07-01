import { useEffect, useMemo, useState } from 'react';
import { listarDeudores, type Deudor } from '../services/credits-repo';
import { formatoCOP, fechaHora } from '@/shared/lib/format';
import { DebtorDetail } from './debtor-detail';

export function CreditsView() {
  const [deudores, setDeudores] = useState<Deudor[]>([]);
  const [cargando, setCargando] = useState(true);
  const [activo, setActivo] = useState<Deudor | null>(null);

  async function recargar() {
    setCargando(true);
    setDeudores(await listarDeudores());
    setCargando(false);
  }
  useEffect(() => {
    recargar();
  }, []);

  const totalPorCobrar = useMemo(
    () => deudores.reduce((a, d) => a + d.saldoTotal, 0),
    [deudores]
  );

  return (
    <div className="mx-auto max-w-4xl p-6">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-semibold text-white">Fiados / Créditos</h2>
        <div className="rounded-xl bg-gray-900 px-4 py-2 text-right">
          <p className="text-xs text-gray-500">Por cobrar</p>
          <p className="text-lg font-bold text-amber-400">{formatoCOP(totalPorCobrar)}</p>
        </div>
      </div>

      {cargando ? (
        <p className="py-10 text-center text-sm text-gray-500">Cargando…</p>
      ) : deudores.length === 0 ? (
        <p className="rounded-xl bg-gray-900 px-5 py-8 text-center text-sm text-gray-500">
          Nadie debe nada. 🎉 Las ventas a crédito (fiado) aparecerán aquí.
        </p>
      ) : (
        <div className="overflow-hidden rounded-xl border border-gray-800">
          <table className="w-full text-sm">
            <thead className="bg-gray-900 text-left text-xs uppercase text-gray-500">
              <tr>
                <th className="px-4 py-3 font-medium">Cliente</th>
                <th className="px-4 py-3 font-medium">Teléfono</th>
                <th className="px-4 py-3 font-medium">Debe desde</th>
                <th className="px-4 py-3 text-center font-medium">Fiados</th>
                <th className="px-4 py-3 text-right font-medium">Debe</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {deudores.map((d) => (
                <tr
                  key={d.clienteId}
                  className="border-t border-gray-800 bg-gray-950 hover:bg-gray-900/60"
                >
                  <td className="px-4 py-3 font-medium text-white">{d.clienteNombre}</td>
                  <td className="px-4 py-3 text-gray-400">{d.telefono ?? '—'}</td>
                  <td className="px-4 py-3 text-gray-400">{fechaHora(d.desde)}</td>
                  <td className="px-4 py-3 text-center text-gray-400">{d.numCreditos}</td>
                  <td className="px-4 py-3 text-right font-semibold text-amber-400">
                    {formatoCOP(d.saldoTotal)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => setActivo(d)}
                      className="rounded-lg bg-green-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-500"
                    >
                      Abonar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {activo && (
        <DebtorDetail deudor={activo} onClose={() => setActivo(null)} onChanged={recargar} />
      )}
    </div>
  );
}
