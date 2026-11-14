import { describe, it, expect } from 'vitest';
import { repartirAbono } from './reparto-abono';

const viejo = { id: 'c1', saldo: 10000 };
const nuevo = { id: 'c2', saldo: 5000 };

describe('repartirAbono', () => {
  it('abono parcial: abona solo al crédito más viejo', () => {
    expect(repartirAbono(4000, [viejo, nuevo])).toEqual([{ creditId: 'c1', aplicar: 4000 }]);
  });

  it('abono exacto a un solo crédito lo salda', () => {
    expect(repartirAbono(10000, [viejo])).toEqual([{ creditId: 'c1', aplicar: 10000 }]);
  });

  it('abono que cruza dos créditos: salda el viejo y sigue con el nuevo', () => {
    expect(repartirAbono(12000, [viejo, nuevo])).toEqual([
      { creditId: 'c1', aplicar: 10000 },
      { creditId: 'c2', aplicar: 2000 },
    ]);
  });

  it('abono igual a toda la deuda salda todos los créditos', () => {
    expect(repartirAbono(15000, [viejo, nuevo])).toEqual([
      { creditId: 'c1', aplicar: 10000 },
      { creditId: 'c2', aplicar: 5000 },
    ]);
  });

  it('abono exacto al primero no crea porción vacía para el segundo', () => {
    expect(repartirAbono(10000, [viejo, nuevo])).toEqual([{ creditId: 'c1', aplicar: 10000 }]);
  });

  it('abono que supera la deuda lanza error', () => {
    expect(() => repartirAbono(15001, [viejo, nuevo])).toThrow('El abono supera la deuda del cliente');
  });

  it('sin créditos activos, cualquier abono supera la deuda', () => {
    expect(() => repartirAbono(100, [])).toThrow('El abono supera la deuda del cliente');
  });

  it('tolera 1 centavo de ruido de floats por encima de la deuda', () => {
    const r = repartirAbono(15000.005, [viejo, nuevo]);
    expect(r.map((p) => p.aplicar)).toEqual([10000, 5000]);
  });

  it('monto cero, negativo o no numérico lanza error', () => {
    for (const m of [0, -5, NaN, Infinity]) {
      expect(() => repartirAbono(m, [viejo])).toThrow('El abono debe ser mayor a cero');
    }
  });

  it('salta los créditos con saldo 0 o negativo: no generan abono de $0', () => {
    const r = repartirAbono(500, [{ id: 'c0', saldo: 0 }, { id: 'cn', saldo: -10 }, nuevo]);
    expect(r).toEqual([{ creditId: 'c2', aplicar: 500 }]);
  });
});
