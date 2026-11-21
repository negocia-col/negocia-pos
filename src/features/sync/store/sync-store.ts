import { create, type StoreApi, type UseBoundStore } from 'zustand';
import type { VistaSync } from '../lib/politica-sync';

/**
 * PRP-029 · Fase 5: estado visible de la sincronización automática. Lo escribe
 * SOLO el motor (`sync-motor.ts`); el encabezado y la pestaña Nube lo leen.
 */
export interface EstadoSync extends VistaSync {
  /** Texto del último resultado (lo mismo que decía el botón "Sincronizar ahora"). */
  resumen: string | null;
}

export const ESTADO_INICIAL: EstadoSync = {
  vinculada: null,
  estado: 'esperando',
  progreso: null,
  ultimaExitosa: null,
  vinculadoAt: null,
  pendientes: 0,
  error: null,
  proximoIntento: null,
  resumen: null,
};

export type SyncStore = UseBoundStore<StoreApi<EstadoSync>>;

/** Un store nuevo (las pruebas usan uno propio). */
export const crearSyncStore = (): SyncStore => create<EstadoSync>(() => ({ ...ESTADO_INICIAL }));

export const useSyncStore = crearSyncStore();
