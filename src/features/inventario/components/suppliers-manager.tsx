import { useEffect, useState } from 'react';
import {
  listarProveedores,
  crearProveedor,
  editarProveedor,
  borrarProveedor,
  type Proveedor,
  type DatosProveedor,
} from '../services/suppliers-repo';

export function SuppliersManager({ onClose }: { onClose: () => void }) {
  const [lista, setLista] = useState<Proveedor[]>([]);
  const [editando, setEditando] = useState<Proveedor | 'nuevo' | null>(null);

  async function recargar() {
    setLista(await listarProveedores());
  }
  useEffect(() => {
    recargar();
  }, []);

  async function borrar(p: Proveedor) {
    if (!confirm(`¿Borrar el proveedor "${p.nombre}"? Los productos quedarán sin proveedor.`)) return;
    await borrarProveedor(p.id);
    await recargar();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6" onClick={onClose}>
      <div
        className="max-h-[85vh] w-full max-w-md overflow-auto rounded-2xl bg-gray-900 p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-semibold text-white">Proveedores</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-white">
            ✕
          </button>
        </div>

        {editando ? (
          <ProveedorForm
            proveedor={editando === 'nuevo' ? null : editando}
            onCancel={() => setEditando(null)}
            onSaved={() => {
              setEditando(null);
              recargar();
            }}
          />
        ) : (
          <>
            <button
              onClick={() => setEditando('nuevo')}
              className="mb-4 w-full rounded-lg bg-green-600 py-2.5 text-sm font-medium text-white hover:bg-green-500"
            >
              + Nuevo proveedor
            </button>

            <div className="flex flex-col gap-2">
              {lista.length === 0 && (
                <p className="py-6 text-center text-sm text-gray-500">Aún no hay proveedores.</p>
              )}
              {lista.map((p) => (
                <div key={p.id} className="rounded-xl bg-gray-800/60 px-4 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-medium text-white">{p.nombre}</p>
                    <div className="flex gap-2">
                      <button
                        onClick={() => setEditando(p)}
                        className="rounded-lg bg-gray-700 px-3 py-1.5 text-xs text-gray-300 hover:bg-gray-600"
                      >
                        Editar
                      </button>
                      <button
                        onClick={() => borrar(p)}
                        className="rounded-lg bg-gray-700 px-3 py-1.5 text-xs text-red-400 hover:bg-gray-600"
                      >
                        Borrar
                      </button>
                    </div>
                  </div>
                  {(p.telefono || p.contacto) && (
                    <p className="mt-1 text-xs text-gray-400">
                      {[p.contacto, p.telefono].filter(Boolean).join(' · ')}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function ProveedorForm({
  proveedor,
  onCancel,
  onSaved,
}: {
  proveedor: Proveedor | null;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [nombre, setNombre] = useState(proveedor?.nombre ?? '');
  const [telefono, setTelefono] = useState(proveedor?.telefono ?? '');
  const [contacto, setContacto] = useState(proveedor?.contacto ?? '');
  const [notas, setNotas] = useState(proveedor?.notas ?? '');
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const esNuevo = proveedor === null;

  async function guardar() {
    if (!nombre.trim()) return setError('El nombre es obligatorio');
    setGuardando(true);
    const data: DatosProveedor = { nombre, telefono, contacto, notas };
    try {
      if (esNuevo) await crearProveedor(data);
      else await editarProveedor(proveedor.id, data);
      onSaved();
    } catch (e) {
      setError(String(e));
      setGuardando(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <h4 className="text-sm font-medium text-gray-300">
        {esNuevo ? 'Nuevo proveedor' : 'Editar proveedor'}
      </h4>
      <Input value={nombre} onChange={setNombre} placeholder="Nombre *" autoFocus />
      <Input value={telefono} onChange={setTelefono} placeholder="Teléfono (opcional)" />
      <Input value={contacto} onChange={setContacto} placeholder="Persona de contacto (opcional)" />
      <textarea
        value={notas}
        onChange={(e) => setNotas(e.target.value)}
        placeholder="Notas (opcional)"
        rows={2}
        className="rounded-lg bg-gray-800 px-4 py-2.5 text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-green-500"
      />
      {error && <p className="text-sm text-red-400">{error}</p>}
      <div className="mt-1 flex gap-2">
        <button
          onClick={onCancel}
          className="flex-1 rounded-lg bg-gray-800 py-2.5 text-gray-300 hover:bg-gray-700"
        >
          Cancelar
        </button>
        <button
          onClick={guardar}
          disabled={guardando}
          className="flex-1 rounded-lg bg-green-600 py-2.5 font-semibold text-white hover:bg-green-500 disabled:opacity-40"
        >
          {guardando ? 'Guardando…' : 'Guardar'}
        </button>
      </div>
    </div>
  );
}

function Input({
  value,
  onChange,
  placeholder,
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  autoFocus?: boolean;
}) {
  return (
    <input
      autoFocus={autoFocus}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className="rounded-lg bg-gray-800 px-4 py-2.5 text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-green-500"
    />
  );
}
