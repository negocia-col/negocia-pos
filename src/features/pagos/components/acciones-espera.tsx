// PRP-032 (ajuste del dueño): las tres salidas de una venta que espera su
// transferencia. Cobrar de otra forma (efectivo, datáfono…), confirmar a mano
// (SOLO con el PIN de un dueño o administrador) y anular (devolución completa:
// el stock vuelve una sola vez).
import { useEffect, useState, type ReactNode } from 'react';
import { useAuthStore } from '@/features/auth/store/auth-store';
import type { FormaDeCobro } from '@/features/negocio/services/payment-methods-repo';
import { formatoCOP } from '@/shared/lib/format';
import { anularVentaEsperando, cobrarDeOtraForma, confirmarConPin, formasParaCambiar } from '../services/venta-esperando-repo';
import type { TarjetaEspera } from '../services/panel-espera-repo';

export type Accion = 'otra_forma' | 'pin' | 'anular';

interface Props {
  accion: Accion;
  tarjeta: TarjetaEspera;
  onCancelar: () => void;
  /** Se hizo: recargar el panel. */
  onListo: () => void;
}

function Modal(p: { titulo: string; children: ReactNode; error: string | null; onCancelar: () => void; boton: ReactNode }) {
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-6" onClick={p.onCancelar}>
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

function useCorrer(onListo: () => void) {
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

const BOTON = 'flex-1 rounded-xl py-3 font-semibold disabled:opacity-40';

function OtraForma({ tarjeta: t, onCancelar, onListo }: Omit<Props, 'accion'>) {
  const [formas, setFormas] = useState<FormaDeCobro[] | null>(null);
  const [elegida, setElegida] = useState<string | null>(null);
  const { error, ocupado, correr } = useCorrer(onListo);
  useEffect(() => {
    formasParaCambiar(t.id).then((f) => { setFormas(f); setElegida(f[0]?.id ?? null); }).catch(() => setFormas([]));
  }, [t.id]);
  const boton = (
    <button disabled={ocupado || !elegida} onClick={() => elegida && correr(() => cobrarDeOtraForma(t.id, elegida))}
      className={`${BOTON} bg-green-600 text-ink hover:bg-green-500`}>Cobrar {formatoCOP(t.monto)}</button>
  );
  return (
    <Modal titulo={`Cobrar ${t.numero} de otra forma`} error={error} onCancelar={onCancelar} boton={boton}>
      <p className="mt-1 text-sm text-gray-400">La venta deja de esperar la transferencia y queda pagada con esta forma.</p>
      {formas === null && <p className="mt-4 text-sm text-gray-500">Cargando…</p>}
      {formas?.length === 0 && <p className="mt-4 text-sm text-gray-500">No hay otra forma de cobro activa (sin contar fiado).</p>}
      <div className="mt-4 grid grid-cols-2 gap-2">
        {formas?.map((f) => (
          <button key={f.id} onClick={() => setElegida(f.id)}
            className={`rounded-xl px-3 py-3 text-sm ${elegida === f.id ? 'bg-green-600 font-semibold text-ink' : 'bg-gray-800 text-gray-200 hover:bg-gray-700'}`}>
            {f.nombre}
          </button>
        ))}
      </div>
    </Modal>
  );
}

function ConPin({ tarjeta: t, onCancelar, onListo }: Omit<Props, 'accion'>) {
  const [pin, setPin] = useState('');
  const { error, ocupado, correr } = useCorrer(onListo);
  const boton = (
    <button disabled={ocupado || pin.length < 4} onClick={() => correr(() => confirmarConPin(t.id, pin))}
      className={`${BOTON} bg-amber-500 text-ink hover:bg-amber-400`}>Confirmar pago</button>
  );
  return (
    <Modal titulo={`Confirmar ${t.numero} a mano`} error={error} onCancelar={onCancelar} boton={boton}>
      <p className="mt-1 text-sm text-gray-400">
        Solo un dueño o administrador. Úsalo si viste la transferencia de {formatoCOP(t.falta)} en el banco. Queda en la actividad.
      </p>
      <input autoFocus type="password" inputMode="numeric" maxLength={6} value={pin}
        onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
        onKeyDown={(e) => e.key === 'Enter' && pin.length >= 4 && correr(() => confirmarConPin(t.id, pin))}
        placeholder="PIN del administrador"
        className="mt-4 w-full rounded-xl bg-gray-800 px-4 py-3 text-center text-xl tracking-[0.5em] text-white outline-none focus:ring-1 focus:ring-amber-400" />
    </Modal>
  );
}

function Anular({ tarjeta: t, onCancelar, onListo }: Omit<Props, 'accion'>) {
  const vendedor = useAuthStore((s) => s.vendedorActivo);
  const [motivo, setMotivo] = useState('');
  const { error, ocupado, correr } = useCorrer(onListo);
  const boton = (
    <button disabled={ocupado} onClick={() => correr(() => anularVentaEsperando(t.id, vendedor?.id ?? null, motivo))}
      className={`${BOTON} bg-red-600 text-white hover:bg-red-500`}>Anular venta</button>
  );
  return (
    <Modal titulo={`Anular ${t.numero}`} error={error} onCancelar={onCancelar} boton={boton}>
      <p className="mt-1 text-sm text-gray-400">Se devuelve todo lo vendido: los productos vuelven al inventario.</p>
      {t.pagado > 0 && (
        <p className="mt-2 rounded-lg bg-amber-900/40 px-3 py-2 text-sm text-amber-200">
          Ya llegaron {formatoCOP(t.pagado)} por transferencia: devuélveselos al cliente.
        </p>
      )}
      <input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Motivo (opcional): no llegó el pago"
        className="mt-4 w-full rounded-xl bg-gray-800 px-4 py-3 text-sm text-white outline-none focus:ring-1 focus:ring-red-400" />
    </Modal>
  );
}

export function AccionEspera({ accion, ...resto }: Props) {
  if (accion === 'otra_forma') return <OtraForma {...resto} />;
  if (accion === 'pin') return <ConPin {...resto} />;
  return <Anular {...resto} />;
}
