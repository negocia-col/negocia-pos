// PRP-030 · Fase 4: armado de la comanda de cocina (puro) y reglas de la impresora.
import { describe, expect, test } from 'vitest';
import { armarComanda, horaColombia, inicioDiaColombia, lineasComanda, partesDetalle, tipoDeEnvio } from './lib/comanda';
import { validarConfig, validarIp, validarPuerto } from '@/features/impresoras/lib/impresora';

// 23-nov-2026 17:41 UTC = 12:41 en Colombia.
const FECHA = new Date(Date.UTC(2026, 10, 23, 17, 41));
const ALMUERZO = { cantidad: 2, nombre: 'Almuerzo del día', detalle: 'Sopa: ajiaco · Fríjol · Res (+$ 2.000)', nota: 'sin cebolla' };
const JUGO = { cantidad: 1, nombre: 'Jugo de mora', detalle: null, nota: null };

describe('armar la comanda', () => {
  test('nueva: MESA grande, mesero, hora Colombia, plato grande, opciones debajo y nota resaltada', () => {
    const t = armarComanda({ tipo: 'nueva', mesa: 'Mesa 4', mesero: 'Juan', fecha: FECHA, platos: [ALMUERZO, JUGO] });
    expect(t.split('\n')).toEqual([
      '## MESA 4',
      'Mesero: Juan',
      'Hora: 12:41 · 23/11',
      '--',
      '## 2 x Almuerzo del día',
      '  Sopa: ajiaco',
      '  Fríjol',
      '  Res',
      '!! NOTA: sin cebolla',
      '--',
      '## 1 x Jugo de mora',
      '--',
    ]);
  });

  test('adición y anulado llevan su encabezado; el anulado dice el motivo y quién autorizó', () => {
    const adicion = armarComanda({ tipo: tipoDeEnvio(true), mesa: 'Barra 1', mesero: null, fecha: FECHA, platos: [JUGO] });
    expect(adicion.split('\n').slice(0, 2)).toEqual(['## ADICIÓN BARRA 1', 'Mesero: —']);
    expect(tipoDeEnvio(false)).toBe('nueva');
    const anulado = armarComanda({
      tipo: 'anulado', mesa: 'Mesa 4', mesero: 'Juan', fecha: FECHA, platos: [ALMUERZO],
      motivo: 'el cliente lo cambió', autorizo: 'Doña Rosa',
    });
    const r = anulado.split('\n');
    expect(r[0]).toBe('## ANULADO MESA 4');
    expect(r).toContain('## 2 x Almuerzo del día');
    expect(r.slice(-2)).toEqual(['!! MOTIVO: el cliente lo cambió', 'Autorizó: Doña Rosa']);
    expect(() => armarComanda({ tipo: 'nueva', mesa: 'Mesa 1', mesero: null, fecha: FECHA, platos: [] })).toThrow('al menos un plato');
  });

  test('textos raros: saltos de línea fuera, tildes en forma NFC, la nota no rompe el formato', () => {
    const t = armarComanda({
      tipo: 'nueva', mesa: 'Mesa 2', mesero: 'José', fecha: FECHA,
      platos: [{ cantidad: 1, nombre: 'Bandeja\npaisa', detalle: null, nota: 'sin\n## arroz' }],
    });
    expect(t).toContain('Mesero: José');
    expect(t).toContain('## 1 x Bandeja paisa');
    expect(t).toContain('!! NOTA: sin ## arroz');
    expect(t.split('\n').every((r) => !r.startsWith('## arroz'))).toBe(true);
  });

  test('detalle: cada opción en su renglón y sin precio extra', () => {
    expect(partesDetalle('Proteína: Cerdo (+$ 2.000) · Limonada')).toEqual(['Proteína: Cerdo', 'Limonada']);
    expect(partesDetalle(null)).toEqual([]);
  });

  test('hora y día de Colombia sin depender de la zona del PC', () => {
    expect(horaColombia(new Date(Date.UTC(2026, 10, 24, 3, 5)))).toBe('22:05 · 23/11');
    expect(inicioDiaColombia(new Date(Date.UTC(2026, 10, 24, 3, 5))).toISOString()).toBe('2026-11-23T05:00:00.000Z');
    expect(inicioDiaColombia(FECHA).toISOString()).toBe('2026-11-23T05:00:00.000Z');
  });

  test('en pantalla: cada renglón con su estilo y sin marcas', () => {
    expect(lineasComanda('## MESA 4\n--\n!! NOTA: sin cebolla\n  Res')).toEqual([
      { estilo: 'grande', texto: 'MESA 4' },
      { estilo: 'raya', texto: '' },
      { estilo: 'resaltado', texto: 'NOTA: sin cebolla' },
      { estilo: 'normal', texto: '  Res' },
    ]);
  });
});

describe('impresora de red', () => {
  test('IP y puerto se validan', () => {
    expect(validarIp(' 192.168.001.50 ')).toBe('192.168.1.50');
    for (const mala of ['192.168.1', '192.168.1.256', 'impresora', '0.0.0.0', '255.255.255.255', '']) {
      expect(() => validarIp(mala)).toThrow('192.168.1.50');
    }
    expect(validarPuerto(9100)).toBe(9100);
    expect(() => validarPuerto(0)).toThrow('1 a 65535');
    expect(() => validarPuerto(65536)).toThrow('1 a 65535');
    expect(() => validarPuerto(91.5)).toThrow('1 a 65535');
    expect(() => validarConfig({ ip: '10.0.0.9', puerto: 9100, anchoMm: 72 as 80, activa: true })).toThrow('80 mm');
  });
});
