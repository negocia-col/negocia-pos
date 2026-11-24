// PRP-030 · Fase 3: la pre-cuenta que se le lleva a la mesa. Se imprime con el
// mismo mecanismo del recibo (#recibo + window.print). No cambia nada de la cuenta.
import { Printer } from 'lucide-react';
import { fechaHora, formatoCOP } from '@/shared/lib/format';
import { Divisor, EncabezadoRecibo, PieRecibo, useEstadoRecibo } from '@/features/negocio/components/recibo-impreso';
import { propinaSugerida, subtotalItems, textoPropinaSugerida, vivos } from '../lib/mesas';
import type { CuentaMesa } from '../services/pedidos-repo';

interface Props {
  cuenta: CuentaMesa;
  propinaPct: number;
  onCerrar: () => void;
}

export function PreCuentaModal({ cuenta, propinaPct, onCerrar }: Props) {
  const estado = useEstadoRecibo();
  const items = vivos(cuenta.items);
  const subtotal = subtotalItems(items);
  const propina = propinaSugerida(subtotal, propinaPct);
  const fila = { display: 'flex', justifyContent: 'space-between', margin: '2px 0' } as const;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
      <div className="max-h-[92vh] w-full max-w-sm overflow-auto rounded-2xl bg-gray-900 p-6">
        <h3 className="mb-4 text-lg font-semibold text-white">Pre-cuenta · {cuenta.mesaNombre}</h3>
        <div id="recibo" className="mx-auto max-w-xs rounded-xl bg-[#fff] px-5 py-4 font-mono text-xs text-black">
          {estado && <EncabezadoRecibo formato={estado.formato} />}
          <div style={{ textAlign: 'center', fontWeight: 'bold', fontSize: '13px', margin: '4px 0' }}>PRE-CUENTA</div>
          <div style={{ textAlign: 'center', fontSize: '10px' }}>No es factura de venta</div>
          <Divisor />
          <div style={{ fontWeight: 'bold', fontSize: '14px', margin: '2px 0' }}>{cuenta.mesaNombre}</div>
          {cuenta.meseroNombre && <div style={{ margin: '2px 0' }}>Mesero: {cuenta.meseroNombre}</div>}
          <div style={{ margin: '2px 0' }}>{fechaHora(new Date())}</div>
          <Divisor />
          {items.map((it) => (
            <div key={it.id}>
              <div style={{ fontWeight: 'bold', margin: '2px 0' }}>{it.nombre}</div>
              {it.detalle && <div style={{ fontSize: '10px', color: '#555' }}>{it.detalle}</div>}
              {it.nota && <div style={{ fontSize: '10px', color: '#555' }}>Nota: {it.nota}</div>}
              <div style={{ ...fila, margin: '1px 0 4px' }}>
                <span>
                  {it.cantidad} × {formatoCOP(it.precioUnit)}
                </span>
                <span>{formatoCOP(it.cantidad * it.precioUnit)}</span>
              </div>
            </div>
          ))}
          <Divisor />
          <div style={{ ...fila, fontWeight: 'bold', fontSize: '13px' }}>
            <span>SUBTOTAL</span>
            <span>{formatoCOP(subtotal)}</span>
          </div>
          {propina > 0 && (
            <>
              <div style={{ fontSize: '10px', margin: '6px 0 2px' }}>{textoPropinaSugerida(propinaPct, propina)}</div>
              <div style={{ ...fila, fontWeight: 'bold', fontSize: '14px', margin: '4px 0' }}>
                <span>TOTAL CON PROPINA</span>
                <span>{formatoCOP(subtotal + propina)}</span>
              </div>
              <div style={{ fontSize: '9px', color: '#555' }}>La propina es voluntaria: puede aceptarla, cambiarla o no darla.</div>
            </>
          )}
          <Divisor />
          {estado && <PieRecibo formato={estado.formato} />}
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
