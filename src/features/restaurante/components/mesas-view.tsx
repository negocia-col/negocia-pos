// PRP-030 · Fase 3: pestaña "Mesas" (la primera del cajero en modo restaurante).
// Plano en cuadrícula: libre / ocupada, total acumulado y minutos abierta.
import { useCallback, useEffect, useState } from 'react';
import { Clock, Settings, Smartphone } from 'lucide-react';
import { useAuthStore } from '@/features/auth/store/auth-store';
import { obtenerPropinaSugerida } from '@/features/negocio/services/business-repo';
import { formatoCOP } from '@/shared/lib/format';
import { minutosAbierta, textoMinutos } from '../lib/mesas';
import { planoMesas, type MesaEnPlano } from '../services/mesas-repo';
import { AdministrarMesas } from './administrar-mesas';
import { CuentaMesa } from './cuenta-mesa';
import { ComandasDeHoy, IndicadorCola } from './comandas-cocina';
import { ConectarCelularModal } from './conectar-celular-modal';
import { useEventoMesas } from '../hooks/use-evento-mesas';

/** Cada cuánto se refrescan totales y minutos del plano. */
const REFRESCO_MS = 30_000;

export function MesasView() {
  const esAdmin = useAuthStore((s) => s.vendedorActivo?.rol === 'admin');
  const [mesas, setMesas] = useState<MesaEnPlano[] | null>(null);
  const [abierta, setAbierta] = useState<{ id: string; nombre: string } | null>(null);
  const [administrar, setAdministrar] = useState(false);
  const [verComandas, setVerComandas] = useState(false);
  const [conectar, setConectar] = useState(false);
  const [propinaPct, setPropinaPct] = useState(10);
  const [ahora, setAhora] = useState(() => new Date());

  const recargar = useCallback(async () => {
    setMesas(await planoMesas());
    setAhora(new Date());
  }, []);
  useEffect(() => {
    obtenerPropinaSugerida().then(setPropinaPct);
    if (abierta) return;
    recargar();
    const t = setInterval(recargar, REFRESCO_MS);
    return () => clearInterval(t);
  }, [abierta, recargar]);
  // PRP-030 f5: un mesero escribió desde el celular → el plano se refresca ya.
  useEventoMesas(recargar);

  if (abierta) return <CuentaMesa mesa={abierta} propinaPct={propinaPct} onVolver={() => setAbierta(null)} />;
  if (!mesas) return <p className="py-10 text-center text-sm text-gray-500">Cargando…</p>;

  const ocupadas = mesas.filter((m) => m.pedidoId);
  return (
    <div className="p-6">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-white">Mesas</h2>
          <p className="text-sm text-gray-500">
            {ocupadas.length} ocupada(s) · {mesas.length - ocupadas.length} libre(s) · abierto{' '}
            {formatoCOP(ocupadas.reduce((a, m) => a + m.total, 0))}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <IndicadorCola onAbrir={() => setVerComandas(true)} />
          <button onClick={() => setConectar(true)} className="flex items-center gap-1.5 rounded-xl bg-gray-800 px-3 py-2 text-sm text-gray-300 hover:bg-gray-700">
            <Smartphone size={15} /> Meseros: conectar celular
          </button>
          {esAdmin && (
            <button onClick={() => setAdministrar((v) => !v)} className="flex items-center gap-1.5 rounded-xl bg-gray-800 px-3 py-2 text-sm text-gray-300 hover:bg-gray-700">
              <Settings size={15} /> {administrar ? 'Listo' : 'Administrar mesas'}
            </button>
          )}
        </div>
      </div>
      {verComandas && <ComandasDeHoy onCerrar={() => setVerComandas(false)} />}
      {conectar && <ConectarCelularModal esAdmin={esAdmin} onCerrar={() => setConectar(false)} />}

      {esAdmin && (administrar || mesas.length === 0) && <AdministrarMesas onCambio={recargar} />}
      {mesas.length === 0 && !esAdmin && (
        <p className="rounded-xl bg-gray-900 px-5 py-8 text-center text-sm text-gray-500">
          Aún no hay mesas. Pídele al administrador que las cree.
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
        {mesas.map((m) => (
          <TarjetaMesa key={m.id} mesa={m} ahora={ahora} onClick={() => setAbierta({ id: m.id, nombre: m.nombre })} />
        ))}
      </div>
    </div>
  );
}

function TarjetaMesa({ mesa, ahora, onClick }: { mesa: MesaEnPlano; ahora: Date; onClick: () => void }) {
  const ocupada = !!mesa.pedidoId;
  return (
    <button
      onClick={onClick}
      className={`flex min-h-[110px] flex-col justify-between rounded-2xl border-2 p-4 text-left transition-colors ${
        ocupada ? 'border-amber-500 bg-amber-500/10 hover:bg-amber-500/20' : 'border-gray-800 bg-gray-900 hover:border-gray-600'
      }`}
    >
      <span className="text-lg font-bold text-white">{mesa.nombre}</span>
      {ocupada ? (
        <span>
          <span className="block text-xl font-semibold text-amber-300">{formatoCOP(mesa.total)}</span>
          <span className="flex items-center gap-1 text-xs text-gray-400">
            <Clock size={12} /> {mesa.abiertoAt ? textoMinutos(minutosAbierta(mesa.abiertoAt, ahora)) : ''}
          </span>
        </span>
      ) : (
        <span className="text-sm text-gray-500">Libre</span>
      )}
    </button>
  );
}
