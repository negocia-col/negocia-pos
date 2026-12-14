import { useEffect, useState } from 'react';
import {
  listarVentas,
  detalleVenta,
  totalVendidoHoy,
  type Venta,
  type MetodoPago,
  type VentaRegistrada,
} from '../services/sales-repo';
import { formatoCOP, fechaHora, numeroVenta } from '@/shared/lib/format';
import { useSerieCaja } from '@/features/sync/hooks/use-serie-caja';
import { ReceiptModal } from './receipt-modal';
import { ReturnModal } from '@/features/devoluciones/components/return-modal';
import { idsVentasConDevolucion } from '@/features/devoluciones/services/returns-repo';

const TIPO_LABEL: Record<string, string> = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia',
  tarjeta: 'Tarjeta',
  fiado: 'Fiado',
};

/** Etiqueta de pago según el tipo (en ventas muy viejas sin tipo, sale del método viejo). */
function etiquetaPago(v: Venta): string {
  const tipo = v.metodoTipo ?? (v.metodoPago === 'credito' ? 'fiado' : v.metodoPago);
  return TIPO_LABEL[tipo] ?? tipo;
}

export function SalesHistory() {
  const [ventas, setVentas] = useState<Venta[]>([]);
  const [cargando, setCargando] = useState(true);
  const [recibo, setRecibo] = useState<{ venta: VentaRegistrada; vendedor: string; cliente: string | null } | null>(
    null
  );
  const [devolviendo, setDevolviendo] = useState<Venta | null>(null);
  const [conDevolucion, setConDevolucion] = useState<Set<string>>(new Set());
  const [totalDia, setTotalDia] = useState(0);
  const serie = useSerieCaja();

  async function recargar() {
    setCargando(true);
    const [vs, ids, hoy] = await Promise.all([listarVentas(), idsVentasConDevolucion(), totalVendidoHoy()]);
    setVentas(vs);
    setTotalDia(hoy);
    setConDevolucion(ids);
    setCargando(false);
  }
  useEffect(() => {
    recargar();
  }, []);

  async function reimprimir(v: Venta) {
    const lineas = await detalleVenta(v.id);
    setRecibo({
      venta: {
        id: v.id,
        consecutivo: v.consecutivo,
        fecha: v.fecha,
        total: v.total,
        metodoPago: v.metodoPago as MetodoPago,
        items: lineas.map((l) => ({
          productId: '',
          nombre: l.nombre,
          detalle: l.detalle,
          cantidad: l.cantidad,
          precioUnit: l.precioUnit,
        })),
        // PRP-030: la venta de una mesa se reimprime con mesa y propina.
        ...(v.mesaNombre && { mesaNombre: v.mesaNombre, meseroNombre: v.meseroNombre, propina: v.propina }),
      },
      vendedor: v.vendedorNombre ?? 'NegocIA',
      cliente: v.clienteNombre,
    });
  }

  return (
    <div className="mx-auto max-w-4xl p-6">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-semibold text-white">Historial de ventas</h2>
        <div className="rounded-xl bg-gray-900 px-4 py-2 text-right">
          <p className="text-xs text-gray-500">Vendido hoy</p>
          <p className="text-lg font-bold text-green-400">{formatoCOP(totalDia)}</p>
        </div>
      </div>

      {cargando ? (
        <p className="py-10 text-center text-sm text-gray-500">Cargando…</p>
      ) : ventas.length === 0 ? (
        <p className="rounded-xl bg-gray-900 px-5 py-8 text-center text-sm text-gray-500">
          Aún no hay ventas registradas.
        </p>
      ) : (
        <div className="overflow-hidden rounded-xl border border-gray-800">
          <table className="w-full text-sm">
            <thead className="bg-gray-900 text-left text-xs uppercase text-gray-500">
              <tr>
                <th className="px-4 py-3 font-medium">No.</th>
                <th className="px-4 py-3 font-medium">Fecha</th>
                <th className="px-4 py-3 font-medium">Vendedor</th>
                <th className="px-4 py-3 font-medium">Cliente</th>
                <th className="px-4 py-3 font-medium">Pago</th>
                <th className="px-4 py-3 text-right font-medium">Total</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {ventas.map((v) => (
                <tr key={v.id} className="border-t border-gray-800 bg-gray-950 hover:bg-gray-900/60">
                  <td className="px-4 py-3 font-mono text-xs text-gray-400">{numeroVenta(v.consecutivo, serie) || '—'}</td>
                  <td className="px-4 py-3 text-gray-300">{fechaHora(v.fecha)}</td>
                  <td className="px-4 py-3 text-gray-300">{v.vendedorNombre ?? '—'}</td>
                  <td className="px-4 py-3 text-gray-400">{v.clienteNombre ?? '—'}</td>
                  <td className="px-4 py-3">
                    <span className="text-gray-300">{etiquetaPago(v)}</span>
                    {/* PRP-032: la venta espera su transferencia, o se anuló porque no llegó. */}
                    {v.estadoPago === 'esperando' && (
                      <span className="ml-2 rounded-full bg-amber-900/40 px-2 py-0.5 text-xs text-amber-300">esperando pago</span>
                    )}
                    {v.estadoPago === 'anulada' && (
                      <span className="ml-2 rounded-full bg-red-900/40 px-2 py-0.5 text-xs text-red-300">anulada</span>
                    )}
                    {conDevolucion.has(v.id) && (
                      <span className="ml-2 rounded-full bg-sky-900/40 px-2 py-0.5 text-xs text-sky-400">
                        ↩ devuelto
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right font-semibold text-white">
                    {formatoCOP(v.total)}
                    <span className="ml-1 text-xs font-normal text-gray-500">
                      ({v.numItems} ít.)
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex justify-end gap-2">
                      <button
                        onClick={() => reimprimir(v)}
                        className="rounded-xl bg-gray-800 px-3 py-1.5 text-xs text-gray-300 hover:bg-gray-700"
                      >
                        Recibo
                      </button>
                      <button
                        onClick={() => setDevolviendo(v)}
                        className="rounded-xl bg-gray-800 px-3 py-1.5 text-xs text-amber-300 hover:bg-amber-900/40"
                      >
                        Devolver
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {recibo && (
        <ReceiptModal
          venta={recibo.venta}
          vendedorNombre={recibo.vendedor}
          clienteNombre={recibo.cliente}
          onClose={() => setRecibo(null)}
        />
      )}

      {devolviendo && (
        <ReturnModal
          venta={devolviendo}
          onClose={() => setDevolviendo(null)}
          onDone={recargar}
        />
      )}
    </div>
  );
}
