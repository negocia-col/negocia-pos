import { describe, it, expect } from 'vitest';
import { guardarErrorSync, leerErrorSync, borrarErrorSync, type Almacen } from './estado-sync';

function falso(): Almacen {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

describe('estado de la última subida', () => {
  it('guarda, lee y borra el error', () => {
    const a = falso();
    expect(leerErrorSync(a)).toBeNull();
    guardarErrorSync('Sin internet', new Date('2026-01-02T03:04:05Z'), a);
    expect(leerErrorSync(a)).toEqual({ mensaje: 'Sin internet', fecha: '2026-01-02T03:04:05.000Z' });
    borrarErrorSync(a);
    expect(leerErrorSync(a)).toBeNull();
  });

  it('no se cae si el almacenamiento falla o está dañado', () => {
    const roto: Almacen = {
      getItem: () => {
        throw new Error('x');
      },
      setItem: () => {
        throw new Error('x');
      },
      removeItem: () => {
        throw new Error('x');
      },
    };
    expect(() => guardarErrorSync('a', new Date(), roto)).not.toThrow();
    expect(leerErrorSync(roto)).toBeNull();
    expect(() => borrarErrorSync(roto)).not.toThrow();
    const sucio = falso();
    sucio.setItem('negocia-sync-estado', '{no es json');
    expect(leerErrorSync(sucio)).toBeNull();
  });
});
