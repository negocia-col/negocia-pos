import { useEffect, useMemo, useState } from 'react';
import {
  registrarGasto,
  listarGastos,
  borrarGasto,
  CATEGORIAS_GASTO,
  type Gasto,
} from '../services/expenses-repo';
import { formatoCOP, fechaHora, numeroGasto } from '@/shared/lib/format';
import { useSerieCaja } from '@/features/sync/hooks/use-serie-caja';
import { useAuthStore } from '@/features/auth/store/auth-store';

type Periodo = 'hoy' | 'semana' | 'mes' | 'todo';

const PERIODOS: { valor: Periodo; etiqueta: string }[] = [
  { valor: 'hoy', etiqueta: 'Hoy' },
  { valor: 'semana', etiqueta: 'Semana' },
  { valor: 'mes', etiqueta: 'Mes' },
  { valor: 'todo', etiqueta: 'Todo' },
];

/** ¿La fecha cae dentro del periodo elegido? (semana = últimos 7 días). */
function enPeriodo(fecha: Date, periodo: Periodo): boolean {
  const ahora = new Date();
  if (periodo === 'todo') return true;
  if (periodo === 'hoy') return fecha.toDateString() === ahora.toDateString();
  if (periodo === 'mes')
    return fecha.getMonth() === ahora.getMonth() && fecha.getFullYear() === ahora.getFullYear();
  const hace7 = new Date(ahora);
  hace7.setDate(ahora.getDate() - 7);
  return fecha >= hace7;
}

