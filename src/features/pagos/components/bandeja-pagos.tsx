// PRP-032 · Fase 5b: la bandeja "Pagos recibidos" (los de hoy). Arriba las
// ventas que esperan su transferencia; luego los pagos sin venta (destacados),
// los ya asignados y los marcados como otro pago. Se abre con el botón "Pagos"
// del encabezado o desde un aviso.
import { useCallback, useEffect, useState } from 'react';
import { Clock, X } from 'lucide-react';
import { formatoCOP } from '@/shared/lib/format';
import { cerrarBandeja, usePagosStore } from '../store/pagos-store';
import { listarPagosDeHoy, listarVentasEsperando, type PagoBandeja, type VentaEsperando } from '../services/bandeja-repo';
import { motorPagos } from '../services/motor-pagos-caja';
import { FilaPago } from './fila-pago';

const hora = (d: Date) => d.toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });

function Titulo({ children }: { children: React.ReactNode }) {
  return <p className="mb-2 mt-5 text-xs uppercase tracking-wide text-gray-500">{children}</p>;
}

function VentasEsperando({ ventas }: { ventas: VentaEsperando[] }) {
  if (ventas.length === 0) return null;
  return (
    <>
      <Titulo>Ventas esperando transferencia (o con saldo)</Titulo>
      <div className="space-y-1">
        {ventas.map((v) => (
          <div key={v.id} className="flex items-center justify-between rounded-lg bg-gray-800 px-3 py-2 text-sm text-gray-300">
            <span className="flex items-center gap-2"><Clock size={14} className="text-amber-400" />{v.numero} · {hora(v.fecha)}</span>
            <span className="font-semibold">
              {v.pagado > 0 ? `falta ${formatoCOP(v.saldo)} de ${formatoCOP(v.monto)}` : formatoCOP(v.monto)}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

export function BandejaPagos() {
  const abierta = usePagosStore((s) => s.bandejaAbierta);
  const enFoco = usePagosStore((s) => s.enFoco);
  const version = usePagosStore((s) => s.version);
  const [pagos, setPagos] = useState<PagoBandeja[] | null>(null);
  const [ventas, setVentas] = useState<VentaEsperando[]>([]);
  const [abierto, setAbierto] = useState<string | null>(null);

  const cargar = useCallback(() => {
    Promise.all([listarPagosDeHoy(), listarVentasEsperando()])
      .then(([p, v]) => { setPagos(p); setVentas(v); })
      .catch(() => setPagos([]));
  }, []);

  useEffect(() => {
    if (abierta) cargar();
  }, [abierta, version, cargar]);
  useEffect(() => {
    if (abierta) setAbierto(enFoco);
  }, [abierta, enFoco]);

  if (!abierta) return null;
  const grupos = {
    pendiente: pagos?.filter((p) => p.estado === 'pendiente') ?? [],
    asignado: pagos?.filter((p) => p.estado === 'asignado') ?? [],
    sinVenta: pagos?.filter((p) => p.estado === 'sin_venta') ?? [],
  };
  const fila = (p: PagoBandeja) => (
    <FilaPago key={p.id} pago={p} abierto={abierto === p.id} onAbrir={() => setAbierto(abierto === p.id ? null : p.id)}
      onCambio={() => { setAbierto(null); cargar(); motorPagos.despertar(); }} />
  );

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50" onClick={cerrarBandeja}>
      <div className="h-full w-full max-w-lg overflow-auto bg-gray-950 p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-semibold text-white">Pagos recibidos hoy</h3>
          <button onClick={cerrarBandeja} className="rounded-lg p-1 text-gray-400 hover:bg-gray-800 hover:text-white"><X size={18} /></button>
        </div>
        <p className="mt-1 text-sm text-gray-400">Transferencias confirmadas por el correo del banco.</p>
        <VentasEsperando ventas={ventas} />
        {pagos === null && <p className="mt-6 text-sm text-gray-500">Cargando…</p>}
        {pagos?.length === 0 && <p className="mt-6 text-sm text-gray-500">Hoy no ha llegado ningún pago.</p>}
        {grupos.pendiente.length > 0 && <><Titulo>Sin venta asignada</Titulo><div className="space-y-2">{grupos.pendiente.map(fila)}</div></>}
        {grupos.asignado.length > 0 && <><Titulo>Asignados</Titulo><div className="space-y-2">{grupos.asignado.map(fila)}</div></>}
        {grupos.sinVenta.length > 0 && <><Titulo>Otros pagos (no son de una venta)</Titulo><div className="space-y-2">{grupos.sinVenta.map(fila)}</div></>}
      </div>
    </div>
  );
}
