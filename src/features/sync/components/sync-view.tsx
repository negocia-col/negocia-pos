import { useEffect, useState } from 'react';
import { obtenerVinculo, vincular, desvincular, type Vinculo } from '../services/link-repo';
import { contarPendientes } from '../services/sync-collector';
import { sincronizar } from '../services/sync-uploader';
import {
  movimientosDetenidos,
  reintentarDetenidos,
  type MovimientoDetenido,
} from '../services/sync-movimientos';
import { mensajeSync } from '../lib/mensaje-sync';
import { fechaHora } from '@/shared/lib/format';
import { leerErrorSync, MENSAJE_NO_CONECTADA, type ErrorSync } from '../lib/estado-sync';

/** Pestaña "Nube" (admin): conecta la caja a la empresa y sube los datos para
 *  ver el negocio desde el celular. */
export function SyncView() {
  const [vinculo, setVinculo] = useState<Vinculo | null>(null);
  const [pendientes, setPendientes] = useState(0);
  const [cargando, setCargando] = useState(true);
  const [codigo, setCodigo] = useState('');
  const [conectando, setConectando] = useState(false);
  const [sincronizando, setSincronizando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [fallaAuto, setFallaAuto] = useState<ErrorSync | null>(null);
  const [detenidos, setDetenidos] = useState<MovimientoDetenido[]>([]);

  async function recargar() {
    const v = await obtenerVinculo();
    setVinculo(v);
    setPendientes(v ? await contarPendientes() : 0);
    setDetenidos(v ? await movimientosDetenidos() : []);
    const f = leerErrorSync();
    setFallaAuto(v && f && f.mensaje !== MENSAJE_NO_CONECTADA ? f : null);
    setCargando(false);
  }
  useEffect(() => {
    recargar();
  }, []);

  async function onConectar() {
    setError(null);
    setMsg(null);
    if (!codigo.trim()) {
      setError('Escribe el código de conexión.');
      return;
    }
    setConectando(true);
    try {
      const v = await vincular(codigo);
      setMsg(`Caja conectada a ${v.companyName ?? 'tu empresa'}.`);
      setCodigo('');
      await recargar();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo conectar.');
    } finally {
      setConectando(false);
    }
  }

  async function onSincronizar() {
    setError(null);
    setMsg(null);
    setSincronizando(true);
    try {
      const r = await sincronizar();
      setMsg(mensajeSync(r));
      await recargar();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo sincronizar.');
    } finally {
      setSincronizando(false);
    }
  }

  async function onReintentar() {
    await reintentarDetenidos();
    setMsg('Quedaron en cola: se reintentan en la próxima subida.');
    await recargar();
  }

  async function onDesconectar() {
    if (!window.confirm('¿Desconectar esta caja de la nube? Dejará de subir datos.')) return;
    await desvincular();
    setMsg('Caja desconectada.');
    await recargar();
  }

  if (cargando) {
    return <p className="py-10 text-center text-sm text-gray-500">Cargando…</p>;
  }

  return (
    <div className="mx-auto max-w-3xl p-6">
      <div className="mb-4">
        <h2 className="text-lg font-semibold text-white">Nube</h2>
        <p className="text-sm text-gray-500">
          Conecta esta caja a tu cuenta NegocIA para ver las ventas del local desde el celular.
        </p>
      </div>

      {vinculo ? (
        <div className="rounded-xl border border-gray-800 bg-gray-900 p-5">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-green-500" />
            <p className="text-sm font-medium text-white">
              Conectada a {vinculo.companyName ?? 'tu empresa'}
            </p>
          </div>
          <p className="mt-2 text-xs text-gray-500">
            {vinculo.ultimaSync
              ? `Última subida: ${fechaHora(vinculo.ultimaSync)}`
              : 'Aún no has subido datos'}
            {' · '}
            {pendientes > 0 || detenidos.length > 0
              ? [
                  pendientes > 0 ? `${pendientes} pendientes` : null,
                  detenidos.length > 0 ? `${detenidos.length} detenidos` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : 'todo al día'}
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              onClick={onSincronizar}
              disabled={sincronizando}
              className="rounded-xl bg-green-600 px-5 py-2.5 text-sm font-semibold text-ink hover:bg-green-500 disabled:opacity-50"
            >
              {sincronizando ? 'Subiendo…' : 'Sincronizar ahora'}
            </button>
            <button
              onClick={onDesconectar}
              className="rounded-xl bg-gray-800 px-4 py-2.5 text-sm text-red-400 hover:bg-gray-700"
            >
              Desconectar caja
            </button>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-gray-800 bg-gray-900 p-5">
          <p className="text-sm font-medium text-white">Conectar esta caja</p>
          <ol className="mb-3 mt-2 list-decimal space-y-1 pl-5 text-xs text-gray-500">
            <li>Entra a NegocIA en tu celular o computador.</li>
            <li>Ve a Ajustes → "Conectar una caja" y genera un código.</li>
            <li>Escribe ese código aquí (vence en 15 minutos).</li>
          </ol>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={codigo}
              onChange={(e) => setCodigo(e.target.value.toUpperCase())}
              onKeyDown={(e) => e.key === 'Enter' && onConectar()}
              placeholder="Código de 8 caracteres"
              className="w-52 rounded-xl bg-gray-800 px-3 py-2.5 text-sm uppercase tracking-widest text-white outline-none placeholder:tracking-normal placeholder:text-gray-500 focus:ring-2 focus:ring-green-500"
            />
            <button
              onClick={onConectar}
              disabled={conectando}
              className="rounded-xl bg-green-600 px-5 py-2.5 text-sm font-semibold text-ink hover:bg-green-500 disabled:opacity-50"
            >
              {conectando ? 'Conectando…' : 'Conectar'}
            </button>
          </div>
        </div>
      )}

      {vinculo && detenidos.length > 0 && (
        <div className="mt-4 rounded-xl border border-amber-900 bg-gray-900 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium text-amber-400">
              {detenidos.length} movimiento{detenidos.length === 1 ? '' : 's'} de inventario que la nube no aceptó
            </p>
            <button
              onClick={onReintentar}
              className="rounded-xl bg-gray-800 px-4 py-2 text-xs text-white hover:bg-gray-700"
            >
              Reintentar
            </button>
          </div>
          <p className="mt-1 text-xs text-gray-500">
            El stock de la caja está bien; solo falta que la nube los sume. Se dejaron de reintentar solos.
          </p>
          <ul className="mt-2 space-y-1 text-xs text-gray-400">
            {detenidos.slice(0, 20).map((m) => (
              <li key={m.id}>
                {fechaHora(m.fecha)} · {m.productoNombre} · {m.motivo} {m.delta > 0 ? '+' : ''}
                {m.delta} — {m.error ?? 'rechazado'}
              </li>
            ))}
          </ul>
        </div>
      )}
      {vinculo && fallaAuto && (
        <p className="mt-4 text-xs text-amber-400">
          La última subida automática falló ({fechaHora(new Date(fallaAuto.fecha))}): {fallaAuto.mensaje}
        </p>
      )}
      {msg && (
        <p className={`mt-4 text-sm ${msg.includes('Quedaron') ? 'text-amber-400' : 'text-green-400'}`}>{msg}</p>
      )}
      {error && <p className="mt-4 text-sm text-red-400">{error}</p>}
    </div>
  );
}
