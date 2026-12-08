import { useMemo, useState } from 'react';
import { crearCliente, type Cliente } from '../services/customers-repo';

interface Props {
  clientes: Cliente[];
  clienteId: string;
  onSelect: (id: string) => void;
  /** Se llama con el cliente recién creado para que la lista se recargue. */
  onCreado: () => void | Promise<void>;
}

const normalizar = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const campo =
  'w-full rounded-xl bg-gray-800 px-3 py-2 text-sm text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-green-500';

/** Buscador de cliente: desde 3 letras (nombre o teléfono) muestra los más probables; permite crear uno nuevo ahí mismo. */
export function CustomerSearch({ clientes, clienteId, onSelect, onCreado }: Props) {
  const [consulta, setConsulta] = useState('');
  const [creando, setCreando] = useState(false);
  const [nombre, setNombre] = useState('');
  const [telefono, setTelefono] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  const elegido = clientes.find((c) => c.id === clienteId) ?? null;
  const q = normalizar(consulta.trim());

  const resultados = useMemo(() => {
    if (q.length < 3) return [];
    const digitos = q.replace(/\D/g, '');
    return clientes
      .map((c) => {
        const n = normalizar(c.nombre);
        const empieza = n.startsWith(q) || n.split(' ').some((w) => w.startsWith(q));
        const tel = digitos.length >= 3 && (c.telefono ?? '').replace(/\D/g, '').includes(digitos);
        return { c, puntos: empieza ? 0 : n.includes(q) ? 1 : tel ? 2 : 9 };
      })
      .filter((r) => r.puntos < 9)
      .sort((a, b) => a.puntos - b.puntos || a.c.nombre.localeCompare(b.c.nombre))
      .slice(0, 6)
      .map((r) => r.c);
  }, [q, clientes]);

  function empezarCrear() {
    const t = consulta.trim();
    if (/^[\d\s+()-]+$/.test(t)) setTelefono(t);
    else setNombre(t);
    setError('');
    setCreando(true);
  }

  async function guardar() {
    if (!nombre.trim()) return;
    setGuardando(true);
    try {
      const nuevo = await crearCliente({ nombre: nombre.trim(), telefono: telefono.trim() || undefined });
      await onCreado();
      onSelect(nuevo.id);
      setCreando(false);
      setConsulta('');
      setNombre('');
      setTelefono('');
    } catch {
      setError('No se pudo crear el cliente. Intenta de nuevo.');
    } finally {
      setGuardando(false);
    }
  }

  if (elegido) {
    return (
      <div className="flex items-center justify-between rounded-xl bg-gray-800 px-3 py-2 text-sm text-white ring-1 ring-green-600">
        <span className="truncate">
          {elegido.nombre}
          {elegido.telefono && <span className="ml-2 text-xs text-gray-400">{elegido.telefono}</span>}
        </span>
        <button onClick={() => onSelect('')} className="px-1 text-gray-400 hover:text-white" title="Quitar cliente">
          ✕
        </button>
      </div>
    );
  }

  if (creando) {
    return (
      <div className="space-y-2 rounded-xl bg-gray-800/60 p-3">
        <input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Nombre *" autoFocus className={campo} />
        <input value={telefono} onChange={(e) => setTelefono(e.target.value)} placeholder="Teléfono" inputMode="tel" className={campo} />
        {error && <p className="text-xs text-red-400">{error}</p>}
        <div className="flex gap-2">
          <button onClick={() => setCreando(false)} className="flex-1 rounded-xl bg-gray-800 py-2 text-xs text-gray-300 hover:bg-gray-700">
            Cancelar
          </button>
          <button
            onClick={guardar}
            disabled={guardando || !nombre.trim()}
            className="flex-1 rounded-xl bg-green-600 py-2 text-xs font-medium text-white hover:bg-green-500 disabled:opacity-50"
          >
            {guardando ? 'Guardando…' : 'Guardar y usar'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative">
      <div className="flex gap-2">
        <input
          value={consulta}
          onChange={(e) => setConsulta(e.target.value)}
          placeholder="Buscar cliente (3 letras o teléfono)…"
          className={`flex-1 ${campo}`}
        />
        <button onClick={empezarCrear} className="whitespace-nowrap rounded-xl bg-gray-800 px-3 text-sm text-green-400 hover:bg-gray-700" title="Crear cliente nuevo">
          + Nuevo
        </button>
      </div>
      {q.length >= 3 && (
        <div className="absolute inset-x-0 bottom-full z-20 mb-1 overflow-hidden rounded-xl border border-gray-700 bg-gray-900 shadow-lg">
          {resultados.map((c) => (
            <button
              key={c.id}
              onClick={() => {
                onSelect(c.id);
                setConsulta('');
              }}
              className="block w-full px-3 py-2 text-left text-sm text-white hover:bg-gray-800"
            >
              {c.nombre}
              {c.telefono && <span className="ml-2 text-xs text-gray-400">{c.telefono}</span>}
            </button>
          ))}
          {resultados.length === 0 && <p className="px-3 py-2 text-xs text-gray-500">Sin resultados para «{consulta.trim()}»</p>}
          <button onClick={empezarCrear} className="block w-full border-t border-gray-800 px-3 py-2.5 text-left text-sm font-medium text-green-400 hover:bg-gray-800">
            + Crear «{consulta.trim()}» como cliente nuevo
          </button>
        </div>
      )}
    </div>
  );
}
