import { describe, expect, test } from 'vitest';
import { mensajeSync } from './mensaje-sync';

const base = { subidos: 0, sinPendientes: true, bajados: 0, quedan: { pendientes: 0, esperando: 0, detenidos: 0, razon: null } };

describe('mensajeSync', () => {
  test('sin nada pendiente dice todo al día', () => {
    expect(mensajeSync(base)).toBe('Todo al día, no había nada por subir.');
  });
  test('con pendientes NO dice todo al día y da la razón', () => {
    const m = mensajeSync({ ...base, sinPendientes: false, quedan: { pendientes: 4, esperando: 4, detenidos: 0, razon: 'producto no encontrado' } });
    expect(m).toContain('Quedaron 4 sin subir: producto no encontrado');
    expect(m).not.toContain('Todo al día');
  });
  test('los detenidos se cuentan aparte', () => {
    const m = mensajeSync({ ...base, sinPendientes: false, subidos: 2, quedan: { pendientes: 0, esperando: 0, detenidos: 3, razon: 'x' } });
    expect(m).toContain('Subidos 2 registros. Quedaron 3 sin subir: x (3 detenidos');
  });
});
