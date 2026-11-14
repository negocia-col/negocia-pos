import { useEffect, useState } from 'react';
import {
  listarVendedores,
  crearVendedor,
  editarVendedor,
  desactivarVendedor,
  reactivarVendedor,
  type Vendedor,
  type Rol,
} from '../services/users-repo';
import { useAuthStore } from '../store/auth-store';

export function UsersManager() {
  const vendedorActivo = useAuthStore((s) => s.vendedorActivo);
  const [lista, setLista] = useState<Vendedor[]>([]);
  const [editando, setEditando] = useState<Vendedor | 'nuevo' | null>(null);

  async function recargar() {
    setLista(await listarVendedores(true));
  }
  useEffect(() => {
    recargar();
  }, []);

  async function desactivar(id: string) {
    try {
      await desactivarVendedor(id);
      await recargar();
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="mx-auto max-w-2xl p-6">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-semibold text-white">Vendedores</h2>
        <button
          onClick={() => setEditando('nuevo')}
          className="rounded-xl bg-green-600 px-4 py-2 text-sm font-medium text-ink hover:bg-green-500"
        >
          + Nuevo vendedor
        </button>
      </div>

      <div className="flex flex-col gap-2">
        {lista.map((v) => (
          <div
            key={v.id}
            className={`flex items-center justify-between rounded-xl px-5 py-3 ${
              v.activo ? 'bg-gray-900' : 'bg-gray-900/40'
            }`}
          >
            <div>
              <p className={`font-medium ${v.activo ? 'text-white' : 'text-gray-500 line-through'}`}>
                {v.nombre}
              </p>
              <span className="text-xs text-gray-500">{v.rol}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setEditando(v)}
                className="rounded-xl bg-gray-800 px-3 py-1.5 text-xs text-gray-300 hover:bg-gray-700"
              >
                Editar
              </button>
              {v.activo ? (
                <button
                  disabled={v.id === vendedorActivo?.id}
                  onClick={() => desactivar(v.id)}
                  className="rounded-xl bg-gray-800 px-3 py-1.5 text-xs text-red-400 hover:bg-gray-700 disabled:opacity-30"
                >
                  Desactivar
                </button>
              ) : (
                <button
                  onClick={() => reactivarVendedor(v.id).then(recargar)}
                  className="rounded-xl bg-gray-800 px-3 py-1.5 text-xs text-green-400 hover:bg-gray-700"
                >
                  Reactivar
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {editando && (
        <VendedorForm
          vendedor={editando === 'nuevo' ? null : editando}
          onClose={() => setEditando(null)}
          onSaved={() => {
            setEditando(null);
            recargar();
          }}
        />
      )}
    </div>
  );
}

function VendedorForm({
  vendedor,
  onClose,
  onSaved,
}: {
  vendedor: Vendedor | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [nombre, setNombre] = useState(vendedor?.nombre ?? '');
  const [rol, setRol] = useState<Rol>(vendedor?.rol ?? 'vendedor');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const esNuevo = vendedor === null;

  async function guardar() {
    if (!nombre.trim()) return setError('El nombre es obligatorio');
    if (esNuevo && pin.length < 4) return setError('El PIN debe tener al menos 4 dígitos');
    if (pin && pin.length < 4) return setError('El PIN debe tener al menos 4 dígitos');
    setGuardando(true);
    try {
      if (esNuevo) {
        await crearVendedor({ nombre, pin, rol });
      } else {
        await editarVendedor(vendedor.id, { nombre, rol, pin: pin || undefined });
      }
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar el vendedor.');
      setGuardando(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-6">
      <div className="w-full max-w-sm rounded-2xl bg-gray-900 p-6">
        <h3 className="mb-4 text-lg font-semibold text-white">
          {esNuevo ? 'Nuevo vendedor' : 'Editar vendedor'}
        </h3>
        <div className="flex flex-col gap-3">
          <input
            autoFocus
            value={nombre}
            onChange={(e) => setNombre(e.target.value)}
            placeholder="Nombre"
            className="rounded-xl bg-gray-800 px-4 py-3 text-white outline-none focus:ring-2 focus:ring-green-500"
          />
          <select
            value={rol}
            onChange={(e) => setRol(e.target.value as Rol)}
            className="rounded-xl bg-gray-800 px-4 py-3 text-white outline-none focus:ring-2 focus:ring-green-500"
          >
            <option value="vendedor">Vendedor</option>
            <option value="admin">Administrador</option>
          </select>
          <input
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
            inputMode="numeric"
            placeholder={esNuevo ? 'PIN (4-6 dígitos)' : 'Nuevo PIN (dejar vacío para no cambiar)'}
            className="rounded-xl bg-gray-800 px-4 py-3 text-white outline-none focus:ring-2 focus:ring-green-500"
          />
          {error && <p className="text-sm text-red-400">{error}</p>}
          <div className="mt-2 flex gap-2">
            <button
              onClick={onClose}
              className="flex-1 rounded-xl bg-gray-800 py-3 text-gray-300 hover:bg-gray-700"
            >
              Cancelar
            </button>
            <button
              onClick={guardar}
              disabled={guardando}
              className="flex-1 rounded-xl bg-green-600 py-3 font-semibold text-ink hover:bg-green-500 disabled:opacity-40"
            >
              {guardando ? 'Guardando…' : 'Guardar'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
