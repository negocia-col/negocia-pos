// PRP-030 · Fase 3: la cuenta de una mesa en la caja. A la izquierda la carta
// de hoy; a la derecha lo pedido. "Enviar a cocina" deja lo nuevo como enviado.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRightLeft, FileText, Send } from 'lucide-react';
import { useAuthStore } from '@/features/auth/store/auth-store';
import { listarProductos, soloVendibles, type Producto } from '@/features/inventario/services/products-repo';
import { ProductoCard } from '@/features/ventas/components/cart-items';
import { ReceiptModal } from '@/features/ventas/components/receipt-modal';
import type { VentaRegistrada } from '@/features/ventas/services/sales-repo';
import type { FormaDeCobro } from '@/features/negocio/services/payment-methods-repo';
import { formatoCOP } from '@/shared/lib/format';
import { gruposPorProducto } from '../services/opciones-repo';
import { armarDetalle, type GrupoOpciones, type LineaConOpciones } from '../lib/opciones';
import { subtotalItems, vivos, type ItemCuenta } from '../lib/mesas';
import * as repo from '../services/pedidos-repo';
import { SelectorOpciones } from './selector-opciones';
import { LineasCuenta } from './lineas-cuenta';
import { AnularPlatoModal } from './anular-plato-modal';
import { PreCuentaModal } from './pre-cuenta-modal';
import { CobrarMesaModal } from './cobrar-mesa-modal';
import { MoverMesaModal } from './mover-mesa-modal';
import { useEventoMesas } from '../hooks/use-evento-mesas';

interface Props {
  mesa: { id: string; nombre: string };
  propinaPct: number;
  onVolver: () => void;
}

type Modal = { tipo: 'anular'; item: ItemCuenta } | { tipo: 'precuenta' } | { tipo: 'cobrar' } | { tipo: 'mover' } | null;
interface Recibo { venta: VentaRegistrada; forma: FormaDeCobro; cliente: string | null }

/** Carta de hoy: productos activos y disponibles hoy, filtrados por la búsqueda. */
export function useCarta(filtro: string) {
  const [productos, setProductos] = useState<Producto[]>([]);
  const [grupos, setGrupos] = useState<Map<string, GrupoOpciones[]>>(new Map());
  useEffect(() => {
    // PRP-030 f6: sin insumos de cocina.
    listarProductos().then((ps) => setProductos(soloVendibles(ps).filter((p) => p.disponibleHoy)));
    gruposPorProducto().then(setGrupos);
  }, []);
  const visibles = useMemo(() => {
    const q = filtro.trim().toLowerCase();
    return q ? productos.filter((p) => p.nombre.toLowerCase().includes(q)) : productos;
  }, [productos, filtro]);
  return { visibles, grupos, hay: productos.length > 0 };
}

