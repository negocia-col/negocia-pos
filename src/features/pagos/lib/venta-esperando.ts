/**
 * Ajuste del dueño (PRP-032): ventas "esperando pago". Reglas puras (sin base
 * ni pantalla): en qué etapa va una venta según el tiempo, qué cuenta como
 * cobrada, cuándo suena el tono y qué formas sirven para "cobrar de otra forma".
 * Las prueba venta-esperando.test.ts.
 *
 * Una venta esperando NUNCA se da por pagada sola: solo por el cruce
 * automático, por la bandeja, cobrándola de otra forma o con el PIN de un admin.
 */

/** A los 5 min sin pago completo: un tono corto (una vez) y la tarjeta en amarillo. */
export const TONO_MS = 5 * 60_000;
/** A los 10 min: la tarjeta en rojo, con las tres salidas a la vista. */
export const ALERTA_MS = 10 * 60_000;
/** Una venta más vieja que esto ya no hace sonar el tono (al prender la caja, p. ej.). */
export const TONO_HASTA_MS = 60 * 60_000;
/** Cuánto se queda en el panel, en verde, una venta que se acaba de confirmar. */
export const VERDE_MS = 8_000;

export type EstadoPagoVenta = 'esperando' | 'confirmada' | 'anulada';
export type ConfirmadoPor = 'auto' | 'cajero' | 'otra_forma' | 'admin';

/** Cómo se ve la tarjeta: recién vendida, demorada (amarillo), alerta (rojo) o confirmada (verde). */
export type Etapa = 'esperando' | 'demorada' | 'alerta' | 'confirmada';

export function etapaDe(v: { fecha: number; estadoPago: EstadoPagoVenta | null }, ahora: number): Etapa | null {
  if (v.estadoPago === 'confirmada') return 'confirmada';
  if (v.estadoPago !== 'esperando') return null;
  const lleva = ahora - v.fecha;
  if (lleva >= ALERTA_MS) return 'alerta';
  if (lleva >= TONO_MS) return 'demorada';
  return 'esperando';
}

/**
 * ¿La venta cuenta como cobrada (cuadre y "cobrado" de los reportes)? Una venta
 * normal (null) o confirmada sí; una que espera su pago o que se anuló, no.
 */
export function cuentaComoCobrada(estadoPago: string | null | undefined): boolean {
  return estadoPago !== 'esperando' && estadoPago !== 'anulada';
}

/** Las ventas que cumplen 5 min esperando y aún no sonaron (una sola vez cada una). */
export function ventasParaTono<T extends { id: string; fecha: number }>(
  esperando: T[],
  yaSonadas: ReadonlySet<string>,
  ahora: number
): T[] {
  return esperando.filter((v) => v.fecha <= ahora - TONO_MS && v.fecha >= ahora - TONO_HASTA_MS && !yaSonadas.has(v.id));
}

/** "0:42", "7:05", "1 h 03 min": cuánto lleva esperando. */
export function transcurrido(ms: number): string {
  const seg = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(seg / 60);
  if (min >= 60) return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
  return `${min}:${String(seg % 60).padStart(2, '0')}`;
}

/**
 * La caja guarda UNA forma de cobro por venta (no hay cobros partidos). Si ya
 * llegó un abono por transferencia, cambiarla a efectivo dejaría el abono sin
 * forma: en ese caso solo se ofrece confirmar con PIN o anular.
 */
export function puedeCobrarDeOtraForma(pagado: number): boolean {
  return pagado <= 0.005;
}

export const POR_QUE_SIN_OTRA_FORMA =
  'Ya llegó un abono por transferencia y la caja no guarda un cobro partido en dos formas: confirma con el PIN o anula.';

export interface FormaElegible {
  id: string;
  nombre: string;
  tipo: string;
  activo: boolean;
}

/**
 * Las formas para "cobrar de otra forma": activas, que no sean fiado (necesita
 * cliente y abre un crédito), ni la actual, ni otra que también se confirma por
 * correo (esa seguiría esperando).
 */
export function formasParaOtraForma<T extends FormaElegible>(
  formas: T[],
  porCorreo: ReadonlySet<string>,
  actual: string | null
): T[] {
  return formas.filter((f) => f.activo && f.tipo !== 'fiado' && f.id !== actual && !porCorreo.has(f.id));
}
