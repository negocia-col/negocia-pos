/**
 * PRP-032 · Fase 5b (ajuste del dueño): la venta cobrada con una forma que se
 * confirma por correo queda ESPERANDO su transferencia. Reglas puras de qué se
 * le dice al cajero cuando llega un pago (exacto, distinto) y cuando una venta
 * se queda esperando (vencida). Las prueba espera-pagos.test.ts.
 *
 * Estas reglas solo deciden el AVISO. Asignar sola una venta lo decide
 * únicamente `cruzar` (cruce-pagos.ts), con su regla conservadora.
 */
import {
  VENTANA_VENTA_MS, mismoMonto, nombreCorto, referenciaDe, saldoDe, type PagoPendiente, type VentaCandidata,
} from './cruce-pagos';

/** Pasado esto sin pago, la venta "sigue sin transferencia confirmada". */
export const AVISO_VENCIDA_MS = 10 * 60_000;
/** Una venta más vieja que esto ya no se avisa (al prender la caja, p. ej.). */
export const VENCIDA_HASTA_MS = 60 * 60_000;
const HOLGURA_RELOJ_MS = 60_000;

/** ¿Esta forma de cobro se confirma por correo? (ya llegó al menos un pago a ella). */
export function esperaTransferencia(formaPosId: string | null, formasPorCorreo: ReadonlySet<string>): boolean {
  return formaPosId !== null && formasPorCorreo.has(formaPosId);
}

/**
 * Las ventas con saldo, con la forma del pago, de los 15 min alrededor de cuando
 * llegó (contados desde la venta o su último abono), las más recientes primero.
 */
export function ventasEsperando(p: PagoPendiente, ventas: VentaCandidata[]): VentaCandidata[] {
  if (p.formaPosId === null) return [];
  return ventas
    .filter((v) => {
      const desde = referenciaDe(v);
      return v.formaPosId === p.formaPosId && saldoDe(v) > 0
        && desde >= p.recibidoEn - VENTANA_VENTA_MS && v.fecha <= p.recibidoEn + VENTANA_VENTA_MS + HOLGURA_RELOJ_MS;
    })
    .sort((a, b) => referenciaDe(b) - referenciaDe(a));
}

export type Llegada =
  /** Una sola venta esperando justo ese monto (su saldo). */
  | { tipo: 'exacto'; venta: VentaCandidata }
  /** Varias ventas esperando ese mismo saldo: decide el cajero. */
  | { tipo: 'varias_iguales'; cuantas: number }
  /** UNA venta esperando y el pago es MENOR que su saldo: puede ser un abono. */
  | { tipo: 'menor'; venta: VentaCandidata }
  /** UNA venta esperando y el pago es MAYOR que su saldo. */
  | { tipo: 'mayor'; venta: VentaCandidata }
  /** Hay varias ventas esperando y ninguna es por ese monto. */
  | { tipo: 'distinto_varias'; cuantas: number }
  /** No hay ninguna venta esperando. */
  | { tipo: 'sin_espera' };

export function clasificarLlegada(p: PagoPendiente, ventas: VentaCandidata[]): Llegada {
  const esperando = ventasEsperando(p, ventas);
  const iguales = esperando.filter((v) => mismoMonto(saldoDe(v), p.monto));
  if (iguales.length === 1) return { tipo: 'exacto', venta: iguales[0] };
  if (iguales.length > 1) return { tipo: 'varias_iguales', cuantas: iguales.length };
  if (esperando.length === 1) {
    const [venta] = esperando;
    return p.monto < saldoDe(venta) ? { tipo: 'menor', venta } : { tipo: 'mayor', venta };
  }
  if (esperando.length > 1) return { tipo: 'distinto_varias', cuantas: esperando.length };
  return { tipo: 'sin_espera' };
}

export type Tono = 'ok' | 'atencion' | 'normal' | 'suave';

export interface Frase {
  texto: string;
  tono: Tono;
}

/** Cómo se escribe la plata: "$ 25.000" en pantalla, "25000 pesos" en la voz. */
export type Plata = (monto: number) => string;

// Sin punto de miles: con "1.000" varias voces leen "un peso" (el punto es decimal para ellas).
export const plataEnVoz: Plata = (m) => `${Math.round(m)} pesos`;

