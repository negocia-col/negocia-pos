import { useEffect, useState } from 'react';
import {
  listarClientes,
  crearCliente,
  editarCliente,
  borrarCliente,
  type Cliente,
  type DatosCliente,
} from '../services/customers-repo';

export function CustomersManager({ onClose }: { onClose: () => void }) {
  const [lista, setLista] = useState<Cliente[]>([]);
  const [editando, setEditando] = useState<Cliente | 'nuevo' | null>(null);

  async function recargar() {
    setLista(await listarClientes());
  }
  useEffect(() => {
    recargar();
  }, []);

  async function borrar(c: Cliente) {
    if (!confirm(`¿Borrar el cliente "${c.nombre}"? Sus ventas quedarán sin cliente.`)) return;
    try {
      await borrarCliente(c.id);
      await recargar();
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6" onClick={onClose}>
      <div
        className="max-h-[85vh] w-full max-w-md overflow-auto rounded-2xl bg-gray-900 p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-semibold text-white">Clientes</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-white">
            ✕
          </button>
        </div>

        {editando ? (
          <ClienteForm
            cliente={editando === 'nuevo' ? null : editando}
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
              className="mb-4 w-full rounded-xl bg-green-600 py-2.5 text-sm font-medium text-ink hover:bg-green-500"
            >
              + Nuevo cliente
            </button>

            <div className="flex flex-col gap-2">
              {lista.length === 0 && (
                <p className="py-6 text-center text-sm text-gray-500">Aún no hay clientes.</p>
              )}
              {lista.map((c) => (
                <div key={c.id} className="rounded-xl bg-gray-800/60 px-4 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-medium text-white">{c.nombre}</p>
                    <div className="flex gap-2">
                      <button
                        onClick={() => setEditando(c)}
                        className="rounded-xl bg-gray-700 px-3 py-1.5 text-xs text-gray-300 hover:bg-gray-600"
                      >
                        Editar
                      </button>
                      <button
                        onClick={() => borrar(c)}
                        className="rounded-xl bg-gray-700 px-3 py-1.5 text-xs text-red-400 hover:bg-gray-600"
                      >
                        Borrar
                      </button>
                    </div>
                  </div>
                  {(c.telefono || c.direccion) && (
                    <p className="mt-1 text-xs text-gray-400">
                      {[c.telefono, c.direccion].filter(Boolean).join(' · ')}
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

function ClienteForm({
  cliente,
  onCancel,
  onSaved,
}: {
  cliente: Cliente | null;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [nombre, setNombre] = useState(cliente?.nombre ?? '');
  const [telefono, setTelefono] = useState(cliente?.telefono ?? '');
  const [direccion, setDireccion] = useState(cliente?.direccion ?? '');
  const [notas, setNotas] = useState(cliente?.notas ?? '');
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const esNuevo = cliente === null;

  async function guardar() {
    if (!nombre.trim()) return setError('El nombre es obligatorio');
    setGuardando(true);
    const data: DatosCliente = { nombre, telefono, direccion, notas };
    try {
      if (esNuevo) await crearCliente(data);
      else await editarCliente(cliente.id, data);
      onSaved();
    } catch (e) {
      setError(String(e));
      setGuardando(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <h4 className="text-sm font-medium text-gray-300">
        {esNuevo ? 'Nuevo cliente' : 'Editar cliente'}
      </h4>
      <Input value={nombre} onChange={setNombre} placeholder="Nombre *" autoFocus />
      <Input value={telefono} onChange={setTelefono} placeholder="Teléfono (opcional)" />
      <Input value={direccion} onChange={setDireccion} placeholder="Dirección (opcional)" />
      <textarea
        value={notas}
        onChange={(e) => setNotas(e.target.value)}
        placeholder="Notas (opcional)"
        rows={2}
        className="rounded-xl bg-gray-800 px-4 py-2.5 text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-green-500"
      />
      {error && <p className="text-sm text-red-400">{error}</p>}
      <div className="mt-1 flex gap-2">
        <button
          onClick={onCancel}
          className="flex-1 rounded-xl bg-gray-800 py-2.5 text-gray-300 hover:bg-gray-700"
        >
          Cancelar
        </button>
        <button
          onClick={guardar}
          disabled={guardando}
          className="flex-1 rounded-xl bg-green-600 py-2.5 font-semibold text-ink hover:bg-green-500 disabled:opacity-40"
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
      className="rounded-xl bg-gray-800 px-4 py-2.5 text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-green-500"
    />
  );
}
