// PRP-030 · Fase 3: los platos de la cuenta de una mesa. Lo no enviado se
// cambia y se quita libre; lo enviado solo se anula (con PIN de administrador).
import { useState } from 'react';
import { Ban, Send, X } from 'lucide-react';
import { formatoCOP } from '@/shared/lib/format';
import type { ItemCuenta } from '../lib/mesas';

interface Props {
  items: ItemCuenta[];
  onCantidad: (it: ItemCuenta, cantidad: number) => void;
  onNota: (it: ItemCuenta, nota: string) => void;
  onQuitar: (it: ItemCuenta) => void;
  onAnular: (it: ItemCuenta) => void;
}

export function LineasCuenta({ items, onCantidad, onNota, onQuitar, onAnular }: Props) {
  if (items.length === 0) {
    return <p className="py-10 text-center text-sm text-gray-600">Toca un plato de la carta para agregarlo a la mesa.</p>;
  }
  const borradores = items.filter((it) => it.estado === 'borrador');
  const enviados = items.filter((it) => it.estado !== 'borrador');
  return (
    <div className="flex flex-col gap-2">
      {borradores.length > 0 && (
        <p className="text-xs font-semibold uppercase tracking-wide text-amber-400">Sin enviar a cocina</p>
      )}
      {borradores.map((it) => (
        <LineaBorrador key={it.id} item={it} onCantidad={onCantidad} onNota={onNota} onQuitar={onQuitar} />
      ))}
      {enviados.length > 0 && (
        <p className="mt-2 flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-gray-500">
          <Send size={12} /> Enviado a cocina
        </p>
      )}
      {enviados.map((it) => (
        <LineaEnviada key={it.id} item={it} onAnular={onAnular} />
      ))}
    </div>
  );
}

function Encabezado({ item, tachado = false }: { item: ItemCuenta; tachado?: boolean }) {
  return (
    <div className={`min-w-0 flex-1 ${tachado ? 'line-through opacity-50' : ''}`}>
      <p className="truncate text-sm font-medium text-white">{item.nombre}</p>
      {item.detalle && <p className="text-xs text-gray-400">{item.detalle}</p>}
    </div>
  );
}

function LineaBorrador({
  item,
  onCantidad,
  onNota,
  onQuitar,
}: { item: ItemCuenta } & Pick<Props, 'onCantidad' | 'onNota' | 'onQuitar'>) {
  const [nota, setNota] = useState(item.nota ?? '');
  return (
    <div className="rounded-xl border border-amber-700/40 bg-gray-800 p-3">
      <div className="flex items-start gap-2">
        <Encabezado item={item} />
        <button onClick={() => onQuitar(item)} className="text-gray-500 hover:text-red-400" title="Quitar (aún no se envió)">
          <X size={16} />
        </button>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <button
          onClick={() => item.cantidad > 1 && onCantidad(item, item.cantidad - 1)}
          className="h-8 w-8 rounded-lg bg-gray-700 text-white hover:bg-gray-600"
        >
          −
        </button>
        <span className="w-6 text-center text-sm font-semibold text-white">{item.cantidad}</span>
        <button onClick={() => onCantidad(item, item.cantidad + 1)} className="h-8 w-8 rounded-lg bg-gray-700 text-white hover:bg-gray-600">
          +
        </button>
        <input
          value={nota}
          onChange={(e) => setNota(e.target.value)}
          onBlur={() => nota !== (item.nota ?? '') && onNota(item, nota)}
          placeholder="Nota: sin cebolla…"
          maxLength={120}
          className="min-w-0 flex-1 rounded-lg bg-gray-900 px-2 py-1.5 text-xs text-gray-200 outline-none focus:ring-1 focus:ring-green-500"
        />
        <span className="w-20 text-right text-sm text-white">{formatoCOP(item.cantidad * item.precioUnit)}</span>
      </div>
    </div>
  );
}

function LineaEnviada({ item, onAnular }: { item: ItemCuenta; onAnular: Props['onAnular'] }) {
  const anulado = item.estado === 'anulado';
  return (
    <div className={`flex items-start gap-2 rounded-xl bg-gray-800/60 p-3 ${anulado ? 'opacity-70' : ''}`}>
      <span className={`text-sm font-semibold text-white ${anulado ? 'line-through opacity-50' : ''}`}>{item.cantidad}×</span>
      <div className="min-w-0 flex-1">
        <Encabezado item={item} tachado={anulado} />
        {item.nota && <p className="text-xs text-green-400">Nota: {item.nota}</p>}
        {anulado && <p className="text-xs font-semibold text-red-400">ANULADO</p>}
      </div>
      <span className={`text-sm text-white ${anulado ? 'line-through opacity-50' : ''}`}>
        {formatoCOP(item.cantidad * item.precioUnit)}
      </span>
      {!anulado && (
        <button onClick={() => onAnular(item)} className="text-gray-500 hover:text-red-400" title="Anular (PIN de administrador)">
          <Ban size={15} />
        </button>
      )}
    </div>
  );
}
