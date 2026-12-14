// PRP-032 · Fase 5b: el motor de pagos recibidos. Uno solo en todo el programa,
// aparte del motor de sincronización (que va cada 2 min): este pregunta cada
// ~10 s porque un pago se espera con el cliente al frente. Es liviano.
//
// - Caja sin nube: no hace nada (mira otra vez cada 30 s).
// - Sin internet: no insiste (10 s → 20 → 40 → … hasta 2 min) y no muestra
//   errores; lo local (cruce, ventas esperando) sigue corriendo.
// - Al registrar una venta: cruza ya (sin esperar la vuelta) y despierta la subida.
// Todo lo externo llega por `DepsMotorPagos`: las pruebas usan reloj y red falsos.
import { SinConexion } from '@/features/sync/lib/sin-conexion';

export interface DepsMotorPagos {
  /** El token de la caja, o null si no está conectada a la nube. */
  token(): Promise<string | null>;
  /** navigator.onLine (si es false ni se pregunta a la web). */
  enLinea(): boolean;
  vuelta(token: string): Promise<void>;
  /** Lo que corre sin internet (cruce y avisos). */
  local(): Promise<unknown>;
  /** Avisos del sistema. Devuelve cómo dejar de escuchar. */
  escucharRed(alConectar: () => void): () => void;
  /** Avisa cada venta registrada. Devuelve cómo dejar de escuchar. */
  escucharVentas(alVender: () => void): () => void;
  /** PRP-032 (0029): si la última vuelta llegó a la web (false = las transferencias no pueden llegar). */
  alCambiarRed?(enLinea: boolean): void;
}

export const INTERVALO_PAGOS = 10_000;
const SIN_NUBE = 30_000;
const TOPE_ESPERA = 120_000;

export function esperaPagos(fallos: number): number {
  return Math.min(INTERVALO_PAGOS * 2 ** fallos, TOPE_ESPERA);
}

export interface MotorPagos {
  iniciar(): void;
  detener(): void;
  /** Una vuelta ya (al vender o al volver el internet). */
  despertar(): void;
}

export function crearMotorPagos(deps: DepsMotorPagos): MotorPagos {
  let activo = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let enCurso: Promise<void> | null = null;
  let otraVez = false;
  let fallos = 0;
  const soltar: (() => void)[] = [];

  function programar(ms: number) {
    if (timer) clearTimeout(timer);
    timer = activo ? setTimeout(() => void turno(), ms) : null;
  }

  async function ciclo(): Promise<number> {
    const token = await deps.token().catch(() => null);
    if (!token) {
      await deps.local().catch(() => undefined);
      return SIN_NUBE;
    }
    if (!deps.enLinea()) {
      deps.alCambiarRed?.(false);
      await deps.local().catch(() => undefined);
      fallos++;
      return esperaPagos(fallos);
    }
    try {
      await deps.vuelta(token);
      deps.alCambiarRed?.(true);
      fallos = 0;
      return INTERVALO_PAGOS;
    } catch (e) {
      // Sin internet (o la web falló): lo local sigue; se reintenta con calma.
      deps.alCambiarRed?.(false);
      await deps.local().catch(() => undefined);
      fallos++;
      return e instanceof SinConexion ? esperaPagos(fallos) : esperaPagos(fallos + 2);
    }
  }

  function turno(): Promise<void> {
    if (!activo) return Promise.resolve();
    if (enCurso) {
      otraVez = true;
      return enCurso;
    }
    if (timer) clearTimeout(timer);
    timer = null;
    enCurso = ciclo()
      .then((espera) => programar(otraVez ? 0 : espera))
      .catch(() => programar(esperaPagos(++fallos)))
      .finally(() => {
        enCurso = null;
        otraVez = false;
      });
    return enCurso;
  }

  return {
    iniciar() {
      if (activo) return;
      activo = true;
      soltar.push(deps.escucharRed(() => { fallos = 0; void turno(); }));
      soltar.push(deps.escucharVentas(() => void turno()));
      programar(0);
    },
    detener() {
      activo = false;
      if (timer) clearTimeout(timer);
      timer = null;
      while (soltar.length) soltar.pop()?.();
    },
    despertar() {
      void turno();
    },
  };
}
