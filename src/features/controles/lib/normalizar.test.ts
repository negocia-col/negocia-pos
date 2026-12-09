import { describe, expect, test } from 'vitest';
import { normalizar, tokens, parsearEquipos } from './normalizar';

describe('normalizar', () => {
  test('tildes, mayúsculas, puntos entre letras y sinónimos', () => {
    expect(normalizar('Televisor L.C.D  Samsung')).toBe('tv lcd samsung');
    expect(normalizar('Televisión LED 32"')).toBe('tv led 32');
  });
  test('texto vacío o solo signos queda vacío', () => {
    expect(normalizar('  --  ')).toBe('');
    expect(tokens('')).toEqual([]);
  });
});

describe('parsearEquipos', () => {
  test('separa por coma, punto y coma y salto, sin repetidos', () => {
    const r = parsearEquipos('Samsung LCD 32, LG LED;\nChallenger DVD,  samsung lcd 32 ,');
    expect(r.map((e) => e.nombre)).toEqual(['Samsung LCD 32', 'LG LED', 'Challenger DVD']);
    expect(r[0].marca).toBe('Samsung');
    expect(r[0].nombre_norm).toBe('samsung lcd 32');
  });
  test('ignora nombres de más de 120 caracteres', () => {
    expect(parsearEquipos('a'.repeat(121))).toEqual([]);
  });
});
