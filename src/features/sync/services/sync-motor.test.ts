// PRP-029 · Fase 5: el motor de sincronización automática con red y reloj falsos.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { crearMotor, type DepsMotor, type Motor } from './sync-motor';
import { crearSyncStore, type SyncStore } from '../store/sync-store';
import { SinConexion } from '../lib/sin-conexion';
import type { OpcionesSync, ResultadoSync } from './sync-uploader';

vi.mock('./sync-uploader', () => ({}));

const MIN = 60_000;

function resultado(p: Partial<ResultadoSync> = {}): ResultadoSync {
  return {
    subidos: 0, sinPendientes: true, bajados: 0, hayMas: false,
    quedan: { pendientes: 0, esperando: 0, detenidos: 0, razon: null }, ...p,
  };
}

interface Red {
  internet: boolean;
  ocupada: boolean;
  vinculada: boolean;
  pings: number;
  syncs: number;
  alConectar: () => void;
  alDesconectar: () => void;
  sincronizar: (op: OpcionesSync) => Promise<ResultadoSync>;
}

let red: Red;
let store: SyncStore;
let motor: Motor;

function deps(): DepsMotor {
  return {
    leerVinculo: async () => (red.vinculada ? { ultimaSync: null, vinculadoAt: new Date() } : null),
    hayInternet: async () => {
      red.pings++;
      return red.internet;
    },
    sincronizar: (op) => {
      red.syncs++;
      if (!red.internet) return Promise.reject(new SinConexion());
      return red.sincronizar(op);
    },
    contarPendientes: async () => 85,
    cajaOcupada: () => red.ocupada,
    cobroEnCurso: () => false,
    enLinea: () => true,
    escucharRed: (on, off) => {
      red.alConectar = on;
      red.alDesconectar = off;
      return () => undefined;
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  red = {
    internet: true, ocupada: false, vinculada: true, pings: 0, syncs: 0,
    alConectar: () => undefined, alDesconectar: () => undefined,
    sincronizar: async () => resultado(),
  };
  store = crearSyncStore();
  motor = crearMotor(deps(), store);
});

afterEach(() => {
  motor.detener();
  vi.useRealTimers();
});

describe('motor de sincronización automática', () => {
  test('con internet: sincroniza al conectarse y luego cada ~2 min', async () => {
    motor.iniciar();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(red.syncs).toBe(1);
    expect(store.getState().estado).toBe('al_dia');
    await vi.advanceTimersByTimeAsync(2 * MIN);
    expect(red.syncs).toBe(2);
    await vi.advanceTimersByTimeAsync(2 * MIN);
    expect(red.syncs).toBe(3);
    // Conectado: no gasta una pregunta extra a la web en cada vuelta.
    expect(red.pings).toBe(1);
  });

  test('sin internet: espera creciente (30 s → 1 → 2 → 5 → 5 min), sin errores ni subidas', async () => {
    red.internet = false;
    const rechazos: unknown[] = [];
    const alRechazo = (e: unknown) => rechazos.push(e);
    process.on('unhandledRejection', alRechazo);
    motor.iniciar();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(red.pings).toBe(1);
    const esperas = [30_000, MIN, 2 * MIN, 5 * MIN, 5 * MIN];
    for (const [i, ms] of esperas.entries()) {
      await vi.advanceTimersByTimeAsync(ms - 1);
      expect(red.pings).toBe(i + 1); // todavía no
      await vi.advanceTimersByTimeAsync(1);
      expect(red.pings).toBe(i + 2);
    }
    expect(red.syncs).toBe(0); // sin internet ni se intenta recolectar
    const s = store.getState();
    expect(s.estado).toBe('sin_internet');
    expect(s.error).toBeNull();
    expect(s.pendientes).toBe(85);
    process.off('unhandledRejection', alRechazo);
    expect(rechazos).toEqual([]);
  });

  test('vuelve el internet: el aviso "online" del sistema dispara un intento inmediato', async () => {
    red.internet = false;
    motor.iniciar();
    await vi.advanceTimersByTimeAsync(5_000 + 30_000 + MIN + 2 * MIN); // ya va en esperas de 5 min
    expect(red.syncs).toBe(0);
    red.internet = true;
    red.alConectar();
    await vi.advanceTimersByTimeAsync(0);
    expect(red.syncs).toBe(1);
    expect(store.getState().estado).toBe('al_dia');
  });

  test('internet cortado a mitad: queda "sin internet" y reintenta solo a los 30 s', async () => {
    let llamadas = 0;
    red.sincronizar = async () => {
      llamadas++;
      if (llamadas === 1) throw new SinConexion();
      return resultado({ subidos: 10, sinPendientes: false });
    };
    motor.iniciar();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(store.getState().estado).toBe('sin_internet');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(llamadas).toBe(2);
    expect(store.getState().estado).toBe('al_dia');
  });

  test('no arranca durante un cobro: espera a que termine', async () => {
    red.ocupada = true;
    motor.iniciar();
    await vi.advanceTimersByTimeAsync(5_000 + 60_000);
    expect(red.syncs).toBe(0);
    expect(red.pings).toBe(0);
    red.ocupada = false;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(red.syncs).toBe(1);
  });

  test('el progreso de un backlog grande avanza y llega al 100 %', async () => {
    const vistos: (number | null)[] = [];
    red.sincronizar = async (op) => {
      for (let hechos = 0; hechos <= 1200; hechos += 300) {
        op.alAvanzar?.({ fase: 'subiendo', hechos, total: 1200 });
        const p = store.getState().progreso;
        vistos.push(p && p.total ? Math.floor((p.hechos / p.total) * 100) : null);
        expect(store.getState().estado).toBe('sincronizando');
        await op.ceder?.();
      }
      return resultado({ subidos: 1200, sinPendientes: false });
    };
    motor.iniciar();
    await vi.advanceTimersByTimeAsync(5_000 + 100);
    expect(vistos).toEqual([0, 25, 50, 75, 100]);
    expect(store.getState().progreso).toBeNull();
    expect(store.getState().estado).toBe('al_dia');
  });

  test('si la web tiene más por bajar, da otra vuelta en el mismo ciclo', async () => {
    let vueltas = 0;
    red.sincronizar = async () => resultado({ hayMas: ++vueltas < 3 });
    motor.iniciar();
    await vi.advanceTimersByTimeAsync(5_100); // entre vuelta y vuelta cede la pantalla
    expect(vueltas).toBe(3);
  });

  test('un solo ciclo a la vez: "Sincronizar ahora" se une al que va corriendo', async () => {
    let soltar: () => void = () => undefined;
    red.sincronizar = () => new Promise((ok) => (soltar = () => ok(resultado({ subidos: 7 }))));
    motor.iniciar();
    await vi.advanceTimersByTimeAsync(5_000);
    const a = motor.sincronizarAhora();
    const b = motor.sincronizarAhora();
    soltar();
    expect((await a)?.subidos).toBe(7);
    expect((await b)?.subidos).toBe(7);
    expect(red.syncs).toBe(1);
  });

  test('caja sin nube: no pregunta a la web ni programa nada', async () => {
    red.vinculada = false;
    motor.iniciar();
    await vi.advanceTimersByTimeAsync(30 * MIN);
    expect(red.pings).toBe(0);
    expect(red.syncs).toBe(0);
    expect(store.getState().estado).toBe('apagado');
    // Al conectar la caja en la pestaña Nube, arranca.
    red.vinculada = true;
    motor.despertar();
    await vi.advanceTimersByTimeAsync(0);
    expect(red.syncs).toBe(1);
  });
});
