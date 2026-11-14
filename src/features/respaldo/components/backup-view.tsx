import { useEffect, useState } from 'react';
import { crearRespaldo, restaurarRespaldo } from '../services/backup-repo';
import {
  listarRespaldosAuto,
  abrirCarpetaRespaldos,
  type RespaldoAuto,
} from '../services/auto-backup';

/** Los comandos de Tauri rechazan con un texto plano; los Error traen .message. */
function mensajeError(e: unknown, fallback: string): string {
  if (typeof e === 'string') return e;
  if (e instanceof Error) return e.message;
  return fallback;
}

export function BackupView() {
  const [trabajando, setTrabajando] = useState<'respaldo' | 'restaurar' | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [autos, setAutos] = useState<RespaldoAuto[]>([]);

  useEffect(() => {
    listarRespaldosAuto().then(setAutos).catch(() => {});
  }, []);

  async function onRespaldar() {
    setMsg(null);
    setError(null);
    setTrabajando('respaldo');
    try {
      const ruta = await crearRespaldo();
      if (ruta) setMsg(`Respaldo guardado en:\n${ruta}`);
    } catch (e) {
      setError(mensajeError(e, 'No se pudo crear el respaldo.'));
    } finally {
      setTrabajando(null);
    }
  }

  async function onRestaurar() {
    setMsg(null);
    setError(null);
    const ok = window.confirm(
      'Vas a REEMPLAZAR todos los datos actuales con los del respaldo.\n\n' +
        'Esto no se puede deshacer. El programa se reiniciará. ¿Continuar?'
    );
    if (!ok) return;
    setTrabajando('restaurar');
    try {
      const hecho = await restaurarRespaldo();
      if (!hecho) setTrabajando(null);
      // Si fue exitoso, el programa se reinicia solo (no hace falta limpiar estado).
    } catch (e) {
      setError(mensajeError(e, 'No se pudo restaurar el respaldo.'));
      setTrabajando(null);
    }
  }

  return (
    <div className="mx-auto max-w-3xl p-6">
      <div className="mb-4">
        <h2 className="text-lg font-semibold text-white">Respaldo de datos</h2>
        <p className="text-sm text-gray-500">
          Guarda una copia de toda tu información en una USB. Si el computador falla, no pierdes nada.
        </p>
      </div>

      {/* Crear respaldo */}
      <div className="rounded-xl border border-gray-800 bg-gray-900 p-5">
        <p className="text-sm font-medium text-white">Crear respaldo</p>
        <p className="mb-3 mt-0.5 text-xs text-gray-500">
          Genera un archivo con todo: productos, ventas, fiados, gastos, caja y vendedores.
          Guárdalo en una memoria USB y repítelo seguido. Por seguridad, el respaldo no lleva la
          conexión con la nube: si restauras en otro equipo, vuelve a conectar la caja en la
          pestaña Nube.
        </p>
        <button
          onClick={onRespaldar}
          disabled={trabajando !== null}
          className="rounded-xl bg-green-600 px-5 py-2.5 text-sm font-semibold text-ink hover:bg-green-500 disabled:opacity-50"
        >
          {trabajando === 'respaldo' ? 'Guardando…' : 'Crear respaldo'}
        </button>
      </div>

      {/* Restaurar respaldo */}
      <div className="mt-3 rounded-xl border border-gray-800 bg-gray-900 p-5">
        <p className="text-sm font-medium text-white">Restaurar desde un respaldo</p>
        <p className="mb-3 mt-0.5 text-xs text-gray-500">
          Reemplaza los datos actuales con los de un archivo de respaldo. Úsalo solo si cambiaste de
          computador o perdiste la información. El programa se reiniciará.
        </p>
        <button
          onClick={onRestaurar}
          disabled={trabajando !== null}
          className="rounded-xl bg-gray-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-gray-600 disabled:opacity-50"
        >
          {trabajando === 'restaurar' ? 'Restaurando…' : 'Restaurar respaldo'}
        </button>
      </div>

      {/* Respaldos automáticos */}
      <div className="mt-3 rounded-xl border border-gray-800 bg-gray-900 p-5">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-medium text-white">
              Respaldo automático diario
              <span className="ml-2 rounded-full bg-green-900/40 px-2 py-0.5 text-xs text-green-400">
                activo
              </span>
            </p>
            <p className="mt-0.5 text-xs text-gray-500">
              Cada día, al abrir el programa, se guarda una copia sola (se conservan las últimas 7).
              Para llevarla a una USB, abre la carpeta y copia el archivo más reciente.
            </p>
          </div>
          <button
            onClick={() => abrirCarpetaRespaldos().catch(() => {})}
            className="shrink-0 rounded-xl bg-gray-800 px-3 py-2 text-sm text-gray-200 hover:bg-gray-700"
          >
            Abrir carpeta
          </button>
        </div>
        {autos.length > 0 && (
          <ul className="mt-3 space-y-1">
            {autos.map((r) => (
              <li key={r.nombre} className="flex justify-between text-xs text-gray-400">
                <span className="font-mono">{r.nombre}</span>
                <span>{(r.bytes / 1024 / 1024).toFixed(1)} MB</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {msg && <p className="mt-4 whitespace-pre-line text-sm text-green-400">{msg}</p>}
      {error && <p className="mt-4 text-sm text-red-400">{error}</p>}
    </div>
  );
}
