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

/**
 * Número de factura de venta.
 *
 * Sin serie (caja sin vincular a la nube): `No. 000123`, como siempre.
 * Con serie (caja vinculada, PRP-029): `C1-000123` — el mismo número que la
 * web muestra para esa venta, y que nunca choca con los de la web ni con los
 * de otra caja del mismo negocio.
 */
export function numeroVenta(consecutivo: number | null, serie?: string | null): string {
  if (!consecutivo) return '';
  const numero = String(consecutivo).padStart(6, '0');
  return serie ? `${serie}-${numero}` : `No. ${numero}`;
}

/** Consecutivo de cotización (ej: COT-0012; con serie: COT-C1-0012). */
export function numeroCotizacion(consecutivo: number | null, serie?: string | null): string {
  if (!consecutivo) return '';
  return `COT-${serie ? `${serie}-` : ''}${String(consecutivo).padStart(4, '0')}`;
}

/** Consecutivo de gasto (ej: G-0034; con serie: G-C1-0034). */
export function numeroGasto(consecutivo: number | null, serie?: string | null): string {
  if (!consecutivo) return '';
  return `G-${serie ? `${serie}-` : ''}${String(consecutivo).padStart(4, '0')}`;
}
