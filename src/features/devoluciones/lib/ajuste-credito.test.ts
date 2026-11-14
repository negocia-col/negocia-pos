import { describe, it, expect } from 'vitest';
import { calcularAjusteCredito } from './ajuste-credito';

describe('calcularAjusteCredito', () => {
  it('venta sin crédito: no hay nada que ajustar', () => {
    expect(calcularAjusteCredito(5000, null)).toBeNull();
  });

  it('sin valor devuelto: no hay nada que ajustar', () => {
    expect(calcularAjusteCredito(0, { saldo: 5000 })).toBeNull();
  });

  it('devolución total de una venta sin abonos: salda el crédito', () => {
    expect(calcularAjusteCredito(10000, { saldo: 10000 })).toEqual({
      aplicado: 10000, excedente: 0, saldoFinal: 0, saldado: true,
    });
  });

  it('devolución parcial: baja el saldo y el crédito sigue activo', () => {
    expect(calcularAjusteCredito(2000, { saldo: 10000 })).toEqual({
      aplicado: 2000, excedente: 0, saldoFinal: 8000, saldado: false,
    });
  });

  it('crédito abonado en parte y lo devuelto supera el saldo: aplica solo el saldo y deja el excedente', () => {
    // Venta de 10000, abonó 7000 (saldo 3000) y devuelve 5000.
    expect(calcularAjusteCredito(5000, { saldo: 3000 })).toEqual({
      aplicado: 3000, excedente: 2000, saldoFinal: 0, saldado: true,
    });
  });

  it('crédito ya saldado: no aplica nada y todo es excedente', () => {
    expect(calcularAjusteCredito(1000, { saldo: 0 })).toEqual({
      aplicado: 0, excedente: 1000, saldoFinal: 0, saldado: true,
    });
  });
});
