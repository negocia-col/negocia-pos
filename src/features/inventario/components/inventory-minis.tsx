// Inventario en miniaturas: la foto manda, para reconocer el producto de un vistazo.
import { AlertTriangle } from 'lucide-react';
import { formatoCOP } from '@/shared/lib/format';
import { costoPorUnidad, formatoCantidad } from '../lib/unidades';
import type { Producto } from '../services/products-repo';

export type TamanoMini = 'pequena' | 'mediana' | 'grande';

/** Ancho mínimo de cada tarjeta: de él sale cuántos productos caben por fila. */
export const ANCHO_MINI: Record<TamanoMini, number> = { pequena: 110, mediana: 160, grande: 230 };
export const NOMBRE_TAMANO: Record<TamanoMini, string> = { pequena: 'Pequeñas', mediana: 'Medianas', grande: 'Grandes' };

export function InventoryMinis({
  productos,
  fotos,
  tamano,
  resaltado,
  onEditar,
  onActivar,
}: {
  productos: Producto[];
  fotos: Map<string, string>;
  tamano: TamanoMini;
  resaltado: string | null;
  onEditar: (p: Producto) => void;
  onActivar: (p: Producto) => void;
}) {
  const chica = tamano === 'pequena';
  return (
    <div
      className="grid gap-3"
      style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${ANCHO_MINI[tamano]}px, 1fr))` }}
    >
      {productos.map((p) => {
        const foto = fotos.get(p.id);
        return (
          <div
            key={p.id}
            className={`flex flex-col overflow-hidden rounded-xl border transition-colors ${
              resaltado === p.id ? 'border-green-500 bg-green-900/40' : 'border-gray-800 bg-gray-950 hover:border-gray-600'
            } ${!p.activo ? 'opacity-50' : ''}`}
          >
            <button onClick={() => onEditar(p)} className="text-left" title="Editar">
              <div className="relative flex aspect-square w-full items-center justify-center bg-gray-800">
                {foto ? (
                  <img src={foto} alt={p.nombre} className="h-full w-full object-cover" />
                ) : (
                  <span className={`font-semibold text-gray-500 ${chica ? 'text-2xl' : 'text-4xl'}`}>
                    {p.nombre.trim().charAt(0).toUpperCase() || '?'}
                  </span>
                )}
                {p.manejaStock && (
                  <span
                    className={`absolute right-1 top-1 rounded-md px-1.5 py-0.5 text-[11px] font-bold ${
                      p.bajoStock ? 'bg-amber-500 text-black' : 'bg-black/70 text-white'
                    }`}
                  >
                    {p.bajoStock && <AlertTriangle size={10} className="mr-0.5 inline" />}
                    {p.esInsumo ? formatoCantidad(p.stock, p.unidad) : p.stock}
                  </span>
                )}
              </div>
              <div className="px-2 pb-1 pt-2">
                <p className={`line-clamp-2 font-medium text-white ${chica ? 'text-xs' : 'text-sm'} ${!p.activo ? 'line-through' : ''}`}>
                  {p.nombre}
                </p>
                <p className={`mt-0.5 font-semibold text-green-400 ${chica ? 'text-xs' : 'text-sm'}`}>
                  {p.esInsumo ? formatoCOP(costoPorUnidad(p.costo, p.unidad)) : formatoCOP(p.precio)}
                  {p.esInsumo && <span className="text-xs font-normal text-gray-500"> / {p.unidad}</span>}
                </p>
              </div>
            </button>
            {!chica && (
              <div className="mt-auto flex gap-1.5 px-2 pb-2 pt-1">
                <button onClick={() => onEditar(p)} className="flex-1 rounded-lg bg-gray-800 py-1 text-xs text-gray-300 hover:bg-gray-700">
                  Editar
                </button>
                <button
                  onClick={() => onActivar(p)}
                  className={`flex-1 rounded-lg bg-gray-800 py-1 text-xs hover:bg-gray-700 ${p.activo ? 'text-red-400' : 'text-green-400'}`}
                >
                  {p.activo ? 'Desactivar' : 'Reactivar'}
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
