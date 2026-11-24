// PRP-030 · Fase 5: lógica pura de la página del mesero.
import { describe, expect, test } from 'vitest';
import { filtrarCarta, porCategoria, sinTildes, SIN_CATEGORIA, type PlatoCarta } from './carta';
import { mensajeDeError, pinCompleto, resumenCuenta, teclearPin, type ItemCuenta } from './cuenta';

const plato = (id: string, nombre: string, categoria: string | null, textoDelDia: string | null = null): PlatoCarta => ({
  id, nombre, precio: 1000, categoria, textoDelDia, agotado: false, grupos: [],
});
const CARTA = [
  plato('1', 'Limonada de coco', 'Bebidas'),
  plato('2', 'Jugo de mora', 'Bebidas'),
  plato('3', 'Almuerzo del día', 'Platos fuertes', 'Sopa de hoy: ajiaco'),
  plato('4', 'Postre', null),
];

describe('carta', () => {
  test('busca sin tildes ni mayúsculas, en nombre y texto del día', () => {
    expect(sinTildes('  Fríjol ÑAME ')).toBe('frijol name');
    expect(filtrarCarta(CARTA, 'AJIACO').map((p) => p.id)).toEqual(['3']);
    expect(filtrarCarta(CARTA, 'dia almuerzo').map((p) => p.id)).toEqual(['3']);
    expect(filtrarCarta(CARTA, '   ')).toHaveLength(4);
    expect(filtrarCarta(CARTA, 'pizza')).toEqual([]);
  });

  test('agrupa por categoría en el orden de la caja; sin categoría = Otros', () => {
    const s = porCategoria(CARTA);
    expect(s.map((x) => x.categoria)).toEqual(['Bebidas', 'Platos fuertes', SIN_CATEGORIA]);
    expect(s[0].platos.map((p) => p.id)).toEqual(['1', '2']);
  });
});

describe('cuenta', () => {
  const it = (estado: ItemCuenta['estado'], cantidad: number, precioUnit: number): ItemCuenta => ({
    id: `${estado}${cantidad}`, nombre: 'x', cantidad, precioUnit, detalle: null, nota: null, estado,
  });
  test('total sin anulados y cuántos faltan por enviar', () => {
    const r = resumenCuenta([it('enviado', 2, 14000), it('borrador', 1, 3500), it('anulado', 1, 9000), it('borrador', 3, 1000)]);
    expect(r).toEqual({ sinEnviar: 2, total: 34500 });
    expect(resumenCuenta([])).toEqual({ sinEnviar: 0, total: 0 });
  });

  test('teclado del PIN: solo dígitos, máximo 6, borrar y limpiar', () => {
    let pin = '';
    for (const t of ['1', 'a', '2', '3', 'Enter', '4', '5', '6', '7']) pin = teclearPin(pin, t);
    expect(pin).toBe('123456');
    expect(teclearPin(pin, 'borrar')).toBe('12345');
    expect(teclearPin(pin, 'limpiar')).toBe('');
    expect(pinCompleto('123')).toBe(false);
    expect(pinCompleto('1234')).toBe(true);
  });

  test('mensajes de error en palabras', () => {
    expect(mensajeDeError(0, null)).toMatch(/wifi del local/);
    expect(mensajeDeError(409, { error: 'La cuenta cambió.' })).toBe('La cuenta cambió.');
    expect(mensajeDeError(401, null)).toBe('Entra con tu PIN.');
    expect(mensajeDeError(500, 'html')).toBe('La caja respondió con un error (500). Intenta de nuevo.');
  });
});
