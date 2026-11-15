import { Printer } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Cotizacion } from '../services/quotes-repo';
import { obtenerNegocio, type Negocio } from '@/features/negocio/services/business-repo';
import { formatoCOP, fechaHora, numeroCotizacion } from '@/shared/lib/format';
import { useSerieCaja } from '@/features/sync/hooks/use-serie-caja';

interface QuotePdfModalProps {
  cotizacion: Cotizacion;
  onClose: () => void;
}

export function QuotePdfModal({ cotizacion, onClose }: QuotePdfModalProps) {
  // Encabezado con los datos reales del negocio (pestaña Negocio).
  const [negocio, setNegocio] = useState<Negocio | null>(null);
  const serie = useSerieCaja();
  useEffect(() => {
    obtenerNegocio().then(setNegocio).catch(() => setNegocio(null));
  }, []);
  const negocioNombre = negocio?.nombre || 'NegocIA POS';
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
      <div className="max-h-[90vh] w-full max-w-md overflow-auto rounded-2xl bg-gray-900 p-6">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-semibold text-green-400">
            Cotización {numeroCotizacion(cotizacion.consecutivo, serie)}
          </h3>
          <span className="text-sm text-gray-400">{formatoCOP(cotizacion.total)}</span>
        </div>

        {/* Documento en fondo blanco: es lo único que se imprime / guarda en PDF (#cotizacion). */}
        <div id="cotizacion" className="mx-auto max-w-sm rounded-xl bg-[#fff] px-6 py-5 text-sm text-black">
          {negocio?.logo && (
            <img src={negocio.logo} alt="" className="mx-auto mb-2 max-h-14 object-contain" />
          )}
          <p className="text-center text-base font-bold uppercase">{negocioNombre}</p>
          {negocio?.nit && <p className="text-center text-xs text-neutral-600">NIT {negocio.nit}</p>}
          <p className="mt-0.5 text-center text-xs text-neutral-600">
            COTIZACIÓN {numeroCotizacion(cotizacion.consecutivo, serie)}
          </p>
          <div className="my-3 border-t border-neutral-300" />
          <p className="text-xs">Fecha: {fechaHora(cotizacion.fecha)}</p>
          {cotizacion.clienteNombre && <p className="text-xs">Cliente: {cotizacion.clienteNombre}</p>}
          {cotizacion.vigencia && <p className="text-xs">Válida hasta: {fechaHora(cotizacion.vigencia)}</p>}
          <div className="my-3 border-t border-neutral-300" />

          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-neutral-300 text-left">
                <th className="py-1 font-semibold">Producto</th>
                <th className="py-1 text-center font-semibold">Cant.</th>
                <th className="py-1 text-right font-semibold">Precio</th>
                <th className="py-1 text-right font-semibold">Subtotal</th>
              </tr>
            </thead>
            <tbody>
              {cotizacion.items.map((it, i) => (
                <tr key={i} className="border-b border-neutral-200">
                  <td className="py-1 pr-2">{it.nombre}</td>
                  <td className="py-1 text-center">{it.cantidad}</td>
                  <td className="py-1 text-right">{formatoCOP(it.precioUnit)}</td>
                  <td className="py-1 text-right">{formatoCOP(it.cantidad * it.precioUnit)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="my-3 border-t border-neutral-300" />
          <div className="flex justify-between text-base font-bold">
            <span>TOTAL</span>
            <span>{formatoCOP(cotizacion.total)}</span>
          </div>
          <p className="mt-4 text-center text-[11px] text-neutral-500">
            Esta cotización no constituye una venta. Precios sujetos a cambios.
          </p>
        </div>

        <div className="mt-4 flex gap-2">
          <button
            onClick={() => window.print()}
            className="flex-1 rounded-xl bg-gray-800 py-3 text-gray-200 hover:bg-gray-700"
          >
            <Printer size={15} /> Guardar PDF / Imprimir
          </button>
          <button
            onClick={onClose}
            className="flex-1 rounded-xl bg-green-600 py-3 font-semibold text-ink hover:bg-green-500"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}
