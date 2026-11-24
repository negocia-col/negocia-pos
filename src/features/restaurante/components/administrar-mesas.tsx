// PRP-030 · Fase 3: el dueño arma su plano: "Mesa 1…N" de un golpe, mesas con
// nombre propio ("Barra 1", "Para llevar"), renombrar, ordenar y quitar.
import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import * as mesasRepo from '../services/mesas-repo';
import type { Mesa } from '../services/mesas-repo';

export function AdministrarMesas({ onCambio }: { onCambio: () => void }) {
  const [mesas, setMesas] = useState<Mesa[]>([]);
  const [cuantas, setCuantas] = useState('10');
  const [nombre, setNombre] = useState('');
  const [msg, setMsg] = useState<{ texto: string; error: boolean } | null>(null);

  const recargar = async () => setMesas(await mesasRepo.listarMesas(true));
  useEffect(() => {
    recargar();
  }, []);

  async function hacer(accion: () => Promise<void>, ok?: string) {
    setMsg(null);
    try {
      await accion();
      if (ok) setMsg({ texto: ok, error: false });
    } catch (e) {
      setMsg({ texto: e instanceof Error ? e.message : String(e), error: true });
    }
    await recargar();
    onCambio();
  }

  return (
    <section className="mb-6 rounded-2xl bg-gray-900 p-5">
      <h3 className="text-sm font-semibold text-gray-200">Administrar mesas</h3>
      <p className="mb-4 text-xs text-gray-500">"Para llevar" o "Domicilio" son mesas como cualquier otra.</p>
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label className="block text-xs text-gray-500">Crear de un golpe</label>
          <div className="mt-1 flex gap-2">
            <input
              inputMode="numeric"
              value={cuantas}
              onChange={(e) => setCuantas(e.target.value.replace(/[^\d]/g, ''))}
              className="w-16 rounded-xl bg-gray-800 px-3 py-2 text-sm text-white outline-none focus:ring-1 focus:ring-green-500"
            />
            <button onClick={() => hacer(() => mesasRepo.crearMesas(Number(cuantas)), 'Mesas creadas.')} className="rounded-xl bg-green-600 px-4 py-2 text-sm font-semibold text-ink hover:bg-green-500">
              Crear mesas
            </button>
          </div>
        </div>
        <div>
          <label className="block text-xs text-gray-500">Una con nombre</label>
          <div className="mt-1 flex gap-2">
            <input
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              placeholder="Para llevar"
              maxLength={30}
              className="w-40 rounded-xl bg-gray-800 px-3 py-2 text-sm text-white outline-none focus:ring-1 focus:ring-green-500"
            />
            <button onClick={() => hacer(async () => { await mesasRepo.crearMesa(nombre); setNombre(''); })} className="rounded-xl bg-gray-800 px-4 py-2 text-sm text-gray-200 hover:bg-gray-700">
              Agregar
            </button>
          </div>
        </div>
      </div>
      {msg && <p className={`mt-3 text-sm ${msg.error ? 'text-red-400' : 'text-green-400'}`}>{msg.texto}</p>}

      <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {mesas.map((m, i) => (
          <FilaMesa
            key={m.id}
            mesa={m}
            primera={i === 0}
            ultima={i === mesas.length - 1}
            hacer={hacer}
          />
        ))}
      </div>
    </section>
  );
}

function FilaMesa(p: { mesa: Mesa; primera: boolean; ultima: boolean; hacer: (a: () => Promise<void>) => void }) {
  const { mesa, hacer } = p;
  const [nombre, setNombre] = useState(mesa.nombre);
  return (
    <div className={`flex items-center gap-1.5 rounded-xl bg-gray-800 px-2 py-1.5 ${mesa.activa ? '' : 'opacity-50'}`}>
      <input
        value={nombre}
        onChange={(e) => setNombre(e.target.value)}
        onBlur={() => nombre !== mesa.nombre && hacer(() => mesasRepo.renombrarMesa(mesa.id, nombre))}
        maxLength={30}
        className="min-w-0 flex-1 rounded-lg bg-transparent px-2 py-1 text-sm text-white outline-none focus:bg-gray-900"
      />
      <button disabled={p.primera} onClick={() => hacer(() => mesasRepo.moverMesa(mesa.id, -1))} className="text-gray-400 hover:text-white disabled:opacity-20" title="Subir">
        <ArrowUp size={14} />
      </button>
      <button disabled={p.ultima} onClick={() => hacer(() => mesasRepo.moverMesa(mesa.id, 1))} className="text-gray-400 hover:text-white disabled:opacity-20" title="Bajar">
        <ArrowDown size={14} />
      </button>
      <button
        onClick={() => hacer(() => (mesa.activa ? mesasRepo.desactivarMesa(mesa.id) : mesasRepo.reactivarMesa(mesa.id)))}
        className={`text-xs ${mesa.activa ? 'text-gray-400 hover:text-red-400' : 'text-green-400'}`}
      >
        {mesa.activa ? 'Quitar' : 'Volver a usar'}
      </button>
    </div>
  );
}
