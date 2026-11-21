import { useState } from 'react';
import { useSyncStore } from '../store/sync-store';
import { diaLocal, diasSinSincronizar, necesitaRecordatorio } from '../lib/politica-sync';
import { useAhora } from '../hooks/use-ahora';

const CLAVE = 'negocia-sync-recordatorio';

function descartadoHoy(hoy: string): boolean {
  try {
    return localStorage.getItem(CLAVE) === hoy;
  } catch {
    return false;
  }
}

/**
 * Recordatorio suave para el DUEÑO si la caja lleva 3+ días sin sincronizar.
 * Una franja delgada bajo el encabezado: no bloquea ni tapa la venta y se
 * descarta por el día con "Hoy no".
 */
export function SyncRecordatorio({ onAbrir }: { onAbrir: () => void }) {
  const estado = useSyncStore();
  const ahora = useAhora(60_000);
  const hoy = diaLocal(ahora);
  const [descartado, setDescartado] = useState<string | null>(() => (descartadoHoy(hoy) ? hoy : null));
  if (descartado === hoy || !necesitaRecordatorio(estado, ahora)) return null;

  const dias = diasSinSincronizar(estado, ahora);
  function hoyNo() {
    try {
      localStorage.setItem(CLAVE, hoy);
    } catch {
      /* sin almacenamiento: se oculta solo en esta sesión */
    }
    setDescartado(hoy);
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 bg-gray-900 px-6 py-1.5 text-xs text-gray-400">
      <span>
        Esta caja lleva {dias} días sin sincronizar con la nube. Las ventas están guardadas aquí y se suben
        solas cuando haya internet.
      </span>
      <span className="flex shrink-0 gap-3">
        <button onClick={onAbrir} className="text-green-400 hover:underline">
          Ver Nube
        </button>
        <button onClick={hoyNo} className="hover:text-gray-200">
          Hoy no
        </button>
      </span>
    </div>
  );
}
