// PRP-030 · Fase 2: sección "Opciones" del formulario del plato (solo restaurante).
// Ej.: "Almuerzo del día" → Sopa, Principio, Proteína (Res +$2.000), Bebida.
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import { newId } from '@/shared/lib/id';
import { MAX_NOMBRE, type GrupoOpciones, type Opcion } from '../lib/opciones';

/** Mueve el elemento `i` una posición (−1 arriba, +1 abajo). */
function mover<T>(lista: T[], i: number, delta: -1 | 1): T[] {
  const j = i + delta;
  if (j < 0 || j >= lista.length) return lista;
  const copia = [...lista];
  [copia[i], copia[j]] = [copia[j], copia[i]];
  return copia;
}

const nuevaOpcion = (): Opcion => ({ id: newId(), nombre: '', precioExtra: 0, disponibleHoy: true });
const nuevoGrupo = (): GrupoOpciones => ({
  id: newId(), nombre: '', obligatorio: true, maxEscoger: 1, opciones: [nuevaOpcion(), nuevaOpcion()],
});

const inputCls =
  'rounded-lg bg-gray-700 px-3 py-2 text-sm text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-green-500';

export function OpcionesEditor({
  grupos,
  onChange,
}: {
  grupos: GrupoOpciones[];
  onChange: (g: GrupoOpciones[]) => void;
}) {
  const cambiarGrupo = (i: number, g: GrupoOpciones) => onChange(grupos.map((x, k) => (k === i ? g : x)));
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-gray-800 p-3">
      <div>
        <p className="text-sm text-white">Opciones</p>
        <p className="text-xs text-gray-400">
          Lo que el cliente escoge al pedir: sopa, principio, proteína… Cada opción puede sumar precio.
        </p>
      </div>
      {grupos.map((g, i) => (
        <GrupoEditor
          key={g.id}
          grupo={g}
          onChange={(nuevo) => cambiarGrupo(i, nuevo)}
          onMover={(d) => onChange(mover(grupos, i, d))}
          onQuitar={() => onChange(grupos.filter((_, k) => k !== i))}
        />
      ))}
      <button
        type="button"
        onClick={() => onChange([...grupos, nuevoGrupo()])}
        className="rounded-lg border border-dashed border-gray-600 py-2 text-sm text-green-400 hover:bg-gray-700"
      >
        + Grupo de opciones
      </button>
    </div>
  );
}

function GrupoEditor({
  grupo,
  onChange,
  onMover,
  onQuitar,
}: {
  grupo: GrupoOpciones;
  onChange: (g: GrupoOpciones) => void;
  onMover: (d: -1 | 1) => void;
  onQuitar: () => void;
}) {
  const set = (cambio: Partial<GrupoOpciones>) => onChange({ ...grupo, ...cambio });
  const setOpcion = (j: number, o: Opcion) => set({ opciones: grupo.opciones.map((x, k) => (k === j ? o : x)) });
  return (
    <div className="rounded-lg border border-gray-700 bg-gray-900 p-2.5">
      <div className="flex items-center gap-1.5">
        <input
          value={grupo.nombre}
          maxLength={MAX_NOMBRE}
          onChange={(e) => set({ nombre: e.target.value })}
          placeholder="Nombre del grupo (ej: Proteína)"
          className={`${inputCls} min-w-0 flex-1 font-medium`}
        />
        <Mini titulo="Subir grupo" onClick={() => onMover(-1)}><ArrowUp size={14} /></Mini>
        <Mini titulo="Bajar grupo" onClick={() => onMover(1)}><ArrowDown size={14} /></Mini>
        <Mini titulo="Quitar grupo" onClick={onQuitar} peligro><X size={14} /></Mini>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-gray-300">
        <label className="flex cursor-pointer items-center gap-1.5">
          <input
            type="checkbox"
            checked={grupo.obligatorio}
            onChange={(e) => set({ obligatorio: e.target.checked })}
            className="h-4 w-4 accent-green-500"
          />
          Obligatorio
        </label>
        <label className="flex items-center gap-1.5">
          Se escogen hasta
          <input
            type="number"
            min={1}
            max={Math.max(1, grupo.opciones.length)}
            value={grupo.maxEscoger}
            onChange={(e) => set({ maxEscoger: Math.max(1, Math.trunc(Number(e.target.value) || 1)) })}
            className={`${inputCls} w-16 py-1 text-center`}
          />
        </label>
      </div>
      <div className="mt-2 flex flex-col gap-1.5">
        {grupo.opciones.map((o, j) => (
          <OpcionEditor
            key={o.id}
            opcion={o}
            onChange={(nueva) => setOpcion(j, nueva)}
            onMover={(d) => set({ opciones: mover(grupo.opciones, j, d) })}
            onQuitar={() => set({ opciones: grupo.opciones.filter((_, k) => k !== j) })}
          />
        ))}
      </div>
      <button
        type="button"
        onClick={() => set({ opciones: [...grupo.opciones, nuevaOpcion()] })}
        className="mt-1.5 text-xs text-green-400 hover:underline"
      >
        + Opción
      </button>
    </div>
  );
}

function OpcionEditor({
  opcion,
  onChange,
  onMover,
  onQuitar,
}: {
  opcion: Opcion;
  onChange: (o: Opcion) => void;
  onMover: (d: -1 | 1) => void;
  onQuitar: () => void;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <input
        value={opcion.nombre}
        maxLength={MAX_NOMBRE}
        onChange={(e) => onChange({ ...opcion, nombre: e.target.value })}
        placeholder="Opción (ej: Res)"
        className={`${inputCls} min-w-0 flex-1`}
      />
      <span className="text-xs text-gray-500">+$</span>
      <input
        value={opcion.precioExtra === 0 ? '' : String(opcion.precioExtra)}
        onChange={(e) => onChange({ ...opcion, precioExtra: Number(e.target.value.replace(/[^\d]/g, '')) || 0 })}
        inputMode="numeric"
        placeholder="0"
        title="Precio extra (0 = no suma)"
        className={`${inputCls} w-20 text-right`}
      />
      <Mini titulo="Subir opción" onClick={() => onMover(-1)}><ArrowUp size={13} /></Mini>
      <Mini titulo="Bajar opción" onClick={() => onMover(1)}><ArrowDown size={13} /></Mini>
      <Mini titulo="Quitar opción" onClick={onQuitar} peligro><X size={13} /></Mini>
    </div>
  );
}

function Mini({
  titulo,
  onClick,
  peligro,
  children,
}: {
  titulo: string;
  onClick: () => void;
  peligro?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={titulo}
      aria-label={titulo}
      onClick={onClick}
      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gray-700 text-gray-300 ${
        peligro ? 'hover:bg-red-900/50 hover:text-red-400' : 'hover:bg-gray-600'
      }`}
    >
      {children}
    </button>
  );
}
