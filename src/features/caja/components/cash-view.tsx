import { useEffect, useState } from 'react';
import {
  resumenCajaHoy,
  guardarBaseDefault,
  ajustarBaseHoy,
  quitarAjusteHoy,
  registrarArqueo,
  arqueosRecientes,
  type ResumenCaja,
  type Arqueo,
} from '../services/cash-repo';
import { useAuthStore } from '@/features/auth/store/auth-store';
import { formatoCOP, fechaHora } from '@/shared/lib/format';
import { useEsRestaurante } from '@/features/negocio/store/tipo-negocio-store';
import { ResumenCocinaHoy } from '@/features/restaurante/components/resumen-cocina';

/** Texto y color del cuadre según la diferencia (contado − esperado). */
function cuadre(dif: number): { texto: string; clase: string } {
  if (Math.abs(dif) < 1) return { texto: 'Caja cuadrada', clase: 'text-green-400' };
  if (dif > 0) return { texto: `Sobran ${formatoCOP(dif)}`, clase: 'text-yellow-400' };
  return { texto: `Faltan ${formatoCOP(-dif)}`, clase: 'text-red-400' };
}

export function CashView() {
  const vendedor = useAuthStore((s) => s.vendedorActivo);
  const esRestaurante = useEsRestaurante();
  const [resumen, setResumen] = useState<ResumenCaja | null>(null);
  const [cargando, setCargando] = useState(true);
  const [baseHoyInput, setBaseHoyInput] = useState('');
  const [baseDefaultInput, setBaseDefaultInput] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  // Arqueo (cierre de caja)
  const [contadoInput, setContadoInput] = useState('');
  const [notaInput, setNotaInput] = useState('');
  const [errArqueo, setErrArqueo] = useState<string | null>(null);
  const [guardandoArqueo, setGuardandoArqueo] = useState(false);
  const [arqueos, setArqueos] = useState<Arqueo[]>([]);

  async function recargar() {
    setCargando(true);
    const [r, hist] = await Promise.all([resumenCajaHoy(), arqueosRecientes()]);
    setResumen(r);
    setArqueos(hist);
    setBaseHoyInput(String(Math.round(r.baseHoy)));
    setBaseDefaultInput(String(Math.round(r.baseDefault)));
    setCargando(false);
  }
  useEffect(() => {
    recargar();
  }, []);

  async function onGuardarHoy() {
    setMsg(null);
    await ajustarBaseHoy(Number(baseHoyInput || '0'));
    setMsg('Base de hoy actualizada.');
    await recargar();
  }
  async function onQuitarAjuste() {
    setMsg(null);
    await quitarAjusteHoy();
    setMsg('Hoy vuelve a usar la base de siempre.');
    await recargar();
  }
  async function onGuardarDefault() {
    setMsg(null);
    await guardarBaseDefault(Number(baseDefaultInput || '0'));
    setMsg('Base predeterminada guardada.');
    await recargar();
  }

  async function onRegistrarArqueo() {
    setMsg(null);
    setErrArqueo(null);
    if (contadoInput.trim() === '') {
      setErrArqueo('Escribe cuánto contaste en el cajón.');
      return;
    }
    setGuardandoArqueo(true);
    try {
      const dif = await registrarArqueo(Number(contadoInput), vendedor?.id ?? null, notaInput);
      setMsg(`Cierre registrado — ${cuadre(dif).texto.toLowerCase()}.`);
      setContadoInput('');
      setNotaInput('');
      await recargar();
    } catch (e) {
      setErrArqueo(e instanceof Error ? e.message : 'No se pudo registrar el cierre.');
    } finally {
      setGuardandoArqueo(false);
    }
  }

  if (cargando || !resumen) {
    return <p className="py-10 text-center text-sm text-gray-500">Cargando…</p>;
  }

  const difPreview = contadoInput.trim() === '' ? null : Number(contadoInput) - resumen.efectivoEsperado;

  return (
    <div className="mx-auto max-w-3xl p-6">
      <div className="mb-4">
        <h2 className="text-lg font-semibold text-white">Caja</h2>
        <p className="text-sm text-gray-500">
          La base es el efectivo con el que abres la caja para dar vueltas.
        </p>
      </div>

      {/* Resumen del día */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-gray-800 bg-gray-900 p-5">
          <p className="text-xs uppercase tracking-wide text-gray-500">Base de hoy</p>
          <p className="mt-1 text-3xl font-bold text-green-400">{formatoCOP(resumen.baseHoy)}</p>
          <p className="mt-1 text-xs text-gray-500">
            {resumen.ajustadaHoy ? 'Ajustada solo para hoy' : 'Usando la base de siempre'}
          </p>
        </div>
        <div className="rounded-xl border border-gray-800 bg-gray-900 p-5">
          <p className="text-xs uppercase tracking-wide text-gray-500">Efectivo esperado en caja</p>
          <p className="mt-1 text-3xl font-bold text-white">{formatoCOP(resumen.efectivoEsperado)}</p>
          <p className="mt-1 text-xs text-gray-500">
            Base {formatoCOP(resumen.baseHoy)} + ventas efectivo{' '}
            {formatoCOP(resumen.ventasEfectivoHoy)}
            {resumen.propinasEfectivoHoy > 0 && <> + propinas {formatoCOP(resumen.propinasEfectivoHoy)}</>}
            {resumen.abonosEfectivoHoy > 0 && <> + abonos {formatoCOP(resumen.abonosEfectivoHoy)}</>}
            {/* PRP-033: cuadres de domiciliarios menos bases que salieron hoy. */}
            {resumen.domiciliosHoy !== 0 && (
              <> {resumen.domiciliosHoy > 0 ? '+' : '−'} domicilios {formatoCOP(Math.abs(resumen.domiciliosHoy))}</>
            )}{' '}
            − gastos {formatoCOP(resumen.gastosHoy)}
            {resumen.devolucionesHoy > 0 && (
              <> − devoluciones {formatoCOP(resumen.devolucionesHoy)}</>
            )}
          </p>
        </div>
      </div>

      {/* PRP-032 (0029): transferencias que no han llegado. No están en el esperado ni en lo cobrado. */}
      {resumen.pendientesConfirmar.cantidad > 0 && (
        <div className="mt-3 rounded-xl border border-amber-700/60 bg-amber-950/30 px-4 py-3 text-sm text-amber-200">
          Pendiente de confirmar: {resumen.pendientesConfirmar.cantidad} venta(s) por{' '}
          <span className="font-semibold">{formatoCOP(resumen.pendientesConfirmar.monto)}</span>
          <span className="text-amber-300/70"> · esperando transferencia, todavía no cuentan como cobradas</span>
        </div>
      )}

      {msg && <p className="mt-3 text-sm text-green-400">{msg}</p>}

      {/* PRP-030 f6: cuánto costó la cocina hoy frente a lo vendido. */}
      {esRestaurante && (
        <div className="mt-5">
          <ResumenCocinaHoy />
        </div>
      )}

      {/* Arqueo / cierre de caja */}
      <div className="mt-5 rounded-xl border border-gray-800 bg-gray-900 p-4">
        <p className="text-sm font-medium text-white">Cierre de caja (arqueo)</p>
        <p className="mb-3 mt-0.5 text-xs text-gray-500">
          Cuenta el efectivo del cajón y registra el cierre. Te dice si cuadra, sobra o falta.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={contadoInput}
            onChange={(e) => setContadoInput(e.target.value.replace(/[^\d]/g, ''))}
            onKeyDown={(e) => e.key === 'Enter' && onRegistrarArqueo()}
            inputMode="numeric"
            placeholder="¿Cuánto contaste?"
            className="w-44 rounded-xl bg-gray-800 px-3 py-2.5 text-sm text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-green-500"
          />
          <input
            value={notaInput}
            onChange={(e) => setNotaInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && onRegistrarArqueo()}
            placeholder="Nota (opcional)"
            className="min-w-[10rem] flex-1 rounded-xl bg-gray-800 px-3 py-2.5 text-sm text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-green-500"
          />
          <button
            onClick={onRegistrarArqueo}
            disabled={guardandoArqueo}
            className="rounded-xl bg-green-600 px-5 py-2.5 text-sm font-semibold text-ink hover:bg-green-500 disabled:opacity-50"
          >
            Registrar cierre
          </button>
        </div>
        {difPreview !== null && (
          <p className={`mt-2 text-sm font-semibold ${cuadre(difPreview).clase}`}>
            {cuadre(difPreview).texto}
            <span className="ml-2 font-normal text-gray-500">
              (contado {formatoCOP(Number(contadoInput))} vs esperado{' '}
              {formatoCOP(resumen.efectivoEsperado)})
            </span>
          </p>
        )}
        {errArqueo && <p className="mt-2 text-sm text-red-400">{errArqueo}</p>}

        {/* Historial de cierres */}
        {arqueos.length > 0 && (
          <ul className="mt-4 space-y-2 border-t border-gray-800 pt-4">
            {arqueos.map((a) => {
              const c = cuadre(a.diferencia);
              return (
                <li key={a.id} className="rounded-xl border border-gray-800 bg-gray-950 p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-gray-500">{fechaHora(a.fecha)}</span>
                    <span className={`text-sm font-semibold ${c.clase}`}>{c.texto}</span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-sm">
                    <span className="text-gray-300">Contó {formatoCOP(a.contado)}</span>
                    <span className="text-gray-500">Esperado {formatoCOP(a.esperado)}</span>
                  </div>
                  {(a.vendedorNombre || a.nota) && (
                    <p className="mt-1 text-xs text-gray-500">
                      {a.vendedorNombre}
                      {a.vendedorNombre && a.nota ? ' · ' : ''}
                      {a.nota}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Ajustar base de hoy */}
      <div className="mt-5 rounded-xl border border-gray-800 bg-gray-900 p-4">
        <p className="text-sm font-medium text-white">Base de hoy</p>
        <p className="mb-3 mt-0.5 text-xs text-gray-500">
          Cámbiala si hoy abres con un monto distinto. No afecta los demás días.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={baseHoyInput}
            onChange={(e) => setBaseHoyInput(e.target.value.replace(/[^\d]/g, ''))}
            onKeyDown={(e) => e.key === 'Enter' && onGuardarHoy()}
            inputMode="numeric"
            placeholder="Monto"
            className="w-40 rounded-xl bg-gray-800 px-3 py-2.5 text-sm text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-green-500"
          />
          <button
            onClick={onGuardarHoy}
            className="rounded-xl bg-green-600 px-5 py-2.5 text-sm font-semibold text-ink hover:bg-green-500"
          >
            Guardar base de hoy
          </button>
          {resumen.ajustadaHoy && (
            <button
              onClick={onQuitarAjuste}
              className="rounded-xl bg-gray-800 px-4 py-2.5 text-sm text-gray-300 hover:bg-gray-700"
            >
              Volver a la de siempre
            </button>
          )}
        </div>
      </div>

      {/* Base predeterminada */}
      <div className="mt-3 rounded-xl border border-gray-800 bg-gray-900 p-4">
        <p className="text-sm font-medium text-white">Base predeterminada (todos los días)</p>
        <p className="mb-3 mt-0.5 text-xs text-gray-500">
          Se usa automáticamente cada día al abrir. Prográmala una sola vez.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={baseDefaultInput}
            onChange={(e) => setBaseDefaultInput(e.target.value.replace(/[^\d]/g, ''))}
            onKeyDown={(e) => e.key === 'Enter' && onGuardarDefault()}
            inputMode="numeric"
            placeholder="Monto"
            className="w-40 rounded-xl bg-gray-800 px-3 py-2.5 text-sm text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-green-500"
          />
          <button
            onClick={onGuardarDefault}
            className="rounded-xl bg-gray-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-gray-600"
          >
            Guardar predeterminada
          </button>
        </div>
      </div>
    </div>
  );
}
