import { AlertTriangle } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { listarProductos, type Producto } from '@/features/inventario/services/products-repo';
import { costoPorUnidad, formatoCantidad, leerCantidad } from '@/features/inventario/lib/unidades';
import { useAuthStore } from '@/features/auth/store/auth-store';
import { formatoCOP, fechaHora } from '@/shared/lib/format';
import { anularSalida, registrarSalida, salidasDeHoy, type SalidaHoy } from '../services/salidas-cocina-repo';
import { ResumenCocinaHoy } from './resumen-cocina';

const mensaje = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Estado y acciones de la pantalla (insumos, cantidades escritas, historial). */
function useSalidaCocina() {
  const vendedor = useAuthStore((s) => s.vendedorActivo);
  const [insumos, setInsumos] = useState<Producto[]>([]);
  const [salidas, setSalidas] = useState<SalidaHoy[]>([]);
  const [cantidades, setCantidades] = useState<Record<string, string>>({});
  const [filtro, setFiltro] = useState('');
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [version, setVersion] = useState(0);

  async function recargar() {
    const [ps, ss] = await Promise.all([listarProductos(), salidasDeHoy()]);
    setInsumos(ps.filter((p) => p.esInsumo));
    setSalidas(ss);
    setVersion((v) => v + 1);
  }
  useEffect(() => {
    recargar().catch((e: unknown) => setAviso({ ok: false, texto: String(e) }));
  }, []);

  const visibles = useMemo(() => {
    const q = filtro.trim().toLowerCase();
    return q ? insumos.filter((p) => p.nombre.toLowerCase().includes(q)) : insumos;
  }, [insumos, filtro]);

  async function registrar() {
    setAviso(null);
    const lineas = Object.entries(cantidades).map(([productId, t]) => ({ productId, cantidad: leerCantidad(t) }));
    if (lineas.some((l) => l.cantidad === null)) return setAviso({ ok: false, texto: 'Las cantidades van en números, p. ej. 2,5.' });
    setGuardando(true);
    try {
      const n = await registrarSalida(lineas.map((l) => ({ productId: l.productId, cantidad: l.cantidad ?? 0 })), vendedor?.id ?? null);
      setCantidades({});
      setAviso({ ok: true, texto: `Salida registrada: ${n} insumo${n === 1 ? '' : 's'}.` });
      await recargar();
    } catch (e) {
      setAviso({ ok: false, texto: mensaje(e) });
    } finally {
      setGuardando(false);
    }
  }

  async function anular(s: SalidaHoy) {
    if (!vendedor) return;
    if (!confirm(`¿Anular la salida de ${formatoCantidad(s.cantidad, s.unidad)} de "${s.productoNombre}"? El stock vuelve a la bodega.`)) return;
    await anularSalida(s.id, vendedor).then(recargar, (e: unknown) => setAviso({ ok: false, texto: mensaje(e) }));
  }

  return { vendedor, insumos, salidas, cantidades, setCantidades, filtro, setFiltro, aviso, guardando, version, visibles, registrar, anular };
}

/**
 * PRP-030 · Fase 6: "Salida a cocina". La cocinera o el dueño anota cuánto
 * salió hoy de cada insumo (en su unidad, con decimales) y lo registra de una.
 */
