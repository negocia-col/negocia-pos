import { useEffect, useState } from 'react';
import { Wallet, Plus, Pencil, Trash2, Check, X, Star, ChevronUp, ChevronDown } from 'lucide-react';
import {
  listarFormasDeCobro,
  crearFormaDeCobro,
  actualizarFormaDeCobro,
  quitarFormaDeCobro,
  reordenarFormasDeCobro,
  TIPOS_PAGO,
  ETIQUETA_TIPO,
  type FormaDeCobro,
  type TipoPago,
} from '../services/payment-methods-repo';

/**
 * Las formas de cobro del negocio, en la pestaña Negocio.
 *
 * Todo es local: el dueño puede crear las suyas sin internet y sin haber
 * vinculado la caja a la nube.
 */
export function PaymentMethodsManager() {
  const [formas, setFormas] = useState<FormaDeCobro[]>([]);
  const [editando, setEditando] = useState<string | null>(null);
  const [creando, setCreando] = useState(false);
  const [nombre, setNombre] = useState('');
  const [tipo, setTipo] = useState<TipoPago>('transferencia');
  const [referencia, setReferencia] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  useEffect(() => {
    recargar();
  }, []);

  async function recargar() {
    setFormas(await listarFormasDeCobro());
  }

  function abrirNueva() {
    setNombre('');
    setTipo('transferencia');
    setReferencia('');
    setCreando(true);
    setEditando(null);
    setError(null);
  }

  function abrirEdicion(f: FormaDeCobro) {
    setNombre(f.nombre);
    setTipo(f.tipo);
    setReferencia(f.referencia ?? '');
    setEditando(f.id);
    setCreando(false);
    setError(null);
  }

  function cerrar() {
    setCreando(false);
    setEditando(null);
    setError(null);
  }

  async function guardar() {
    setError(null);
    try {
      if (editando) await actualizarFormaDeCobro(editando, { nombre, tipo, referencia, activo: true });
      else await crearFormaDeCobro({ nombre, tipo, referencia });
      cerrar();
      await recargar();
    } catch (e) {
      // El índice único de nombre es lo que más rebota aquí.
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg.includes('UNIQUE') ? 'Ya tienes una forma de cobro con ese nombre' : msg);
    }
  }

  async function quitar(f: FormaDeCobro) {
    setError(null);
    setAviso(null);
    try {
      const { desactivada } = await quitarFormaDeCobro(f.id);
      if (desactivada) {
        setAviso(
          `"${f.nombre}" tiene movimientos registrados, así que no se borró: quedó desactivada. Ya no aparece al cobrar, pero tu historial sigue completo.`,
        );
      }
      await recargar();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function marcarPreferida(f: FormaDeCobro) {
    await actualizarFormaDeCobro(f.id, {
      nombre: f.nombre,
      tipo: f.tipo,
      referencia: f.referencia,
      activo: f.activo,
      predeterminado: true,
    });
    await recargar();
  }

  async function mover(i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= formas.length) return;
    const nuevo = [...formas];
    [nuevo[i], nuevo[j]] = [nuevo[j], nuevo[i]];
    setFormas(nuevo);
    await reordenarFormasDeCobro(nuevo.map((f) => f.id));
  }

  return (
    <section className="rounded-2xl bg-gray-900 p-5">
      <div className="mb-1 flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <Wallet size={16} className="text-green-400" />
          <h3 className="text-sm font-semibold text-gray-200">Formas de cobro</h3>
        </div>
        {!creando && !editando && (
          <button
            onClick={abrirNueva}
            className="flex shrink-0 items-center gap-1.5 rounded-xl bg-green-600 px-3 py-1.5 text-xs font-medium text-ink hover:bg-green-500"
          >
            <Plus size={14} /> Agregar
          </button>
        )}
      </div>
      <p className="mb-4 text-xs text-gray-500">
        Las que aparecen al cobrar. La llave se le muestra al cliente y sale en el recibo.
      </p>

      {aviso && <p className="mb-3 rounded-xl bg-amber-900/40 px-3 py-2 text-xs text-amber-400">{aviso}</p>}
      {error && <p className="mb-3 rounded-xl bg-red-900/40 px-3 py-2 text-xs text-red-400">{error}</p>}

      {(creando || editando) && (
        <div className="mb-4 space-y-3 rounded-xl border border-green-600/40 bg-gray-950 p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-xs text-gray-500">Nombre</span>
              <input
                autoFocus
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                maxLength={40}
                placeholder="Nequi de Yojhan"
                className="w-full rounded-xl bg-gray-800 px-3 py-2 text-sm text-white outline-none focus:ring-2 focus:ring-green-600/40"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-gray-500">Llave, número o celular</span>
              <input
                value={referencia}
                onChange={(e) => setReferencia(e.target.value)}
                maxLength={60}
                placeholder="3001234567"
                className="w-full rounded-xl bg-gray-800 px-3 py-2 text-sm text-white outline-none focus:ring-2 focus:ring-green-600/40"
              />
            </label>
          </div>

          <div className="space-y-1.5">
            <span className="text-xs text-gray-500">¿De qué tipo es?</span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {TIPOS_PAGO.map((t) => (
                <button
                  key={t.valor}
                  onClick={() => setTipo(t.valor)}
                  className={`rounded-xl px-3 py-2 text-left text-xs transition-colors ${
                    tipo === t.valor
                      ? 'bg-green-600 text-ink'
                      : 'bg-gray-800 text-gray-400 hover:text-white'
                  }`}
                >
                  <span className="block font-medium">{t.etiqueta}</span>
                  <span className="block text-[10px] opacity-70">{t.pista}</span>
                </button>
              ))}
            </div>
            <p className="text-[11px] text-gray-600">
              El tipo es lo que suman los reportes. Por eso son solo cuatro y no se pueden inventar.
            </p>
          </div>

          <div className="flex gap-2">
            <button
              onClick={guardar}
              disabled={!nombre.trim()}
              className="flex items-center gap-1.5 rounded-xl bg-green-600 px-4 py-2 text-sm font-medium text-ink hover:bg-green-500 disabled:opacity-50"
            >
              <Check size={15} /> Guardar
            </button>
            <button
              onClick={cerrar}
              className="flex items-center gap-1.5 rounded-xl bg-gray-800 px-4 py-2 text-sm text-gray-300 hover:bg-gray-700"
            >
              <X size={15} /> Cancelar
            </button>
          </div>
        </div>
      )}

      <ul className="divide-y divide-gray-800">
        {formas.map((f, i) => (
          <li key={f.id} className={`flex items-center gap-3 py-2.5 ${f.activo ? '' : 'opacity-50'}`}>
            <div className="flex flex-col">
              <button
                onClick={() => mover(i, -1)}
                disabled={i === 0}
                aria-label={`Subir ${f.nombre}`}
                className="text-gray-600 hover:text-gray-300 disabled:opacity-25"
              >
                <ChevronUp size={14} />
              </button>
              <button
                onClick={() => mover(i, 1)}
                disabled={i === formas.length - 1}
                aria-label={`Bajar ${f.nombre}`}
                className="text-gray-600 hover:text-gray-300 disabled:opacity-25"
              >
                <ChevronDown size={14} />
              </button>
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-sm font-medium text-white">{f.nombre}</span>
                <span className="rounded bg-gray-800 px-1.5 py-0.5 text-[10px] font-semibold text-gray-400">
                  {ETIQUETA_TIPO[f.tipo]}
                </span>
                {!f.activo && (
                  <span className="rounded border border-gray-700 px-1.5 py-0.5 text-[10px] text-gray-500">
                    desactivada
                  </span>
                )}
              </div>
              {f.referencia && <span className="font-mono text-xs text-gray-500">{f.referencia}</span>}
            </div>

            <button
              onClick={() => marcarPreferida(f)}
              disabled={f.predeterminado || !f.activo}
              title={f.predeterminado ? 'Es la que sale marcada por defecto' : 'Marcar como preferida'}
              aria-label={`Marcar ${f.nombre} como preferida`}
              className={f.predeterminado ? 'text-amber-400' : 'text-gray-600 hover:text-amber-400 disabled:opacity-30'}
            >
              <Star size={15} fill={f.predeterminado ? 'currentColor' : 'none'} />
            </button>
            <button
              onClick={() => abrirEdicion(f)}
              aria-label={`Editar ${f.nombre}`}
              className="text-gray-600 hover:text-gray-300"
            >
              <Pencil size={15} />
            </button>
            <button
              onClick={() => quitar(f)}
              aria-label={`Quitar ${f.nombre}`}
              className="text-gray-600 hover:text-red-400"
            >
              <Trash2 size={15} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
