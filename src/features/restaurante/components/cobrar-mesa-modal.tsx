// PRP-030 · Fase 3: cobrar la mesa. Mismas formas de cobro, clientes y fiado
// que Ventas; la propina voluntaria va aparte (precalculada, editable, "Sin propina").
import { useEffect, useMemo, useState } from 'react';
import { formatoCOP } from '@/shared/lib/format';
import { useAuthStore } from '@/features/auth/store/auth-store';
import { listarClientes, type Cliente } from '@/features/clientes/services/customers-repo';
import { listarFormasDeCobro, type FormaDeCobro } from '@/features/negocio/services/payment-methods-repo';
import { useCartStore } from '@/features/ventas/store/cart-store';
import type { VentaRegistrada } from '@/features/ventas/services/sales-repo';
import { propinaSugerida, subtotalItems } from '../lib/mesas';
import { cobrarMesa, itemsACobrar } from '../services/cobrar-mesa';
import type { CuentaMesa } from '../services/pedidos-repo';

interface Props {
  cuenta: CuentaMesa;
  propinaPct: number;
  onCobrada: (venta: VentaRegistrada, forma: FormaDeCobro, cliente: string | null) => void;
  onCancelar: () => void;
}

export function CobrarMesaModal({ cuenta, propinaPct, onCobrada, onCancelar }: Props) {
  const vendedor = useAuthStore((s) => s.vendedorActivo);
  const [formas, setFormas] = useState<FormaDeCobro[]>([]);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [formaId, setFormaId] = useState<string | null>(null);
  const [clienteId, setClienteId] = useState('');
  const hayBorradores = cuenta.items.some((it) => it.estado === 'borrador');
  const [incluir, setIncluir] = useState<boolean | null>(hayBorradores ? null : false);
  const [propina, setPropina] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [cobrando, setCobrando] = useState(false);

  useEffect(() => {
    listarFormasDeCobro(true).then(setFormas, (e: unknown) => setError(String(e)));
    listarClientes().then(setClientes, (e: unknown) => setError(String(e)));
  }, []);

  const forma = formas.find((f) => f.id === formaId) ?? formas.find((f) => f.predeterminado) ?? formas[0] ?? null;
  const esFiado = forma?.tipo === 'fiado';
  const subtotal = useMemo(() => subtotalItems(itemsACobrar(cuenta.items, incluir ?? false)), [cuenta.items, incluir]);
  const sugerida = esFiado ? 0 : propinaSugerida(subtotal, propinaPct);
  // La sugerida se recalcula si cambia lo que se cobra o la forma (fiado = sin propina).
  useEffect(() => setPropina(String(sugerida)), [sugerida]);
  const propinaNum = Number(propina || '0');

  async function cobrar() {
    if (!forma || incluir === null) return;
    setCobrando(true);
    setError(null);
    useCartStore.getState().setCobrando(true); // la sincronización espera mientras se cobra
    try {
      const venta = await cobrarMesa({
        mesaId: cuenta.mesaId, vendedorId: vendedor?.id ?? null, forma,
        clienteId: clienteId || null, propina: propinaNum, incluirBorradores: incluir,
      });
      onCobrada(venta, forma, clientes.find((c) => c.id === clienteId)?.nombre ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setCobrando(false);
      useCartStore.getState().setCobrando(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6" onClick={onCancelar}>
      <div className="max-h-[92vh] w-full max-w-md overflow-auto rounded-2xl bg-gray-900 p-6" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-lg font-semibold text-white">Cobrar {cuenta.mesaNombre}</h3>
        {hayBorradores && <PreguntaBorradores incluir={incluir} onElegir={setIncluir} />}

        <div className="mt-4 grid grid-cols-3 gap-2">
          {formas.map((f) => (
            <button
              key={f.id}
              onClick={() => setFormaId(f.id)}
              className={`rounded-xl px-2 py-2.5 text-xs font-medium ${forma?.id === f.id ? 'bg-green-600 text-ink' : 'bg-gray-800 text-gray-400 hover:text-white'}`}
            >
              {f.nombre}
            </button>
          ))}
        </div>
        {forma?.referencia && <p className="mt-2 text-center font-mono text-lg font-semibold text-green-400">{forma.referencia}</p>}

        <label className="mt-4 block text-xs text-gray-400">Cliente {esFiado ? '(obligatorio para fiar)' : '(opcional)'}</label>
        <select
          value={clienteId}
          onChange={(e) => setClienteId(e.target.value)}
          className="mt-1 w-full rounded-xl bg-gray-800 px-3 py-2 text-sm text-white outline-none focus:ring-2 focus:ring-green-500"
        >
          <option value="">Sin cliente</option>
          {clientes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nombre}
            </option>
          ))}
        </select>

        <CampoPropina valor={propina} onCambio={setPropina} pct={propinaPct} bloqueada={esFiado} />

        <div className="mt-4 space-y-1 rounded-xl bg-gray-800 px-4 py-3 text-sm">
          <Fila etiqueta="Cuenta" valor={formatoCOP(subtotal)} />
          <Fila etiqueta="Propina voluntaria" valor={propinaNum > 0 ? formatoCOP(propinaNum) : 'Sin propina'} />
          <div className="flex justify-between pt-1 text-xl font-bold text-white">
            <span>Total a pagar</span>
            <span>{formatoCOP(subtotal + propinaNum)}</span>
          </div>
        </div>
        {error && <p className="mt-3 text-sm text-red-400">{error}</p>}

        <div className="mt-5 flex gap-2">
          <button onClick={onCancelar} className="flex-1 rounded-xl bg-gray-800 py-3 text-gray-200 hover:bg-gray-700">
            Cancelar
          </button>
          <button
            onClick={cobrar}
            disabled={cobrando || !forma || incluir === null || subtotal <= 0}
            className="flex-1 rounded-xl bg-green-600 py-3.5 text-base font-semibold text-ink hover:bg-green-500 disabled:opacity-40"
          >
            {cobrando ? 'Cobrando…' : 'Cobrar'}
          </button>
        </div>
      </div>
    </div>
  );
}

