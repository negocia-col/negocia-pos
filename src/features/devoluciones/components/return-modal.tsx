import { useEffect, useMemo, useState } from 'react';
import {
  lineasDevolvibles,
  registrarDevolucion,
  type LineaDevolvible,
} from '../services/returns-repo';
import type { Venta } from '@/features/ventas/services/sales-repo';
import { useAuthStore } from '@/features/auth/store/auth-store';
import { formatoCOP, fechaHora, numeroVenta } from '@/shared/lib/format';
import { useSerieCaja } from '@/features/sync/hooks/use-serie-caja';

export function ReturnModal({
  venta,
  onClose,
  onDone,
}: {
  venta: Venta;
  onClose: () => void;
  onDone: () => void;
}) {
  const vendedor = useAuthStore((s) => s.vendedorActivo);
  const [lineas, setLineas] = useState<LineaDevolvible[]>([]);
  const [cargando, setCargando] = useState(true);
  const [cantidades, setCantidades] = useState<Record<string, number>>({});
  const [motivo, setMotivo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const serie = useSerieCaja();

  useEffect(() => {
    (async () => {
      setLineas(await lineasDevolvibles(venta.id));
      setCargando(false);
    })();
  }, [venta.id]);

  function cambiar(linea: LineaDevolvible, delta: number) {
    setCantidades((prev) => {
      // Por línea (no por producto): el mismo plato puede venir en dos líneas.
      const actual = prev[linea.saleItemId] ?? 0;
      const nuevo = Math.max(0, Math.min(linea.devolvible, actual + delta));
      return { ...prev, [linea.saleItemId]: nuevo };
    });
  }

  const totalDevolver = useMemo(
    () =>
      lineas.reduce(
        (acc, l) => acc + (cantidades[l.saleItemId] ?? 0) * l.precioUnit,
        0
      ),
    [lineas, cantidades]
  );

  const hayAlgo = Object.values(cantidades).some((c) => c > 0);

  async function confirmar() {
    setError(null);
    if (!hayAlgo) return setError('Elige al menos un producto a devolver');
    setGuardando(true);
    try {
      const items = lineas
        .map((l) => ({ saleItemId: l.saleItemId, productId: l.productId, cantidad: cantidades[l.saleItemId] ?? 0 }))
        .filter((it) => it.cantidad > 0);
      await registrarDevolucion(venta.id, items, motivo, vendedor?.id ?? null);
      onDone();
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6"
      onClick={onClose}
    >
      <div
        className="max-h-[85vh] w-full max-w-lg overflow-auto rounded-2xl bg-gray-900 p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between">
          <div>
            <h3 className="text-lg font-semibold text-white">Devolver productos</h3>
            <p className="text-sm text-gray-400">
              Venta {numeroVenta(venta.consecutivo, serie) || 'sin número'} · {fechaHora(venta.fecha)} · {formatoCOP(venta.total)}
            </p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-white">
            ✕
          </button>
        </div>

        {cargando ? (
          <p className="py-8 text-center text-sm text-gray-500">Cargando…</p>
        ) : lineas.length === 0 ? (
          <p className="py-8 text-center text-sm text-gray-500">
            Esta venta no tiene productos para devolver.
          </p>
        ) : (
          <>
            <div className="mb-4 flex flex-col gap-2">
              {lineas.map((l) => {
                const cant = cantidades[l.saleItemId] ?? 0;
                const agotado = l.devolvible <= 0;
                return (
                  <div
                    key={l.saleItemId}
                    className="flex items-center justify-between rounded-xl bg-gray-800/60 px-3 py-2.5"
                  >
                    <div>
                      <p className="text-sm font-medium text-white">{l.nombre}</p>
                      {l.detalle && <p className="text-xs text-gray-400">{l.detalle}</p>}
                      <p className="text-xs text-gray-500">
                        Vendidas: {l.vendidas}
                        {l.devueltas > 0 && ` · ya devueltas: ${l.devueltas}`} ·{' '}
                        {formatoCOP(l.precioUnit)} c/u
                      </p>
                    </div>
                    {agotado ? (
                      <span className="rounded-full bg-gray-800 px-2.5 py-1 text-xs text-gray-500">
                        Devuelto
                      </span>
                    ) : (
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => cambiar(l, -1)}
                          className="h-7 w-7 rounded-xl bg-gray-700 text-white hover:bg-gray-600"
                        >
                          −
                        </button>
                        <span className="w-6 text-center text-sm text-white">{cant}</span>
                        <button
                          onClick={() => cambiar(l, 1)}
                          className="h-7 w-7 rounded-xl bg-gray-700 text-white hover:bg-gray-600"
                        >
                          +
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <input
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Motivo (opcional): producto en mal estado, equivocación…"
              className="mb-3 w-full rounded-xl bg-gray-800 px-3 py-2.5 text-sm text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-green-500"
            />

            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm text-gray-400">Total a devolver</span>
              <span className="text-xl font-bold text-amber-400">{formatoCOP(totalDevolver)}</span>
            </div>

            {error && <p className="mb-3 text-sm text-red-400">{error}</p>}

            <button
              onClick={confirmar}
              disabled={guardando || !hayAlgo}
              className="w-full rounded-xl bg-amber-600 py-3 text-base font-semibold text-ink hover:bg-amber-500 disabled:opacity-40"
            >
              {guardando ? 'Devolviendo…' : 'Confirmar devolución'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
