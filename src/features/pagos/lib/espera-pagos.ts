/**
 * PRP-032 · Fase 5b (ajuste del dueño): la venta cobrada con una forma que se
 * confirma por correo queda ESPERANDO su transferencia. Reglas puras de qué se
 * le dice al cajero cuando llega un pago (exacto, distinto) y cuando una venta
 * se queda esperando (vencida). Las prueba espera-pagos.test.ts.
 *
 * Estas reglas solo deciden el AVISO. Asignar sola una venta lo decide
 * únicamente `cruzar` (cruce-pagos.ts), con su regla conservadora.
 */
import { VENTANA_VENTA_MS, mismoMonto, nombreCorto, type PagoPendiente, type VentaCandidata } from './cruce-pagos';

/** Pasado esto sin pago, la venta "sigue sin transferencia confirmada". */
export const AVISO_VENCIDA_MS = 10 * 60_000;
/** Una venta más vieja que esto ya no se avisa (al prender la caja, p. ej.). */
export const VENCIDA_HASTA_MS = 60 * 60_000;
const HOLGURA_RELOJ_MS = 60_000;

/** ¿Esta forma de cobro se confirma por correo? (ya llegó al menos un pago a ella). */
export function esperaTransferencia(formaPosId: string | null, formasPorCorreo: ReadonlySet<string>): boolean {
  return formaPosId !== null && formasPorCorreo.has(formaPosId);
}

/** Las ventas sin pago, con la forma del pago, de los 15 min alrededor de cuando llegó, recientes primero. */
export function ventasEsperando(p: PagoPendiente, ventas: VentaCandidata[]): VentaCandidata[] {
  if (p.formaPosId === null) return [];
  return ventas
    .filter((v) => v.formaPosId === p.formaPosId
      && v.fecha >= p.recibidoEn - VENTANA_VENTA_MS && v.fecha <= p.recibidoEn + VENTANA_VENTA_MS + HOLGURA_RELOJ_MS)
    .sort((a, b) => b.fecha - a.fecha);
}

export type Llegada =
  /** Una sola venta esperando ese monto exacto. */
  | { tipo: 'exacto'; venta: VentaCandidata }
  /** Varias ventas esperando ese mismo monto: decide el cajero. */
  | { tipo: 'varias_iguales'; cuantas: number }
  /** Hay UNA venta esperando, pero por otro monto. */
  | { tipo: 'distinto'; venta: VentaCandidata }
  /** Hay varias ventas esperando y ninguna es por ese monto. */
  | { tipo: 'distinto_varias'; cuantas: number }
  /** No hay ninguna venta esperando. */
  | { tipo: 'sin_espera' };

export function clasificarLlegada(p: PagoPendiente, ventas: VentaCandidata[]): Llegada {
  const esperando = ventasEsperando(p, ventas);
  const iguales = esperando.filter((v) => mismoMonto(v.monto, p.monto));
  if (iguales.length === 1) return { tipo: 'exacto', venta: iguales[0] };
  if (iguales.length > 1) return { tipo: 'varias_iguales', cuantas: iguales.length };
  if (esperando.length === 1) return { tipo: 'distinto', venta: esperando[0] };
  if (esperando.length > 1) return { tipo: 'distinto_varias', cuantas: esperando.length };
  return { tipo: 'sin_espera' };
}

export type Tono = 'ok' | 'atencion' | 'normal' | 'suave';

export interface Frase {
  texto: string;
  tono: Tono;
}

/** Cómo se escribe la plata: "$ 25.000" en pantalla, "25.000 pesos" en la voz. */
export type Plata = (monto: number) => string;

export const plataEnVoz: Plata = (m) => `${Math.round(m).toLocaleString('es-CO')} pesos`;

/**
 * Qué se dice cuando llega un pago. `asignado` = el cruce lo dejó en una venta
 * o domicilio (manda sobre la clasificación: si se asignó, llegó la que era).
 */
export function fraseLlegada(
  p: { monto: number; remitente: string | null },
  llegada: Llegada,
  asignado: boolean,
  plata: Plata
): Frase {
  const quien = nombreCorto(p.remitente);
  const de = quien ? ` de ${quien}` : '';
  if (asignado) return { texto: `Llegó la transferencia de ${plata(p.monto)}${de}`, tono: 'ok' };
  const base = `Recibiste ${plata(p.monto)}${de}`;
  if (llegada.tipo === 'distinto') {
    return { texto: `${base}, pero la venta era de ${plata(llegada.venta.monto)}`, tono: 'atencion' };
  }
  if (llegada.tipo === 'distinto_varias') {
    return { texto: `${base}, pero no coincide con ninguna venta esperando`, tono: 'atencion' };
  }
  return { texto: base, tono: 'normal' };
}

/** Ventas que llevan 10 min esperando y aún no se avisaron (una sola vez cada una). */
export function ventasVencidas(
  esperando: VentaCandidata[],
  yaAvisadas: ReadonlySet<string>,
  ahora: number
): VentaCandidata[] {
  return esperando.filter((v) =>
    v.fecha <= ahora - AVISO_VENCIDA_MS && v.fecha >= ahora - VENCIDA_HASTA_MS && !yaAvisadas.has(v.id));
}

export function fraseVencida(v: VentaCandidata, plata: Plata, hora: (ms: number) => string): Frase {
  return { texto: `La venta de ${plata(v.monto)} (${hora(v.fecha)}) sigue sin transferencia confirmada`, tono: 'suave' };
}
