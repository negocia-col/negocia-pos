import { MENSAJE_NO_CONECTADA } from '../lib/estado-sync';
import { mensajeSync } from '../lib/mensaje-sync';
import { SinConexion } from '../lib/sin-conexion';
import {
  ESPERA_CAJA_OCUPADA,
  ESPERA_HAY_MAS,
  ESPERA_INICIAL,
  INTERVALO_CONECTADO,
  esperaSinInternet,
} from '../lib/politica-sync';
import { useSyncStore, type EstadoSync, type SyncStore } from '../store/sync-store';
import type { OpcionesSync, ResultadoSync } from './sync-uploader';

/**
 * PRP-029 · Fase 5: motor de sincronización AUTOMÁTICA (reemplaza el
 * setInterval de 6 h). Uno solo en todo el programa.
 *
 * - Con internet: sincroniza al conectarse y luego cada 2 min.
 * - Sin internet: no insiste; pregunta a la web con esperas crecientes
 *   (30 s → 1 → 2 → 5 min) y no muestra errores: la caja sigue vendiendo.
 * - Reacciona a los avisos del sistema (online/offline) para intentar ya.
 * - Un ciclo a la vez (además del candado de `sincronizar`). Orden de cada
 *   ciclo: sube todo lo pendiente (en tandas) → baja (en páginas) → otra
 *   vuelta si la web tiene más.
 * - Computador lento: no arranca mientras se cobra; entre tandas cede la
 *   pantalla y, si empezó un cobro, espera a que termine.
 * - Caja sin nube: no corre nada (ni siquiera la pregunta a la web).
 *
 * Todo lo externo llega por `DepsMotor`: las pruebas usan red y reloj falsos.
 */

export interface DepsMotor {
  /** null = la caja no está conectada a la nube. */
  leerVinculo(): Promise<{ ultimaSync: Date | null; vinculadoAt: Date } | null>;
  hayInternet(): Promise<boolean>;
  sincronizar(op: OpcionesSync): Promise<ResultadoSync>;
  contarPendientes(): Promise<number>;
  /** El cajero está cobrando (cobro en marcha o carrito tocado hace poco). */
  cajaOcupada(): boolean;
  /** Un cobro se está guardando ahora mismo. */
  cobroEnCurso(): boolean;
  /** navigator.onLine (si es false ni se pregunta a la web). */
  enLinea(): boolean;
  /** Avisos del sistema. Devuelve cómo dejar de escuchar. */
  escucharRed(alConectar: () => void, alDesconectar: () => void): () => void;
}

/** Vueltas máximas seguidas en un ciclo cuando la web tiene más por bajar. */
const MAX_VUELTAS = 10;
/** Tope de espera a que termine un cobro en medio de una sincronización. */
const MAX_ESPERA_COBRO = 60_000;

const esperar = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface Motor {
  iniciar(): void;
  detener(): void;
  /** Volver a mirar ya (al conectar o desconectar la caja de la nube). */
  despertar(): void;
  /** Botón "Sincronizar ahora": mismo motor, sin esperar turno. Lanza si falla. */
  sincronizarAhora(): Promise<ResultadoSync | null>;
}

