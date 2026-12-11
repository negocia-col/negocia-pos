// Piezas de la pantalla de ventas: la tarjeta del catálogo y la línea del carrito.
import { formatoCOP } from '@/shared/lib/format';
import type { Producto } from '@/features/inventario/services/products-repo';
import type { ItemCarrito } from '../services/sales-repo';

export function ProductoCard({
  producto,
  disponible,
  onClick,
}: {
  producto: Producto;
  disponible: number;
  onClick: () => void;
}) {
  const agotado = disponible <= 0;
  return (
    <button
      onClick={onClick}
      disabled={agotado}
      className={`flex flex-col rounded-xl border border-gray-800 p-3 text-left transition-colors ${
        agotado ? 'cursor-not-allowed opacity-40' : 'bg-gray-950 hover:border-green-600 hover:bg-gray-900'
      }`}
    >
      <p className="line-clamp-2 text-sm font-medium text-white">{producto.nombre}</p>
      <p className="mt-1 text-base font-semibold text-green-400">{formatoCOP(producto.precio)}</p>
      <p className={`mt-0.5 text-xs ${producto.bajoStock ? 'text-amber-400' : 'text-gray-500'}`}>
        {!producto.manejaStock ? '\u00a0' : agotado ? 'Sin stock' : `Stock: ${disponible}`}
      </p>
    </button>
  );
}

/** Miniatura del producto en el carrito; sin foto, la inicial del nombre. */
function Miniatura({ foto, nombre, cantidad }: { foto?: string; nombre: string; cantidad: number }) {
  return (
    <div className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-gray-700">
      {foto ? (
        <img src={foto} alt={nombre} className="h-full w-full object-cover" />
      ) : (
        <span className="text-lg font-semibold text-gray-400">{nombre.trim().charAt(0).toUpperCase() || '?'}</span>
      )}
      {cantidad > 1 && (
        <span className="absolute bottom-0 right-0 rounded-tl-md bg-green-600 px-1 py-0.5 text-[10px] font-bold leading-none text-white">
          ×{cantidad}
        </span>
      )}
    </div>
  );
}

export function CartRow({
  item,
  foto,
  onMas,
  onMenos,
  onQuitar,
  onPrecio,
  onUsarLista,
}: {
  item: ItemCarrito;
  /** Foto reducida del producto (data URL), si ya se bajó. */
  foto?: string;
  onMas: () => void;
  onMenos: () => void;
  onQuitar: () => void;
  onPrecio: (precio: number) => void;
  onUsarLista: () => void;
}) {
  return (
    <div className="rounded-xl bg-gray-800/60 px-3 py-2.5">
      <div className="flex items-start justify-between gap-2">
        <Miniatura foto={foto} nombre={item.nombre} cantidad={item.cantidad} />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-white">{item.nombre}</p>
          {/* PRP-030: opciones escogidas y texto del día, en letra pequeña. */}
          {item.detalle && <p className="text-xs text-gray-400">{item.detalle}</p>}
        </div>
        <button onClick={onQuitar} className="text-xs text-gray-500 hover:text-red-400">
          ✕
        </button>
      </div>
      {item.precioDicho && item.precioLista !== undefined && item.precioLista !== item.precioUnit && (
        <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-amber-700/50 bg-amber-900/20 px-2 py-1.5 text-xs text-amber-300">
          <span>
            Dijiste {formatoCOP(item.precioUnit)}, en inventario está a {formatoCOP(item.precioLista)}
          </span>
          <button
            onClick={onUsarLista}
            className="shrink-0 rounded-md bg-amber-700/40 px-2 py-1 font-medium hover:bg-amber-700/60"
          >
            Usar {formatoCOP(item.precioLista)}
          </button>
        </div>
      )}
      <div className="mt-2 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <button
            onClick={onMenos}
            className="h-7 w-7 rounded-xl bg-gray-700 text-white hover:bg-gray-600"
          >
            −
          </button>
          <span className="w-6 text-center text-sm text-white">{item.cantidad}</span>
          <button
            onClick={onMas}
            className="h-7 w-7 rounded-xl bg-gray-700 text-white hover:bg-gray-600"
          >
            +
          </button>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="number"
            min={0}
            value={item.precioUnit}
            onChange={(e) => onPrecio(Math.max(0, Number(e.target.value) || 0))}
            title="Precio por unidad"
            className="w-20 rounded-lg bg-gray-700 px-2 py-1 text-right text-xs text-white outline-none focus:ring-2 focus:ring-green-500"
          />
          <span className="w-20 text-right text-sm font-semibold text-white">
            {formatoCOP(item.cantidad * item.precioUnit)}
          </span>
        </div>
      </div>
    </div>
  );
}
