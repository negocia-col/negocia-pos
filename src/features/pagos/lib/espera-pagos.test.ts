import { describe, expect, test } from 'vitest';
import type { PagoPendiente, VentaCandidata } from './cruce-pagos';
import {
  clasificarLlegada, esperaTransferencia, fraseLlegada, fraseVencida, plataEnVoz, resumirPagos, textoResumen, ventasVencidas,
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
    expect(fraseLlegada(YOJHAN, { tipo: 'exacto', venta: venta() }, { ventaMonto: 25000, pagosEnVenta: 1 }, plataEnVoz))
      .toEqual({ texto: 'Llegó la transferencia de 25.000 pesos de Yojhan Castro', tono: 'ok' });
  });

  test('monto MENOR con una venta esperando → posible abono: dice cuánto falta, destacado', () => {
    const l = clasificarLlegada(pago({ monto: 20000 }), [venta()]);
    expect(l).toEqual({ tipo: 'menor', venta: venta() });
    expect(fraseLlegada({ ...YOJHAN, monto: 20000 }, l, null, plataEnVoz)).toEqual({
      texto: 'Recibiste 20.000 pesos de Yojhan Castro. La venta era de 25.000 pesos: faltan 5.000 pesos', tono: 'atencion',
    });
  });

  test('monto MAYOR con una venta esperando → avisa la diferencia, destacado', () => {
    const l = clasificarLlegada(pago({ monto: 30000 }), [venta()]);
    expect(l).toEqual({ tipo: 'mayor', venta: venta() });
    expect(fraseLlegada({ ...YOJHAN, monto: 30000 }, l, null, plataEnVoz)).toEqual({
      texto: 'Recibiste 30.000 pesos de Yojhan Castro, pero la venta era de 25.000 pesos', tono: 'atencion',
    });
  });

  test('monto distinto con varias ventas esperando → no coincide con ninguna', () => {
    const l = clasificarLlegada(pago({ monto: 20000 }), [venta(), venta({ id: 'v2', monto: 18000, fecha: AHORA - 6 * MIN })]);
    expect(l).toEqual({ tipo: 'distinto_varias', cuantas: 2 });
    expect(fraseLlegada({ ...YOJHAN, monto: 20000 }, l, null, plataEnVoz).texto)
      .toBe('Recibiste 20.000 pesos de Yojhan Castro, pero no coincide con ninguna venta esperando');
  });

  test('dos ventas esperando el mismo monto → varias iguales (decide el cajero)', () => {
    const l = clasificarLlegada(pago(), [venta(), venta({ id: 'v2', fecha: AHORA - 4 * MIN })]);
    expect(l).toEqual({ tipo: 'varias_iguales', cuantas: 2 });
    expect(fraseLlegada(YOJHAN, l, null, plataEnVoz)).toEqual({ texto: 'Recibiste 25.000 pesos de Yojhan Castro', tono: 'normal' });
  });

  test('una venta de hace más de 15 min, o de otra forma de cobro, no está esperando', () => {
    expect(clasificarLlegada(pago(), [venta({ fecha: AHORA - 16 * MIN })])).toEqual({ tipo: 'sin_espera' });
    expect(clasificarLlegada(pago(), [venta({ formaPosId: 'pm-nequi' })])).toEqual({ tipo: 'sin_espera' });
  });

  test('exacto pero el cruce no lo asignó (otro pago igual compite) → no dice "llegó"', () => {
    expect(fraseLlegada(YOJHAN, { tipo: 'exacto', venta: venta() }, null, plataEnVoz).tono).toBe('normal');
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

describe('venta con varios pagos (abono + resto)', () => {
  const pantalla = (m: number) => `$ ${Math.round(m).toLocaleString('es-CO')}`;
  // Venta de $1.000 a las AHORA−6 min, con un abono de $500 que llegó a las AHORA−4 min.
  const abonada = venta({ monto: 1000, fecha: AHORA - 6 * MIN, pagado: 500, ultimoAbono: AHORA - 4 * MIN });

  test('llega el resto exacto → clasifica exacto y se anuncia la venta completa', () => {
    expect(clasificarLlegada(pago({ monto: 500 }), [abonada])).toEqual({ tipo: 'exacto', venta: abonada });
    expect(fraseLlegada({ ...YOJHAN, monto: 500 }, { tipo: 'exacto', venta: abonada }, { ventaMonto: 1000, pagosEnVenta: 2 }, plataEnVoz))
      .toEqual({ texto: 'Llegaron 500 pesos de Yojhan Castro. Venta de 1.000 pesos completa', tono: 'ok' });
  });

  test('llega un resto distinto → menor/mayor, con lo que le faltaba', () => {
    expect(clasificarLlegada(pago({ monto: 300 }), [abonada]).tipo).toBe('menor');
    const l = clasificarLlegada(pago({ monto: 800 }), [abonada]);
    expect(l.tipo).toBe('mayor');
    expect(fraseLlegada({ ...YOJHAN, monto: 800 }, l, null, plataEnVoz).texto)
      .toBe('Recibiste 800 pesos de Yojhan Castro, pero a la venta le faltaban 500 pesos');
  });

  test('la ventana cuenta desde el último abono: una venta vieja con abono reciente sigue esperando', () => {
    const vieja = venta({ monto: 1000, fecha: AHORA - 40 * MIN, pagado: 500, ultimoAbono: AHORA - 5 * MIN });
    expect(clasificarLlegada(pago({ monto: 500 }), [vieja]).tipo).toBe('exacto');
    expect(clasificarLlegada(pago({ monto: 500 }), [{ ...vieja, ultimoAbono: AHORA - 20 * MIN }]).tipo).toBe('sin_espera');
  });

  test('una venta completa ya no espera', () => {
    expect(clasificarLlegada(pago({ monto: 500 }), [{ ...abonada, pagado: 1000 }])).toEqual({ tipo: 'sin_espera' });
  });

  test('recibo y bandeja: falta, completa con la suma, y pagó de más', () => {
    expect(textoResumen(resumirPagos(1000, []), pantalla)).toBe('Esperando transferencia de $ 1.000');
    expect(textoResumen(resumirPagos(1000, [500]), pantalla)).toBe('Transferencia: $ 500 de $ 1.000 (falta $ 500)');
    expect(textoResumen(resumirPagos(1000, [500, 500]), pantalla)).toBe('Transferencia confirmada ($ 500 + $ 500)');
    expect(textoResumen(resumirPagos(1000, [1000]), pantalla)).toBe('Transferencia confirmada');
    expect(textoResumen(resumirPagos(1000, [500, 700]), pantalla)).toBe('Transferencia confirmada ($ 500 + $ 700). Pagó $ 200 de más');
  });

  test('a los 10 min con saldo: "le faltan"', () => {
    const v = venta({ monto: 1000, fecha: AHORA - 11 * MIN, pagado: 500 });
    expect(ventasVencidas([v], new Set(), AHORA)).toEqual([v]);
    expect(fraseVencida(v, pantalla, () => '1:50 p. m.').texto)
      .toBe('La venta de $ 1.000 (1:50 p. m.) sigue sin transferencia confirmada: le faltan $ 500');
    expect(ventasVencidas([{ ...v, pagado: 1000 }], new Set(), AHORA)).toEqual([]);
  });
});
