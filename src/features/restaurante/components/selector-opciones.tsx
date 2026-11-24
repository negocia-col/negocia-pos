// PRP-030 · Fase 2: al agregar un plato con opciones, la caja pregunta qué
// escogió el cliente. Botones grandes (no listas desplegables); solo lo que hay hoy.
import { useMemo, useState } from 'react';
import { formatoCOP } from '@/shared/lib/format';
import {
  armarLinea,
  errorDeSeleccion,
  opcionesDeHoy,
  tocarOpcion,
  type GrupoOpciones,
  type LineaConOpciones,
  type Seleccion,
} from '../lib/opciones';

interface Props {
  plato: { nombre: string; precio: number; textoDelDia: string | null };
  grupos: GrupoOpciones[];
  cantidadInicial?: number;
  onConfirmar: (linea: LineaConOpciones, cantidad: number) => void;
  onCancelar: () => void;
}

/** Lo escogido de entrada: en un grupo obligatorio con una sola opción hoy, esa. */
function seleccionInicial(grupos: GrupoOpciones[]): Seleccion {
  const sel: Seleccion = {};
  for (const g of grupos) {
    const hoy = opcionesDeHoy(g);
    if (g.obligatorio && hoy.length === 1) sel[g.id] = [hoy[0].id];
  }
  return sel;
}

export function SelectorOpciones({ plato, grupos, cantidadInicial = 1, onConfirmar, onCancelar }: Props) {
  const [sel, setSel] = useState<Seleccion>(() => seleccionInicial(grupos));
  const [cantidad, setCantidad] = useState(Math.max(1, Math.trunc(cantidadInicial)));
  const error = errorDeSeleccion(grupos, sel);
  const precioUnit = useMemo(
    () => grupos.flatMap((g) => g.opciones.filter((o) => (sel[g.id] ?? []).includes(o.id))).reduce((a, o) => a + o.precioExtra, plato.precio),
    [grupos, sel, plato.precio]
  );

  function confirmar() {
    if (error) return;
    onConfirmar(armarLinea(plato, grupos, sel), cantidad);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6" onClick={onCancelar}>
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-2xl bg-gray-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-gray-800 px-6 py-4">
          <div>
            <h3 className="text-xl font-semibold text-white">{plato.nombre}</h3>
            <p className="text-sm text-gray-400">
              {formatoCOP(plato.precio)}
              {plato.textoDelDia && <span className="ml-2 text-green-400">· {plato.textoDelDia}</span>}
            </p>
          </div>
          <button onClick={onCancelar} className="text-gray-400 hover:text-white" aria-label="Cerrar">
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-auto px-6 py-4">
          {grupos.map((g) => (
            <GrupoBotones key={g.id} grupo={g} escogidas={sel[g.id] ?? []} onTocar={(id) => setSel((s) => tocarOpcion(s, g, id))} />
          ))}
        </div>

        <div className="flex items-center gap-3 border-t border-gray-800 px-6 py-4">
          <div className="flex items-center gap-2">
            <button onClick={() => setCantidad((c) => Math.max(1, c - 1))} className="h-11 w-11 rounded-xl bg-gray-800 text-lg text-white hover:bg-gray-700">
              −
            </button>
            <span className="w-8 text-center text-lg font-semibold text-white">{cantidad}</span>
            <button onClick={() => setCantidad((c) => c + 1)} className="h-11 w-11 rounded-xl bg-gray-800 text-lg text-white hover:bg-gray-700">
              +
            </button>
          </div>
          <div className="flex-1 text-right text-sm text-amber-400">{error}</div>
          <button
            onClick={confirmar}
            disabled={error !== null}
            className="rounded-xl bg-green-600 px-6 py-3.5 text-base font-semibold text-ink hover:bg-green-500 disabled:opacity-40"
          >
            Agregar · {formatoCOP(precioUnit * cantidad)}
          </button>
        </div>
      </div>
    </div>
  );
}

function GrupoBotones({
  grupo,
  escogidas,
  onTocar,
}: {
  grupo: GrupoOpciones;
  escogidas: string[];
  onTocar: (opcionId: string) => void;
}) {
  const hoy = opcionesDeHoy(grupo);
  const regla = grupo.maxEscoger === 1 ? 'escoge 1' : `hasta ${grupo.maxEscoger}`;
  const lleno = escogidas.length >= grupo.maxEscoger && grupo.maxEscoger > 1;
  return (
    <div className="mb-4">
      <p className="mb-2 text-sm font-semibold text-white">
        {grupo.nombre}{' '}
        <span className={`text-xs font-normal ${grupo.obligatorio ? 'text-amber-400' : 'text-gray-500'}`}>
          {grupo.obligatorio ? 'Obligatorio' : 'Opcional'} · {regla}
        </span>
      </p>
      {hoy.length === 0 ? (
        <p className="text-sm text-gray-500">Hoy no hay opciones de {grupo.nombre.toLowerCase()}.</p>
      ) : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {hoy.map((o) => {
            const activa = escogidas.includes(o.id);
            return (
              <button
                key={o.id}
                onClick={() => onTocar(o.id)}
                disabled={!activa && lleno}
                aria-pressed={activa}
                className={`flex min-h-[56px] flex-col items-start justify-center rounded-xl border-2 px-4 py-2.5 text-left transition-colors disabled:opacity-40 ${
                  activa ? 'border-green-500 bg-green-600/20 text-white' : 'border-gray-700 bg-gray-950 text-gray-200 hover:border-gray-500'
                }`}
              >
                <span className="text-base font-medium">{o.nombre}</span>
                {o.precioExtra > 0 && <span className="text-xs text-green-400">+{formatoCOP(o.precioExtra)}</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
