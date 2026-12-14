import { Check, Printer } from 'lucide-react';
import type { VentaRegistrada } from '../services/sales-repo';
import { formatoCOP, fechaHora, numeroVenta } from '@/shared/lib/format';
import { useSerieCaja } from '@/features/sync/hooks/use-serie-caja';
import { EsperaTransferencia } from '@/features/pagos/components/espera-transferencia';
import {
  Divisor,
  EncabezadoRecibo,
  PieRecibo,
  useEstadoRecibo,
} from '@/features/negocio/components/recibo-impreso';
import type { FormatoRecibo } from '@/features/negocio/lib/formato-recibo';

const METODO_LABEL: Record<string, string> = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia',
  credito: 'Crédito (fiado)',
};

/** Mientras se lee la base (un instante): nunca un recibo vacío. */
const FORMATO_RESPALDO: FormatoRecibo = {
  logo: null,
  encabezado: [{ texto: 'NegocIA POS', estilo: 'titulo' }],
  pie: [{ texto: '¡Gracias por su compra!', estilo: 'chico' }],
  origen: 'local',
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
  // PRP-029 · Fase 6: con la caja vinculada, el formato es el de la web
  // (Ajustes → Recibo), el último que bajó; sin vincular, el de la pestaña
  // Negocio. Mismo orden y medidas que el recibo de la web.
  const estado = useEstadoRecibo();
  const formato = estado?.formato ?? FORMATO_RESPALDO;
  const serie = useSerieCaja();
  const fila = { display: 'flex', justifyContent: 'space-between', margin: '2px 0' } as const;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
      <div className="w-full max-w-sm rounded-2xl bg-gray-900 p-6">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-lg font-semibold text-green-400">
            <Check size={17} /> Venta registrada
          </h3>
          <span className="text-sm text-gray-400">
            {formatoCOP(venta.total + (venta.propina ?? 0) + (venta.valorDomicilio ?? 0))}
          </span>
        </div>

        {/* Recibo: fondo blanco tipo ticket, fijo en ambos temas (escala neutral,
            no la de marca que cambia con claro/oscuro). Es lo único que se imprime (#recibo). */}
        <div
          id="recibo"
          className="mx-auto max-w-xs rounded-xl bg-[#fff] px-5 py-4 font-mono text-xs text-black"
        >
          <EncabezadoRecibo formato={formato} />
          <div style={{ textAlign: 'center', fontSize: '10px', marginBottom: '4px' }}>
            Recibo de venta {numeroVenta(venta.consecutivo, serie)}
          </div>
          <Divisor />
          <div style={{ margin: '2px 0' }}>{fechaHora(venta.fecha)}</div>
          {/* PRP-030: venta de mesa → la mesa y quien la atendió. */}
          {venta.mesaNombre && (
            <div style={{ margin: '2px 0', fontWeight: 'bold' }}>
              {venta.mesaNombre}
              {venta.meseroNombre ? ` · Mesero: ${venta.meseroNombre}` : ''}
            </div>
          )}
          {/* PRP-033: domicilio → quién lo llevó. */}
          {venta.canal === 'domicilio' && (
            <div style={{ margin: '2px 0', fontWeight: 'bold' }}>
              Domicilio{venta.domiciliarioNombre ? ` · ${venta.domiciliarioNombre}` : ''}
            </div>
          )}
          <div style={{ margin: '2px 0' }}>Atendió: {vendedorNombre}</div>
          {clienteNombre && (
            <div style={fila}>
              <span>Cliente:</span>
              <span>{clienteNombre}</span>
            </div>
          )}
          <Divisor />

          {venta.items.map((it, i) => (
            <div key={i}>
              <div style={{ fontWeight: 'bold', margin: '2px 0' }}>{it.nombre}</div>
              {/* PRP-030: opciones escogidas y texto del día, en letra pequeña. */}
              {it.detalle && <div style={{ fontSize: '10px', color: '#555', margin: '0 0 1px' }}>{it.detalle}</div>}
              <div style={{ ...fila, margin: '1px 0 4px' }}>
                <span>
                  {it.cantidad} × {formatoCOP(it.precioUnit)}
                </span>
                <span>{formatoCOP(it.cantidad * it.precioUnit)}</span>
              </div>
            </div>
          ))}

          <Divisor />
          <div style={fila}>
            <span>Pago:</span>
            <span>{forma?.nombre ?? METODO_LABEL[venta.metodoPago] ?? venta.metodoPago}</span>
          </div>
          {forma?.referencia && (
            <div style={{ fontSize: '10px', color: '#555', margin: '1px 0' }}>{forma.referencia}</div>
          )}
          <Divisor />
          {venta.canal === 'domicilio' ? (
            <TotalesDomicilio total={venta.total} valor={venta.valorDomicilio ?? 0} />
          ) : venta.mesaNombre ? (
            <TotalesMesa total={venta.total} propina={venta.propina ?? 0} />
          ) : (
            <div style={{ ...fila, fontWeight: 'bold', fontSize: '14px', margin: '4px 0' }}>
              <span>TOTAL</span>
              <span>{formatoCOP(venta.total)}</span>
            </div>
          )}
          <Divisor />
          <PieRecibo formato={formato} />
        </div>

        {/* PRP-032: fuera del recibo impreso. "Esperando transferencia de $Y" hasta que llegue;
            minimizar = cerrar este modal (la venta sigue en el panel "Esperando pago"). */}
        <EsperaTransferencia ventaId={venta.id} onMinimizar={onClose} />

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

/** PRP-030: cierre del recibo de una mesa. La propina es voluntaria y va aparte de la venta. */
function TotalesMesa({ total, propina }: { total: number; propina: number }) {
  const fila = { display: 'flex', justifyContent: 'space-between', margin: '2px 0' } as const;
  return (
    <>
      <div style={fila}>
        <span>Subtotal</span>
        <span>{formatoCOP(total)}</span>
      </div>
      <div style={fila}>
        <span>Propina voluntaria</span>
        <span>{propina > 0 ? formatoCOP(propina) : 'Sin propina'}</span>
      </div>
      <div style={{ ...fila, fontWeight: 'bold', fontSize: '14px', margin: '4px 0' }}>
        <span>TOTAL A PAGAR</span>
        <span>{formatoCOP(total + propina)}</span>
      </div>
    </>
  );
}

/** PRP-033: cierre del recibo de un domicilio. El valor del domicilio va aparte de los platos. */
function TotalesDomicilio({ total, valor }: { total: number; valor: number }) {
  const fila = { display: 'flex', justifyContent: 'space-between', margin: '2px 0' } as const;
  return (
    <>
      <div style={fila}>
        <span>Subtotal</span>
        <span>{formatoCOP(total)}</span>
      </div>
      <div style={fila}>
        <span>Domicilio</span>
        <span>{formatoCOP(valor)}</span>
      </div>
      <div style={{ ...fila, fontWeight: 'bold', fontSize: '14px', margin: '4px 0' }}>
        <span>TOTAL A PAGAR</span>
        <span>{formatoCOP(total + valor)}</span>
      </div>
    </>
  );
}
