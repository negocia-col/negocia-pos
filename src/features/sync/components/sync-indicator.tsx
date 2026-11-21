import { useSyncStore } from '../store/sync-store';
import { textoIndicador, type Tono } from '../lib/politica-sync';
import { useAhora } from '../hooks/use-ahora';

const PUNTO: Record<Tono, string> = {
  ok: 'bg-green-500',
  trabajando: 'bg-sky-400 animate-pulse',
  quieto: 'bg-gray-500',
  aviso: 'bg-amber-400',
};

/**
 * Estado de la nube en el encabezado, siempre visible y discreto: "Al día hace
 * 3 min" · "Sincronizando… 40%" · "Sin internet · 85 pendientes". El dueño lo
 * toca para ir a la pestaña Nube; al cajero solo le informa. Caja sin nube:
 * no se muestra.
 */
export function SyncIndicator({ onAbrir }: { onAbrir?: () => void }) {
  const estado = useSyncStore();
  const ahora = useAhora();
  const vista = textoIndicador(estado, ahora);
  if (!vista) return null;
  // En pantallas angostas (la mayoría de cajas) va la versión corta ("Al día",
  // "Sin internet") para no empujar las pestañas a otra fila; el texto
  // completo queda en el globo al pasar el mouse.
  const corto = vista.texto.split(/ hace | · /)[0];
  const contenido = (
    <>
      <span className={`h-2 w-2 shrink-0 rounded-full ${PUNTO[vista.tono]}`} />
      <span className="truncate 2xl:hidden">{corto}</span>
      <span className="hidden truncate 2xl:inline">{vista.texto}</span>
    </>
  );
  const clase = 'flex max-w-[16rem] items-center gap-1.5 rounded-full px-2.5 py-1 text-xs text-gray-400';
  return onAbrir ? (
    <button onClick={onAbrir} className={`${clase} hover:bg-gray-800 hover:text-gray-200`} title={`${vista.texto} · Ver la nube`}>
      {contenido}
    </button>
  ) : (
    <span className={clase} title={vista.texto}>{contenido}</span>
  );
}
