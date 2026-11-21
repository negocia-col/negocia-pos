import { haceCuanto } from '@/features/sync/lib/politica-sync';

/** PRP-029 · Fase 7: textos de la pantalla de fiados para lo que bajó de la web. */

/** De dónde vino un abono o un fiado. null = de esta caja (no se marca). */
export function etiquetaOrigen(origen: string | null, que: 'Abono' | 'Fiado'): string | null {
  if (!origen) return null;
  return origen === 'web' ? `${que} registrado en la web` : `${que} registrado en la caja ${origen}`;
}

/** Desde cuánto se puede dudar de que el saldo incluya los abonos de la web. */
export const AVISO_TRAS_MS = 15 * 60_000;

/**
 * Aviso antes de cobrar si la caja lleva rato sin cruzar con la web: un abono
 * hecho en la web después de eso todavía no aparece aquí. null = no avisar
 * (caja sin vincular o sincronizada hace poco).
 */
export function avisoSaldoSinCruzar(
  vinculada: boolean | null,
  ultimaExitosa: number | null,
  ahora: number
): string | null {
  if (!vinculada) return null;
  if (ultimaExitosa !== null && ahora - ultimaExitosa < AVISO_TRAS_MS) return null;
  const cuando = ultimaExitosa === null ? 'todavía no' : haceCuanto(ultimaExitosa, ahora);
  return (
    `Último cruce con la web: ${cuando}. Si el cliente abonó en la web después, ese abono aún no ` +
    'aparece aquí: confírmalo con él antes de cobrar.'
  );
}
