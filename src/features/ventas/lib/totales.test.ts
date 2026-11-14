import { describe, it, expect } from 'vitest';
import { calcularTotal, redondear, subtotalLinea } from './totales';

describe('redondear', () => {
  it('redondea al peso más cercano', () => {
    expect(redondear(1.4)).toBe(1);
    expect(redondear(1.5)).toBe(2);
    expect(redondear(2.5)).toBe(3);
  });
});

describe('subtotalLinea', () => {
  it('multiplica cantidad por precio', () => {
    expect(subtotalLinea({ cantidad: 3, precioUnit: 2500 })).toBe(7500);
  });

  it('redondea cantidades con decimales (medio kilo)', () => {
    expect(subtotalLinea({ cantidad: 0.5, precioUnit: 3001 })).toBe(1501);
    expect(subtotalLinea({ cantidad: 0.333, precioUnit: 1000 })).toBe(333);
  });
});

describe('calcularTotal', () => {
  it('venta vacía vale 0', () => {
    expect(calcularTotal([])).toBe(0);
  });

  it('suma varias líneas', () => {
    expect(
      calcularTotal([
        { cantidad: 2, precioUnit: 3000 },
        { cantidad: 1, precioUnit: 4500 },
      ])
    ).toBe(10500);
  });

  it('redondea por línea y luego suma (no suma y redondea al final)', () => {
    // Cada línea: 0.5 × 1001 = 500.5 → 501. Dos líneas = 1002.
    // Si se redondeara solo al final daría round(1001) = 1001.
    const items = [
      { cantidad: 0.5, precioUnit: 1001 },
      { cantidad: 0.5, precioUnit: 1001 },
    ];
    expect(calcularTotal(items)).toBe(1002);
  });

  it('evita decimales fantasma de floats (0.1 × 3)', () => {
    expect(calcularTotal([{ cantidad: 3, precioUnit: 0.1 }])).toBe(0);
    expect(calcularTotal([{ cantidad: 1.1, precioUnit: 1000 }])).toBe(1100);
  });
});
