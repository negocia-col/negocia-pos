import { Check } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  crearCotizacion,
  listarCotizaciones,
  convertirEnVenta,
  borrarCotizacion,
  type Cotizacion,
  type ItemCotizacion,
} from '../services/quotes-repo';
import { listarProductos, soloVendibles, type Producto } from '@/features/inventario/services/products-repo';
import { formatoCOP, fechaHora, numeroCotizacion } from '@/shared/lib/format';
import { useSerieCaja } from '@/features/sync/hooks/use-serie-caja';
import { useAuthStore } from '@/features/auth/store/auth-store';
import { QuotePdfModal } from './quote-pdf-modal';

const VIGENCIAS = [
  { label: 'Sin vencimiento', dias: 0 },
  { label: '8 días', dias: 8 },
  { label: '15 días', dias: 15 },
  { label: '30 días', dias: 30 },
];

export function QuotesView() {
  const vendedor = useAuthStore((s) => s.vendedorActivo);
  const [productos, setProductos] = useState<Producto[]>([]);
  const [cotizaciones, setCotizaciones] = useState<Cotizacion[]>([]);
  const [cargando, setCargando] = useState(true);
  const serie = useSerieCaja();

  // Constructor de la cotización
  const [clienteNombre, setClienteNombre] = useState('');
  const [productId, setProductId] = useState('');
  const [cantidad, setCantidad] = useState('');
  const [lineas, setLineas] = useState<ItemCotizacion[]>([]);
  const [diasVigencia, setDiasVigencia] = useState(0);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [pdf, setPdf] = useState<Cotizacion | null>(null);

  async function recargar() {
    setCargando(true);
    const [ps, cs] = await Promise.all([listarProductos().then(soloVendibles), listarCotizaciones()]);
    setProductos(ps);
    setCotizaciones(cs);
    setCargando(false);
  }
  useEffect(() => {
    recargar();
  }, []);

  const total = useMemo(
    () => lineas.reduce((acc, l) => acc + l.cantidad * l.precioUnit, 0),
    [lineas]
  );

  function agregarLinea() {
    setError(null);
    const prod = productos.find((p) => p.id === productId);
    const valor = Number(cantidad);
    if (!prod) return setError('Elige un producto');
    if (!valor || valor <= 0) return setError('Escribe una cantidad válida');

    setLineas((prev) => {
      const existe = prev.find((l) => l.productId === prod.id);
      if (existe) {
        return prev.map((l) =>
          l.productId === prod.id ? { ...l, cantidad: l.cantidad + valor } : l
        );
      }
      return [...prev, { productId: prod.id, nombre: prod.nombre, cantidad: valor, precioUnit: prod.precio }];
    });
    setProductId('');
    setCantidad('');
  }

  function quitarLinea(id: string) {
    setLineas((prev) => prev.filter((l) => l.productId !== id));
  }

  async function guardar() {
    setError(null);
    if (lineas.length === 0) return setError('Agrega al menos un producto');
    setGuardando(true);
    try {
      await crearCotizacion({ clienteNombre: clienteNombre.trim() || null, items: lineas, diasVigencia });
      setClienteNombre('');
      setLineas([]);
      setDiasVigencia(0);
      await recargar();
    } catch (e) {
      setError(String(e));
    } finally {
      setGuardando(false);
    }
  }

  async function convertir(c: Cotizacion) {
    await convertirEnVenta(c.id, vendedor?.id ?? null);
    await recargar();
  }

  async function eliminar(id: string) {
    await borrarCotizacion(id);
    await recargar();
  }

  return (
    <div className="mx-auto max-w-4xl p-6">
      <div className="mb-4">
        <h2 className="text-lg font-semibold text-white">Cotizaciones</h2>
        <p className="text-sm text-gray-500">
          Arma una oferta de precios para el cliente. No descuenta stock hasta convertirla en venta.
        </p>
      </div>

      {/* Constructor */}
      <div className="mb-5 rounded-xl border border-gray-800 bg-gray-900 p-4">
        <input
          value={clienteNombre}
          onChange={(e) => setClienteNombre(e.target.value)}
          placeholder="Cliente (opcional)"
          className="mb-3 w-full rounded-xl bg-gray-800 px-3 py-2.5 text-sm text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-green-500"
        />

        <div className="flex flex-wrap gap-2">
          <select
            value={productId}
            onChange={(e) => setProductId(e.target.value)}
            className="min-w-48 flex-1 rounded-xl bg-gray-800 px-3 py-2.5 text-sm text-white outline-none focus:ring-2 focus:ring-green-500"
          >
            <option value="">Elige un producto…</option>
            {productos.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre} ({formatoCOP(p.precio)})
              </option>
            ))}
          </select>
          <input
            value={cantidad}
            onChange={(e) => setCantidad(e.target.value.replace(/[^\d]/g, ''))}
            onKeyDown={(e) => e.key === 'Enter' && agregarLinea()}
            inputMode="numeric"
            placeholder="Cantidad"
            className="w-32 rounded-xl bg-gray-800 px-3 py-2.5 text-sm text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-green-500"
          />
          <button
            onClick={agregarLinea}
            className="rounded-xl bg-gray-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-gray-600"
          >
            Agregar
          </button>
        </div>

        {/* Líneas agregadas */}
        {lineas.length > 0 && (
          <div className="mt-3 flex flex-col gap-1.5">
            {lineas.map((l) => (
              <div
                key={l.productId}
                className="flex items-center justify-between rounded-xl bg-gray-800/60 px-3 py-2 text-sm"
              >
                <span className="text-white">
                  {l.nombre}
                  <span className="ml-2 text-gray-500">
                    {l.cantidad} × {formatoCOP(l.precioUnit)}
                  </span>
                </span>
                <div className="flex items-center gap-3">
                  <span className="font-semibold text-white">{formatoCOP(l.cantidad * l.precioUnit)}</span>
                  <button
                    onClick={() => quitarLinea(l.productId)}
                    className="text-gray-500 hover:text-red-400"
                    title="Quitar"
                  >
                    ✕
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Vigencia + total + guardar */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {VIGENCIAS.map((v) => (
            <button
              key={v.dias}
              onClick={() => setDiasVigencia(v.dias)}
              className={`rounded-xl px-3 py-1.5 text-xs font-medium transition-colors ${
                diasVigencia === v.dias
                  ? 'bg-green-600 text-ink'
                  : 'bg-gray-800 text-gray-400 hover:text-white'
              }`}
            >
              {v.label}
            </button>
          ))}
          <div className="ml-auto flex items-center gap-3">
            <span className="text-sm text-gray-400">Total</span>
            <span className="text-xl font-bold text-green-400">{formatoCOP(total)}</span>
            <button
              onClick={guardar}
              disabled={guardando || lineas.length === 0}
              className="rounded-xl bg-green-600 px-5 py-2.5 text-sm font-semibold text-ink hover:bg-green-500 disabled:opacity-40"
            >
              {guardando ? 'Guardando…' : 'Guardar cotización'}
            </button>
          </div>
        </div>
        {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
      </div>

      {/* Lista de cotizaciones */}
      {cargando ? (
        <p className="py-10 text-center text-sm text-gray-500">Cargando…</p>
      ) : cotizaciones.length === 0 ? (
        <p className="rounded-xl bg-gray-900 px-5 py-8 text-center text-sm text-gray-500">
          Aún no hay cotizaciones. Crea la primera arriba.
        </p>
      ) : (
        <div className="overflow-hidden rounded-xl border border-gray-800">
          <table className="w-full text-sm">
            <thead className="bg-gray-900 text-left text-xs uppercase text-gray-500">
              <tr>
                <th className="px-4 py-3 font-medium">No.</th>
                <th className="px-4 py-3 font-medium">Fecha</th>
                <th className="px-4 py-3 font-medium">Cliente</th>
                <th className="px-4 py-3 font-medium">Vigencia</th>
                <th className="px-4 py-3 font-medium">Estado</th>
                <th className="px-4 py-3 text-right font-medium">Total</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {cotizaciones.map((c) => (
                <tr key={c.id} className="border-t border-gray-800 bg-gray-950 hover:bg-gray-900/60">
                  <td className="px-4 py-3 font-mono text-xs text-gray-400">{numeroCotizacion(c.consecutivo, serie) || '—'}</td>
                  <td className="px-4 py-3 text-gray-400">{fechaHora(c.fecha)}</td>
                  <td className="px-4 py-3 text-white">{c.clienteNombre ?? '—'}</td>
                  <td className="px-4 py-3 text-gray-400">
                    {c.vigencia ? fechaHora(c.vigencia) : 'Sin vencimiento'}
                  </td>
                  <td className="px-4 py-3">
                    {c.convertidaASale ? (
                      <span className="rounded-full bg-green-900/40 px-2.5 py-0.5 text-xs text-green-400">
                        <Check size={12} className="inline" /> vendida
                      </span>
                    ) : (
                      <span className="rounded-full bg-gray-800 px-2.5 py-0.5 text-xs text-gray-400">
                        Pendiente
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right font-semibold text-white">
                    {formatoCOP(c.total)}
                    <span className="ml-1 text-xs font-normal text-gray-500">({c.items.length} ít.)</span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex justify-end gap-2">
                      <button
                        onClick={() => setPdf(c)}
                        className="rounded-xl bg-gray-800 px-3 py-1.5 text-xs text-gray-300 hover:bg-gray-700"
                      >
                        PDF
                      </button>
                      {!c.convertidaASale && (
                        <button
                          onClick={() => convertir(c)}
                          className="rounded-xl bg-gray-800 px-3 py-1.5 text-xs text-green-300 hover:bg-green-900/40"
                          title="Crear la venta y descontar el stock"
                        >
                          Convertir en venta
                        </button>
                      )}
                      <button
                        onClick={() => eliminar(c.id)}
                        className="rounded-xl bg-gray-800 px-2.5 py-1.5 text-xs text-gray-500 hover:bg-red-900/40 hover:text-red-400"
                        title="Borrar cotización"
                      >
                        ✕
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pdf && <QuotePdfModal cotizacion={pdf} onClose={() => setPdf(null)} />}
    </div>
  );
}
