// PRP-033 · Fase 1: "Nuevo domicilio". A la izquierda la carta de hoy (los
// mismos componentes de la mesa: tarjetas y selector de opciones); a la derecha
// el cliente, los platos y el cobro. "Crear y enviar a cocina" guarda todo y la
// comanda DOMICILIO sale en cocina.
import { useEffect, useState } from 'react';
import { ArrowLeft, Send } from 'lucide-react';
import { useAuthStore } from '@/features/auth/store/auth-store';
import { ProductoCard } from '@/features/ventas/components/cart-items';
import type { Producto } from '@/features/inventario/services/products-repo';
import { listarFormasDeCobro, type FormaDeCobro } from '@/features/negocio/services/payment-methods-repo';
import { useCarta } from '@/features/restaurante/components/cuenta-mesa';
import { SelectorOpciones } from '@/features/restaurante/components/selector-opciones';
import { LineasCuenta } from '@/features/restaurante/components/lineas-cuenta';
import { armarDetalle, type GrupoOpciones, type LineaConOpciones } from '@/features/restaurante/lib/opciones';
import { subtotalItems, type ItemCuenta } from '@/features/restaurante/lib/mesas';
import { newId } from '@/shared/lib/id';
import { crearDomicilio } from '../services/domicilios-repo';
import { listarDomiciliarios, obtenerValorDomicilio, type Domiciliario } from '../services/ajustes-domicilios-repo';
import { CamposCliente, CamposCobro, formVacio, type FormDomicilio } from './datos-domicilio';

interface Props {
  onVolver: () => void;
  onCreado: (domicilioId: string) => void;
}

/** Los platos del domicilio mientras se toma el pedido (aún no guardados). */
function usePlatos() {
  const [platos, setPlatos] = useState<ItemCuenta[]>([]);
  function agregar(p: Producto, linea: LineaConOpciones, cantidad: number) {
    setPlatos((ps) => {
      const igual = ps.find((it) => it.productId === p.id && it.detalle === linea.detalle && !it.nota);
      if (igual) return ps.map((it) => (it === igual ? { ...it, cantidad: it.cantidad + cantidad } : it));
      return [...ps, { id: newId(), productId: p.id, nombre: p.nombre, cantidad, ...linea, nota: null, estado: 'borrador' }];
    });
  }
  const cambiar = (it: ItemCuenta, p: Partial<ItemCuenta>) => setPlatos((ps) => ps.map((x) => (x.id === it.id ? { ...x, ...p } : x)));
  const quitar = (it: ItemCuenta) => setPlatos((ps) => ps.filter((x) => x.id !== it.id));
  return { platos, agregar, cambiar, quitar };
}

function useDatosDelForm() {
  const [formas, setFormas] = useState<FormaDeCobro[]>([]);
  const [domiciliarios, setDomiciliarios] = useState<Domiciliario[]>([]);
  const [f, setF] = useState<FormDomicilio>(() => formVacio(0));
  useEffect(() => {
    listarFormasDeCobro(true).then(setFormas, () => {});
    listarDomiciliarios().then(setDomiciliarios, () => {});
    obtenerValorDomicilio().then((v) => setF((x) => ({ ...x, valor: String(v) })), () => {});
  }, []);
  return { formas, domiciliarios, f, set: (p: Partial<FormDomicilio>) => setF((x) => ({ ...x, ...p })) };
}

/** El formulario de la pantalla → los datos que guarda el repo. */
function datosParaCrear(f: FormDomicilio, formas: FormaDeCobro[], platos: ItemCuenta[], quien: { id: string; nombre: string } | null) {
  const deTipo = formas.filter((x) => x.tipo === f.formaPago);
  return {
    ...f, tomadoPor: quien, platos, valorDomicilio: Number(f.valor || '0'),
    metodoPagoId: f.metodoPagoId ?? (deTipo.find((x) => x.predeterminado) ?? deTipo[0])?.id ?? null,
    pagaCon: f.formaPago === 'efectivo' && f.pagaCon ? Number(f.pagaCon) : null,
    baseCambio: Number(f.base || '0'), domiciliarioId: f.domiciliarioId || null,
  };
}

