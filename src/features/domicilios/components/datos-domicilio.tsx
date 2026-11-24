// PRP-033 · Fase 1: los datos del domicilio en la caja: cliente (autocompletar
// por teléfono), entrega y cobro (valor, forma de pago, paga con y cambio,
// base para el cambio y domiciliario).
import { useEffect, useState } from 'react';
import { formatoCOP } from '@/shared/lib/format';
import type { FormaDeCobro } from '@/features/negocio/services/payment-methods-repo';
import { buscarClientesPorTelefono, type ClienteDomicilio, type Domiciliario } from '../services/ajustes-domicilios-repo';
import type { FormaPagoDomicilio } from '../lib/domicilios';

export interface FormDomicilio {
  telefono: string;
  nombre: string;
  direccion: string;
  indicaciones: string;
  clienteId: string | null;
  valor: string;
  formaPago: FormaPagoDomicilio;
  metodoPagoId: string | null;
  pagaCon: string;
  base: string;
  domiciliarioId: string;
}

export const formVacio = (valor: number): FormDomicilio => ({
  telefono: '', nombre: '', direccion: '', indicaciones: '', clienteId: null, valor: String(valor),
  formaPago: 'efectivo', metodoPagoId: null, pagaCon: '', base: '0', domiciliarioId: '',
});

const soloDigitos = (t: string) => t.replace(/[^\d]/g, '');
const CAMPO = 'w-full rounded-xl bg-gray-800 px-3 py-2 text-sm text-white outline-none focus:ring-2 focus:ring-green-500';

interface PropsCliente {
  f: FormDomicilio;
  set: (p: Partial<FormDomicilio>) => void;
}

/** Teléfono con autocompletar: el cliente frecuente sale con nombre y dirección. */
export function CamposCliente({ f, set }: PropsCliente) {
  const [sugeridos, setSugeridos] = useState<ClienteDomicilio[]>([]);
  useEffect(() => {
    if (f.clienteId) return setSugeridos([]);
    let vigente = true;
    buscarClientesPorTelefono(f.telefono).then((c) => vigente && setSugeridos(c), () => {});
    return () => {
      vigente = false;
    };
  }, [f.telefono, f.clienteId]);
  const elegir = (c: ClienteDomicilio) =>
    set({ clienteId: c.id, telefono: c.telefono ?? f.telefono, nombre: c.nombre, direccion: c.direccion ?? '' });
  return (
    <div className="space-y-2">
      <input autoFocus value={f.telefono} inputMode="tel" placeholder="Teléfono del cliente"
        onChange={(e) => set({ telefono: e.target.value, clienteId: null })} className={`${CAMPO} text-base`} />
      {sugeridos.length > 0 && (
        <div className="rounded-xl border border-gray-700 bg-gray-800">
          {sugeridos.map((c) => (
            <button key={c.id} onClick={() => elegir(c)} className="block w-full px-3 py-2 text-left text-sm hover:bg-gray-700">
              <span className="text-white">{c.nombre}</span> <span className="text-gray-400">· {c.telefono}</span>
              {c.direccion && <span className="block text-xs text-gray-500">{c.direccion}</span>}
            </button>
          ))}
        </div>
      )}
      <input value={f.nombre} placeholder="Nombre" onChange={(e) => set({ nombre: e.target.value })} className={CAMPO} />
      <input value={f.direccion} placeholder="Dirección (Calle 8 # 5-20)" onChange={(e) => set({ direccion: e.target.value })} className={CAMPO} />
      <input value={f.indicaciones} placeholder="Indicaciones (portón verde, timbre dañado…)" onChange={(e) => set({ indicaciones: e.target.value })} className={CAMPO} />
    </div>
  );
}

interface PropsCobro extends PropsCliente {
  subtotal: number;
  formas: FormaDeCobro[];
  domiciliarios: Domiciliario[];
}

/** Valor del domicilio, forma de pago, paga con / cambio, base y domiciliario. */
export function CamposCobro({ f, set, subtotal, formas, domiciliarios }: PropsCobro) {
  const total = subtotal + Number(f.valor || '0');
  const deTipo = formas.filter((x) => x.tipo === f.formaPago);
  return (
    <div className="space-y-2">
      <Linea etiqueta="Valor del domicilio">
        <input inputMode="numeric" value={f.valor} onChange={(e) => set({ valor: soloDigitos(e.target.value) })} className={`${CAMPO} text-right`} />
      </Linea>
      <div className="grid grid-cols-2 gap-2">
        {(['efectivo', 'transferencia'] as const).map((t) => (
          <button key={t} onClick={() => set({ formaPago: t, metodoPagoId: null, pagaCon: '', base: '0' })}
            className={`rounded-xl py-2 text-sm font-medium ${f.formaPago === t ? 'bg-green-600 text-ink' : 'bg-gray-800 text-gray-300'}`}>
            {t === 'efectivo' ? 'Efectivo' : 'Transferencia'}
          </button>
        ))}
      </div>
      {deTipo.length > 1 && (
        <select value={f.metodoPagoId ?? ''} onChange={(e) => set({ metodoPagoId: e.target.value || null })} className={CAMPO}>
          <option value="">Forma de cobro: la de siempre</option>
          {deTipo.map((x) => <option key={x.id} value={x.id}>{x.nombre}{x.referencia ? ` · ${x.referencia}` : ''}</option>)}
        </select>
      )}
      {f.formaPago === 'efectivo' && <CamposEfectivo f={f} set={set} total={total} />}
      <select value={f.domiciliarioId} onChange={(e) => set({ domiciliarioId: e.target.value })} className={CAMPO}>
        <option value="">Domiciliario: asignar al despachar</option>
        {domiciliarios.map((x) => <option key={x.id} value={x.id}>{x.nombre} ({x.tipo})</option>)}
      </select>
      <div className="flex justify-between pt-1 text-xl font-bold text-white">
        <span>Total a cobrar</span>
        <span>{formatoCOP(total)}</span>
      </div>
    </div>
  );
}

/** Paga con, el cambio calculado y la base que se lleva el domiciliario. */
function CamposEfectivo({ f, set, total }: PropsCliente & { total: number }) {
  const cambio = f.pagaCon ? Number(f.pagaCon) - total : null;
  return (
    <>
      <Linea etiqueta="Paga con">
        <input inputMode="numeric" value={f.pagaCon} placeholder="Exacto" onChange={(e) => set({ pagaCon: soloDigitos(e.target.value) })} className={`${CAMPO} text-right`} />
      </Linea>
      {cambio !== null && (
        <p className={`text-right text-sm ${cambio < 0 ? 'text-red-400' : 'text-amber-300'}`}>
          {cambio < 0 ? 'No alcanza para el total' : `Cambio: ${formatoCOP(cambio)}`}
        </p>
      )}
      <Linea etiqueta="Base para el cambio">
        <input inputMode="numeric" value={f.base} onChange={(e) => set({ base: soloDigitos(e.target.value) })} className={`${CAMPO} text-right`} />
      </Linea>
    </>
  );
}

function Linea({ etiqueta, children }: { etiqueta: string; children: React.ReactNode }) {
  return (
    <label className="flex items-center gap-3 text-sm text-gray-400">
      <span className="w-40 shrink-0">{etiqueta}</span>
      {children}
    </label>
  );
}
