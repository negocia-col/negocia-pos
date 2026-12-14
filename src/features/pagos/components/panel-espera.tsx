// PRP-032 (ajuste del dueño): el panel lateral "Esperando pago". Sale en Ventas
// (y Mesas) mientras haya ventas que esperan su transferencia; minimizar la
// confirmación de una venta la deja aquí y el cajero sigue vendiendo. Se puede
// achicar a una franja: si alguna pasó los 10 min, la franja se pone roja.
// Todo sale de SQLite: al reiniciar la caja las pendientes siguen aquí.
import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, WifiOff } from 'lucide-react';
import { etapaDe } from '../lib/venta-esperando';
import { listarPanel, type TarjetaEspera as Tarjeta } from '../services/panel-espera-repo';
import { motorPagos } from '../services/motor-pagos-caja';
import { usePagosStore } from '../store/pagos-store';
import { AccionEspera, type Accion } from './acciones-espera';
import { TarjetaEspera } from './tarjeta-espera';

/** Se relee seguido (es local y liviano) para que la verde salga a tiempo. */
const RELEER_MS = 3_000;

function useAhora(): number {
  const [ahora, setAhora] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setAhora(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return ahora;
}

function Franja({ cuantas, alerta, onAbrir }: { cuantas: number; alerta: boolean; onAbrir: () => void }) {
  return (
    <button onClick={onAbrir} title="Ventas esperando pago"
      className={`flex w-12 shrink-0 flex-col items-center gap-2 border-l py-4 ${
        alerta ? 'animate-pulse border-red-500 bg-red-900/70 text-red-100' : 'border-gray-800 bg-gray-900 text-amber-300'
      }`}>
      <ChevronLeft size={16} />
      <span className="rounded-full bg-black/30 px-2 py-0.5 text-sm font-bold">{cuantas}</span>
      <span className="text-xs [writing-mode:vertical-rl]">Esperando pago</span>
    </button>
  );
}

export function PanelEspera() {
  const version = usePagosStore((s) => s.version);
  const sinInternet = usePagosStore((s) => s.sinInternet);
  const ahora = useAhora();
  const [tarjetas, setTarjetas] = useState<Tarjeta[]>([]);
  const [chico, setChico] = useState(false);
  const [accion, setAccion] = useState<{ accion: Accion; tarjeta: Tarjeta } | null>(null);

  const cargar = useCallback(() => {
    listarPanel().then(setTarjetas).catch(() => undefined);
  }, []);
  useEffect(() => {
    cargar();
    const t = setInterval(cargar, RELEER_MS);
    return () => clearInterval(t);
  }, [cargar, version]);

  if (tarjetas.length === 0) return null;
  const esperando = tarjetas.filter((t) => t.estadoPago === 'esperando');
  const alerta = esperando.some((t) => etapaDe(t, ahora) === 'alerta');
  const modal = accion && (
    <AccionEspera accion={accion.accion} tarjeta={accion.tarjeta} onCancelar={() => setAccion(null)}
      onListo={() => { setAccion(null); cargar(); motorPagos.despertar(); }} />
  );
  if (chico) return <><Franja cuantas={esperando.length} alerta={alerta} onAbrir={() => setChico(false)} />{modal}</>;
  return (
    <aside className="flex w-72 shrink-0 flex-col border-l border-gray-800 bg-gray-950">
      <div className="flex items-center justify-between border-b border-gray-800 px-3 py-2.5">
        <h3 className={`text-sm font-semibold ${alerta ? 'text-red-300' : 'text-amber-300'}`}>
          Esperando pago ({esperando.length})
        </h3>
        <button onClick={() => setChico(true)} title="Achicar" className="rounded-md p-1 text-gray-400 hover:bg-gray-800 hover:text-white">
          <ChevronRight size={16} />
        </button>
      </div>
      {sinInternet && esperando.length > 0 && (
        <p className="flex gap-2 border-b border-gray-800 px-3 py-2 text-xs text-gray-400">
          <WifiOff size={14} className="mt-0.5 shrink-0" />
          Sin internet: las transferencias no pueden llegar; confirma con el PIN o cobra de otra forma.
        </p>
      )}
      <div className="flex-1 space-y-2 overflow-auto p-2">
        {tarjetas.map((t) => (
          <TarjetaEspera key={t.id} t={t} ahora={ahora} onAccion={(a) => setAccion({ accion: a, tarjeta: t })} />
        ))}
      </div>
      {modal}
    </aside>
  );
}
