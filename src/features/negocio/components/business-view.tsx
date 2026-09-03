import { Check } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { PaymentMethodsManager } from './payment-methods-manager';
import {
  obtenerNegocio,
  guardarNegocio,
  RENGLONES_ARRIBA,
  RENGLONES_ABAJO,
  type Negocio,
} from '../services/business-repo';
import {
  obtenerEstadoLicencia,
  activarLicencia,
  type EstadoLicencia,
} from '@/features/licencia/services/license-repo';

/** Tamaño máximo del logo (base64 vive en la base de datos). */
const LOGO_MAX_BYTES = 300 * 1024;

export function BusinessView() {
  const [negocio, setNegocio] = useState<Negocio | null>(null);
  const [licencia, setLicencia] = useState<EstadoLicencia | null>(null);
  const [codigo, setCodigo] = useState('');
  const [msg, setMsg] = useState<{ texto: string; error: boolean } | null>(null);
  const [msgLic, setMsgLic] = useState<{ texto: string; error: boolean } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    obtenerNegocio().then(setNegocio);
    obtenerEstadoLicencia().then(setLicencia);
  }, []);

  if (!negocio) {
    return <p className="py-10 text-center text-sm text-gray-500">Cargando…</p>;
  }

  const set = (cambios: Partial<Negocio>) => setNegocio({ ...negocio, ...cambios });
  const setRenglon = (lado: 'arriba' | 'abajo', i: number, valor: string) => {
    const recibo = { ...negocio.recibo, [lado]: [...negocio.recibo[lado]] };
    recibo[lado][i] = valor;
    set({ recibo });
  };

  const subirLogo = (archivo: File | undefined) => {
    if (!archivo) return;
    if (archivo.size > LOGO_MAX_BYTES) {
      setMsg({ texto: 'El logo es muy pesado. Usa una imagen de menos de 300 KB.', error: true });
      return;
    }
    const lector = new FileReader();
    lector.onload = () => set({ logo: String(lector.result) });
    lector.readAsDataURL(archivo);
  };

  const guardar = async () => {
    try {
      await guardarNegocio(negocio);
      setMsg({ texto: 'Guardado. Los recibos ya salen con este formato.', error: false });
    } catch (e) {
      setMsg({ texto: String(e), error: true });
    }
  };

  const activar = async () => {
    setMsgLic(null);
    const r = await activarLicencia(codigo);
    if (r.error) {
      setMsgLic({ texto: r.error, error: true });
    } else {
      setCodigo('');
      setLicencia(await obtenerEstadoLicencia());
      setMsgLic({ texto: 'Programa activado. ¡Gracias!', error: false });
      // Avisar a la App para que el chip "Prueba: N días" del header desaparezca ya.
      window.dispatchEvent(new Event('licencia-activada'));
    }
  };

  const lineasArriba = negocio.recibo.arriba.filter((l) => l.trim());

  return (
    <div className="mx-auto max-w-4xl p-6">
      <h2 className="text-lg font-semibold text-white">Negocio</h2>
      <p className="mb-5 text-sm text-gray-500">
        Datos del negocio, formato del recibo y licencia del programa.
      </p>

      <div className="grid gap-5 lg:grid-cols-[1fr,260px]">
        <div className="space-y-5">
          {/* Datos básicos */}
          <section className="rounded-2xl bg-gray-900 p-5">
            <h3 className="mb-3 text-sm font-semibold text-gray-200">Datos del negocio</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <Campo etiqueta="Nombre del negocio">
                <input
                  value={negocio.nombre}
                  onChange={(e) => set({ nombre: e.target.value })}
                  placeholder="Tienda Doña Marta"
                  className="w-full rounded-xl bg-gray-800 px-3 py-2 text-sm text-gray-200 outline-none focus:ring-1 focus:ring-green-500"
                />
              </Campo>
              <Campo etiqueta="NIT (opcional)">
                <input
                  value={negocio.nit ?? ''}
                  onChange={(e) => set({ nit: e.target.value })}
                  placeholder="901.234.567-8"
                  className="w-full rounded-xl bg-gray-800 px-3 py-2 text-sm text-gray-200 outline-none focus:ring-1 focus:ring-green-500"
                />
              </Campo>
              <Campo etiqueta="Dirección (opcional)">
                <input
                  value={negocio.direccion ?? ''}
                  onChange={(e) => set({ direccion: e.target.value })}
                  placeholder="Cra 7 # 12-34, Fusagasugá"
                  className="w-full rounded-xl bg-gray-800 px-3 py-2 text-sm text-gray-200 outline-none focus:ring-1 focus:ring-green-500"
                />
              </Campo>
              <Campo etiqueta="Teléfono (opcional)">
                <input
                  value={negocio.telefono ?? ''}
                  onChange={(e) => set({ telefono: e.target.value })}
                  placeholder="310 123 4567"
                  className="w-full rounded-xl bg-gray-800 px-3 py-2 text-sm text-gray-200 outline-none focus:ring-1 focus:ring-green-500"
                />
              </Campo>
            </div>
          </section>

          <PaymentMethodsManager />

          {/* Logo */}
          <section className="rounded-2xl bg-gray-900 p-5">
            <h3 className="mb-1 text-sm font-semibold text-gray-200">Logo del recibo</h3>
            <p className="mb-3 text-xs text-gray-500">
              Sale centrado arriba del recibo. Ideal: imagen sencilla en blanco y negro, menos de 300 KB.
            </p>
            <div className="flex items-center gap-4">
              {negocio.logo ? (
                <img
                  src={negocio.logo}
                  alt="Logo"
                  className="h-16 max-w-[160px] rounded bg-[#fff] object-contain p-1"
                />
              ) : (
                <div className="flex h-16 w-28 items-center justify-center rounded border border-dashed border-gray-700 text-xs text-gray-500">
                  Sin logo
                </div>
              )}
              <div className="flex gap-2">
                <button
                  onClick={() => fileRef.current?.click()}
                  className="rounded-xl bg-gray-800 px-3 py-2 text-sm text-gray-200 hover:bg-gray-700"
                >
                  {negocio.logo ? 'Cambiar…' : 'Subir logo…'}
                </button>
                {negocio.logo && (
                  <button
                    onClick={() => set({ logo: null })}
                    className="rounded-xl bg-gray-800 px-3 py-2 text-sm text-red-400 hover:bg-gray-700"
                  >
                    Quitar
                  </button>
                )}
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => subirLogo(e.target.files?.[0])}
              />
            </div>
          </section>

          {/* Renglones del recibo */}
          <section className="rounded-2xl bg-gray-900 p-5">
            <h3 className="mb-1 text-sm font-semibold text-gray-200">Texto del recibo</h3>
            <p className="mb-3 text-xs text-gray-500">
              {RENGLONES_ARRIBA} renglones arriba (encabezado) y {RENGLONES_ABAJO} abajo (despedida).
              Los que dejes vacíos no se imprimen.
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                {negocio.recibo.arriba.map((v, i) => (
                  <input
                    key={`a${i}`}
                    value={v}
                    onChange={(e) => setRenglon('arriba', i, e.target.value)}
                    placeholder={
                      i === 0 ? negocio.nombre || 'Nombre del negocio' : `Renglón ${i + 1} (arriba)`
                    }
                    className="w-full rounded-xl bg-gray-800 px-3 py-2 text-sm text-gray-200 outline-none focus:ring-1 focus:ring-green-500"
                  />
                ))}
              </div>
              <div className="space-y-2">
                {negocio.recibo.abajo.map((v, i) => (
                  <input
                    key={`b${i}`}
                    value={v}
                    onChange={(e) => setRenglon('abajo', i, e.target.value)}
                    placeholder={i === 0 ? '¡Gracias por su compra!' : `Renglón ${i + 1} (abajo)`}
                    className="w-full rounded-xl bg-gray-800 px-3 py-2 text-sm text-gray-200 outline-none focus:ring-1 focus:ring-green-500"
                  />
                ))}
              </div>
            </div>
            <div className="mt-4 flex items-center gap-3">
              <button
                onClick={guardar}
                className="rounded-xl bg-green-600 px-5 py-2.5 text-sm font-semibold text-ink hover:bg-green-500"
              >
                Guardar cambios
              </button>
              {msg && (
                <span className={`text-sm ${msg.error ? 'text-red-400' : 'text-green-400'}`}>
                  {msg.texto}
                </span>
              )}
            </div>
          </section>

          {/* Licencia */}
          <section className="rounded-2xl bg-gray-900 p-5">
            <h3 className="mb-1 text-sm font-semibold text-gray-200">Licencia del programa</h3>
            {licencia?.tipo === 'activada' ? (
              <p className="text-sm text-green-400">
                <Check size={14} className="inline" /> Activado a nombre de <span className="font-semibold">{licencia.cliente}</span>
              </p>
            ) : (
              <>
                <p className="mb-3 text-sm text-amber-400">
                  {licencia?.tipo === 'prueba'
                    ? `Versión de prueba: quedan ${licencia.diasRestantes} día(s).`
                    : 'La prueba terminó. Activa el programa para seguir usándolo.'}
                </p>
                <div className="flex gap-2">
                  <input
                    value={codigo}
                    onChange={(e) => setCodigo(e.target.value)}
                    placeholder="Pega aquí tu código de activación"
                    className="flex-1 rounded-xl bg-gray-800 px-3 py-2 text-sm text-gray-200 outline-none focus:ring-1 focus:ring-green-500"
                  />
                  <button
                    onClick={activar}
                    disabled={!codigo.trim()}
                    className="rounded-xl bg-green-600 px-4 py-2 text-sm font-semibold text-ink hover:bg-green-500 disabled:opacity-40"
                  >
                    Activar
                  </button>
                </div>
                {msgLic && (
                  <p className={`mt-2 text-sm ${msgLic.error ? 'text-red-400' : 'text-green-400'}`}>
                    {msgLic.texto}
                  </p>
                )}
              </>
            )}
          </section>
        </div>

        {/* Vista previa del recibo */}
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
            Vista previa
          </p>
          <div className="rounded-xl bg-[#fff] px-4 py-4 font-mono text-[11px] text-black">
            {negocio.logo && (
              <img src={negocio.logo} alt="" className="mx-auto mb-2 max-h-14 object-contain" />
            )}
            {(lineasArriba.length ? lineasArriba : [negocio.nombre || 'NegocIA POS']).map((l, i) => (
              <p key={i} className={`text-center ${i === 0 ? 'text-sm font-bold uppercase' : ''}`}>
                {l}
              </p>
            ))}
            <p className="mt-1 text-center">Recibo de venta No. 000123</p>
            <div className="my-2 border-t border-dashed border-neutral-400" />
            <p>09/07/2026, 9:45 p. m.</p>
            <p>Atendió: María</p>
            <div className="my-2 border-t border-dashed border-neutral-400" />
            <div className="flex justify-between">
              <span>2 x Pan aliñado</span>
              <span>$ 5.000</span>
            </div>
            <div className="my-2 border-t border-dashed border-neutral-400" />
            <div className="flex justify-between text-sm font-bold">
              <span>TOTAL</span>
              <span>$ 5.000</span>
            </div>
            <div className="my-2 border-t border-dashed border-neutral-400" />
            {negocio.recibo.abajo
              .filter((l) => l.trim())
              .map((l, i) => (
                <p key={i} className="text-center">
                  {l}
                </p>
              ))}
            {!negocio.recibo.abajo.some((l) => l.trim()) && (
              <p className="text-center">¡Gracias por su compra!</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Campo({ etiqueta, children }: { etiqueta: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs text-gray-500">{etiqueta}</span>
      {children}
    </label>
  );
}
