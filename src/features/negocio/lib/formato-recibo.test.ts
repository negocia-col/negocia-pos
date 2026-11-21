// PRP-029 · Fase 6: conversión del formato local de la caja al de la web (siembra).
import { describe, expect, test } from 'vitest';
import type { Negocio } from '../services/business-repo';
import { formatoDesdeLocal, localAWeb, normalizarReciboWeb, reciboWebVacio } from './formato-recibo';

const base: Negocio = {
  nombre: '', nit: null, direccion: null, telefono: null, logo: null,
  recibo: { arriba: ['', '', '', '', ''], abajo: ['', '', ''] },
};

describe('formato del recibo', () => {
  test('los renglones que el dueño escribió ganan sobre los datos sueltos', () => {
    const w = localAWeb({ ...base, nombre: 'Tienda', nit: '1', recibo: { arriba: ['TIENDA MARTA', '', 'Cra 7'], abajo: ['Gracias', 'Chao', ''] } });
    expect(w?.header).toEqual(['TIENDA MARTA', 'Cra 7', '', '', '']);
    expect(w?.footer).toEqual(['Gracias', 'Chao', '', '', '']);
    expect(w?.headerBig).toEqual([true, false, false, false, false]);
  });

  test('un aviso que quedó de primero por renglones vacíos no va en letra grande', () => {
    const w = localAWeb({ ...base, recibo: { arriba: ['', 'Atendemos de lunes a domingo', '', '', ''], abajo: ['', '', ''] } });
    expect(w?.header[0]).toBe('Atendemos de lunes a domingo');
    expect(w?.headerBig).toEqual([false, false, false, false, false]);
  });

  test('sin nada que aportar no siembra; "Mi Negocio" no cuenta como nombre', () => {
    expect(localAWeb(base)).toBeNull();
    expect(localAWeb({ ...base, nombre: 'Mi Negocio' })).toBeNull();
  });

  test('renglón largo se recorta a 60 y un logo de más de 200 KB no viaja', () => {
    const w = localAWeb({ ...base, nombre: 'x'.repeat(80), logo: 'data:' + 'a'.repeat(200_001) });
    expect(w?.header[0]).toHaveLength(60);
    expect(w?.logo).toBeNull();
  });

  test('lo que llega de la web a medias se completa a 5+5', () => {
    const r = normalizarReciboWeb({ header: ['A'], footerBig: [true] });
    expect(r?.header).toEqual(['A', '', '', '', '']);
    expect(r?.footerBig).toEqual([true, false, false, false, false]);
    expect(reciboWebVacio(normalizarReciboWeb({})!)).toBe(true);
    expect(normalizarReciboWeb('x')).toBeNull();
  });

  test('formato local sin renglones: nombre del negocio o NegocIA POS, y gracias', () => {
    expect(formatoDesdeLocal(base).encabezado).toEqual([{ texto: 'NegocIA POS', estilo: 'titulo' }]);
    expect(formatoDesdeLocal({ ...base, nombre: 'Marta' }).pie[0].texto).toBe('¡Gracias por su compra!');
  });
});
