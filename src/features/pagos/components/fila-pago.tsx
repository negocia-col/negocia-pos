// PRP-032 · Fase 5b: un pago en la bandeja. Pendiente: asignarlo a una venta
// de la lista (las que coinciden arriba), "Asignar a esa venta igual" si llegó
// por otro monto, o "Es otro pago" (sin venta, solo en esta caja).
import { useEffect, useState } from 'react';
import { formatoCOP } from '@/shared/lib/format';
import { nombreCorto, saldoDe } from '../lib/cruce-pagos';
import { ventasParaAsignar, type PagoBandeja, type VentaOpcion } from '../services/bandeja-repo';
import { asignarPagoAVenta, marcarSinVenta } from '../services/pagos-repo';

const hora = (d: Date) => d.toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });

interface Props {
  pago: PagoBandeja;
  abierto: boolean;
  onAbrir: () => void;
  /** Algo cambió: recargar la bandeja y subir la asignación. */
  onCambio: () => void;
}

function ListaVentas({ pago, onElegir }: { pago: PagoBandeja; onElegir: (v: VentaOpcion) => void }) {
  const [ventas, setVentas] = useState<VentaOpcion[] | null>(null);
  useEffect(() => {
    ventasParaAsignar(pago.id).then(setVentas).catch(() => setVentas([]));
  }, [pago.id]);
  if (!ventas) return <p className="mt-2 text-sm text-gray-500">Buscando ventas…</p>;
  if (ventas.length === 0) return <p className="mt-2 text-sm text-gray-500">No hay ventas de hoy sin pago.</p>;
  return (
    <div className="mt-2 max-h-64 space-y-1 overflow-auto">
      {ventas.map((v) => (
        <button key={v.id} onClick={() => onElegir(v)}
          className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm hover:bg-gray-700 ${
            v.coincide ? 'bg-green-900/40 text-green-200' : 'bg-gray-800 text-gray-300'
          }`}>
          <span>
            {v.numero} · {hora(new Date(v.fecha))} · {v.formaNombre ?? 'Sin forma'}
            {v.coincide && <span className="ml-2 rounded bg-green-600 px-1.5 text-xs font-semibold text-ink">Coincide</span>}
          </span>
          <span className="font-semibold">
            {(v.pagado ?? 0) > 0 ? `falta ${formatoCOP(saldoDe(v))} de ${formatoCOP(v.monto)}` : formatoCOP(v.monto)}
          </span>
        </button>
      ))}
    </div>
  );
}

export function FilaPago({ pago, abierto, onAbrir, onCambio }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const pendiente = pago.estado === 'pendiente';

  async function hacer(accion: () => Promise<void>) {
    setOcupado(true);
    setError(null);
    try {
      await accion();
      onCambio();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setOcupado(false);
    }
  }

  const estilo = pendiente
    ? pago.sugerida ? 'border-amber-400 bg-amber-950/60' : 'border-amber-600/60 bg-amber-950/30'
    : 'border-gray-800 bg-gray-900';
  return (
    <div className={`rounded-xl border px-4 py-3 ${estilo}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={`text-lg font-bold ${pendiente ? 'text-white' : 'text-gray-300'}`}>{formatoCOP(pago.monto)}</p>
          <p className="truncate text-sm text-gray-400">
            {nombreCorto(pago.remitente) || 'Sin nombre'} · {hora(pago.recibidoEn)} · {pago.formaNombre ?? pago.banco}
          </p>
          {pago.estado === 'asignado' && (
            <p className="mt-1 text-sm text-green-400">
              En {pago.destino}{pago.asignadoPor === 'auto' ? ' (automático)' : ''}
            </p>
          )}
          {pago.estadoVenta && <p className="text-sm text-gray-400">{pago.estadoVenta}</p>}
          {pago.estado === 'sin_venta' && <p className="mt-1 text-sm text-gray-500">Marcado como otro pago (no es de una venta)</p>}
          {pago.sugerida && (
            <p className="mt-1 text-sm font-medium text-amber-300">
              La venta {pago.sugerida.numero} era de {formatoCOP(pago.sugerida.monto)}
              {pago.sugerida.saldo !== pago.sugerida.monto && ` (le faltaban ${formatoCOP(pago.sugerida.saldo)})`}
              {pago.sugerida.tipo === 'abono'
                ? `: faltan ${formatoCOP(pago.sugerida.saldo - pago.monto)}`
                : `: sobran ${formatoCOP(pago.monto - pago.sugerida.saldo)}`}
            </p>
          )}
        </div>
        {pago.estado !== 'asignado' && (
          <div className="flex shrink-0 flex-col gap-1.5">
            {pago.sugerida && (
              <button disabled={ocupado} onClick={() => { const v = pago.sugerida; if (v) void hacer(() => asignarPagoAVenta(pago.id, v.id)); }}
                className="rounded-lg bg-amber-500 px-3 py-1.5 text-sm font-semibold text-ink hover:bg-amber-400 disabled:opacity-40">
                {pago.sugerida.tipo === 'abono' ? 'Es un abono de esta venta' : 'Asignar a esa venta igual'}
              </button>
            )}
            <button disabled={ocupado} onClick={onAbrir}
              className="rounded-lg bg-gray-700 px-3 py-1.5 text-sm text-white hover:bg-gray-600 disabled:opacity-40">
              {abierto ? 'Cerrar lista' : 'Asignar a una venta'}
            </button>
            {pendiente && (
              <button disabled={ocupado} onClick={() => hacer(() => marcarSinVenta(pago.id))}
                className="rounded-lg px-3 py-1.5 text-sm text-gray-400 hover:bg-gray-800 hover:text-gray-200 disabled:opacity-40">
                Es otro pago
              </button>
            )}
          </div>
        )}
      </div>
      {abierto && pago.estado !== 'asignado' && (
        <ListaVentas pago={pago} onElegir={(v) => hacer(() => asignarPagoAVenta(pago.id, v.id))} />
      )}
      {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
    </div>
  );
}
