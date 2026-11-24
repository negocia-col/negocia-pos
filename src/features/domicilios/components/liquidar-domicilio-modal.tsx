// PRP-033 · Fase 1: liquidar a mano el domicilio que volvió → venta normal
// (mismo recibo y número). Una transferencia sin pago del confirmador queda
// "sin confirmar" y sale en rojo en el cuadre.
import { useEffect, useState } from 'react';
import { formatoCOP } from '@/shared/lib/format';
import { useAuthStore } from '@/features/auth/store/auth-store';
import { listarFormasDeCobro, type FormaDeCobro } from '@/features/negocio/services/payment-methods-repo';
import { useCartStore } from '@/features/ventas/store/cart-store';
import type { VentaRegistrada } from '@/features/ventas/services/sales-repo';
import { liquidarDomicilio } from '../services/liquidar-domicilio';
import type { Domicilio } from '../services/domicilios-repo';

interface Props {
  domicilio: Domicilio;
  onLiquidado: (venta: VentaRegistrada, forma: FormaDeCobro) => void;
  onCancelar: () => void;
}

export function LiquidarDomicilioModal({ domicilio: d, onLiquidado, onCancelar }: Props) {
  const vendedor = useAuthStore((s) => s.vendedorActivo);
  const [formas, setFormas] = useState<FormaDeCobro[]>([]);
  const [formaId, setFormaId] = useState<string | null>(d.metodoPagoId);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => {
    listarFormasDeCobro(true).then((fs) => setFormas(fs.filter((f) => f.tipo === d.formaPago)), () => {});
  }, [d.formaPago]);
  const forma = formas.find((f) => f.id === formaId) ?? formas.find((f) => f.predeterminado) ?? formas[0] ?? null;

  async function liquidar() {
    if (!forma) return;
    setOcupado(true);
    setError(null);
    useCartStore.getState().setCobrando(true); // la sincronización espera mientras se cobra
    try {
      onLiquidado(await liquidarDomicilio({ domicilioId: d.id, vendedorId: vendedor?.id ?? null, forma }), forma);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setOcupado(false);
      useCartStore.getState().setCobrando(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6" onClick={onCancelar}>
      <div className="w-full max-w-md rounded-2xl bg-gray-900 p-6" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-lg font-semibold text-white">Liquidar · {d.nombre} · llevó {d.domiciliarioNombre ?? '—'}</h3>
        <div className="mt-4 grid grid-cols-2 gap-2">
          {formas.map((f) => (
            <button key={f.id} onClick={() => setFormaId(f.id)}
              className={`rounded-xl px-2 py-2.5 text-xs font-medium ${forma?.id === f.id ? 'bg-green-600 text-ink' : 'bg-gray-800 text-gray-400 hover:text-white'}`}>
              {f.nombre}
            </button>
          ))}
        </div>
        <ResumenCobro d={d} />
        {error && <p className="mt-3 text-sm text-red-400">{error}</p>}
        <div className="mt-5 flex gap-2">
          <button onClick={onCancelar} className="flex-1 rounded-xl bg-gray-800 py-3 text-gray-200 hover:bg-gray-700">Cancelar</button>
          <button onClick={liquidar} disabled={ocupado || !forma} className="flex-1 rounded-xl bg-green-600 py-3.5 font-semibold text-ink hover:bg-green-500 disabled:opacity-40">
            {ocupado ? 'Liquidando…' : 'Liquidar'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Aviso de transferencia sin confirmar y lo cobrado (platos + domicilio). */
function ResumenCobro({ d }: { d: Domicilio }) {
  return (
    <>
      {d.formaPago === 'transferencia' && !d.pagoConfirmado && (
        <p className="mt-3 rounded-xl border border-red-700/50 bg-red-900/20 px-3 py-2 text-sm text-red-300">
          Transferencia SIN CONFIRMAR: nadie vio el pago en el banco. Queda en rojo en el cuadre.
        </p>
      )}
      <div className="mt-4 space-y-1 rounded-xl bg-gray-800 px-4 py-3 text-sm text-gray-300">
        <div className="flex justify-between"><span>Platos</span><span>{formatoCOP(d.subtotal)}</span></div>
        <div className="flex justify-between"><span>Domicilio</span><span>{formatoCOP(d.valorDomicilio)}</span></div>
        <div className="flex justify-between pt-1 text-xl font-bold text-white"><span>Cobrado</span><span>{formatoCOP(d.total)}</span></div>
      </div>
    </>
  );
}