/** A qué quedó asignado el pago (null = quedó en la bandeja). */
export interface AsignadoA {
  /** Lo que pagó el cliente por la venta (null = domicilio u otra caja). */
  ventaMonto: number | null;
  /** Cuántos pagos tiene ya esa venta (contando este). */
  pagosEnVenta: number;
}

/** Qué se dice cuando llega un pago. Si el cruce lo asignó, manda sobre la clasificación. */
export function fraseLlegada(
  p: { monto: number; remitente: string | null },
  llegada: Llegada,
  asignado: AsignadoA | null,
  plata: Plata
): Frase {
  const quien = nombreCorto(p.remitente);
  const de = quien ? ` de ${quien}` : '';
  if (asignado) {
    if (asignado.pagosEnVenta > 1 && asignado.ventaMonto !== null) {
      return { texto: `Llegaron ${plata(p.monto)}${de}. Venta de ${plata(asignado.ventaMonto)} completa`, tono: 'ok' };
    }
    return { texto: `Llegó la transferencia de ${plata(p.monto)}${de}`, tono: 'ok' };
  }
  const base = `Recibiste ${plata(p.monto)}${de}`;
  if (llegada.tipo === 'menor') {
    const v = llegada.venta;
    return {
      texto: `${base}. La venta era de ${plata(v.monto)}: faltan ${plata(saldoDe(v) - p.monto)}`,
      tono: 'atencion',
    };
  }
  if (llegada.tipo === 'mayor') {
    const v = llegada.venta;
    const cuanto = (v.pagado ?? 0) > 0 ? `a la venta le faltaban ${plata(saldoDe(v))}` : `la venta era de ${plata(v.monto)}`;
    return { texto: `${base}, pero ${cuanto}`, tono: 'atencion' };
  }
  if (llegada.tipo === 'distinto_varias') {
    return { texto: `${base}, pero no coincide con ninguna venta esperando`, tono: 'atencion' };
  }
  return { texto: base, tono: 'normal' };
}

/** Ventas con saldo que llevan 10 min esperando y aún no se avisaron (una sola vez cada una). */
export function ventasVencidas(
  esperando: VentaCandidata[],
  yaAvisadas: ReadonlySet<string>,
  ahora: number
): VentaCandidata[] {
  return esperando.filter((v) => saldoDe(v) > 0 &&
    v.fecha <= ahora - AVISO_VENCIDA_MS && v.fecha >= ahora - VENCIDA_HASTA_MS && !yaAvisadas.has(v.id));
}

export function fraseVencida(v: VentaCandidata, plata: Plata, hora: (ms: number) => string): Frase {
  const base = `La venta de ${plata(v.monto)} (${hora(v.fecha)}) sigue sin transferencia confirmada`;
  return { texto: (v.pagado ?? 0) > 0 ? `${base}: le faltan ${plata(saldoDe(v))}` : base, tono: 'suave' };
}

/** Cómo va el pago de una venta por transferencia (uno o varios pagos). */
export type ResumenPagos =
  | { tipo: 'esperando'; monto: number }
  | { tipo: 'parcial'; monto: number; pagado: number; falta: number }
  | { tipo: 'completa'; monto: number; pagos: number[] }
  | { tipo: 'de_mas'; monto: number; pagos: number[]; sobra: number };

export function resumirPagos(monto: number, pagos: number[]): ResumenPagos {
  const centavos = (x: number) => Math.round(x * 100);
  const pagado = pagos.reduce((a, b) => a + b, 0);
  if (pagos.length === 0) return { tipo: 'esperando', monto };
  const diferencia = (centavos(monto) - centavos(pagado)) / 100;
  if (diferencia > 0) return { tipo: 'parcial', monto, pagado, falta: diferencia };
  if (diferencia === 0) return { tipo: 'completa', monto, pagos };
  return { tipo: 'de_mas', monto, pagos, sobra: -diferencia };
}

/** El texto del recibo y de la bandeja. */
export function textoResumen(r: ResumenPagos, plata: Plata): string {
  if (r.tipo === 'esperando') return `Esperando transferencia de ${plata(r.monto)}`;
  if (r.tipo === 'parcial') return `Transferencia: ${plata(r.pagado)} de ${plata(r.monto)} (falta ${plata(r.falta)})`;
  const suma = r.pagos.length > 1 ? ` (${r.pagos.map(plata).join(' + ')})` : '';
  const base = `Transferencia confirmada${suma}`;
  return r.tipo === 'de_mas' ? `${base}. Pagó ${plata(r.sobra)} de más` : base;
}
