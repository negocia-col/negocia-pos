/** Formato de moneda colombiana sin decimales (ej: $ 1.500). */
export function formatoCOP(valor: number): string {
  return '$ ' + Math.round(valor).toLocaleString('es-CO');
}

/** Fecha y hora local corta para recibos e historial (ej: 19/06/2026, 1:25 p. m.). */
export function fechaHora(fecha: Date): string {
  return fecha.toLocaleString('es-CO', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}
