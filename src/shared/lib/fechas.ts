/** Periodos de los reportes. 'todo' = histórico completo. */
export type PeriodoFecha = 'hoy' | 'semana' | 'mes' | 'todo';

/** 00:00 (hora local) del día de `ahora`. */
export function inicioDeHoy(ahora: Date = new Date()): Date {
  const d = new Date(ahora);
  d.setHours(0, 0, 0, 0);
  return d;
}

/** ¿La fecha cae en el mismo día calendario local que `ahora`? */
export function esHoy(fecha: Date, ahora: Date = new Date()): boolean {
  return fecha.toDateString() === ahora.toDateString();
}

/**
 * Inicio del periodo (null para 'todo'): hoy 00:00, hace 6 días 00:00 (7 días
 * contando hoy) o el día 1 del mes. Hora local.
 */
export function inicioDePeriodo(periodo: PeriodoFecha, ahora: Date = new Date()): Date | null {
  if (periodo === 'todo') return null;
  if (periodo === 'mes') return new Date(ahora.getFullYear(), ahora.getMonth(), 1);
  const d = inicioDeHoy(ahora);
  if (periodo === 'semana') d.setDate(d.getDate() - 6);
  return d;
}
