// PRP-033 · Fase 1: despachar (domiciliario y base), "no entregado" y anular
// con PIN de administrador.
import { useEffect, useState, type ReactNode } from 'react';
import { PinPad } from '@/features/auth/components/pin-pad';
import { formatoCOP } from '@/shared/lib/format';
import { MAX_MOTIVO } from '@/features/restaurante/lib/mesas';
import { anularDomicilio, despacharDomicilio, marcarNoEntregado, type Domicilio } from '../services/domicilios-repo';
import { listarDomiciliarios, type Domiciliario } from '../services/ajustes-domicilios-repo';

interface Props {
  domicilio: Domicilio;
  onListo: () => void;
  onCancelar: () => void;
}

const CAMPO = 'mt-1 w-full rounded-xl bg-gray-800 px-3 py-2 text-sm text-white outline-none focus:ring-2 focus:ring-green-500';

function Modal(p: { titulo: string; children: ReactNode; error: string | null; onCancelar: () => void; boton: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6" onClick={p.onCancelar}>
      <div className="w-full max-w-md rounded-2xl bg-gray-900 p-6" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-lg font-semibold text-white">{p.titulo}</h3>
        {p.children}
        {p.error && <p className="mt-3 text-sm text-red-400">{p.error}</p>}
        <div className="mt-5 flex gap-2">
          <button onClick={p.onCancelar} className="flex-1 rounded-xl bg-gray-800 py-3 text-gray-200 hover:bg-gray-700">Cancelar</button>
          {p.boton}
        </div>
      </div>
    </div>
  );
}

/** Corre la acción y muestra su error en palabras. */
function useAccion(onListo: () => void) {
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  async function correr(accion: () => Promise<unknown>) {
    setOcupado(true);
    setError(null);
    try {
      await accion();
      onListo();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setOcupado(false);
    }
  }
  return { error, ocupado, correr };
}

/** Sale a la calle: con quién y con cuánta base para el cambio (sale del cajón). */
export function DespacharModal({ domicilio: d, onListo, onCancelar }: Props) {
  const [lista, setLista] = useState<Domiciliario[]>([]);
  const [quien, setQuien] = useState(d.domiciliarioId ?? '');
  const [base, setBase] = useState(String(d.baseCambio));
  const { error, ocupado, correr } = useAccion(onListo);
  useEffect(() => {
    listarDomiciliarios().then(setLista, () => {});
  }, []);
  const boton = (
    <button onClick={() => correr(() => despacharDomicilio(d.id, quien, Number(base || '0')))} disabled={ocupado || !quien}
      className="flex-1 rounded-xl bg-green-600 py-3 font-semibold text-ink hover:bg-green-500 disabled:opacity-40">
      Despachar
    </button>
  );
  return (
    <Modal titulo={`Despachar · ${d.nombre}`} error={error} onCancelar={onCancelar} boton={boton}>
      <label className="mt-4 block text-xs text-gray-400">Domiciliario</label>
      <select value={quien} onChange={(e) => setQuien(e.target.value)} className={CAMPO}>
        <option value="">Escoge…</option>
        {lista.map((x) => <option key={x.id} value={x.id}>{x.nombre} ({x.tipo})</option>)}
      </select>
      {lista.length === 0 && <p className="mt-2 text-xs text-amber-300">No hay domiciliarios: márcalos en Negocio → Domicilios.</p>}
      {d.formaPago === 'efectivo' && (
        <>
          <label className="mt-3 block text-xs text-gray-400">Base para el cambio (sale del cajón){d.cambio ? ` · cambio ${formatoCOP(d.cambio)}` : ''}</label>
          <input inputMode="numeric" value={base} onChange={(e) => setBase(e.target.value.replace(/[^\d]/g, ''))} className={CAMPO} />
        </>
      )}
    </Modal>
  );
}

/** "No entregado" (sin PIN) o "Anular" (con PIN de administrador). */
export function AnularDomicilioModal({ domicilio: d, onListo, onCancelar, soloNoEntregado }: Props & { soloNoEntregado: boolean }) {
  const [motivo, setMotivo] = useState(d.motivo ?? '');
  const [pin, setPin] = useState('');
  const { error, ocupado, correr } = useAccion(onListo);
  const accion = soloNoEntregado ? () => marcarNoEntregado(d.id, motivo) : () => anularDomicilio(d.id, pin, motivo);
  const boton = (
    <button onClick={() => correr(accion)} disabled={ocupado || motivo.trim().length < 3 || (!soloNoEntregado && pin.length < 4)}
      className="flex-1 rounded-xl bg-red-600 py-3 font-semibold text-white hover:bg-red-500 disabled:opacity-40">
      {soloNoEntregado ? 'No entregado' : 'Anular domicilio'}
    </button>
  );
  return (
    <Modal titulo={`${soloNoEntregado ? 'No entregado' : 'Anular'} · ${d.nombre}`} error={error} onCancelar={onCancelar} boton={boton}>
      <label className="mt-4 block text-xs text-gray-400">¿Qué pasó?</label>
      <input value={motivo} maxLength={MAX_MOTIVO} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej: no estaba en la casa" className={CAMPO} />
      {!soloNoEntregado && (
        <>
          <p className="mb-3 mt-5 text-center text-sm text-gray-300">PIN del administrador</p>
          <PinPad pin={pin} onChange={setPin} error={!!error} />
        </>
      )}
    </Modal>
  );
}
