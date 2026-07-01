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
  const [creditos, setCreditos] = useState<Credito[]>([]);
  const [abonos, setAbonos] = useState<Abono[]>([]);
  const [monto, setMonto] = useState('');
  const [saldo, setSaldo] = useState(deudor.saldoTotal);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function recargar() {
    const [cs, as] = await Promise.all([
      creditosDeCliente(deudor.clienteId),
      abonosDeCliente(deudor.clienteId),
    ]);
    setCreditos(cs);
    setAbonos(as);
    setSaldo(cs.filter((c) => c.estado === 'activo').reduce((a, c) => a + c.saldo, 0));
  }
  useEffect(() => {
    recargar();
  }, []);

  async function abonar(valor: number) {
    setError(null);
    if (!valor || valor <= 0) return setError('Escribe un monto válido');
    if (valor > saldo + 0.5) return setError('El abono supera la deuda');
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

        {!pagado && (
          <div className="mb-5">
            <label className="mb-1 block text-xs text-gray-400">Registrar abono</label>
            <div className="flex gap-2">
              <input
                value={monto}
                onChange={(e) => setMonto(e.target.value.replace(/[^\d]/g, ''))}
                inputMode="numeric"
                placeholder="Monto"
                className="flex-1 rounded-lg bg-gray-800 px-4 py-2.5 text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-green-500"
              />
              <button
                onClick={() => abonar(Number(monto))}
                disabled={guardando}
                className="rounded-lg bg-green-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-green-500 disabled:opacity-40"
              >
                Abonar
              </button>
              <button
                onClick={() => abonar(saldo)}
                disabled={guardando}
                className="rounded-lg bg-gray-800 px-3 py-2.5 text-sm text-gray-300 hover:bg-gray-700"
              >
                Pagar todo
              </button>
            </div>
            {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
          </div>
        )}

        <h4 className="mb-2 text-xs font-medium uppercase text-gray-500">Ventas fiadas</h4>
        <div className="mb-5 flex flex-col gap-2">
          {creditos.map((c) => (
            <div
              key={c.id}
              className="flex items-center justify-between rounded-lg bg-gray-800/40 px-3 py-2 text-sm"
            >
              <span className="text-gray-400">{fechaHora(c.fecha)}</span>
              <div className="flex items-center gap-3">
                <span className="text-gray-300">{formatoCOP(c.montoTotal)}</span>
                {c.estado === 'pagado' ? (
                  <span className="rounded-full bg-green-900/40 px-2 py-0.5 text-xs text-green-400">
                    pagado
                  </span>
                ) : (
                  <span className="font-semibold text-amber-400">
                    debe {formatoCOP(c.saldo)}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>

        {abonos.length > 0 && (
          <>
            <h4 className="mb-2 text-xs font-medium uppercase text-gray-500">Abonos</h4>
            <div className="flex flex-col gap-1.5">
              {abonos.map((a) => (
                <div key={a.id} className="flex items-center justify-between text-sm">
                  <span className="text-gray-400">
                    {fechaHora(a.fecha)}
                    {a.vendedorNombre ? ` · ${a.vendedorNombre}` : ''}
                  </span>
                  <span className="font-medium text-green-400">+ {formatoCOP(a.monto)}</span>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
