// PRP-033 · Fase 1: el ticket que se lleva el domiciliario (sin celular).
// Se imprime con el mismo mecanismo del recibo (#recibo + window.print):
// dirección e indicaciones en grande, teléfono, pedido, cobro, paga con y cambio.
import { Printer } from 'lucide-react';
import { fechaHora, formatoCOP } from '@/shared/lib/format';
import { Divisor, EncabezadoRecibo, useEstadoRecibo } from '@/features/negocio/components/recibo-impreso';
import type { Domicilio } from '../services/domicilios-repo';

interface Props {
  domicilio: Domicilio;
  onCerrar: () => void;
}

const fila = { display: 'flex', justifyContent: 'space-between', margin: '2px 0' } as const;

function Cobro({ d }: { d: Domicilio }) {
  return (
    <>
      <div style={fila}><span>Platos</span><span>{formatoCOP(d.subtotal)}</span></div>
      <div style={fila}><span>Domicilio</span><span>{formatoCOP(d.valorDomicilio)}</span></div>
      <div style={{ ...fila, fontWeight: 'bold', fontSize: '15px', margin: '4px 0' }}>
        <span>COBRAR</span><span>{formatoCOP(d.total)}</span>
      </div>
      {d.formaPago === 'transferencia' ? (
        <div style={{ fontWeight: 'bold' }}>PAGA POR TRANSFERENCIA</div>
      ) : (
        <>
          <div style={fila}><span>Paga con</span><span>{d.pagaCon !== null ? formatoCOP(d.pagaCon) : 'Exacto'}</span></div>
          {d.cambio !== null && (
            <div style={{ ...fila, fontWeight: 'bold' }}><span>CAMBIO</span><span>{formatoCOP(d.cambio)}</span></div>
          )}
          {d.baseCambio > 0 && <div style={fila}><span>Base que lleva</span><span>{formatoCOP(d.baseCambio)}</span></div>}
        </>
      )}
    </>
  );
}

export function TicketDomicilioModal({ domicilio: d, onCerrar }: Props) {
  const estado = useEstadoRecibo();
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
      <div className="max-h-[92vh] w-full max-w-sm overflow-auto rounded-2xl bg-gray-900 p-6">
        <h3 className="mb-4 text-lg font-semibold text-white">Ticket del domiciliario</h3>
        <div id="recibo" className="mx-auto max-w-xs rounded-xl bg-[#fff] px-5 py-4 font-mono text-xs text-black">
          {estado && <EncabezadoRecibo formato={estado.formato} />}
          <div style={{ textAlign: 'center', fontWeight: 'bold', fontSize: '14px', margin: '4px 0' }}>DOMICILIO</div>
          <div style={{ textAlign: 'center', fontSize: '10px' }}>No es factura de venta</div>
          <Divisor />
          <div style={{ fontWeight: 'bold', fontSize: '15px', margin: '2px 0' }}>{d.direccion}</div>
          {d.indicaciones && <div style={{ fontWeight: 'bold', fontSize: '13px', margin: '2px 0' }}>{d.indicaciones}</div>}
          <div style={{ margin: '2px 0' }}>{d.nombre} · Tel. {d.telefono}</div>
          <div style={{ margin: '2px 0' }}>Lleva: {d.domiciliarioNombre ?? '—'} · {fechaHora(d.salioAt ?? d.createdAt)}</div>
          <Divisor />
          {d.items.map((it) => (
            <div key={it.id} style={{ margin: '2px 0' }}>
              <div style={fila}>
                <span style={{ fontWeight: 'bold' }}>{it.cantidad} × {it.nombre}</span>
                <span>{formatoCOP(it.cantidad * it.precioUnit)}</span>
              </div>
              {it.detalle && <div style={{ fontSize: '10px', color: '#555' }}>{it.detalle}</div>}
              {it.nota && <div style={{ fontSize: '10px', color: '#555' }}>Nota: {it.nota}</div>}
            </div>
          ))}
          <Divisor />
          <Cobro d={d} />
        </div>
        <div className="mt-4 flex gap-2">
          <button onClick={() => window.print()} className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gray-800 py-3 text-gray-200 hover:bg-gray-700">
            <Printer size={15} /> Imprimir
          </button>
          <button onClick={onCerrar} className="flex-1 rounded-xl bg-green-600 py-3 font-semibold text-ink hover:bg-green-500">
            Listo
          </button>
        </div>
      </div>
    </div>
  );
}
