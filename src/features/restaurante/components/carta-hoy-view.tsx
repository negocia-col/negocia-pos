// PRP-030 · Fase 2: "Carta de hoy". Cada mañana el dueño marca qué platos y
// opciones hay hoy. Cada cambio se guarda al instante; no hay reinicio diario.
import { useEffect, useMemo, useState } from 'react';
import { formatoCOP } from '@/shared/lib/format';
import {
  guardarTextoDelDia,
  listarCarta,
  marcarOpcionHoy,
  marcarPlatoHoy,
  todoDisponible,
  type PlatoCarta,
} from '../services/carta-repo';
import { MAX_TEXTO_DIA, type GrupoOpciones } from '../lib/opciones';

export function CartaHoyView() {
  const [platos, setPlatos] = useState<PlatoCarta[]>([]);
  const [cargando, setCargando] = useState(true);
  const [filtro, setFiltro] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function recargar() {
    setPlatos(await listarCarta());
    setCargando(false);
  }
  useEffect(() => {
    recargar().catch((e: unknown) => setError(String(e)));
  }, []);

  /** Cambio optimista: se ve de una vez; si la base falla, se recarga lo real. */
  async function cambiar(nuevo: (p: PlatoCarta) => PlatoCarta, id: string, guardar: () => Promise<unknown>) {
    setError(null);
    setPlatos((prev) => prev.map((p) => (p.id === id ? nuevo(p) : p)));
    try {
      await guardar();
    } catch (e) {
      setError(`No se pudo guardar: ${String(e)}`);
      await recargar();
    }
  }

  const alPlato = (p: PlatoCarta, hay: boolean) =>
    cambiar((x) => ({ ...x, disponibleHoy: hay }), p.id, () => marcarPlatoHoy(p.id, hay));

  const alOpcion = (p: PlatoCarta, opcionId: string, hay: boolean) =>
    cambiar(
      (x) => ({
        ...x,
        grupos: x.grupos.map((g) => ({
          ...g,
          opciones: g.opciones.map((o) => (o.id === opcionId ? { ...o, disponibleHoy: hay } : o)),
        })),
      }),
      p.id,
      () => marcarOpcionHoy(opcionId, hay)
    );

  const alTexto = (p: PlatoCarta, texto: string) =>
    cambiar((x) => ({ ...x, textoDelDia: texto.trim() || null }), p.id, () => guardarTextoDelDia(p.id, texto));

  async function prenderTodo() {
    setError(null);
    try {
      await todoDisponible();
      await recargar();
    } catch (e) {
      setError(`No se pudo guardar: ${String(e)}`);
    }
  }

  const visibles = useMemo(() => {
    const q = filtro.trim().toLowerCase();
    return q ? platos.filter((p) => p.nombre.toLowerCase().includes(q)) : platos;
  }, [platos, filtro]);
  const apagados = platos.filter((p) => !p.disponibleHoy).length;

  return (
    <div className="mx-auto max-w-4xl p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white">Carta de hoy</h2>
          <p className="text-sm text-gray-400">
            Marca lo que hay hoy. Lo apagado no aparece al vender. Se guarda solo y se queda así hasta que lo cambies.
          </p>
        </div>
        <button
          onClick={prenderTodo}
          className="rounded-xl bg-green-600 px-4 py-2.5 text-sm font-semibold text-ink hover:bg-green-500"
        >
          Todo disponible
        </button>
      </div>

      <input
        value={filtro}
        onChange={(e) => setFiltro(e.target.value)}
        placeholder="Buscar plato…"
        className="mb-3 w-full rounded-xl bg-gray-900 px-4 py-2.5 text-sm text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-green-500"
      />
      {apagados > 0 && <p className="mb-3 text-xs text-amber-400">Hoy no hay {apagados} plato(s).</p>}
      {error && <p className="mb-3 text-sm text-red-400">{error}</p>}

      {cargando ? (
        <p className="py-10 text-center text-sm text-gray-500">Cargando…</p>
      ) : visibles.length === 0 ? (
        <p className="rounded-xl bg-gray-900 px-5 py-8 text-center text-sm text-gray-500">
          {platos.length === 0 ? 'Aún no hay platos. Créalos en Inventario.' : 'Ningún plato coincide.'}
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {visibles.map((p, i) => (
            <div key={p.id}>
              {p.categoriaNombre !== (visibles[i - 1]?.categoriaNombre ?? undefined) && (
                <p className="mb-1 mt-3 text-xs font-semibold uppercase tracking-wide text-gray-500">
                  {p.categoriaNombre ?? 'Sin categoría'}
                </p>
              )}
              <PlatoFila
                plato={p}
                onPlato={(hay) => alPlato(p, hay)}
                onOpcion={(id, hay) => alOpcion(p, id, hay)}
                onTexto={(t) => alTexto(p, t)}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function PlatoFila({
  plato,
  onPlato,
  onOpcion,
  onTexto,
}: {
  plato: PlatoCarta;
  onPlato: (hay: boolean) => void;
  onOpcion: (opcionId: string, hay: boolean) => void;
  onTexto: (texto: string) => void;
}) {
  const [texto, setTexto] = useState(plato.textoDelDia ?? '');
  useEffect(() => setTexto(plato.textoDelDia ?? ''), [plato.textoDelDia]);
  const guardarTexto = () => {
    if (texto.trim() !== (plato.textoDelDia ?? '')) onTexto(texto);
  };

  return (
    <div className={`rounded-xl border border-gray-800 px-4 py-3 ${plato.disponibleHoy ? 'bg-gray-900' : 'bg-gray-950 opacity-70'}`}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className={`font-medium ${plato.disponibleHoy ? 'text-white' : 'text-gray-500 line-through'}`}>{plato.nombre}</p>
          <p className="text-xs text-gray-500">{formatoCOP(plato.precio)}</p>
        </div>
        <Interruptor encendido={plato.disponibleHoy} onCambio={onPlato} etiqueta="Hay hoy" />
      </div>
      <input
        value={texto}
        maxLength={MAX_TEXTO_DIA}
        onChange={(e) => setTexto(e.target.value)}
        onBlur={guardarTexto}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        placeholder="Texto del día (ej: Sopa de hoy: ajiaco)"
        className="mt-2 w-full rounded-lg bg-gray-800 px-3 py-2 text-sm text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-green-500"
      />
      {plato.grupos.map((g) => (
        <GrupoHoy key={g.id} grupo={g} onOpcion={onOpcion} />
      ))}
    </div>
  );
}

function GrupoHoy({ grupo, onOpcion }: { grupo: GrupoOpciones; onOpcion: (id: string, hay: boolean) => void }) {
  return (
    <div className="mt-2">
      <p className="mb-1 text-xs text-gray-400">{grupo.nombre}</p>
      <div className="flex flex-wrap gap-1.5">
        {grupo.opciones.map((o) => (
          <button
            key={o.id}
            onClick={() => onOpcion(o.id, !o.disponibleHoy)}
            title={o.disponibleHoy ? 'Tocar si hoy no hay' : 'Tocar si hoy sí hay'}
            className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
              o.disponibleHoy
                ? 'bg-green-600/20 text-green-400 hover:bg-green-600/30'
                : 'bg-gray-800 text-gray-500 line-through hover:bg-gray-700'
            }`}
          >
            {o.disponibleHoy ? '✓ ' : 'No hay · '}
            {o.nombre}
          </button>
        ))}
      </div>
    </div>
  );
}

function Interruptor({
  encendido,
  onCambio,
  etiqueta,
}: {
  encendido: boolean;
  onCambio: (v: boolean) => void;
  etiqueta: string;
}) {
  return (
    <button
      role="switch"
      aria-checked={encendido}
      aria-label={etiqueta}
      onClick={() => onCambio(!encendido)}
      className="flex shrink-0 items-center gap-2 text-sm"
    >
      <span className={encendido ? 'text-green-400' : 'text-gray-500'}>{encendido ? etiqueta : 'No hay hoy'}</span>
      <span className={`relative h-6 w-11 rounded-full transition-colors ${encendido ? 'bg-green-600' : 'bg-gray-700'}`}>
        <span
          className={`absolute top-0.5 h-5 w-5 rounded-full bg-ink shadow transition-all ${encendido ? 'left-[22px]' : 'left-0.5'}`}
        />
      </span>
    </button>
  );
}
