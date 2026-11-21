import { describe, expect, test } from 'vitest';
import {
  cajaOcupada,
  esperaSinInternet,
  haceCuanto,
  lineaNube,
  necesitaRecordatorio,
  textoIndicador,
  type VistaSync,
} from './politica-sync';

const MIN = 60_000;
const DIA = 24 * 60 * MIN;
const AHORA = Date.UTC(2026, 10, 20, 15, 0, 0);

function vista(p: Partial<VistaSync>): VistaSync {
  return {
    vinculada: true, estado: 'al_dia', progreso: null, ultimaExitosa: AHORA - 3 * MIN, vinculadoAt: AHORA - 30 * DIA,
    pendientes: 0, error: null, proximoIntento: null, ...p,
  };
}

describe('política de la sincronización automática', () => {
  test('sin internet espera cada vez más: 30 s → 1 → 2 → 5 min, tope 5 min', () => {
    expect([1, 2, 3, 4, 5, 9].map(esperaSinInternet)).toEqual([30_000, MIN, 2 * MIN, 5 * MIN, 5 * MIN, 5 * MIN]);
  });

  test('la caja está ocupada si se cobra o el carrito se tocó hace poco', () => {
    expect(cajaOcupada({ cobrando: true, items: 0, ultimoCambio: 0 }, AHORA)).toBe(true);
    expect(cajaOcupada({ cobrando: false, items: 2, ultimoCambio: AHORA - MIN }, AHORA)).toBe(true);
    // Carrito olvidado hace rato: no frena la sincronización para siempre.
    expect(cajaOcupada({ cobrando: false, items: 2, ultimoCambio: AHORA - 10 * MIN }, AHORA)).toBe(false);
    expect(cajaOcupada({ cobrando: false, items: 0, ultimoCambio: AHORA }, AHORA)).toBe(false);
  });

  test('textos del encabezado', () => {
    expect(textoIndicador(vista({}), AHORA)?.texto).toBe('Al día hace 3 min');
    expect(
      textoIndicador(vista({ estado: 'sincronizando', progreso: { fase: 'subiendo', hechos: 480, total: 1200 } }), AHORA)?.texto
    ).toBe('Sincronizando… 40%');
    expect(textoIndicador(vista({ estado: 'sin_internet', pendientes: 85 }), AHORA)?.texto).toBe(
      'Sin internet · 85 pendientes'
    );
    expect(textoIndicador(vista({ estado: 'sin_internet', pendientes: 1200 }), AHORA)?.texto).toBe(
      'Sin internet · 1.200 pendientes'
    );
    // Caja sin nube: no se muestra nada.
    expect(textoIndicador(vista({ vinculada: false, estado: 'apagado' }), AHORA)).toBeNull();
  });

  test('versión corta del encabezado: siempre breve y clara', () => {
    const corto = (p: Partial<VistaSync>) => textoIndicador(vista(p), AHORA)?.corto;
    expect(corto({})).toBe('Al día');
    expect(corto({ pendientes: 2 })).toBe('2 sin subir');
    expect(corto({ pendientes: 1200 })).toBe('1.200 sin subir');
    expect(corto({ estado: 'sin_internet', pendientes: 85 })).toBe('Sin internet');
    expect(corto({ estado: 'con_error' })).toBe('Reintentando');
    expect(corto({ estado: 'con_error', pendientes: 3 })).toBe('3 sin subir');
    expect(corto({ estado: 'esperando' })).toBe('Conectando…');
    expect(corto({ estado: 'sincronizando' })).toBe('Sincroniza…');
    expect(corto({ estado: 'sincronizando', progreso: { fase: 'subiendo', hechos: 480, total: 1200 } })).toBe('Subiendo 40%');
    for (const estado of ['al_dia', 'sin_internet', 'con_error', 'esperando', 'sincronizando'] as const) {
      for (const pendientes of [0, 2, 85]) {
        expect(textoIndicador(vista({ estado, pendientes }), AHORA)!.corto.length).toBeLessThanOrEqual(15);
      }
    }
  });

  test('línea de la pestaña Nube sin internet', () => {
    const t = lineaNube(vista({ estado: 'sin_internet', ultimaExitosa: AHORA - 2 * DIA - MIN }), AHORA);
    expect(t).toContain('Sin internet desde hace 2 días. Las ventas quedan guardadas en este computador');
    expect(
      lineaNube(vista({ estado: 'sincronizando', progreso: { fase: 'subiendo', hechos: 340, total: 1200 } }), AHORA)
    ).toBe('Subiendo 340 de 1.200 (28%)…');
  });

  test('"hace…" en palabras', () => {
    expect(haceCuanto(AHORA - 10_000, AHORA)).toBe('hace un momento');
    expect(haceCuanto(AHORA - 2 * 3_600_000, AHORA)).toBe('hace 2 h');
    expect(haceCuanto(AHORA - DIA, AHORA)).toBe('hace 1 día');
  });

  test('recordatorio a los 3 días sin sincronizar (y nunca sin nube)', () => {
    expect(necesitaRecordatorio(vista({ ultimaExitosa: AHORA - 2 * DIA }), AHORA)).toBe(false);
    expect(necesitaRecordatorio(vista({ ultimaExitosa: AHORA - 3 * DIA, estado: 'sin_internet' }), AHORA)).toBe(true);
    expect(necesitaRecordatorio(vista({ ultimaExitosa: null, vinculadoAt: AHORA - 4 * DIA }), AHORA)).toBe(true);
    expect(necesitaRecordatorio(vista({ vinculada: false, estado: 'apagado', ultimaExitosa: null }), AHORA)).toBe(false);
  });
});
