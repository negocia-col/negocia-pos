import { describe, expect, it } from 'vitest';
import { elegirVoz, ordenarVoces } from './hablar';

const MAC = [
  { name: 'Eddy (Español (España))', lang: 'es-ES' },
  { name: 'Eddy (Español (México))', lang: 'es-MX' },
  { name: 'Grandma (Español (México))', lang: 'es-MX' },
  { name: 'Mónica', lang: 'es-ES' },
  { name: 'Paulina', lang: 'es-MX' },
  { name: 'Samantha', lang: 'en-US' },
];

describe('voz de los avisos', () => {
  it('quita las voces de juguete y las que no son español', () => {
    expect(ordenarVoces(MAC).map((v) => v.name)).toEqual(['Paulina', 'Mónica']);
  });

  it('sin elección usa la latinoamericana antes que la de España', () => {
    expect(elegirVoz(MAC, null)?.name).toBe('Paulina');
  });

  it('prefiere una voz de Colombia si el equipo la tiene', () => {
    const conColombia = [...MAC, { name: 'Microsoft Salome', lang: 'es-CO' }];
    expect(elegirVoz(conColombia, null)?.name).toBe('Microsoft Salome');
  });

  it('respeta la voz escogida por el dueño', () => {
    expect(elegirVoz(MAC, 'Mónica')?.name).toBe('Mónica');
  });

  it('si la voz escogida ya no está, vuelve a la automática', () => {
    expect(elegirVoz(MAC, 'Voz que se desinstaló')?.name).toBe('Paulina');
  });

  it('entiende idiomas con guion bajo (es_MX)', () => {
    expect(elegirVoz([{ name: 'Juan', lang: 'es_MX' }], null)?.name).toBe('Juan');
  });
});