export function crearMotor(deps: DepsMotor, store: SyncStore = useSyncStore): Motor {
  const poner = (p: Partial<EstadoSync>) => store.setState(p);
  let activo = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let enCurso: Promise<ResultadoSync | null> | null = null;
  let fallos = 0;
  /** El último ciclo funcionó: el siguiente no necesita preguntar si hay internet. */
  let conectado = false;
  let dejarDeEscuchar: (() => void) | null = null;

  function programar(ms: number) {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!activo) return;
    timer = setTimeout(() => void turno(false), ms);
    poner({ proximoIntento: Date.now() + ms });
  }

  /** Cede la pantalla y, si empezó un cobro, espera a que termine (con tope). */
  async function ceder() {
    await esperar(0);
    const inicio = Date.now();
    while (deps.cobroEnCurso() && Date.now() - inicio < MAX_ESPERA_COBRO) await esperar(250);
  }

  async function contar() {
    poner({ pendientes: await deps.contarPendientes().catch(() => store.getState().pendientes) });
  }

  async function sinInternet() {
    conectado = false;
    fallos++;
    poner({ estado: 'sin_internet', progreso: null });
    await contar();
    programar(esperaSinInternet(fallos));
  }

  async function ciclo(manual: boolean): Promise<ResultadoSync | null> {
    const v = await deps.leerVinculo().catch(() => null);
    if (!v) {
      poner({ vinculada: false, estado: 'apagado', progreso: null, proximoIntento: null, pendientes: 0 });
      return null; // sin nube no se programa nada: despertar() lo reanuda
    }
    poner({ vinculada: true, vinculadoAt: v.vinculadoAt.getTime(), ultimaExitosa: v.ultimaSync?.getTime() ?? null });
    if (!manual && deps.cajaOcupada()) {
      programar(ESPERA_CAJA_OCUPADA);
      return null;
    }
    if (!manual && !conectado && !(deps.enLinea() && (await deps.hayInternet()))) {
      await sinInternet();
      return null;
    }
    poner({ estado: 'sincronizando', progreso: null });
    try {
      const op: OpcionesSync = { alAvanzar: (progreso) => poner({ progreso }), ceder };
      let r = await deps.sincronizar(op);
      for (let vuelta = 1; r.hayMas && vuelta < MAX_VUELTAS; vuelta++) {
        await ceder();
        r = await deps.sincronizar(op);
      }
      fallos = 0;
      conectado = true;
      poner({
        estado: 'al_dia',
        progreso: null,
        error: null,
        ultimaExitosa: Date.now(),
        pendientes: r.quedan.pendientes + r.quedan.detenidos,
        resumen: mensajeSync(r),
      });
      programar(r.hayMas ? ESPERA_HAY_MAS : INTERVALO_CONECTADO);
      return r;
    } catch (e) {
      const mensaje = e instanceof Error ? e.message : String(e);
      if (mensaje === MENSAJE_NO_CONECTADA) {
        poner({ vinculada: false, estado: 'apagado', progreso: null, proximoIntento: null });
      } else if (e instanceof SinConexion) {
        // Internet cortado a mitad: lo subido quedó marcado; lo demás va en el
        // próximo ciclo (todo es idempotente: nada se duplica).
        await sinInternet();
      } else {
        conectado = false;
        fallos++;
        poner({ estado: 'con_error', progreso: null, error: mensaje });
        await contar();
        programar(esperaSinInternet(fallos));
      }
      if (manual) throw e;
      return null;
    }
  }

  function turno(manual: boolean): Promise<ResultadoSync | null> {
    if (!activo) return Promise.resolve(null);
    if (enCurso) return enCurso;
    if (timer) clearTimeout(timer);
    timer = null;
    const actual = ciclo(manual).finally(() => {
      enCurso = null;
    });
    enCurso = actual;
    // Un ciclo automático nunca deja una promesa rechazada suelta.
    if (!manual) actual.catch(() => undefined);
    return actual;
  }

  function alConectar() {
    fallos = 0;
    conectado = false;
    if (!enCurso) programar(0);
  }

  function alDesconectar() {
    conectado = false;
    if (!enCurso && store.getState().vinculada) poner({ estado: 'sin_internet' });
  }

  return {
    iniciar() {
      if (activo) return;
      activo = true;
      dejarDeEscuchar = deps.escucharRed(alConectar, alDesconectar);
      programar(ESPERA_INICIAL);
    },
    detener() {
      activo = false;
      if (timer) clearTimeout(timer);
      timer = null;
      dejarDeEscuchar?.();
      dejarDeEscuchar = null;
    },
    despertar() {
      fallos = 0;
      conectado = false;
      if (!enCurso) programar(0);
    },
    sincronizarAhora() {
      return turno(true);
    },
  };
}
