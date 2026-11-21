import { useEffect, useState } from 'react';
import {
  creditosDeCliente,
  abonosDeCliente,
  registrarAbono,
  type Deudor,
  type Credito,
  type Abono,
} from '../services/credits-repo';
import { formatoCOP, fechaHora } from '@/shared/lib/format';
import { useAuthStore } from '@/features/auth/store/auth-store';
import { useSyncStore } from '@/features/sync/store/sync-store';
import { useAhora } from '@/features/sync/hooks/use-ahora';
import { avisoSaldoSinCruzar, etiquetaOrigen } from '../lib/origen-abono';

export function DebtorDetail({
  deudor,
  onClose,
  onChanged,
}: {
  deudor: Deudor;
  onClose: () => void;
  onChanged: () => void;
}) {
  const vendedor = useAuthStore((s) => s.vendedorActivo);
  const vinculada = useSyncStore((s) => s.vinculada);
  const ultimaExitosa = useSyncStore((s) => s.ultimaExitosa);
  const ahora = useAhora();
  const [creditos, setCreditos] = useState<Credito[]>([]);
  const [abonos, setAbonos] = useState<Abono[]>([]);
  const [monto, setMonto] = useState('');
  const [saldo, setSaldo] = useState(deudor.saldoTotal);
  const [aFavor, setAFavor] = useState(deudor.aFavor);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function recargar() {
    const [cs, as] = await Promise.all([
      creditosDeCliente(deudor.clienteId),
      abonosDeCliente(deudor.clienteId),
    ]);
    setCreditos(cs);
    setAbonos(as);
    // El saldo ya incluye los abonos que bajaron de la web (PRP-029 · Fase 7).
    setSaldo(cs.filter((c) => c.estado === 'activo').reduce((a, c) => a + c.saldo, 0));
    setAFavor(cs.reduce((a, c) => a + (c.aFavor > 0.5 ? c.aFavor : 0), 0));
  }
  useEffect(() => {
    recargar();
  }, []);

  async function abonar(valor: number) {
    setError(null);
    if (!valor || valor <= 0) return setError('Escribe un monto válido');
    // Tope: lo que la caja sabe que se debe (con los abonos de la web que ya bajaron).
    if (valor > saldo + 0.5) {
      return setError(`La deuda registrada es ${formatoCOP(saldo)}. No se puede abonar más que eso.`);
    }
    setGuardando(true);
    try {
      await registrarAbono(deudor.clienteId, valor, vendedor?.id ?? null);
      setMonto('');
      await recargar();
      onChanged();
    } catch (e) {
      setError(String(e));
    } finally {
      setGuardando(false);
    }
  }

  const pagado = saldo <= 0.001;
  const aviso = pagado ? null : avisoSaldoSinCruzar(vinculada, ultimaExitosa, ahora);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6"
      onClick={onClose}
    >
      <div
        className="max-h-[85vh] w-full max-w-lg overflow-auto rounded-2xl bg-gray-900 p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between">
          <div>
            <h3 className="text-lg font-semibold text-white">{deudor.clienteNombre}</h3>
            {deudor.telefono && <p className="text-sm text-gray-400">{deudor.telefono}</p>}
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-white">
            ✕
          </button>
        </div>

        <div className="mb-4 rounded-xl bg-gray-800/60 px-4 py-3 text-center">
          <p className="text-xs text-gray-400">Saldo pendiente</p>
          <p className={`text-2xl font-bold ${pagado ? 'text-green-400' : 'text-amber-400'}`}>
            {formatoCOP(saldo)}
          </p>
        </div>

        {aFavor > 0 && (
          <div className="mb-4 rounded-xl border border-sky-700 bg-sky-900/30 px-4 py-3 text-sm text-sky-300">
            <p className="font-semibold">Pagó de más: {formatoCOP(aFavor)}</p>
            <p className="mt-0.5 text-xs text-sky-300/80">
              Se registraron abonos en la caja y en la web que juntos superan la deuda. Ninguno se
              borró: el dueño decide si se le devuelve la diferencia o queda a favor del cliente.
            </p>
          </div>
        )}

        {!pagado && (
          <div className="mb-5">
            <label className="mb-1 block text-xs text-gray-400">Registrar abono</label>
            <div className="flex gap-2">
              <input
                value={monto}
                onChange={(e) => setMonto(e.target.value.replace(/[^\d]/g, ''))}
                inputMode="numeric"
                placeholder="Monto"
                className="flex-1 rounded-xl bg-gray-800 px-4 py-2.5 text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-green-500"
              />
              <button
                onClick={() => abonar(Number(monto))}
                disabled={guardando}
                className="rounded-xl bg-green-600 px-4 py-2.5 text-sm font-semibold text-ink hover:bg-green-500 disabled:opacity-40"
              >
                Abonar
              </button>
              <button
                onClick={() => abonar(saldo)}
                disabled={guardando}
                className="rounded-xl bg-gray-800 px-3 py-2.5 text-sm text-gray-300 hover:bg-gray-700"
              >
                Pagar todo
              </button>
            </div>
            {aviso && <p className="mt-2 text-xs text-amber-400">{aviso}</p>}
            {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
          </div>
        )}

        <h4 className="mb-2 text-xs font-medium uppercase text-gray-500">Ventas fiadas</h4>
        <div className="mb-5 flex flex-col gap-2">
          {creditos.map((c) => (
            <div key={c.id} className="rounded-xl bg-gray-800/40 px-3 py-2 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-gray-400">{fechaHora(c.fecha)}</span>
                <div className="flex items-center gap-3">
                  <span className="text-gray-300">{formatoCOP(c.montoTotal)}</span>
                  {c.anulado ? (
                    <span className="rounded-full bg-gray-700 px-2 py-0.5 text-xs text-gray-300">
                      anulado en la web
                    </span>
                  ) : c.estado === 'pagado' ? (
                    <span className="rounded-full bg-green-900/40 px-2 py-0.5 text-xs text-green-400">
                      pagado{c.aFavor > 0.5 ? ` · de más ${formatoCOP(c.aFavor)}` : ''}
                    </span>
                  ) : (
                    <span className="font-semibold text-amber-400">debe {formatoCOP(c.saldo)}</span>
                  )}
                </div>
              </div>
              {(c.origen || c.descripcion || c.abonadoPrevio > 0) && (
                <p className="mt-1 text-xs text-gray-500">
                  {[
                    etiquetaOrigen(c.origen, 'Fiado'),
                    c.descripcion,
                    c.abonadoPrevio > 0 ? `abonado antes ${formatoCOP(c.abonadoPrevio)}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}
            </div>
          ))}
        </div>

        {abonos.length > 0 && (
          <>
            <h4 className="mb-2 text-xs font-medium uppercase text-gray-500">Abonos</h4>
            <div className="flex flex-col gap-1.5">
              {abonos.map((a) => {
                const deFuera = etiquetaOrigen(a.origen, 'Abono');
                return (
                  <div key={a.id} className="flex items-center justify-between text-sm">
                    <span className="text-gray-400">
                      {fechaHora(a.fecha)}
                      {a.vendedorNombre ? ` · ${a.vendedorNombre}` : ''}
                      {deFuera && (
                        <span className="ml-2 rounded-full bg-sky-900/40 px-2 py-0.5 text-xs text-sky-300">
                          {deFuera}
                        </span>
                      )}
                    </span>
                    <span className="font-medium text-green-400">+ {formatoCOP(a.monto)}</span>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