export function CuentaMesa({ mesa, propinaPct, onVolver }: Props) {
  const vendedor = useAuthStore((s) => s.vendedorActivo);
  const [filtro, setFiltro] = useState('');
  const { visibles, grupos, hay } = useCarta(filtro);
  const [cuenta, setCuenta] = useState<repo.CuentaMesa | null>(null);
  const [eligiendo, setEligiendo] = useState<Producto | null>(null);
  const [modal, setModal] = useState<Modal>(null);
  const [recibo, setRecibo] = useState<Recibo | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  const recargar = useCallback(async () => setCuenta(await repo.cuentaDeMesa(mesa.id)), [mesa.id]);
  useEffect(() => {
    recargar();
  }, [recargar]);
  // PRP-030 f5: lo que agrega un mesero desde el celular aparece al instante.
  useEventoMesas(recargar);

  /**
   * Corre una acción, muestra su error en palabras y relee la cuenta. Van en
   * fila: la nota que se guarda al salir del campo llega antes de "Enviar a cocina".
   */
  const fila = useRef<Promise<void>>(Promise.resolve());
  function hacer(accion: () => Promise<unknown>): Promise<void> {
    fila.current = fila.current.then(async () => {
      setAviso(null);
      try {
        await accion();
      } catch (e) {
        setAviso(e instanceof Error ? e.message : String(e));
      }
      await recargar();
    });
    return fila.current;
  }

  function tocarPlato(p: Producto) {
    if (p.manejaStock && p.stock <= 0) return setAviso(`"${p.nombre}" no tiene stock disponible.`);
    if ((grupos.get(p.id) ?? []).length > 0) return setEligiendo(p);
    agregar(p, { precioUnit: p.precio, detalle: armarDetalle(p.textoDelDia, []) }, 1);
  }

  function agregar(p: Producto, linea: LineaConOpciones, cantidad: number) {
    // Mismo plato, mismas opciones y sin nota, aún sin enviar: suma cantidad.
    const igual = cuenta?.items.find(
      (it) => it.estado === 'borrador' && it.productId === p.id && it.detalle === linea.detalle && !it.nota
    );
    hacer(() =>
      igual
        ? repo.cambiarCantidadBorrador(igual.id, igual.cantidad + cantidad)
        : repo.agregarPlato({ mesaId: mesa.id, meseroId: vendedor?.id ?? null, productId: p.id, cantidad, ...linea })
    );
  }

  const items = cuenta?.items ?? [];
  const borradores = items.filter((it) => it.estado === 'borrador').length;
  const hayEnviados = items.some((it) => it.estado === 'enviado');
  const subtotal = subtotalItems(vivos(items));

  return (
    <div className="flex h-full">
      <div className="flex flex-1 flex-col overflow-hidden p-6">
        <div className="mb-3 flex items-center gap-3">
          <button onClick={onVolver} className="flex items-center gap-1.5 rounded-xl bg-gray-800 px-3 py-2 text-sm text-gray-200 hover:bg-gray-700">
            <ArrowLeft size={15} /> Mesas
          </button>
          <input
            value={filtro}
            onChange={(e) => setFiltro(e.target.value)}
            placeholder="Buscar en la carta de hoy…"
            className="flex-1 rounded-xl bg-gray-800 px-4 py-2.5 text-sm text-white outline-none focus:ring-2 focus:ring-green-500"
          />
        </div>
        {aviso && <div className="mb-3 rounded-xl border border-amber-700/50 bg-amber-900/20 px-4 py-2.5 text-sm text-amber-300">{aviso}</div>}
        <div className="grid flex-1 grid-cols-2 content-start gap-3 overflow-auto pr-1 lg:grid-cols-3 xl:grid-cols-4">
          {visibles.map((p) => (
            <ProductoCard key={p.id} producto={p} disponible={p.manejaStock ? p.stock : Infinity} onClick={() => tocarPlato(p)} />
          ))}
          {visibles.length === 0 && (
            <p className="col-span-full rounded-xl bg-gray-900 px-5 py-8 text-center text-sm text-gray-500">
              {hay ? 'Ningún plato coincide con la búsqueda.' : 'No hay platos disponibles hoy. Revísalo en "Carta de hoy".'}
            </p>
          )}
        </div>
      </div>

      <aside className="flex w-[26rem] shrink-0 flex-col border-l border-gray-800 bg-gray-900">
        <div className="border-b border-gray-800 px-5 py-4">
          <h2 className="text-xl font-bold text-white">{mesa.nombre}</h2>
          <p className="text-xs text-gray-500">
            {cuenta ? `Abierta por ${cuenta.meseroNombre ?? '—'}` : 'Mesa libre: agrega un plato para abrir la cuenta'}
          </p>
        </div>
        <div className="flex-1 overflow-auto px-5 py-3">
          <LineasCuenta
            items={items}
            onCantidad={(it, n) => hacer(() => repo.cambiarCantidadBorrador(it.id, n))}
            onNota={(it, nota) => hacer(() => repo.cambiarNotaBorrador(it.id, nota))}
            onQuitar={(it) => hacer(() => repo.quitarBorrador(it.id))}
            onAnular={(it) => setModal({ tipo: 'anular', item: it })}
          />
        </div>
        <div className="space-y-2 border-t border-gray-800 px-5 py-4">
          <div className="flex items-center justify-between">
            <span className="text-sm text-gray-400">Cuenta</span>
            <span className="text-2xl font-bold text-white">{formatoCOP(subtotal)}</span>
          </div>
          <button
            onClick={() => cuenta && hacer(() => repo.enviarACocina(cuenta.pedidoId))}
            disabled={borradores === 0}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 py-4 text-lg font-bold text-ink hover:bg-amber-400 disabled:opacity-30"
          >
            <Send size={18} /> Enviar a cocina{borradores > 0 ? ` (${borradores})` : ''}
          </button>
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => setModal({ tipo: 'precuenta' })} disabled={!cuenta || subtotal <= 0} className="flex items-center justify-center gap-1.5 rounded-xl bg-gray-800 py-3 text-sm text-gray-200 hover:bg-gray-700 disabled:opacity-40">
              <FileText size={15} /> Pre-cuenta
            </button>
            <button onClick={() => setModal({ tipo: 'cobrar' })} disabled={!cuenta || subtotal <= 0} className="rounded-xl bg-green-600 py-3 text-sm font-semibold text-ink hover:bg-green-500 disabled:opacity-40">
              Cobrar mesa
            </button>
          </div>
          {cuenta && (
            <div className="flex justify-between text-xs">
              <button onClick={() => setModal({ tipo: 'mover' })} className="flex items-center gap-1 text-gray-400 hover:text-white">
                <ArrowRightLeft size={12} /> Cambiar de mesa
              </button>
              {!hayEnviados && (
                <button onClick={() => hacer(() => repo.liberarMesa(cuenta.pedidoId))} className="text-gray-400 hover:text-red-400">
                  Liberar mesa
                </button>
              )}
            </div>
          )}
        </div>
      </aside>

      {eligiendo && (
        <SelectorOpciones
          plato={eligiendo}
          grupos={grupos.get(eligiendo.id) ?? []}
          onCancelar={() => setEligiendo(null)}
          onConfirmar={(linea, cantidad) => {
            agregar(eligiendo, linea, cantidad);
            setEligiendo(null);
          }}
        />
      )}
      {modal?.tipo === 'anular' && (
        <AnularPlatoModal item={modal.item} onCancelar={() => setModal(null)} onListo={() => { setModal(null); recargar(); }} />
      )}
      {modal?.tipo === 'precuenta' && cuenta && <PreCuentaModal cuenta={cuenta} propinaPct={propinaPct} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'cobrar' && cuenta && (
        <CobrarMesaModal
          cuenta={cuenta}
          propinaPct={propinaPct}
          onCancelar={() => setModal(null)}
          onCobrada={(venta, forma, cliente) => { setModal(null); setRecibo({ venta, forma, cliente }); }}
        />
      )}
      {modal?.tipo === 'mover' && cuenta && (
        <MoverMesaModal
          desde={mesa.id}
          onCancelar={() => setModal(null)}
          onElegir={(destino) => {
            setModal(null);
            repo.moverCuenta(cuenta.pedidoId, destino.id).then(onVolver, (e: unknown) => setAviso(e instanceof Error ? e.message : String(e)));
          }}
        />
      )}
      {recibo && (
        <ReceiptModal
          venta={recibo.venta}
          forma={recibo.forma}
          vendedorNombre={vendedor?.nombre ?? 'NegocIA'}
          clienteNombre={recibo.cliente}
          onClose={() => { setRecibo(null); onVolver(); }}
        />
      )}
    </div>
  );
}
