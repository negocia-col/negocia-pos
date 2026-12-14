import { useEffect, useState } from 'react';
import { actividadPorVendedor, platosAnulados, type ActividadVendedor, type PlatoAnulado } from '../services/activity-repo';
import type { Periodo } from '@/features/reportes/services/reports-repo';
import { fechaHora, formatoCOP } from '@/shared/lib/format';
import { cierresSinTransferencia, type CierreSinTransferencia } from '@/features/pagos/services/espera-actividad-repo';

const PERIODOS: { id: Periodo; label: string }[] = [
  { id: 'hoy', label: 'Hoy' },
  { id: 'semana', label: 'Semana' },
  { id: 'mes', label: 'Mes' },
  { id: 'todo', label: 'Todo' },
];

export function ActivityView() {
  const [periodo, setPeriodo] = useState<Periodo>('hoy');
  const [filas, setFilas] = useState<ActividadVendedor[]>([]);
  const [cargando, setCargando] = useState(true);
  const [anulados, setAnulados] = useState<PlatoAnulado[]>([]);
  const [cierres, setCierres] = useState<CierreSinTransferencia[]>([]);

  useEffect(() => {
    let vivo = true;
    setCargando(true);
    Promise.all([actividadPorVendedor(periodo), platosAnulados(periodo), cierresSinTransferencia(periodo)]).then(([r, a, c]) => {
      if (vivo) {
        setFilas(r);
        setAnulados(a);
        setCierres(c);
        setCargando(false);
      }
    });
    return () => {
      vivo = false;
    };
  }, [periodo]);

  // Solo mostramos a quien hizo algo, para no llenar de ceros.
  const conActividad = filas.filter(
    (f) =>
      f.ventasNum > 0 ||
      f.abonosMonto > 0 ||
      f.gastosMonto > 0 ||
      f.devolucionesNum > 0 ||
      f.mermasNum > 0 ||
      f.cierresNum > 0
  );

  return (
    <div className="mx-auto max-w-4xl p-6">
      <div className="mb-4">
        <h2 className="text-lg font-semibold text-white">Actividad por vendedor</h2>
        <p className="text-sm text-gray-500">
          Qué hizo cada persona en el periodo: ventas, cobros, gastos y movimientos.
        </p>
      </div>

      <div className="mb-5 flex flex-wrap gap-2">
        {PERIODOS.map((p) => (
          <button
            key={p.id}
            onClick={() => setPeriodo(p.id)}
            className={`rounded-xl px-4 py-1.5 text-sm font-medium transition-colors ${
              periodo === p.id ? 'bg-green-600 text-ink' : 'bg-gray-800 text-gray-400 hover:text-white'
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>

      {cargando ? (
        <p className="py-10 text-center text-sm text-gray-500">Cargando…</p>
      ) : conActividad.length === 0 ? (
        <p className="py-10 text-center text-sm text-gray-500">
          Nadie registró movimientos en este periodo.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-gray-800">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-gray-800 bg-gray-900 text-left text-xs uppercase tracking-wide text-gray-500">
                <th className="px-4 py-3 font-medium">Vendedor</th>
                <th className="px-4 py-3 text-right font-medium">Ventas</th>
                <th className="px-4 py-3 text-right font-medium">Abonos</th>
                <th className="px-4 py-3 text-right font-medium">Gastos</th>
                <th className="px-4 py-3 text-right font-medium">Devol.</th>
                <th className="px-4 py-3 text-right font-medium">Mermas</th>
                <th className="px-4 py-3 text-right font-medium">Cierres</th>
              </tr>
            </thead>
            <tbody>
              {conActividad.map((f) => (
                <tr key={f.vendedorId} className="border-b border-gray-800 last:border-0">
                  <td className="px-4 py-3">
                    <span className="font-medium text-white">{f.nombre}</span>
                    <span className="ml-2 rounded-full bg-gray-800 px-2 py-0.5 text-xs text-gray-400">
                      {f.rol}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right text-white">
                    {formatoCOP(f.ventasMonto)}
                    <span className="ml-1 text-xs text-gray-500">({f.ventasNum})</span>
                  </td>
                  <td className="px-4 py-3 text-right text-gray-300">{formatoCOP(f.abonosMonto)}</td>
                  <td className="px-4 py-3 text-right text-gray-300">{formatoCOP(f.gastosMonto)}</td>
                  <td className="px-4 py-3 text-right text-gray-300">{f.devolucionesNum}</td>
                  <td className="px-4 py-3 text-right text-gray-300">{f.mermasNum}</td>
                  <td className="px-4 py-3 text-right text-gray-300">{f.cierresNum}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* PRP-030: platos ya enviados a cocina que se anularon con PIN de administrador. */}
      {!cargando && anulados.length > 0 && <TablaAnulados filas={anulados} />}
      {/* PRP-032: ventas que esperaban transferencia y se cerraron sin ella. */}
      {!cargando && cierres.length > 0 && <TablaCierres filas={cierres} />}
    </div>
  );
}

function TablaAnulados({ filas }: { filas: PlatoAnulado[] }) {
  return (
    <div className="mt-6">
      <h3 className="mb-2 text-sm font-semibold text-white">Platos anulados ({filas.length})</h3>
      <div className="overflow-x-auto rounded-xl border border-gray-800">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-gray-800 bg-gray-900 text-left text-xs uppercase tracking-wide text-gray-500">
              <th className="px-4 py-3 font-medium">Cuándo</th>
              <th className="px-4 py-3 font-medium">Mesa</th>
              <th className="px-4 py-3 font-medium">Plato</th>
              <th className="px-4 py-3 text-right font-medium">Valor</th>
              <th className="px-4 py-3 font-medium">Motivo</th>
              <th className="px-4 py-3 font-medium">Autorizó</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((f) => (
              <tr key={f.id} className="border-b border-gray-800 last:border-0">
                <td className="px-4 py-3 text-gray-400">{fechaHora(f.fecha)}</td>
                <td className="px-4 py-3 text-gray-300">{f.mesaNombre}</td>
                <td className="px-4 py-3 text-white">
                  {f.cantidad} × {f.plato}
                </td>
                <td className="px-4 py-3 text-right text-gray-300">{formatoCOP(f.valor)}</td>
                <td className="px-4 py-3 text-gray-300">{f.motivo}</td>
                <td className="px-4 py-3 text-gray-300">{f.autorizo}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function TablaCierres({ filas }: { filas: CierreSinTransferencia[] }) {
  return (
    <div className="mt-6">
      <h3 className="mb-2 text-sm font-semibold text-white">Ventas cerradas sin transferencia ({filas.length})</h3>
      <div className="overflow-x-auto rounded-xl border border-gray-800">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-gray-800 bg-gray-900 text-left text-xs uppercase tracking-wide text-gray-500">
              <th className="px-4 py-3 font-medium">Cuándo</th>
              <th className="px-4 py-3 font-medium">Venta</th>
              <th className="px-4 py-3 text-right font-medium">Valor</th>
              <th className="px-4 py-3 font-medium">Cómo</th>
              <th className="px-4 py-3 font-medium">Quién</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((f) => (
              <tr key={f.id} className="border-b border-gray-800 last:border-0">
                <td className="px-4 py-3 text-gray-400">{fechaHora(f.fecha)}</td>
                <td className="px-4 py-3 font-mono text-xs text-gray-300">{f.numero}</td>
                <td className="px-4 py-3 text-right text-gray-300">{formatoCOP(f.monto)}</td>
                <td className="px-4 py-3 text-gray-300">{f.como}</td>
                <td className="px-4 py-3 text-gray-300">{f.quien ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
