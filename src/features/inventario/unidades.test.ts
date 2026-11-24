// PRP-030 · Fase 6: unidades de los insumos (stock entero en g/ml/und).
import { describe, expect, test } from 'vitest';
import {
  aUnidadBase,
  cantidadParaCampo,
  costoPorBase,
  costoPorUnidad,
  desdeUnidadBase,
  formatoCantidad,
  leerCantidad,
  leerPlata,
} from './lib/unidades';

describe('conversión de unidades', () => {
  test('2,5 kg = 2500 g y de vuelta; 1,5 l = 1500 ml', () => {
    expect(aUnidadBase(2.5, 'kg')).toBe(2500);
    expect(desdeUnidadBase(2500, 'kg')).toBe(2.5);
    expect(aUnidadBase(1.5, 'l')).toBe(1500);
    expect(aUnidadBase(12, 'und')).toBe(12);
    expect(aUnidadBase(300, 'g')).toBe(300);
  });

  test('redondeo claro al gramo/ml más cercano (sin ruido de coma flotante)', () => {
    expect(aUnidadBase(0.333, 'l')).toBe(333);
    expect(aUnidadBase(0.3334, 'l')).toBe(333);
    expect(aUnidadBase(0.3335, 'l')).toBe(334); // mitad hacia arriba
    // 0,5005 × 1000 da 500,4999… en coma flotante: debe quedar 501, no 500.
    expect(aUnidadBase(0.5005, 'kg')).toBe(501);
    expect(aUnidadBase(1.2345, 'kg')).toBe(1235);
    expect(aUnidadBase(2.333, 'kg')).toBe(2333);
  });

  test('en g, ml y und no hay decimales; negativo o no número = error', () => {
    expect(() => aUnidadBase(2.5, 'g')).toThrow('sin decimales');
    expect(() => aUnidadBase(1.5, 'und')).toThrow('sin decimales');
    expect(() => aUnidadBase(-1, 'kg')).toThrow('mayor o igual a cero');
    expect(() => aUnidadBase(Number.NaN, 'kg')).toThrow();
  });

  test('ida y vuelta por el campo de texto no mueve el stock (editar sin cambiar = sin ajuste)', () => {
    for (const base of [2500, 2333, 1, 999, 6000, 1234567]) {
      const texto = cantidadParaCampo(base, 'kg');
      expect(aUnidadBase(leerCantidad(texto) ?? -1, 'kg')).toBe(base);
    }
    expect(cantidadParaCampo(2500, 'kg')).toBe('2,5');
  });

  test('costo: $4.000/kg = 4 por gramo y de vuelta, sin ruido', () => {
    expect(costoPorBase(4000, 'kg')).toBe(4);
    expect(costoPorUnidad(4, 'kg')).toBe(4000);
    expect(costoPorUnidad(costoPorBase(3333, 'kg'), 'kg')).toBe(3333);
    expect(costoPorBase(2500, 'und')).toBe(2500);
  });

  test('se muestra con coma decimal y la unidad', () => {
    expect(formatoCantidad(2500, 'kg')).toBe('2,5 kg');
    expect(formatoCantidad(333, 'ml')).toBe('333 ml');
    expect(formatoCantidad(1500, 'und')).toBe('1.500 und');
    expect(formatoCantidad(6000, 'kg')).toBe('6 kg');
  });

  test('leer lo escrito a mano: cantidad con coma o punto; plata con punto de miles', () => {
    expect(leerCantidad('2,5')).toBe(2.5);
    expect(leerCantidad('2.5')).toBe(2.5);
    expect(leerCantidad('')).toBe(0);
    expect(leerCantidad('dos')).toBeNull();
    expect(leerPlata('12.000')).toBe(12000);
    expect(leerPlata('$ 4.500,5')).toBe(4500.5);
    expect(leerPlata('4000')).toBe(4000);
    expect(leerPlata('abc')).toBeNull();
  });
});
