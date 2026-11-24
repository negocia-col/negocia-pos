import { NOMBRE_UNIDAD, UNIDADES, esUnidad, type Unidad } from '../lib/unidades';

/** PRP-030 f6: interruptor "Es insumo (no se vende)". Solo en modo restaurante. */
export function InterruptorInsumo({
  esInsumo,
  onCambio,
}: {
  esInsumo: boolean;
  onCambio: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between rounded-xl bg-gray-800 px-4 py-2.5">
      <span className="flex flex-col">
        <span className="text-sm text-white">Es insumo (no se vende)</span>
        <span className="text-xs text-gray-400">
          {esInsumo
            ? 'Arroz, pollo, aceite… No sale en la carta; sale de la bodega por "Salida a cocina".'
            : 'Márcalo para lo que compras para cocinar, no para vender.'}
        </span>
      </span>
      <input
        type="checkbox"
        checked={esInsumo}
        onChange={(e) => onCambio(e.target.checked)}
        className="h-5 w-5 accent-green-500"
      />
    </label>
  );
}

interface CamposInsumoProps {
  unidad: Unidad;
  costo: string;
  stock: string;
  stockMin: string;
  /** Compra: lo que llegó ahora (se suma a lo que hay en bodega al guardar). */
  llego: string;
  onLlego: (v: string) => void;
  onUnidad: (u: Unidad) => void;
  onCosto: (v: string) => void;
  onStock: (v: string) => void;
  onStockMin: (v: string) => void;
  inputCls: string;
}

/** Unidad, costo por unidad, stock y mínimo de un insumo, todo en SU unidad. */
export function CamposInsumo(p: CamposInsumoProps) {
  const u = p.unidad;
  // Solo números, coma o punto (decimales en kg y l).
  const soloNumero = (v: string) => v.replace(/[^\d.,]/g, '');
  return (
    <>
      <SelectorUnidad unidad={u} onUnidad={p.onUnidad} inputCls={p.inputCls} />
      <Campo label={`Costo por ${u} (lo que te cuesta)`}>
        <input
          value={p.costo}
          onChange={(e) => p.onCosto(e.target.value.replace(/[^\d.,$\s]/g, ''))}
          inputMode="decimal"
          placeholder={u === 'kg' ? 'Ej: 4.000' : '0'}
          className={p.inputCls}
        />
      </Campo>
      <div className="grid grid-cols-2 gap-3">
        <Campo label={`Hay en bodega (${u})`}>
          <input
            value={p.stock}
            onChange={(e) => p.onStock(soloNumero(e.target.value))}
            inputMode="decimal"
            placeholder={u === 'kg' || u === 'l' ? 'Ej: 2,5' : '0'}
            className={p.inputCls}
          />
        </Campo>
        <Campo label={`Avisar cuando quede (${u})`}>
          <input
            value={p.stockMin}
            onChange={(e) => p.onStockMin(soloNumero(e.target.value))}
            inputMode="decimal"
            placeholder="0"
            className={p.inputCls}
          />
        </Campo>
      </div>
      <Campo label={`Compra: llegó ahora (${u}) — se suma a lo que hay`}>
        <input
          value={p.llego}
          onChange={(e) => p.onLlego(soloNumero(e.target.value))}
          inputMode="decimal"
          placeholder={u === 'kg' ? 'Ej: 10' : '0'}
          className={p.inputCls}
        />
      </Campo>
    </>
  );
}

function SelectorUnidad({ unidad, onUnidad, inputCls }: { unidad: Unidad; onUnidad: (u: Unidad) => void; inputCls: string }) {
  return (
    <Campo label="Se mide en">
      <select value={unidad} onChange={(e) => esUnidad(e.target.value) && onUnidad(e.target.value)} className={inputCls}>
        {UNIDADES.map((x) => (
          <option key={x} value={x}>
            {NOMBRE_UNIDAD[x]}
          </option>
        ))}
      </select>
    </Campo>
  );
}

function Campo({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-gray-400">{label}</span>
      {children}
    </label>
  );
}
