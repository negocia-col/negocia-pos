import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { SinConexion } from '@/features/sync/lib/sin-conexion';
import { crearMotorPagos, esperaPagos, type DepsMotorPagos } from './motor-pagos';

function deps(p: Partial<DepsMotorPagos> = {}) {
  const llamadas = { vueltas: 0, locales: 0 };
  let vender: () => void = () => undefined;
  const d: DepsMotorPagos = {
    token: async () => 'tk',
    enLinea: () => true,
    vuelta: async () => { llamadas.vueltas++; },
    local: async () => { llamadas.locales++; },
    escucharRed: () => () => undefined,
    escucharVentas: (f) => { vender = f; return () => undefined; },
    ...p,
  };
  return { d, llamadas, vender: () => vender() };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('motor de pagos', () => {
  test('con internet pregunta cada 10 s', async () => {
    const { d, llamadas } = deps();
    const m = crearMotorPagos(d);
    m.iniciar();
    await vi.advanceTimersByTimeAsync(1);
    expect(llamadas.vueltas).toBe(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(llamadas.vueltas).toBe(2);
    m.detener();
  });

  test('caja sin nube: no pregunta a la web', async () => {
    const { d, llamadas } = deps({ token: async () => null });
    const m = crearMotorPagos(d);
    m.iniciar();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(llamadas.vueltas).toBe(0);
    m.detener();
  });

  test('sin internet: lo local sigue y espera cada vez más', async () => {
    const { d, llamadas } = deps({ vuelta: async () => { throw new SinConexion(); } });
    const m = crearMotorPagos(d);
    m.iniciar();
    await vi.advanceTimersByTimeAsync(1);
    expect(llamadas.locales).toBe(1);
    await vi.advanceTimersByTimeAsync(19_000);
    expect(llamadas.locales).toBe(1); // la segunda espera es de 20 s
    await vi.advanceTimersByTimeAsync(1_000);
    expect(llamadas.locales).toBe(2);
    expect(esperaPagos(10)).toBe(120_000);
    m.detener();
  });

  test('al registrar una venta da una vuelta ya', async () => {
    const { d, llamadas, vender } = deps();
    const m = crearMotorPagos(d);
    m.iniciar();
    await vi.advanceTimersByTimeAsync(1);
    vender();
    await vi.advanceTimersByTimeAsync(1);
    expect(llamadas.vueltas).toBe(2);
    m.detener();
  });

  test('avisa si llega a la web o no (el panel dice "sin internet")', async () => {
    const red: boolean[] = [];
    let falla = true;
    const { d } = deps({
      vuelta: async () => { if (falla) throw new SinConexion(); },
      alCambiarRed: (enLinea) => red.push(enLinea),
    });
    const m = crearMotorPagos(d);
    m.iniciar();
    await vi.advanceTimersByTimeAsync(1);
    expect(red).toEqual([false]);
    falla = false;
    m.despertar();
    await vi.advanceTimersByTimeAsync(1);
    expect(red).toEqual([false, true]);
    m.detener();
  });
});