/** La carta de hoy con buscador (los mismos componentes de la mesa). */
function PanelCarta({ onVolver, onElegir }: { onVolver: () => void; onElegir: (p: Producto, grupos: Map<string, GrupoOpciones[]>) => void }) {
  const [filtro, setFiltro] = useState('');
  const { visibles, grupos } = useCarta(filtro);
  return (
    <div className="flex flex-1 flex-col overflow-hidden p-6">
      <div className="mb-3 flex items-center gap-3">
        <button onClick={onVolver} className="flex items-center gap-1.5 rounded-xl bg-gray-800 px-3 py-2 text-sm text-gray-200 hover:bg-gray-700">
          <ArrowLeft size={15} /> Domicilios
        </button>
        <input value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder="Buscar en la carta de hoy…"
          className="flex-1 rounded-xl bg-gray-800 px-4 py-2.5 text-sm text-white outline-none focus:ring-2 focus:ring-green-500" />
      </div>
      <div className="grid flex-1 grid-cols-2 content-start gap-3 overflow-auto pr-1 lg:grid-cols-3">
        {visibles.map((p) => (
          <ProductoCard key={p.id} producto={p} disponible={p.manejaStock ? p.stock : Infinity} onClick={() => onElegir(p, grupos)} />
        ))}
      </div>
    </div>
  );
}

export function NuevoDomicilio({ onVolver, onCreado }: Props) {
  const vendedor = useAuthStore((s) => s.vendedorActivo);
  const { platos, agregar, cambiar, quitar } = usePlatos();
  const { formas, domiciliarios, f, set } = useDatosDelForm();
  const [eligiendo, setEligiendo] = useState<{ p: Producto; grupos: GrupoOpciones[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const subtotal = subtotalItems(platos);

  function tocarPlato(p: Producto, grupos: Map<string, GrupoOpciones[]>) {
    if (p.manejaStock && p.stock <= 0) return setError(`"${p.nombre}" no tiene stock disponible.`);
    const suyos = grupos.get(p.id) ?? [];
    if (suyos.length > 0) return setEligiendo({ p, grupos: suyos });
    agregar(p, { precioUnit: p.precio, detalle: armarDetalle(p.textoDelDia, []) }, 1);
  }

  async function crear() {
    setGuardando(true);
    setError(null);
    try {
      const quien = vendedor ? { id: vendedor.id, nombre: vendedor.nombre } : null;
      onCreado(await crearDomicilio(datosParaCrear(f, formas, platos, quien)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setGuardando(false);
    }
  }

  return (
    <div className="flex h-full">
      <PanelCarta onVolver={onVolver} onElegir={tocarPlato} />

      <aside className="flex w-[28rem] shrink-0 flex-col overflow-auto border-l border-gray-800 bg-gray-900 px-5 py-4">
        <h2 className="mb-3 text-xl font-bold text-white">Nuevo domicilio</h2>
        <CamposCliente f={f} set={set} />
        <div className="my-3 border-t border-gray-800 pt-3">
          <LineasCuenta items={platos} onCantidad={(it, n) => cambiar(it, { cantidad: n })}
            onNota={(it, nota) => cambiar(it, { nota: nota || null })} onQuitar={quitar} onAnular={() => {}} />
        </div>
        <CamposCobro f={f} set={set} subtotal={subtotal} formas={formas} domiciliarios={domiciliarios} />
        <BotonCrear error={error} guardando={guardando} vacio={platos.length === 0} onCrear={crear} />
      </aside>

      {eligiendo && (
        <SelectorOpciones plato={eligiendo.p} grupos={eligiendo.grupos} onCancelar={() => setEligiendo(null)}
          onConfirmar={(linea, cantidad) => { agregar(eligiendo.p, linea, cantidad); setEligiendo(null); }} />
      )}
    </div>
  );
}

function BotonCrear(p: { error: string | null; guardando: boolean; vacio: boolean; onCrear: () => void }) {
  return (
    <>
      {p.error && <p className="mt-3 text-sm text-red-400">{p.error}</p>}
      <button onClick={p.onCrear} disabled={p.guardando || p.vacio}
        className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 py-4 text-lg font-bold text-ink hover:bg-amber-400 disabled:opacity-30">
        <Send size={18} /> {p.guardando ? 'Guardando…' : 'Crear y enviar a cocina'}
      </button>
    </>
  );
}
