import { Check } from 'lucide-react';
import { useEffect, useState } from 'react';
import { PaymentMethodsManager } from './payment-methods-manager';
import { VozAvisos } from '@/features/pagos/components/voz-avisos';
import { ImpresoraCocina } from '@/features/impresoras/components/impresora-cocina';
import { MeserosCelular } from '@/features/restaurante/components/meseros-celular';
import { AjustesDomicilios } from '@/features/domicilios/components/ajustes-domicilios';
import { obtenerNegocio, guardarNegocio, TIPOS_NEGOCIO_CAJA, type Negocio } from '../services/business-repo';
import { formatoDesdeLocal } from '../lib/formato-recibo';
import { useEstadoRecibo } from './recibo-impreso';
import { ReciboEditable, ReciboSoloLectura, VistaPreviaRecibo } from './recibo-seccion';
import { useSerieCaja } from '@/features/sync/hooks/use-serie-caja';
import { numeroVenta } from '@/shared/lib/format';
import {
  obtenerEstadoLicencia,
  activarLicencia,
  type EstadoLicencia,
} from '@/features/licencia/services/license-repo';

export function BusinessView() {
  const [negocio, setNegocio] = useState<Negocio | null>(null);
  const [licencia, setLicencia] = useState<EstadoLicencia | null>(null);
  const [codigo, setCodigo] = useState('');
  const [msg, setMsg] = useState<{ texto: string; error: boolean } | null>(null);
  const [msgLic, setMsgLic] = useState<{ texto: string; error: boolean } | null>(null);
  const [guardados, setGuardados] = useState(0);
  // PRP-029 f6: vinculada a la nube → el formato del recibo lo manda la web.
  const estadoRecibo = useEstadoRecibo(guardados);
  const serie = useSerieCaja();

  useEffect(() => {
    obtenerNegocio().then(setNegocio);
    obtenerEstadoLicencia().then(setLicencia);
  }, []);

  if (!negocio || !estadoRecibo) {
    return <p className="py-10 text-center text-sm text-gray-500">Cargando…</p>;
  }

  const set = (cambios: Partial<Negocio>) => setNegocio({ ...negocio, ...cambios });
  const guardar = async () => {
    try {
      await guardarNegocio(negocio);
      setGuardados((g) => g + 1);
      setMsg({
        texto: vinculada ? 'Datos del negocio guardados.' : 'Guardado. Los recibos ya salen con este formato.',
        error: false,
      });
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

  const vinculada = estadoRecibo.vinculada;
  // Sin vincular, la vista previa sigue lo que se va escribiendo.
  const formato = vinculada ? estadoRecibo.formato : formatoDesdeLocal(negocio);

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
              {/* PRP-030: vinculada a la nube, el tipo lo manda la web. */}
              {!vinculada && (
                <Campo etiqueta="Tipo de negocio">
                  <select
                    value={negocio.tipoNegocio}
                    onChange={(e) => set({ tipoNegocio: e.target.value })}
                    className="w-full rounded-xl bg-gray-800 px-3 py-2 text-sm text-gray-200 outline-none focus:ring-1 focus:ring-green-500"
                  >
                    {TIPOS_NEGOCIO_CAJA.map((t) => (
                      <option key={t.valor} value={t.valor}>
                        {t.nombre}
                      </option>
                    ))}
                  </select>
                </Campo>
              )}
            </div>
            {/* PRP-030: solo restaurante. Sale en la pre-cuenta y se precalcula al cobrar. */}
            {negocio.tipoNegocio === 'restaurant' && (
              <div className="mt-3 max-w-xs">
                <Campo etiqueta="Propina sugerida % (0 la apaga)">
                  <input
                    inputMode="decimal"
                    value={String(negocio.propinaSugeridaPct)}
                    onChange={(e) => {
                      const v = Number(e.target.value.replace(',', '.').replace(/[^\d.]/g, ''));
                      set({ propinaSugeridaPct: Number.isFinite(v) ? Math.min(100, v) : 0 });
                    }}
                    className="w-full rounded-xl bg-gray-800 px-3 py-2 text-sm text-gray-200 outline-none focus:ring-1 focus:ring-green-500"
                  />
                </Campo>
                <p className="mt-1 text-xs text-gray-500">
                  La propina es voluntaria: no suma en ventas ni en utilidad.
                </p>
              </div>
            )}
          </section>

          <PaymentMethodsManager />

          {/* PRP-032: la voz que anuncia las transferencias recibidas. */}
          {vinculada && <VozAvisos />}

          {/* PRP-030 f4: la comanda sale sola en la impresora de cocina (de red). */}
          {negocio.tipoNegocio === 'restaurant' && <ImpresoraCocina />}
          {/* PRP-030 f5: los meseros toman pedidos desde el celular (wifi del local). */}
          {negocio.tipoNegocio === 'restaurant' && <MeserosCelular />}
          {/* PRP-033: domiciliarios fijos/externos y valor del domicilio. */}
          {negocio.tipoNegocio === 'restaurant' && <AjustesDomicilios />}

          {vinculada ? (
            <ReciboSoloLectura desdeWeb={formato.origen === 'web'} />
          ) : (
            <ReciboEditable
              negocio={negocio}
              set={set}
              onError={(texto) => setMsg({ texto, error: true })}
            />
          )}

          <div className="flex items-center gap-3">
            <button
              onClick={guardar}
              className="rounded-xl bg-green-600 px-5 py-2.5 text-sm font-semibold text-ink hover:bg-green-500"
            >
              Guardar cambios
            </button>
            {msg && (
              <span className={`text-sm ${msg.error ? 'text-red-400' : 'text-green-400'}`}>{msg.texto}</span>
            )}
          </div>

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

        {/* Vista previa del recibo: el mismo dibujo que se imprime */}
        <VistaPreviaRecibo formato={formato} numero={numeroVenta(123, serie)} />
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
