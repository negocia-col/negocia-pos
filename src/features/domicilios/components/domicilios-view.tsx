// PRP-033 · Fase 1: pestaña "Domicilios" (solo restaurante). Lista de lo que
// está en preparación, en la calle y por cuadrar; "Nuevo domicilio"; y el
// cuadre de cada domiciliario.
import { useCallback, useEffect, useState } from 'react';
import { Bike, Plus } from 'lucide-react';
import { useAuthStore } from '@/features/auth/store/auth-store';
import { ReceiptModal } from '@/features/ventas/components/receipt-modal';
import type { VentaRegistrada } from '@/features/ventas/services/sales-repo';
import type { FormaDeCobro } from '@/features/negocio/services/payment-methods-repo';
import { formatoCOP } from '@/shared/lib/format';
import { minutosAbierta, textoMinutos } from '@/features/restaurante/lib/mesas';
import { ETIQUETA_ESTADO } from '../lib/domicilios';
import { listarDomicilios, obtenerDomicilio, type Domicilio } from '../services/domicilios-repo';
import { porCuadrar, type PorCuadrar } from '../services/cuadre-repo';
import { NuevoDomicilio } from './nuevo-domicilio';
import { TicketDomicilioModal } from './ticket-domicilio-modal';
import { AnularDomicilioModal, DespacharModal } from './acciones-domicilio';
import { LiquidarDomicilioModal } from './liquidar-domicilio-modal';
import { CuadreModal } from './cuadre-modal';

type Modal =
  | { tipo: 'despachar' | 'liquidar' | 'ticket' | 'no_entregado' | 'anular'; d: Domicilio }
  | { tipo: 'cuadre'; g: PorCuadrar }
  | { tipo: 'recibo'; venta: VentaRegistrada; forma: FormaDeCobro }
  | null;

const REFRESCO_MS = 30_000;

export function DomiciliosView() {
  const [lista, setLista] = useState<Domicilio[]>([]);
  const [grupos, setGrupos] = useState<PorCuadrar[]>([]);
  const [nuevo, setNuevo] = useState(false);
  const [modal, setModal] = useState<Modal>(null);
  const recargar = useCallback(async () => {
    const [l, g] = await Promise.all([listarDomicilios(), porCuadrar()]);
    setLista(l);
    setGrupos(g);
  }, []);
  useEffect(() => {
    if (nuevo) return;
    recargar();
    const t = setInterval(recargar, REFRESCO_MS);
    return () => clearInterval(t);
  }, [nuevo, recargar]);
  const cerrar = () => { setModal(null); recargar(); };
  /** Tras despachar sale el ticket del domiciliario para imprimir. */
  const despachado = async (id: string) => {
    const d = await obtenerDomicilio(id);
    setModal(d ? { tipo: 'ticket', d } : null);
    recargar();
  };

  if (nuevo) return <NuevoDomicilio onVolver={() => setNuevo(false)} onCreado={() => setNuevo(false)} />;
  return (
    <div className="p-6">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-white">Domicilios</h2>
          <p className="text-sm text-gray-500">{lista.filter((d) => d.estado === 'en_calle').length} en la calle</p>
        </div>
        <button onClick={() => setNuevo(true)} className="flex items-center gap-1.5 rounded-xl bg-green-600 px-4 py-2 text-sm font-semibold text-ink hover:bg-green-500">
          <Plus size={15} /> Nuevo domicilio
        </button>
      </div>
      <ListaDomicilios lista={lista} onAccion={(tipo, d) => setModal({ tipo, d })} />
      <Cuadres grupos={grupos} onCuadrar={(g) => setModal({ tipo: 'cuadre', g })} />
      <Modales modal={modal} setModal={setModal} cerrar={cerrar} despachado={despachado} />
    </div>
  );
}

type Accion = 'despachar' | 'liquidar' | 'ticket' | 'no_entregado' | 'anular';

function ListaDomicilios({ lista, onAccion }: { lista: Domicilio[]; onAccion: (t: Accion, d: Domicilio) => void }) {
  const vivos = lista.filter((d) => d.estado !== 'liquidado' && d.estado !== 'anulado');
  if (vivos.length === 0) return <p className="rounded-xl bg-gray-900 px-5 py-8 text-center text-sm text-gray-500">No hay domicilios en curso.</p>;
  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 xl:grid-cols-3">
      {vivos.map((d) => <TarjetaDomicilio key={d.id} d={d} onAccion={(t) => onAccion(t, d)} />)}
    </div>
  );
}