export function SalidaCocinaView() {
  const { vendedor, insumos, salidas, cantidades, setCantidades, filtro, setFiltro, aviso, guardando, version, visibles, registrar, anular } =
    useSalidaCocina();
  return (
    <div className="mx-auto max-w-3xl p-6">
      <h2 className="text-lg font-semibold text-white">Salida a cocina</h2>
      <p className="mb-4 text-sm text-gray-500">Anota lo que salió hoy de la bodega. Descuenta el inventario y suma al costo de cocina.</p>
      <ResumenCocinaHoy version={version} />
      <div className="mt-5 mb-3 flex gap-2">
        <input
          value={filtro}
          onChange={(e) => setFiltro(e.target.value)}
          placeholder="Buscar insumo…"
          className="flex-1 rounded-xl bg-gray-800 px-4 py-2.5 text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-green-500"
        />
        <button
          onClick={registrar}
          disabled={guardando}
          className="rounded-xl bg-green-600 px-5 font-semibold text-ink hover:bg-green-500 disabled:opacity-40"
        >
          {guardando ? 'Guardando…' : 'Registrar salida'}
        </button>
      </div>
      {aviso && <p className={`mb-3 text-sm ${aviso.ok ? 'text-green-400' : 'text-red-400'}`}>{aviso.texto}</p>}
      <ListaInsumos
        insumos={visibles}
        hayInsumos={insumos.length > 0}
        cantidades={cantidades}
        onCantidad={(id, v) => setCantidades((c) => ({ ...c, [id]: v.replace(/[^\d.,]/g, '') }))}
      />
      <HistorialHoy salidas={salidas} esAdmin={vendedor?.rol === 'admin'} onAnular={anular} />
    </div>
  );
}

function ListaInsumos({
  insumos,
  hayInsumos,
  cantidades,
  onCantidad,
}: {
  insumos: Producto[];
  hayInsumos: boolean;
  cantidades: Record<string, string>;
  onCantidad: (id: string, v: string) => void;
}) {
  if (!hayInsumos) {
    return (
      <p className="rounded-xl bg-gray-900 px-5 py-8 text-center text-sm text-gray-500">
        Aún no hay insumos. Créalos en Inventario → Insumos (arroz, pollo, aceite…).
      </p>
    );
  }
  return (
    <div className="overflow-hidden rounded-xl border border-gray-800">
      {insumos.map((p) => (
        <div key={p.id} className="flex items-center gap-3 border-t border-gray-800 bg-gray-950 px-4 py-2.5 first:border-t-0">
          <div className="flex-1">
            <p className="font-medium text-white">{p.nombre}</p>
            <p className={`text-xs ${p.bajoStock ? 'text-amber-400' : 'text-gray-500'}`}>
              Hay {formatoCantidad(p.stock, p.unidad)} · {formatoCOP(costoPorUnidad(p.costo, p.unidad))} / {p.unidad}
              {p.bajoStock && <AlertTriangle size={12} className="ml-1 inline" />}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              value={cantidades[p.id] ?? ''}
              onChange={(e) => onCantidad(p.id, e.target.value)}
              inputMode="decimal"
              placeholder="0"
              aria-label={`Salió de ${p.nombre}`}
              className="w-24 rounded-xl bg-gray-800 px-3 py-2 text-right text-white outline-none focus:ring-2 focus:ring-green-500"
            />
            <span className="w-8 text-sm text-gray-400">{p.unidad}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

function HistorialHoy({
  salidas,
  esAdmin,
  onAnular,
}: {
  salidas: SalidaHoy[];
  esAdmin: boolean;
  onAnular: (s: SalidaHoy) => void;
}) {
  if (salidas.length === 0) return null;
  return (
    <div className="mt-6">
      <h3 className="mb-2 text-sm font-semibold text-gray-300">Salidas de hoy</h3>
      <div className="overflow-hidden rounded-xl border border-gray-800">
        {salidas.map((s) => (
          <div key={s.id} className={`flex items-center gap-3 border-t border-gray-800 bg-gray-950 px-4 py-2.5 text-sm first:border-t-0 ${s.anulada ? 'opacity-50' : ''}`}>
            <div className="flex-1">
              <p className={`text-white ${s.anulada ? 'line-through' : ''}`}>
                {formatoCantidad(s.cantidad, s.unidad)} de {s.productoNombre}
              </p>
              <p className="text-xs text-gray-500">
                {fechaHora(s.fecha)}
                {s.usuarioNombre && ` · ${s.usuarioNombre}`}
                {s.anulada && ' · anulada'}
              </p>
            </div>
            <span className="text-gray-300">{formatoCOP(s.costo)}</span>
            {esAdmin && !s.anulada && (
              <button onClick={() => onAnular(s)} className="rounded-xl bg-gray-800 px-3 py-1.5 text-xs text-red-400 hover:bg-gray-700">
                Anular
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
