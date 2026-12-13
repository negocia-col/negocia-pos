import { describe, expect, test } from 'vitest';
import type { PagoPendiente, VentaCandidata } from './cruce-pagos';
import {
  clasificarLlegada, esperaTransferencia, fraseLlegada, fraseVencida, plataEnVoz, ventasVencidas,
} from './espera-pagos';

const MIN = 60_000;
const AHORA = Date.parse('2026-12-12T19:00:00Z');
const TRANSF = 'pm-transferencia';
const pago = (p: Partial<PagoPendiente> = {}): PagoPendiente => ({ id: 'p1', monto: 25000, formaPosId: TRANSF, recibidoEn: AHORA, ...p });
const venta = (v: Partial<VentaCandidata> = {}): VentaCandidata => ({ id: 'v1', monto: 25000, formaPosId: TRANSF, fecha: AHORA - 2 * MIN, ...v });
const YOJHAN = { monto: 25000, remitente: 'Yojhan Gonzalo Castro Sanchez' };

describe('venta esperando transferencia', () => {
  test('solo las formas que reciben pagos por correo esperan', () => {
    const formas = new Set([TRANSF]);
    expect(esperaTransferencia(TRANSF, formas)).toBe(true);
    expect(esperaTransferencia('pm-efectivo', formas)).toBe(false);
    expect(esperaTransferencia(null, formas)).toBe(false);
  });
});

describe('cuando llega un pago', () => {
  test('monto exacto y una sola venta esperando → exacto', () => {
    expect(clasificarLlegada(pago(), [venta()])).toEqual({ tipo: 'exacto', venta: venta() });
    expect(fraseLlegada(YOJHAN, { tipo: 'exacto', venta: venta() }, true, plataEnVoz))
      .toEqual({ texto: 'Llegó la transferencia de 25.000 pesos de Yojhan Castro', tono: 'ok' });
  });

  test('monto distinto con una venta esperando → avisa la diferencia, destacado', () => {
    const l = clasificarLlegada(pago({ monto: 20000 }), [venta()]);
    expect(l).toEqual({ tipo: 'distinto', venta: venta() });
    expect(fraseLlegada({ ...YOJHAN, monto: 20000 }, l, false, plataEnVoz)).toEqual({
      texto: 'Recibiste 20.000 pesos de Yojhan Castro, pero la venta era de 25.000 pesos', tono: 'atencion',
    });
  });

  test('monto distinto con varias ventas esperando → no coincide con ninguna', () => {
    const l = clasificarLlegada(pago({ monto: 20000 }), [venta(), venta({ id: 'v2', monto: 18000, fecha: AHORA - 6 * MIN })]);
    expect(l).toEqual({ tipo: 'distinto_varias', cuantas: 2 });
    expect(fraseLlegada({ ...YOJHAN, monto: 20000 }, l, false, plataEnVoz).texto)
      .toBe('Recibiste 20.000 pesos de Yojhan Castro, pero no coincide con ninguna venta esperando');
  });

  test('dos ventas esperando el mismo monto → varias iguales (decide el cajero)', () => {
    const l = clasificarLlegada(pago(), [venta(), venta({ id: 'v2', fecha: AHORA - 4 * MIN })]);
    expect(l).toEqual({ tipo: 'varias_iguales', cuantas: 2 });
    expect(fraseLlegada(YOJHAN, l, false, plataEnVoz)).toEqual({ texto: 'Recibiste 25.000 pesos de Yojhan Castro', tono: 'normal' });
  });

  test('una venta de hace más de 15 min, o de otra forma de cobro, no está esperando', () => {
    expect(clasificarLlegada(pago(), [venta({ fecha: AHORA - 16 * MIN })])).toEqual({ tipo: 'sin_espera' });
    expect(clasificarLlegada(pago(), [venta({ formaPosId: 'pm-nequi' })])).toEqual({ tipo: 'sin_espera' });
  });

  test('exacto pero el cruce no lo asignó (otro pago igual compite) → no dice "llegó"', () => {
    expect(fraseLlegada(YOJHAN, { tipo: 'exacto', venta: venta() }, false, plataEnVoz).tono).toBe('normal');
  });
});

describe('venta que sigue esperando', () => {
  const hora = () => '1:50 p. m.';

  test('a los 10 min sin pago se avisa, una sola vez', () => {
    const v9 = venta({ id: 'v9', fecha: AHORA - 9 * MIN });
    const v10 = venta({ id: 'v10', fecha: AHORA - 10 * MIN });
    expect(ventasVencidas([v9, v10], new Set(), AHORA).map((v) => v.id)).toEqual(['v10']);
    expect(ventasVencidas([v9, v10], new Set(['v10']), AHORA)).toEqual([]);
  });

  test('una venta de hace más de una hora ya no se avisa', () => {
    expect(ventasVencidas([venta({ fecha: AHORA - 61 * MIN })], new Set(), AHORA)).toEqual([]);
  });

  test('la frase, sin voz (tono suave)', () => {
    expect(fraseVencida(venta(), (m) => `$ ${m.toLocaleString('es-CO')}`, hora)).toEqual({
      texto: 'La venta de $ 25.000 (1:50 p. m.) sigue sin transferencia confirmada', tono: 'suave',
    });
  });
});
