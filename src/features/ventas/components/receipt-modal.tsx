import { Check, Printer } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { VentaRegistrada } from '../services/sales-repo';
import { obtenerNegocio, type Negocio } from '@/features/negocio/services/business-repo';
import { formatoCOP, fechaHora, numeroVenta } from '@/shared/lib/format';
import { useSerieCaja } from '@/features/sync/hooks/use-serie-caja';

const METODO_LABEL: Record<string, string> = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia',
  credito: 'Crédito (fiado)',
};

interface ReceiptModalProps {
  venta: VentaRegistrada;
  /** Forma de cobro usada. Si no llega, cae a la etiqueta del método viejo. */
  forma?: { nombre: string; referencia: string | null } | null;
  vendedorNombre: string;
  clienteNombre?: string | null;
  onClose: () => void;
}

export function ReceiptModal({ venta, forma, vendedorNombre, clienteNombre, onClose }: ReceiptModalProps) {
  // Formato configurable del recibo (pestaña Negocio): logo + 5 renglones
  // arriba + 3 abajo. Se lee aquí para que TODA impresión salga igual.
  const [negocio, setNegocio] = useState<Negocio | null>(null);
  const serie = useSerieCaja();
  useEffect(() => {
    obtenerNegocio().then(setNegocio).catch(() => setNegocio(null));
  }, []);

  const arriba = negocio?.recibo.arriba.filter((l) => l.trim()) ?? [];
  const abajo = negocio?.recibo.abajo.filter((l) => l.trim()) ?? [];
  const encabezado = arriba.length ? arriba : [negocio?.nombre || 'NegocIA POS'];
  const despedida = abajo.length ? abajo : ['¡Gracias por su compra!'];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
      <div className="w-full max-w-sm rounded-2xl bg-gray-900 p-6">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-lg font-semibold text-green-400">
            <Check size={17} /> Venta registrada
          </h3>
          <span className="text-sm text-gray-400">{formatoCOP(venta.total)}</span>
        </div>

        {/* Recibo: fondo blanco tipo ticket, fijo en ambos temas (escala neutral,
            no la de marca que cambia con claro/oscuro). Es lo único que se imprime (#recibo). */}
        <div
          id="recibo"
          className="mx-auto max-w-xs rounded-xl bg-[#fff] px-5 py-4 font-mono text-xs text-black"
        >
          {negocio?.logo && (
            <img src={negocio.logo} alt="" className="mx-auto mb-2 max-h-14 object-contain" />
          )}
          {encabezado.map((linea, i) => (
            <p
              key={i}
              className={`text-center ${i === 0 ? 'text-sm font-bold uppercase' : 'text-[11px]'}`}
            >
              {linea}
            </p>
          ))}
          <p className="mt-1 text-center text-[11px]">
            Recibo de venta {numeroVenta(venta.consecutivo, serie)}
          </p>
          <div className="my-2 border-t border-dashed border-neutral-400" />
          <p>{fechaHora(venta.fecha)}</p>
          <p>Atendió: {vendedorNombre}</p>
          {clienteNombre && <p>Cliente: {clienteNombre}</p>}
          <div className="my-2 border-t border-dashed border-neutral-400" />

          {venta.items.map((it, i) => (
            <div key={i} className="mb-1">
              <p>{it.nombre}</p>
              <div className="flex justify-between">
                <span>
                  {it.cantidad} x {formatoCOP(it.precioUnit)}
                </span>
                <span>{formatoCOP(it.cantidad * it.precioUnit)}</span>
              </div>
            </div>
          ))}

          <div className="my-2 border-t border-dashed border-neutral-400" />
          <div className="flex justify-between text-sm font-bold">
            <span>TOTAL</span>
            <span>{formatoCOP(venta.total)}</span>
          </div>
          <p className="mt-1">Pago: {forma?.nombre ?? METODO_LABEL[venta.metodoPago] ?? venta.metodoPago}</p>
          {forma?.referencia && <p className="text-[11px]">{forma.referencia}</p>}
          <div className="my-2 border-t border-dashed border-neutral-400" />
          {despedida.map((linea, i) => (
            <p key={i} className="text-center text-[11px]">
              {linea}
            </p>
          ))}
        </div>

        <div className="mt-4 flex gap-2">
          <button
            onClick={() => window.print()}
            className="flex-1 rounded-xl bg-gray-800 py-3 text-gray-200 hover:bg-gray-700"
          >
            <Printer size={15} /> Imprimir
          </button>
          <button
            onClick={onClose}
            className="flex-1 rounded-xl bg-green-600 py-3 font-semibold text-ink hover:bg-green-500"
          >
            Nueva venta
          </button>
        </div>
      </div>
    </div>
  );
}
