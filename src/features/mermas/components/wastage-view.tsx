import { useEffect, useState } from 'react';
import {
  registrarMerma,
  listarMermas,
  borrarMerma,
  MOTIVOS_MERMA,
  type Merma,
} from '../services/wastage-repo';
import { listarProductos, soloVendibles, type Producto } from '@/features/inventario/services/products-repo';
import { fechaHora } from '@/shared/lib/format';
import { useAuthStore } from '@/features/auth/store/auth-store';

export function WastageView() {
  const vendedor = useAuthStore((s) => s.vendedorActivo);
  const [productos, setProductos] = useState<Producto[]>([]);
  const [mermas, setMermas] = useState<Merma[]>([]);
  const [cargando, setCargando] = useState(true);

  const [productId, setProductId] = useState('');
  const [cantidad, setCantidad] = useState('');
  const [motivo, setMotivo] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function recargar() {
    setCargando(true);
    // PRP-030 f6: un insumo (en gramos/ml) sale por "Salida a cocina", no por merma.
    const [ps, ms] = await Promise.all([listarProductos().then(soloVendibles), listarMermas()]);
    setProductos(ps);
    setMermas(ms);
    setCargando(false);
  }
  useEffect(() => {
    recargar();
  }, []);

  async function guardar() {
    setError(null);
    const valor = Number(cantidad);
    if (!productId) return setError('Elige un producto');
    if (!valor || valor <= 0) return setError('Escribe una cantidad válida');
    setGuardando(true);
    try {
      await registrarMerma({ productId, cantidad: valor, motivo }, vendedor?.id ?? null);
      setProductId('');
      setCantidad('');
      setMotivo('');
      await recargar();
    } catch (e) {
      setError(String(e));
    } finally {
      setGuardando(false);
    }
  }

  async function eliminar(id: string) {
    await borrarMerma(id);
    await recargar();
  }

  return (
    <div className="mx-auto max-w-4xl p-6">
      <div className="mb-4">
        <h2 className="text-lg font-semibold text-white">Mermas</h2>
        <p className="text-sm text-gray-500">
          Producto dañado, vencido o perdido que sale del inventario sin venderse.
        </p>
      </div>

      {/* Formulario de registro */}
      <div className="mb-5 rounded-xl border border-gray-800 bg-gray-900 p-4">
        <div className="mb-3 flex flex-wrap gap-2">
          {MOTIVOS_MERMA.map((m) => (
            <button
              key={m}
              onClick={() => setMotivo(m)}
              className={`rounded-xl px-3 py-1.5 text-xs font-medium transition-colors ${
                motivo === m
                  ? 'bg-amber-600 text-ink'
                  : 'bg-gray-800 text-gray-400 hover:text-white'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <select
            value={productId}
            onChange={(e) => setProductId(e.target.value)}
            className="min-w-48 flex-1 rounded-xl bg-gray-800 px-3 py-2.5 text-sm text-white outline-none focus:ring-2 focus:ring-amber-500"
          >
            <option value="">Elige un producto…</option>
            {productos.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre}{p.manejaStock ? ` (stock ${p.stock})` : ''}
              </option>
            ))}
          </select>
          <input
            value={cantidad}
            onChange={(e) => setCantidad(e.target.value.replace(/[^\d]/g, ''))}
            onKeyDown={(e) => e.key === 'Enter' && guardar()}
            inputMode="numeric"
            placeholder="Cantidad"
            className="w-32 rounded-xl bg-gray-800 px-3 py-2.5 text-sm text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-amber-500"
          />
          <input
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && guardar()}
            placeholder="Motivo"
            className="w-40 rounded-xl bg-gray-800 px-3 py-2.5 text-sm text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-amber-500"
          />
          <button
            onClick={guardar}
            disabled={guardando}
            className="rounded-xl bg-amber-600 px-5 py-2.5 text-sm font-semibold text-ink hover:bg-amber-500 disabled:opacity-40"
          >
            {guardando ? 'Guardando…' : 'Registrar merma'}
          </button>
        </div>
        {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
      </div>

      {/* Lista */}
      {cargando ? (
        <p className="py-10 text-center text-sm text-gray-500">Cargando…</p>
      ) : mermas.length === 0 ? (
        <p className="rounded-xl bg-gray-900 px-5 py-8 text-center text-sm text-gray-500">
          Aún no hay mermas registradas. Registra la primera arriba.
        </p>
      ) : (
        <div className="overflow-hidden rounded-xl border border-gray-800">
          <table className="w-full text-sm">
            <thead className="bg-gray-900 text-left text-xs uppercase text-gray-500">
              <tr>
                <th className="px-4 py-3 font-medium">Fecha</th>
                <th className="px-4 py-3 font-medium">Producto</th>
                <th className="px-4 py-3 font-medium">Motivo</th>
                <th className="px-4 py-3 font-medium">Registró</th>
                <th className="px-4 py-3 text-right font-medium">Cantidad</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {mermas.map((m) => (
                <tr key={m.id} className="border-t border-gray-800 bg-gray-950 hover:bg-gray-900/60">
                  <td className="px-4 py-3 text-gray-400">{fechaHora(m.fecha)}</td>
                  <td className="px-4 py-3 text-white">{m.productoNombre}</td>
                  <td className="px-4 py-3">
                    {m.motivo ? (
                      <span className="rounded-full bg-gray-800 px-2.5 py-0.5 text-xs text-gray-300">
                        {m.motivo}
                      </span>
                    ) : (
                      <span className="text-gray-600">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-gray-400">{m.vendedorNombre ?? '—'}</td>
                  <td className="px-4 py-3 text-right font-semibold text-amber-400">−{m.cantidad}</td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => eliminar(m.id)}
                      className="rounded-xl bg-gray-800 px-2.5 py-1.5 text-xs text-gray-500 hover:bg-red-900/40 hover:text-red-400"
                      title="Borrar merma y devolver el stock"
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
