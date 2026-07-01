import { useEffect, useState } from 'react';
import {
  listarCategorias,
  crearCategoria,
  editarCategoria,
  borrarCategoria,
  type Categoria,
} from '../services/categories-repo';

export function CategoriesManager({ onClose }: { onClose: () => void }) {
  const [lista, setLista] = useState<Categoria[]>([]);
  const [nueva, setNueva] = useState('');
  const [editId, setEditId] = useState<string | null>(null);
  const [editNombre, setEditNombre] = useState('');
  const [ocupado, setOcupado] = useState(false);

  async function recargar() {
    setLista(await listarCategorias());
  }
  useEffect(() => {
    recargar();
  }, []);

  async function agregar() {
    if (!nueva.trim() || ocupado) return;
    setOcupado(true);
    try {
      await crearCategoria(nueva.trim());
      setNueva('');
      await recargar();
    } finally {
      setOcupado(false);
    }
  }

  async function guardarEdicion() {
    if (!editId || !editNombre.trim()) return;
    await editarCategoria(editId, editNombre.trim());
    setEditId(null);
    await recargar();
  }

  async function borrar(c: Categoria) {
    if (!confirm(`¿Borrar la categoría "${c.nombre}"? Los productos quedarán sin categoría.`)) return;
    await borrarCategoria(c.id);
    await recargar();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6" onClick={onClose}>
      <div
        className="max-h-[85vh] w-full max-w-md overflow-auto rounded-2xl bg-gray-900 p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-semibold text-white">Categorías</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-white">
            ✕
          </button>
        </div>

        <div className="mb-4 flex gap-2">
          <input
            autoFocus
            value={nueva}
            onChange={(e) => setNueva(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && agregar()}
            placeholder="Nueva categoría"
            className="flex-1 rounded-lg bg-gray-800 px-4 py-2.5 text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-green-500"
          />
          <button
            onClick={agregar}
            disabled={ocupado}
            className="rounded-lg bg-green-600 px-4 text-sm font-medium text-white hover:bg-green-500 disabled:opacity-40"
          >
            Añadir
          </button>
        </div>

        <div className="flex flex-col gap-2">
          {lista.length === 0 && (
            <p className="py-6 text-center text-sm text-gray-500">Aún no hay categorías.</p>
          )}
          {lista.map((c) => (
            <div
              key={c.id}
              className="flex items-center justify-between gap-2 rounded-xl bg-gray-800/60 px-4 py-2.5"
            >
              {editId === c.id ? (
                <>
                  <input
                    autoFocus
                    value={editNombre}
                    onChange={(e) => setEditNombre(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && guardarEdicion()}
                    className="flex-1 rounded-lg bg-gray-700 px-3 py-1.5 text-white outline-none focus:ring-2 focus:ring-green-500"
                  />
                  <button
                    onClick={guardarEdicion}
                    className="rounded-lg bg-green-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-500"
                  >
                    Guardar
                  </button>
                </>
              ) : (
                <>
                  <span className="flex-1 text-white">{c.nombre}</span>
                  <button
                    onClick={() => {
                      setEditId(c.id);
                      setEditNombre(c.nombre);
                    }}
                    className="rounded-lg bg-gray-700 px-3 py-1.5 text-xs text-gray-300 hover:bg-gray-600"
                  >
                    Editar
                  </button>
                  <button
                    onClick={() => borrar(c)}
                    className="rounded-lg bg-gray-700 px-3 py-1.5 text-xs text-red-400 hover:bg-gray-600"
                  >
                    Borrar
                  </button>
                </>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
