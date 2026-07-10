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

/** Consecutivo de factura de venta (ej: No. 000123). */
export function numeroVenta(consecutivo: number | null): string {
  return consecutivo ? `No. ${String(consecutivo).padStart(6, '0')}` : '';
}

/** Consecutivo de cotización (ej: COT-0012). */
export function numeroCotizacion(consecutivo: number | null): string {
  return consecutivo ? `COT-${String(consecutivo).padStart(4, '0')}` : '';
}

/** Consecutivo de gasto (ej: G-0034). */
export function numeroGasto(consecutivo: number | null): string {
  return consecutivo ? `G-${String(consecutivo).padStart(4, '0')}` : '';
}
