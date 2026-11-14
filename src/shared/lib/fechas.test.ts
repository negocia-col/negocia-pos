import { describe, it, expect } from 'vitest';
import { inicioDeHoy, esHoy, inicioDePeriodo } from './fechas';

const ahora = new Date(2026, 10, 13, 15, 30, 0); // viernes 13 nov 2026

describe('inicioDeHoy', () => {
  it('es la medianoche local y no modifica la fecha recibida', () => {
    expect(inicioDeHoy(ahora)).toEqual(new Date(2026, 10, 13, 0, 0, 0, 0));
    expect(ahora.getHours()).toBe(15);
  });
});

describe('esHoy', () => {
  it('compara por día calendario', () => {
    expect(esHoy(new Date(2026, 10, 13, 0, 0, 1), ahora)).toBe(true);
    expect(esHoy(new Date(2026, 10, 13, 23, 59, 59), ahora)).toBe(true);
    expect(esHoy(new Date(2026, 10, 12, 23, 59, 59), ahora)).toBe(false);
    expect(esHoy(new Date(2026, 10, 14, 0, 0, 0), ahora)).toBe(false);
  });
});

describe('inicioDePeriodo', () => {
  it("'todo' no tiene inicio", () => expect(inicioDePeriodo('todo', ahora)).toBeNull());
  it("'hoy' es la medianoche de hoy", () =>
    expect(inicioDePeriodo('hoy', ahora)).toEqual(new Date(2026, 10, 13)));
  it("'semana' son 7 días contando hoy", () =>
    expect(inicioDePeriodo('semana', ahora)).toEqual(new Date(2026, 10, 7)));
  it("'semana' cruza el cambio de mes", () =>
    expect(inicioDePeriodo('semana', new Date(2026, 10, 3, 9))).toEqual(new Date(2026, 9, 28)));
  it("'mes' arranca el día 1", () =>
    expect(inicioDePeriodo('mes', ahora)).toEqual(new Date(2026, 10, 1)));
});
