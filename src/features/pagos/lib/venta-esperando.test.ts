import { describe, expect, test } from 'vitest';
import {
  ALERTA_MS, TONO_MS, cuentaComoCobrada, etapaDe, formasParaOtraForma, puedeCobrarDeOtraForma, transcurrido,
  ventasParaTono,
} from './venta-esperando';

const MIN = 60_000;
const AHORA = Date.parse('2026-12-14T19:00:00Z');

describe('etapa de una venta esperando pago (contada desde la venta)', () => {
  const esperando = (hace: number) => etapaDe({ fecha: AHORA - hace, estadoPago: 'esperando' }, AHORA);

  test('antes de 5 min: esperando; a los 5: demorada (amarillo); a los 10: alerta (rojo)', () => {
    expect(esperando(0)).toBe('esperando');
    expect(esperando(TONO_MS - 1)).toBe('esperando');
    expect(esperando(TONO_MS)).toBe('demorada');
    expect(esperando(ALERTA_MS - 1)).toBe('demorada');
    expect(esperando(ALERTA_MS)).toBe('alerta');
    expect(esperando(3 * 60 * MIN)).toBe('alerta');
  });

  test('confirmada es verde sin importar el tiempo; una venta normal o anulada no va al panel', () => {
    expect(etapaDe({ fecha: AHORA - 20 * MIN, estadoPago: 'confirmada' }, AHORA)).toBe('confirmada');
    expect(etapaDe({ fecha: AHORA, estadoPago: null }, AHORA)).toBeNull();
    expect(etapaDe({ fecha: AHORA, estadoPago: 'anulada' }, AHORA)).toBeNull();
  });
});

describe('qué cuenta como cobrada', () => {
  test('normal (null) y confirmada sí; esperando y anulada no', () => {
    expect(cuentaComoCobrada(null)).toBe(true);
    expect(cuentaComoCobrada(undefined)).toBe(true);
    expect(cuentaComoCobrada('confirmada')).toBe(true);
    expect(cuentaComoCobrada('esperando')).toBe(false);
    expect(cuentaComoCobrada('anulada')).toBe(false);
  });
});

describe('el tono de los 5 min', () => {
  const v = (id: string, hace: number) => ({ id, fecha: AHORA - hace });

  test('suena para las que cumplen 5 min, una sola vez por venta', () => {
    const ventas = [v('a', 4 * MIN), v('b', 5 * MIN), v('c', 9 * MIN)];
    expect(ventasParaTono(ventas, new Set(), AHORA).map((x) => x.id)).toEqual(['b', 'c']);
    expect(ventasParaTono(ventas, new Set(['b', 'c']), AHORA)).toEqual([]);
  });

  test('una venta de hace más de una hora ya no suena (al prender la caja)', () => {
    expect(ventasParaTono([v('x', 61 * MIN)], new Set(), AHORA)).toEqual([]);
  });
});

describe('contador y salidas', () => {
  test('el contador vivo', () => {
    expect(transcurrido(42_000)).toBe('0:42');
    expect(transcurrido(7 * MIN + 5_000)).toBe('7:05');
    expect(transcurrido(63 * MIN)).toBe('1 h 03 min');
    expect(transcurrido(-5_000)).toBe('0:00');
  });

  test('con un abono por transferencia no se puede cobrar de otra forma (no hay cobros partidos)', () => {
    expect(puedeCobrarDeOtraForma(0)).toBe(true);
    expect(puedeCobrarDeOtraForma(500)).toBe(false);
  });

  test('otra forma: activas, sin fiado, sin la actual ni otra que se confirma por correo', () => {
    const forma = (id: string, tipo: string, activo = true) => ({ id, nombre: id, tipo, activo });
    const formas = [
      forma('efectivo', 'efectivo'), forma('datafono', 'tarjeta'), forma('fiado', 'fiado'),
      forma('nequi', 'transferencia'), forma('davi', 'transferencia'), forma('banco', 'transferencia'),
      forma('vieja', 'efectivo', false),
    ];
    expect(formasParaOtraForma(formas, new Set(['nequi', 'davi']), 'nequi').map((f) => f.id))
      .toEqual(['efectivo', 'datafono', 'banco']);
  });
});
