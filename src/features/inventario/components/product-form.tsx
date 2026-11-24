import { useEffect, useState } from 'react';
import {
  crearProducto,
  editarProducto,
  type Producto,
  type DatosProducto,
} from '../services/products-repo';
import { crearCategoria, type Categoria } from '../services/categories-repo';
import { crearProveedor, type Proveedor } from '../services/suppliers-repo';
import { useEsRestaurante } from '@/features/negocio/store/tipo-negocio-store';
import { OpcionesEditor } from '@/features/restaurante/components/opciones-editor';
import { gruposDe, guardarOpciones } from '@/features/restaurante/services/opciones-repo';
import { validarGrupos, type GrupoOpciones } from '@/features/restaurante/lib/opciones';

interface ProductFormProps {
  producto: Producto | null;
  categorias: Categoria[];
  proveedores: Proveedor[];
  /** Código prellenado al crear desde un escaneo sin coincidencia. */
  codigoInicial?: string;
  onClose: () => void;
  onSaved: () => void;
}

export function ProductForm({
  producto,
  categorias,
  proveedores,
  codigoInicial,
  onClose,
  onSaved,
}: ProductFormProps) {
  const esNuevo = producto === null;
  const [nombre, setNombre] = useState(producto?.nombre ?? '');
  const [codigoBarras, setCodigoBarras] = useState(
    producto?.codigoBarras ?? codigoInicial ?? ''
  );
  const [categoriaId, setCategoriaId] = useState(producto?.categoriaId ?? '');
  const [proveedorId, setProveedorId] = useState(producto?.proveedorId ?? '');
  const [costo, setCosto] = useState(producto ? String(producto.costo) : '');
  const [precio, setPrecio] = useState(producto ? String(producto.precio) : '');
  const [stock, setStock] = useState(producto ? String(producto.stock) : '');
  const [stockMin, setStockMin] = useState(producto ? String(producto.stockMin) : '');
  // PRP-030: apagado = plato o servicio (se vende sin contar unidades).
  const [manejaStock, setManejaStock] = useState(producto?.manejaStock ?? true);
  const [cats, setCats] = useState(categorias);
  const [provs, setProvs] = useState(proveedores);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  // PRP-030: opciones del plato (solo restaurante). null = aún no se leyeron:
  // así no se borran las que ya tenía si se guarda antes de cargarlas.
  const esRestaurante = useEsRestaurante();
  const [grupos, setGrupos] = useState<GrupoOpciones[] | null>(esNuevo ? [] : null);
  useEffect(() => {
    if (!esRestaurante || esNuevo) return;
    gruposDe(producto.id).then(setGrupos, (e: unknown) => setError(String(e)));
  }, [esRestaurante, esNuevo, producto?.id]);

  function num(v: string): number {
    const n = parseFloat(v.replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
  }

  async function guardar() {
    if (!nombre.trim()) return setError('El nombre es obligatorio');
    if (num(precio) <= 0) return setError('El precio de venta debe ser mayor a 0');
    setGuardando(true);
    const data: DatosProducto = {
      nombre,
      codigoBarras,
      categoriaId: categoriaId || null,
      proveedorId: proveedorId || null,
      costo: num(costo),
      precio: num(precio),
      stock: num(stock),
      stockMin: num(stockMin),
      manejaStock,
    };
    try {
      // Las opciones se revisan ANTES de guardar el plato: si están mal, no se guarda nada.
      const opciones = esRestaurante && grupos ? validarGrupos(grupos) : null;
      const id = esNuevo ? await crearProducto(data) : producto.id;
      if (!esNuevo) await editarProducto(producto.id, data);
      if (opciones) await guardarOpciones(id, opciones);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setGuardando(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
      <div className={`max-h-[90vh] w-full ${esRestaurante ? 'max-w-lg' : 'max-w-md'} overflow-auto rounded-2xl bg-gray-900 p-6`}>
        <h3 className="mb-4 text-lg font-semibold text-white">
          {esNuevo ? 'Nuevo producto' : 'Editar producto'}
        </h3>
        <div className="flex flex-col gap-3">
          <Campo label="Nombre">
            <input
              autoFocus
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              placeholder="Ej: Coca-Cola 400ml"
              className={inputCls}
            />
          </Campo>

          <Campo label="Código de barras (opcional)">
            <input
              value={codigoBarras}
              onChange={(e) => setCodigoBarras(e.target.value)}
              placeholder="Escanea o escribe el código"
              className={inputCls}
            />
          </Campo>

          <div className="grid grid-cols-2 gap-3">
            <Campo label="Costo">
              <input
                value={costo}
                onChange={(e) => setCosto(e.target.value)}
                inputMode="decimal"
                placeholder="0"
                className={inputCls}
              />
            </Campo>
            <Campo label="Precio de venta">
              <input
                value={precio}
                onChange={(e) => setPrecio(e.target.value)}
                inputMode="decimal"
                placeholder="0"
                className={inputCls}
              />
            </Campo>
          </div>

          <label className="flex cursor-pointer items-center justify-between rounded-xl bg-gray-800 px-4 py-2.5">
            <span className="flex flex-col">
              <span className="text-sm text-white">Maneja inventario</span>
              <span className="text-xs text-gray-400">
                {manejaStock ? 'Cuenta unidades y avisa cuando se acaba.' : 'Se vende sin contar unidades (p. ej. un plato).'}
              </span>
            </span>
            <input
              type="checkbox"
              checked={manejaStock}
              onChange={(e) => setManejaStock(e.target.checked)}
              className="h-5 w-5 accent-green-500"
            />
          </label>

          {manejaStock && (
            <div className="grid grid-cols-2 gap-3">
              <Campo label="Stock actual">
                <input
                  value={stock}
                  // Unidades enteras: la nube guarda el stock sin decimales.
                  onChange={(e) => setStock(e.target.value.replace(/[^\d]/g, ''))}
                  inputMode="numeric"
                  placeholder="0"
                  className={inputCls}
                />
              </Campo>
              <Campo label="Stock mínimo (alerta)">
                <input
                  value={stockMin}
                  onChange={(e) => setStockMin(e.target.value)}
                  inputMode="decimal"
                  placeholder="0"
                  className={inputCls}
                />
              </Campo>
            </div>
          )}

          <SelectConAgregar
            label="Categoría"
            valor={categoriaId}
            opciones={cats.map((c) => ({ id: c.id, nombre: c.nombre }))}
            onSelect={setCategoriaId}
            onAgregar={async (nombre) => {
              const c = await crearCategoria(nombre);
              setCats((prev) => [...prev, c].sort((a, b) => a.nombre.localeCompare(b.nombre)));
              setCategoriaId(c.id);
            }}
          />

          <SelectConAgregar
            label="Proveedor"
            valor={proveedorId}
            opciones={provs.map((p) => ({ id: p.id, nombre: p.nombre }))}
            onSelect={setProveedorId}
            onAgregar={async (nombre) => {
              const p = await crearProveedor({ nombre });
              setProvs((prev) => [...prev, p].sort((a, b) => a.nombre.localeCompare(b.nombre)));
              setProveedorId(p.id);
            }}
          />

          {esRestaurante &&
            (grupos ? (
              <OpcionesEditor grupos={grupos} onChange={setGrupos} />
            ) : (
              <p className="text-xs text-gray-500">Cargando opciones…</p>
            ))}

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

const inputCls =
  'w-full rounded-xl bg-gray-800 px-4 py-2.5 text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-green-500';

function Campo({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-gray-400">{label}</span>
      {children}
    </label>
  );
}

function SelectConAgregar({
  label,
  valor,
  opciones,
  onSelect,
  onAgregar,
}: {
  label: string;
  valor: string;
  opciones: { id: string; nombre: string }[];
  onSelect: (id: string) => void;
  onAgregar: (nombre: string) => Promise<void>;
}) {
  const [agregando, setAgregando] = useState(false);
  const [nuevo, setNuevo] = useState('');
  const [ocupado, setOcupado] = useState(false);

  async function confirmar() {
    if (!nuevo.trim() || ocupado) return;
    setOcupado(true);
    try {
      await onAgregar(nuevo.trim());
      setNuevo('');
      setAgregando(false);
    } finally {
      setOcupado(false);
    }
  }

  return (
    <Campo label={label}>
      {agregando ? (
        <div className="flex gap-2">
          <input
            autoFocus
            value={nuevo}
            onChange={(e) => setNuevo(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && confirmar()}
            placeholder={`Nueva ${label.toLowerCase()}`}
            className={inputCls}
          />
          <button
            onClick={confirmar}
            disabled={ocupado}
            className="rounded-xl bg-green-600 px-4 text-sm font-medium text-ink hover:bg-green-500 disabled:opacity-40"
          >
            Añadir
          </button>
        </div>
      ) : (
        <div className="flex gap-2">
          <select
            value={valor}
            onChange={(e) => onSelect(e.target.value)}
            className={`${inputCls} flex-1`}
          >
            <option value="">— Sin {label.toLowerCase()} —</option>
            {opciones.map((o) => (
              <option key={o.id} value={o.id}>
                {o.nombre}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setAgregando(true)}
            className="rounded-xl bg-gray-800 px-3 text-sm text-green-400 hover:bg-gray-700"
            title={`Nueva ${label.toLowerCase()}`}
          >
            + Nueva
          </button>
        </div>
      )}
    </Campo>
  );
}
