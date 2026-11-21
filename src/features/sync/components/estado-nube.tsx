import { useSyncStore } from '../store/sync-store';
import { lineaNube, porcentaje } from '../lib/politica-sync';
import { useAhora } from '../hooks/use-ahora';
import { fechaHora } from '@/shared/lib/format';

/**
 * Estado completo de la sincronización automática en la pestaña Nube: cómo va,
 * cuándo fue la última exitosa y cuánto queda por subir.
 */
export function EstadoNube({ pendientes, detenidos }: { pendientes: number; detenidos: number }) {
  const s = useSyncStore();
  const ahora = useAhora(15_000);
  const pct = porcentaje(s.progreso);
  const color =
    s.estado === 'con_error' ? 'text-amber-400' : s.estado === 'sin_internet' ? 'text-gray-300' : 'text-gray-400';
  const resto = [
    pendientes > 0 ? `${pendientes.toLocaleString('es-CO')} pendientes por subir` : null,
    detenidos > 0 ? `${detenidos} detenidos` : null,
  ].filter(Boolean);

  return (
    <div className="mt-2 space-y-1.5">
      <p className={`text-sm ${color}`}>{lineaNube(s, ahora)}</p>
      {s.estado === 'sincronizando' && (
        <div className="h-1.5 w-full max-w-sm overflow-hidden rounded-full bg-gray-800">
          <div
            className={`h-full rounded-full bg-green-500 transition-all ${pct === null ? 'w-1/3 animate-pulse' : ''}`}
            style={pct === null ? undefined : { width: `${Math.max(pct, 3)}%` }}
          />
        </div>
      )}
      <p className="text-xs text-gray-500">
        {s.ultimaExitosa ? `Última sincronización exitosa: ${fechaHora(new Date(s.ultimaExitosa))}` : 'Aún no se ha sincronizado'}
        {' · '}
        {resto.length ? resto.join(' · ') : 'nada por subir'}
        {' · Se sincroniza sola cada 2 minutos cuando hay internet.'}
      </p>
    </div>
  );
}
