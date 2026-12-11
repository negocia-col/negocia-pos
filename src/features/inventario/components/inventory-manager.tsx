import { AlertTriangle, LayoutGrid, List } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  listarProductos,
  buscarPorCodigoBarras,
  desactivarProducto,
  reactivarProducto,
  type Producto,
} from '../services/products-repo';
import { listarCategorias, type Categoria } from '../services/categories-repo';
import { listarProveedores, type Proveedor } from '../services/suppliers-repo';
import { BarcodeInput } from '@/shared/components/barcode-input';
import { formatoCOP } from '@/shared/lib/format';
import { ProductForm } from './product-form';
import { CategoriesManager } from './categories-manager';
import { SuppliersManager } from './suppliers-manager';
import { useEsRestaurante } from '@/features/negocio/store/tipo-negocio-store';
import { costoPorUnidad, formatoCantidad } from '../lib/unidades';
import { useFotosProductos } from '@/features/ventas/lib/use-fotos-productos';
import { InventoryMinis, NOMBRE_TAMANO, type TamanoMini } from './inventory-minis';

type Vista = 'lista' | 'minis';
const CLAVE_VISTA = 'inventario-vista';

/** La vista y el tamaño que dejó el usuario la última vez (sobreviven al cerrar el programa). */
function leerVista(): { vista: Vista; tamano: TamanoMini } {
  try {
    const v = JSON.parse(localStorage.getItem(CLAVE_VISTA) ?? '{}') as Partial<{ vista: Vista; tamano: TamanoMini }>;
    return {
      vista: v.vista === 'minis' ? 'minis' : 'lista',
      tamano: v.tamano === 'pequena' || v.tamano === 'grande' ? v.tamano : 'mediana',
    };
  } catch {
    return { vista: 'lista', tamano: 'mediana' };
  }
}

type Edicion = Producto | 'nuevo' | null;

