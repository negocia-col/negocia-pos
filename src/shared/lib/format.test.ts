import { describe, expect, test } from 'vitest';
import { numeroVenta, numeroCotizacion, numeroGasto } from './format';

describe('número de documento con serie de caja (PRP-029)', () => {
  test('venta sin vincular: No. 000123, como siempre', () => {
    expect(numeroVenta(123)).toBe('No. 000123');
    expect(numeroVenta(123, null)).toBe('No. 000123');
  });

  test('venta de una caja vinculada: C1-000123, igual que en la web', () => {
    expect(numeroVenta(123, 'C1')).toBe('C1-000123');
    expect(numeroVenta(1, 'C12')).toBe('C12-000001');
  });

  test('cotización y gasto llevan la serie después del prefijo', () => {
    expect(numeroCotizacion(12)).toBe('COT-0012');
    expect(numeroCotizacion(12, 'C1')).toBe('COT-C1-0012');
    expect(numeroGasto(34)).toBe('G-0034');
    expect(numeroGasto(34, 'C2')).toBe('G-C2-0034');
  });

  test('sin número no se imprime nada (aunque haya serie)', () => {
    expect(numeroVenta(null, 'C1')).toBe('');
    expect(numeroCotizacion(null, 'C1')).toBe('');
    expect(numeroGasto(0, 'C1')).toBe('');
  });

  test('una serie vacía cuenta como sin serie', () => {
    expect(numeroVenta(5, '')).toBe('No. 000005');
  });
});