export function ExpensesView() {
  const vendedor = useAuthStore((s) => s.vendedorActivo);
  const [gastos, setGastos] = useState<Gasto[]>([]);
  const [cargando, setCargando] = useState(true);
  const serie = useSerieCaja();
  const [periodo, setPeriodo] = useState<Periodo>('hoy');

  const [categoria, setCategoria] = useState('');
  const [monto, setMonto] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function recargar() {
    setCargando(true);
    setGastos(await listarGastos());
    setCargando(false);
  }
  useEffect(() => {
    recargar();
  }, []);

  const visibles = useMemo(
    () => gastos.filter((g) => enPeriodo(g.fecha, periodo)),
    [gastos, periodo]
  );
  const totalPeriodo = useMemo(() => visibles.reduce((a, g) => a + g.monto, 0), [visibles]);
  const etiquetaPeriodo = PERIODOS.find((p) => p.valor === periodo)?.etiqueta ?? '';

  async function guardar() {
    setError(null);
    const valor = Number(monto);
    if (!categoria.trim()) return setError('Elige o escribe una categoría');
    if (!valor || valor <= 0) return setError('Escribe un monto válido');
    setGuardando(true);
    try {
      await registrarGasto({ categoria, monto: valor, descripcion }, vendedor?.id ?? null);
      setCategoria('');
      setMonto('');
      setDescripcion('');
      await recargar();
    } catch (e) {
      setError(String(e));
    } finally {
      setGuardando(false);
    }
  }

  async function eliminar(id: string) {
    await borrarGasto(id);
    await recargar();
  }

  return (
    <div className="mx-auto max-w-4xl p-6">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-semibold text-white">Gastos</h2>
        <div className="rounded-xl bg-gray-900 px-4 py-2 text-right">
          <p className="text-xs text-gray-500">Gastado · {etiquetaPeriodo}</p>
          <p className="text-lg font-bold text-red-400">{formatoCOP(totalPeriodo)}</p>
        </div>
      </div>

      {/* Formulario de registro */}
      <div className="mb-5 rounded-xl border border-gray-800 bg-gray-900 p-4">
        <div className="mb-3 flex flex-wrap gap-2">
          {CATEGORIAS_GASTO.map((c) => (
            <button
              key={c}
              onClick={() => setCategoria(c)}
              className={`rounded-xl px-3 py-1.5 text-xs font-medium transition-colors ${
                categoria === c
                  ? 'bg-green-600 text-ink'
                  : 'bg-gray-800 text-gray-400 hover:text-white'
              }`}
            >
              {c}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            value={categoria}
            onChange={(e) => setCategoria(e.target.value)}
            placeholder="Categoría"
            className="w-40 rounded-xl bg-gray-800 px-3 py-2.5 text-sm text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-green-500"
          />
          <input
            value={monto}
            onChange={(e) => setMonto(e.target.value.replace(/[^\d]/g, ''))}
            onKeyDown={(e) => e.key === 'Enter' && guardar()}
            inputMode="numeric"
            placeholder="Monto"
            className="w-32 rounded-xl bg-gray-800 px-3 py-2.5 text-sm text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-green-500"
          />
          <input
            value={descripcion}
            onChange={(e) => setDescripcion(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && guardar()}
            placeholder="Descripción (opcional)"
            className="min-w-40 flex-1 rounded-xl bg-gray-800 px-3 py-2.5 text-sm text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-green-500"
          />
          <button
            onClick={guardar}
            disabled={guardando}
            className="rounded-xl bg-green-600 px-5 py-2.5 text-sm font-semibold text-ink hover:bg-green-500 disabled:opacity-40"
          >
            {guardando ? 'Guardando…' : 'Registrar gasto'}
          </button>
        </div>
        {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
      </div>

      {/* Filtro por periodo */}
      <div className="mb-3 flex gap-1">
        {PERIODOS.map((p) => (
          <button
            key={p.valor}
            onClick={() => setPeriodo(p.valor)}
            className={`rounded-xl px-3 py-1.5 text-sm transition-colors ${
              periodo === p.valor ? 'bg-gray-800 text-white' : 'text-gray-400 hover:text-white'
            }`}
          >
            {p.etiqueta}
          </button>
        ))}
      </div>

      {/* Lista */}
      {cargando ? (
        <p className="py-10 text-center text-sm text-gray-500">Cargando…</p>
      ) : visibles.length === 0 ? (
        <p className="rounded-xl bg-gray-900 px-5 py-8 text-center text-sm text-gray-500">
          {gastos.length === 0
            ? 'Aún no hay gastos registrados. Registra el primero arriba.'
            : 'No hay gastos en este periodo.'}
        </p>
      ) : (
        <div className="overflow-hidden rounded-xl border border-gray-800">
          <table className="w-full text-sm">
            <thead className="bg-gray-900 text-left text-xs uppercase text-gray-500">
              <tr>
                <th className="px-4 py-3 font-medium">No.</th>
                <th className="px-4 py-3 font-medium">Fecha</th>
                <th className="px-4 py-3 font-medium">Categoría</th>
                <th className="px-4 py-3 font-medium">Descripción</th>
                <th className="px-4 py-3 font-medium">Registró</th>
                <th className="px-4 py-3 text-right font-medium">Monto</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {visibles.map((g) => (
                <tr key={g.id} className="border-t border-gray-800 bg-gray-950 hover:bg-gray-900/60">
                  <td className="px-4 py-3 font-mono text-xs text-gray-400">{numeroGasto(g.consecutivo, serie) || '—'}</td>
                  <td className="px-4 py-3 text-gray-400">{fechaHora(g.fecha)}</td>
                  <td className="px-4 py-3">
                    <span className="rounded-full bg-gray-800 px-2.5 py-0.5 text-xs text-gray-300">
                      {g.categoria}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-gray-400">{g.descripcion ?? '—'}</td>
                  <td className="px-4 py-3 text-gray-400">{g.vendedorNombre ?? '—'}</td>
                  <td className="px-4 py-3 text-right font-semibold text-red-400">
                    {formatoCOP(g.monto)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => eliminar(g.id)}
                      className="rounded-xl bg-gray-800 px-2.5 py-1.5 text-xs text-gray-500 hover:bg-red-900/40 hover:text-red-400"
                      title="Borrar gasto"
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
