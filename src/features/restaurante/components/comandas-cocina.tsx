// PRP-030 · Fase 4: estado de la cola de comandas en la pantalla de Mesas y la
// vista "Comandas de hoy" (texto tal como sale en el papel, impresa o no, Reimprimir).
import { useCallback, useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { AlertTriangle, CheckCircle2, Printer, X } from 'lucide-react';
import { lineasComanda } from '../lib/comanda';
import { comandasDeHoy, estadoCola, reimprimir, type Comanda, type EstadoCola } from '../services/comandas-repo';

/** Respaldo por si el evento de Rust no llega. */
const REFRESCO_MS = 5_000;

/** Corre `cb` cuando el trabajador de impresión avisa que la cola cambió (y cada 5 s). */
function useCambiosCola(cb: () => void) {
  useEffect(() => {
    cb();
    const t = setInterval(cb, REFRESCO_MS);
    let soltar: (() => void) | null = null;
    let vivo = true;
    listen('comandas-cambio', cb)
      .then((u) => (vivo ? (soltar = u) : u()))
      .catch(() => {});
    return () => {
      vivo = false;
      clearInterval(t);
      soltar?.();
    };
  }, [cb]);
}

/** Indicador pequeño: "Cocina: todo impreso" o "N en espera" con el último error. */
export function IndicadorCola({ onAbrir }: { onAbrir: () => void }) {
  const [estado, setEstado] = useState<EstadoCola | null>(null);
  const cargar = useCallback(() => {
    estadoCola().then(setEstado, () => {});
  }, []);
  useCambiosCola(cargar);
  if (!estado) return null;
  const espera = estado.pendientes > 0;
  const texto = !espera
    ? 'Cocina: todo impreso'
    : `${estado.pendientes} comanda(s) en espera${estado.hayImpresora ? '' : ' · falta configurar la impresora'}`;
  return (
    <button
      onClick={onAbrir}
      title={estado.ultimoError ?? undefined}
      className={`flex max-w-md items-center gap-1.5 rounded-xl px-3 py-2 text-left text-xs ${
        espera ? 'bg-amber-900/30 text-amber-300 hover:bg-amber-900/50' : 'bg-gray-800 text-gray-400 hover:bg-gray-700'
      }`}
    >
      {espera ? <AlertTriangle size={14} className="shrink-0" /> : <CheckCircle2 size={14} className="shrink-0" />}
      <span>
        {texto}
        {espera && estado.ultimoError && <span className="block text-[11px] text-amber-400/80">{estado.ultimoError}</span>}
      </span>
    </button>
  );
}

export function ComandasDeHoy({ onCerrar }: { onCerrar: () => void }) {
  const [lista, setLista] = useState<Comanda[] | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const cargar = useCallback(() => {
    comandasDeHoy().then(setLista, () => {});
  }, []);
  useCambiosCola(cargar);

  async function otraVez(c: Comanda) {
    setAviso(null);
    try {
      const ok = await reimprimir(c.id);
      setAviso(ok ? `Reimpresión de ${c.mesa} en la cola.` : 'Ese papel ya está esperando en la cola: saldrá solo.');
    } catch (e) {
      setAviso(e instanceof Error ? e.message : String(e));
    }
    cargar();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6" onClick={onCerrar}>
      <div className="flex max-h-full w-full max-w-3xl flex-col rounded-2xl bg-gray-900 p-6" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-lg font-semibold text-white"><Printer size={18} /> Comandas de hoy</h3>
          <button onClick={onCerrar} className="rounded-lg p-1 text-gray-400 hover:bg-gray-800 hover:text-white"><X size={18} /></button>
        </div>
        {aviso && <p className="mb-3 rounded-xl bg-gray-800 px-4 py-2 text-sm text-gray-200">{aviso}</p>}
        <div className="grid gap-3 overflow-auto sm:grid-cols-2">
          {lista?.length === 0 && <p className="col-span-full py-8 text-center text-sm text-gray-500">Hoy no se ha enviado nada a cocina.</p>}
          {lista?.map((c) => <TarjetaComanda key={c.id} comanda={c} onReimprimir={() => otraVez(c)} />)}
        </div>
      </div>
    </div>
  );
}

function TarjetaComanda({ comanda: c, onReimprimir }: { comanda: Comanda; onReimprimir: () => void }) {
  const estado = c.impresa
    ? { texto: 'Impresa', clase: 'text-green-400' }
    : c.vencida
      ? { texto: 'No salió (venció en la cola)', clase: 'text-red-400' }
      : { texto: c.intentos > 0 ? `En espera · ${c.intentos} intento(s)` : 'En espera', clase: 'text-amber-300' };
  return (
    <div className="flex flex-col rounded-xl border border-gray-800 bg-[#fff] p-3 font-mono text-[#111]">
      {c.esCopia && <p className="text-xs font-bold">** REIMPRESIÓN **</p>}
      {lineasComanda(c.texto).map((r, i) =>
        r.estilo === 'raya' ? (
          <hr key={i} className="my-1 border-dashed border-[#999]" />
        ) : (
          <p key={i} className={r.estilo === 'grande' ? 'text-base font-bold' : r.estilo === 'resaltado' ? 'bg-[#111] px-1 text-sm font-bold text-[#fff]' : 'whitespace-pre-wrap text-xs'}>
            {r.texto}
          </p>
        )
      )}
      <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-gray-900 px-2 py-1.5 font-sans">
        <span className={`text-xs ${estado.clase}`} title={c.ultimoError ?? undefined}>{estado.texto}</span>
        {(c.impresa || c.vencida) && (
          <button onClick={onReimprimir} className="rounded-lg bg-gray-700 px-2 py-1 text-xs text-white hover:bg-gray-600">Reimprimir</button>
        )}
      </div>
      {!c.impresa && c.ultimoError && <p className="mt-1 font-sans text-[11px] text-red-600">{c.ultimoError}</p>}
    </div>
  );
}