export function InventoryManager() {
  const [productos, setProductos] = useState<Producto[]>([]);
  const [cats, setCats] = useState<Categoria[]>([]);
  const [provs, setProvs] = useState<Proveedor[]>([]);
  const [filtro, setFiltro] = useState('');
  const [soloStockBajo, setSoloStockBajo] = useState(false);
  const [verInactivos, setVerInactivos] = useState(false);
  const [editando, setEditando] = useState<Edicion>(null);
  const [codigoInicial, setCodigoInicial] = useState('');
  const [resaltado, setResaltado] = useState<string | null>(null);
  const [sinCoincidencia, setSinCoincidencia] = useState<string | null>(null);
  const [gestor, setGestor] = useState<'categorias' | 'proveedores' | null>(null);
  // PRP-030 f6: en restaurante el inventario se parte en Carta e Insumos.
  const esRestaurante = useEsRestaurante();
  const [pestana, setPestana] = useState<'carta' | 'insumos'>('carta');
  const verInsumos = esRestaurante && pestana === 'insumos';
  const [{ vista, tamano }, setPrefs] = useState(leerVista);
  const fotos = useFotosProductos();

  function cambiarVista(sig: Partial<{ vista: Vista; tamano: TamanoMini }>) {
    const nuevo = { vista, tamano, ...sig };
    setPrefs(nuevo);
    try {
      localStorage.setItem(CLAVE_VISTA, JSON.stringify(nuevo));
    } catch {
      // sin almacenamiento: se usa solo en esta sesión
    }
  }

  async function recargar() {
    const [p, c, s] = await Promise.all([
      listarProductos(verInactivos),
      listarCategorias(),
      listarProveedores(),
    ]);
    setProductos(p);
    setCats(c);
    setProvs(s);
  }

  useEffect(() => {
    recargar();
  }, [verInactivos]);

  // Fuera de restaurante se ve todo junto (un insumo suelto no se esconde).
  const deLaPestana = useMemo(
    () => (esRestaurante ? productos.filter((p) => p.esInsumo === verInsumos) : productos),
    [productos, esRestaurante, verInsumos]
  );

  const bajoStock = useMemo(
    () => deLaPestana.filter((p) => p.activo && p.bajoStock).length,
    [deLaPestana]
  );

  const visibles = useMemo(() => {
    const q = filtro.trim().toLowerCase();
    return deLaPestana.filter((p) => {
      if (soloStockBajo && !p.bajoStock) return false;
      if (!q) return true;
      return (
        p.nombre.toLowerCase().includes(q) ||
        (p.codigoBarras?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [deLaPestana, filtro, soloStockBajo]);

  /** Enter del lector USB: lookup exacto. Encontrado → resaltar; sin match → ofrecer crear. */
  async function alEscanear(codigo: string) {
    setSinCoincidencia(null);
    const encontrado = await buscarPorCodigoBarras(codigo);
    if (encontrado) {
      if (esRestaurante) setPestana(encontrado.esInsumo ? 'insumos' : 'carta');
      setResaltado(encontrado.id);
      setFiltro('');
      setTimeout(() => setResaltado(null), 2500);
    } else {
      setSinCoincidencia(codigo);
    }
  }

  function nuevoConCodigo(codigo: string) {
    setCodigoInicial(codigo);
    setSinCoincidencia(null);
    setEditando('nuevo');
  }

  return (
    <div className={`mx-auto p-6 ${vista === 'minis' ? 'max-w-6xl' : 'max-w-4xl'}`}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-white">Inventario</h2>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setGestor('categorias')}
            className="rounded-xl bg-gray-800 px-3 py-2 text-sm text-gray-300 hover:bg-gray-700"
          >
            Categorías
          </button>
          <button
            onClick={() => setGestor('proveedores')}
            className="rounded-xl bg-gray-800 px-3 py-2 text-sm text-gray-300 hover:bg-gray-700"
          >
            Proveedores
          </button>
          <button
            onClick={() => {
              setCodigoInicial('');
              setEditando('nuevo');
            }}
            className="rounded-xl bg-green-600 px-4 py-2 text-sm font-medium text-ink hover:bg-green-500"
          >
            {verInsumos ? '+ Nuevo insumo' : '+ Nuevo producto'}
          </button>
        </div>
      </div>

      {esRestaurante && (
        <div className="mb-3 flex gap-2">
          {(['carta', 'insumos'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setPestana(t)}
              className={`rounded-xl px-4 py-2 text-sm font-medium ${
                pestana === t ? 'bg-gray-700 text-white' : 'bg-gray-900 text-gray-400 hover:text-white'
              }`}
            >
              {t === 'carta' ? 'Carta' : 'Insumos'} ({productos.filter((p) => p.activo && p.esInsumo === (t === 'insumos')).length})
            </button>
          ))}
        </div>
      )}

      <div className="mb-3">
        <BarcodeInput value={filtro} onChange={setFiltro} onScan={alEscanear} />
      </div>

      {sinCoincidencia && (
        <div className="mb-3 flex items-center justify-between rounded-xl border border-amber-700/50 bg-amber-900/20 px-4 py-3">
          <span className="text-sm text-amber-300">
            No hay ningún producto con el código{' '}
            <span className="font-mono font-semibold">{sinCoincidencia}</span>.
          </span>
          <button
            onClick={() => nuevoConCodigo(sinCoincidencia)}
            className="rounded-xl bg-amber-600 px-3 py-1.5 text-xs font-medium text-ink hover:bg-amber-500"
          >
            Crear con este código
          </button>
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <FiltroChip activo={!soloStockBajo} onClick={() => setSoloStockBajo(false)}>
          Todos ({deLaPestana.filter((p) => p.activo).length})
        </FiltroChip>
        <FiltroChip activo={soloStockBajo} onClick={() => setSoloStockBajo(true)} alerta={bajoStock > 0}>
          <AlertTriangle size={14} className="inline" /> Bajo stock ({bajoStock})
        </FiltroChip>
        <div className="ml-auto flex items-center gap-2">
          {vista === 'minis' && (
            <div className="flex overflow-hidden rounded-lg border border-gray-800" title="Tamaño de las miniaturas">
              {(['pequena', 'mediana', 'grande'] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => cambiarVista({ tamano: t })}
                  className={`px-2.5 py-1.5 text-xs ${tamano === t ? 'bg-gray-700 text-white' : 'bg-gray-900 text-gray-400 hover:text-white'}`}
                >
                  {NOMBRE_TAMANO[t]}
                </button>
              ))}
            </div>
          )}
          <div className="flex overflow-hidden rounded-lg border border-gray-800">
            <button
              onClick={() => cambiarVista({ vista: 'lista' })}
              title="Ver en lista"
              className={`px-2.5 py-1.5 ${vista === 'lista' ? 'bg-gray-700 text-white' : 'bg-gray-900 text-gray-400 hover:text-white'}`}
            >
              <List size={15} />
            </button>
            <button
              onClick={() => cambiarVista({ vista: 'minis' })}
              title="Ver en miniaturas"
              className={`px-2.5 py-1.5 ${vista === 'minis' ? 'bg-gray-700 text-white' : 'bg-gray-900 text-gray-400 hover:text-white'}`}
            >
              <LayoutGrid size={15} />
            </button>
          </div>
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-xs text-gray-400">
          <input
            type="checkbox"
            checked={verInactivos}
            onChange={(e) => setVerInactivos(e.target.checked)}
            className="accent-green-500"
          />
          Ver inactivos
        </label>
      </div>

      {visibles.length === 0 ? (
        <p className="rounded-xl bg-gray-900 px-5 py-8 text-center text-sm text-gray-500">
          {deLaPestana.length === 0
            ? verInsumos
              ? 'Aún no hay insumos. Crea el primero (arroz, pollo, aceite…).'
              : 'Aún no hay productos. Crea el primero o escanea un código.'
            : 'Ningún producto coincide con el filtro.'}
        </p>
      ) : vista === 'minis' ? (
        <InventoryMinis
          productos={visibles}
          fotos={fotos}
          tamano={tamano}
          resaltado={resaltado}
          onEditar={setEditando}
          onActivar={(p) => (p.activo ? desactivarProducto(p.id) : reactivarProducto(p.id)).then(recargar)}
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-gray-800">
          <table className="w-full text-sm">
            <thead className="bg-gray-900 text-left text-xs uppercase text-gray-500">
              <tr>
                <th className="px-4 py-3 font-medium">Producto</th>
                <th className="px-4 py-3 font-medium">Categoría</th>
                <th className="px-4 py-3 text-right font-medium">{verInsumos ? 'Costo' : 'Precio'}</th>
                <th className="px-4 py-3 text-right font-medium">Stock</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {visibles.map((p) => (
                <tr
                  key={p.id}
                  className={`border-t border-gray-800 transition-colors ${
                    resaltado === p.id ? 'bg-green-900/40' : 'bg-gray-950 hover:bg-gray-900/60'
                  } ${!p.activo ? 'opacity-50' : ''}`}
                >
                  <td className="px-4 py-3">
                    <p className={`font-medium ${p.activo ? 'text-white' : 'line-through'}`}>
                      {p.nombre}
                    </p>
                    {p.codigoBarras && (
                      <span className="font-mono text-xs text-gray-500">{p.codigoBarras}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-gray-400">{p.categoriaNombre ?? '—'}</td>
                  <td className="px-4 py-3 text-right font-medium text-white">
                    {p.esInsumo ? (
                      <span className="text-gray-300">
                        {formatoCOP(costoPorUnidad(p.costo, p.unidad))}
                        <span className="text-xs text-gray-500"> / {p.unidad}</span>
                      </span>
                    ) : (
                      formatoCOP(p.precio)
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {p.manejaStock ? (
                      <span
                        className={
                          p.bajoStock ? 'font-semibold text-amber-400' : 'text-gray-300'
                        }
                      >
                        {p.esInsumo ? formatoCantidad(p.stock, p.unidad) : p.stock}
                        {p.bajoStock && <AlertTriangle size={13} className="ml-1 inline" />}
                      </span>
                    ) : (
                      // PRP-030: plato o servicio, no cuenta unidades.
                      <span className="text-xs text-gray-500">Sin inventario</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-2">
                      <button
                        onClick={() => setEditando(p)}
                        className="rounded-xl bg-gray-800 px-3 py-1.5 text-xs text-gray-300 hover:bg-gray-700"
                      >
                        Editar
                      </button>
                      {p.activo ? (
                        <button
                          onClick={() => desactivarProducto(p.id).then(recargar)}
                          className="rounded-xl bg-gray-800 px-3 py-1.5 text-xs text-red-400 hover:bg-gray-700"
                        >
                          Desactivar
                        </button>
                      ) : (
                        <button
                          onClick={() => reactivarProducto(p.id).then(recargar)}
                          className="rounded-xl bg-gray-800 px-3 py-1.5 text-xs text-green-400 hover:bg-gray-700"
                        >
                          Reactivar
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editando && (
        <ProductForm
          producto={editando === 'nuevo' ? null : editando}
          categorias={cats}
          proveedores={provs}
          codigoInicial={editando === 'nuevo' ? codigoInicial : undefined}
          insumoInicial={editando === 'nuevo' && verInsumos}
          onClose={() => setEditando(null)}
          onSaved={() => {
            setEditando(null);
            recargar();
          }}
        />
      )}

      {gestor === 'categorias' && (
        <CategoriesManager
          onClose={() => {
            setGestor(null);
            recargar();
          }}
        />
      )}
      {gestor === 'proveedores' && (
        <SuppliersManager
          onClose={() => {
            setGestor(null);
            recargar();
          }}
        />
      )}
    </div>
  );
}

function FiltroChip({
  activo,
  alerta,
  onClick,
  children,
}: {
  activo: boolean;
  alerta?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
        activo
          ? alerta
            ? 'bg-amber-600 text-ink'
            : 'bg-green-600 text-ink'
          : 'bg-gray-800 text-gray-400 hover:text-white'
      }`}
    >
      {children}
    </button>
  );
}