function TarjetaDomicilio({ d, onAccion }: { d: Domicilio; onAccion: (t: Accion) => void }) {
  const esAdmin = useAuthStore((s) => s.vendedorActivo?.rol === 'admin');
  const boton = (t: Accion, texto: string, clase = 'bg-gray-800 text-gray-200 hover:bg-gray-700') => (
    <button onClick={() => onAccion(t)} className={`rounded-xl px-3 py-1.5 text-xs font-medium ${clase}`}>{texto}</button>
  );
  const sinConfirmar = d.formaPago === 'transferencia' && !d.pagoConfirmado;
  return (
    <div className={`rounded-2xl border-2 p-4 ${d.estado === 'en_calle' ? 'border-amber-500 bg-amber-500/10' : 'border-gray-800 bg-gray-900'}`}>
      <div className="flex items-start justify-between">
        <div>
          <p className="font-bold text-white">{d.nombre}</p>
          <p className="text-xs text-gray-400">{d.direccion}</p>
        </div>
        <span className="text-xs text-gray-400">
          {ETIQUETA_ESTADO[d.estado]}{d.domiciliarioNombre ? ` · ${d.domiciliarioNombre}` : ''}
        </span>
      </div>
      <p className="mt-2 text-xl font-semibold text-amber-300">{formatoCOP(d.total)}</p>
      <p className={`text-xs ${sinConfirmar ? 'text-red-400' : 'text-gray-500'}`}>
        {d.formaPago === 'efectivo' ? `Efectivo${d.cambio ? ` · cambio ${formatoCOP(d.cambio)}` : ''}` : `Transferencia${sinConfirmar ? ' sin confirmar' : ''}`}
        {' · '}{textoMinutos(minutosAbierta(d.salioAt ?? d.createdAt))}
      </p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {d.estado === 'preparando' && boton('despachar', 'Despachar', 'bg-green-600 text-ink hover:bg-green-500')}
        {(d.estado === 'en_calle' || d.estado === 'entregado') && boton('liquidar', 'Liquidar', 'bg-green-600 text-ink hover:bg-green-500')}
        {d.estado === 'en_calle' && boton('no_entregado', 'No entregado')}
        {d.salioAt && boton('ticket', 'Ticket')}
        {esAdmin && ['preparando', 'en_calle', 'no_entregado'].includes(d.estado) && boton('anular', 'Anular', 'bg-gray-800 text-red-400 hover:bg-gray-700')}
      </div>
    </div>
  );
}

function Cuadres({ grupos, onCuadrar }: { grupos: PorCuadrar[]; onCuadrar: (g: PorCuadrar) => void }) {
  if (grupos.length === 0) return null;
  return (
    <div className="mt-6">
      <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold uppercase tracking-wide text-gray-400"><Bike size={14} /> Cuadre por domiciliario</h3>
      <div className="flex flex-wrap gap-3">
        {grupos.map((g) => (
          <button key={g.domiciliarioId} onClick={() => onCuadrar(g)} disabled={g.domicilios.length === 0}
            className="rounded-2xl border border-gray-800 bg-gray-900 px-4 py-3 text-left hover:border-gray-600 disabled:opacity-50">
            <span className="block font-bold text-white">{g.domiciliarioNombre}</span>
            <span className="block text-sm text-green-400">Entrega {formatoCOP(g.cuadre.efectivoEsperado)}</span>
            <span className="block text-xs text-gray-500">{g.domicilios.length} por cuadrar · {g.pendientes} en curso</span>
            {g.cuadre.transferenciasSinConfirmar > 0 && <span className="block text-xs text-red-400">{g.cuadre.transferenciasSinConfirmar} transferencia(s) sin confirmar</span>}
          </button>
        ))}
      </div>
    </div>
  );
}

function Modales(p: { modal: Modal; setModal: (m: Modal) => void; cerrar: () => void; despachado: (id: string) => void }) {
  const vendedor = useAuthStore((s) => s.vendedorActivo);
  const m = p.modal;
  if (!m) return null;
  if (m.tipo === 'cuadre') return <CuadreModal grupo={m.g} onListo={p.cerrar} onCancelar={() => p.setModal(null)} />;
  if (m.tipo === 'recibo') {
    return <ReceiptModal venta={m.venta} forma={m.forma} vendedorNombre={vendedor?.nombre ?? 'NegocIA'} clienteNombre={null} onClose={p.cerrar} />;
  }
  const cancelar = () => p.setModal(null);
  if (m.tipo === 'despachar') return <DespacharModal domicilio={m.d} onListo={() => p.despachado(m.d.id)} onCancelar={cancelar} />;
  if (m.tipo === 'ticket') return <TicketDomicilioModal domicilio={m.d} onCerrar={p.cerrar} />;
  if (m.tipo === 'liquidar') {
    return <LiquidarDomicilioModal domicilio={m.d} onCancelar={cancelar} onLiquidado={(venta, forma) => p.setModal({ tipo: 'recibo', venta, forma })} />;
  }
  return <AnularDomicilioModal domicilio={m.d} soloNoEntregado={m.tipo === 'no_entregado'} onListo={p.cerrar} onCancelar={cancelar} />;
}