function Fila({ etiqueta, valor }: { etiqueta: string; valor: string }) {
  return (
    <div className="flex justify-between text-gray-300">
      <span>{etiqueta}</span>
      <span>{valor}</span>
    </div>
  );
}

function PreguntaBorradores({ incluir, onElegir }: { incluir: boolean | null; onElegir: (v: boolean) => void }) {
  const boton = (v: boolean, texto: string) => (
    <button
      onClick={() => onElegir(v)}
      className={`flex-1 rounded-xl px-3 py-2 text-sm ${incluir === v ? 'bg-amber-500 font-semibold text-ink' : 'bg-gray-800 text-gray-300 hover:bg-gray-700'}`}
    >
      {texto}
    </button>
  );
  return (
    <div className="mt-3 rounded-xl border border-amber-700/50 bg-amber-900/20 p-3">
      <p className="mb-2 text-sm text-amber-300">Hay platos sin enviar a cocina. ¿Cobrar también lo no enviado?</p>
      <div className="flex gap-2">
        {boton(true, 'Sí, cobrar todo')}
        {boton(false, 'No, quitarlos')}
      </div>
    </div>
  );
}

function CampoPropina(p: { valor: string; onCambio: (v: string) => void; pct: number; bloqueada: boolean }) {
  return (
    <div className="mt-4">
      <label className="block text-xs text-gray-400">
        Propina voluntaria {p.pct > 0 && !p.bloqueada ? `(sugerida ${p.pct.toLocaleString('es-CO')} %)` : ''}
        {p.bloqueada && ' — una cuenta fiada no lleva propina'}
      </label>
      <div className="mt-1 flex gap-2">
        <input
          inputMode="numeric"
          value={p.valor}
          disabled={p.bloqueada}
          onChange={(e) => p.onCambio(e.target.value.replace(/[^\d]/g, ''))}
          className="min-w-0 flex-1 rounded-xl bg-gray-800 px-3 py-2 text-right text-lg text-white outline-none focus:ring-2 focus:ring-green-500 disabled:opacity-40"
        />
        <button onClick={() => p.onCambio('0')} className="rounded-xl bg-gray-800 px-3 text-sm text-gray-300 hover:bg-gray-700">
          Sin propina
        </button>
      </div>
    </div>
  );
}
