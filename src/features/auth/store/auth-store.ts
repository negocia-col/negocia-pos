import { create } from 'zustand';
import {
  hayUsuarios,
  autenticarPorPin,
  type Vendedor,
} from '../services/users-repo';

/** Tras este número de PIN errados seguidos, se bloquea el ingreso un rato. */
const MAX_INTENTOS = 5;
/** Espera base del bloqueo; se duplica con cada bloqueo seguido, hasta el tope. */
const ESPERA_BASE_MS = 30_000;
const ESPERA_MAX_MS = 300_000; // 5 minutos

interface AuthState {
  /** null = aún no se sabe; true/false = ya verificado contra la BD */
  necesitaSetup: boolean | null;
  vendedorActivo: Vendedor | null;
  bloqueado: boolean;

  /** PIN errados seguidos desde el último acierto. */
  intentosFallidos: number;
  /** Timestamp (ms) hasta el que está bloqueado el ingreso por reintentos, o null. */
  bloqueoHasta: number | null;
  /** Cuántas veces seguidas se ha disparado el bloqueo (para alargar la espera). */
  vecesBloqueado: number;

  /** Revisa si la BD tiene usuarios; define si mostrar setup inicial. */
  revisarSetup: () => Promise<void>;
  /** Llamar tras crear el primer admin o tras un login exitoso. */
  iniciarSesion: (vendedor: Vendedor) => void;
  /** Intenta login por PIN. Devuelve true si fue exitoso. */
  loginConPin: (id: string, pin: string) => Promise<boolean>;
  cerrarSesion: () => void;
  bloquear: () => void;
  /** Desbloquea verificando el PIN del vendedor activo. */
  desbloquear: (pin: string) => Promise<boolean>;
  /** Segundos que faltan para poder reintentar, o 0 si no está bloqueado. */
  segundosBloqueo: () => number;
}

export const useAuthStore = create<AuthState>((set, get) => {
  /** Resetea el conteo de intentos tras un acierto. */
  function registrarAcierto() {
    set({ intentosFallidos: 0, bloqueoHasta: null, vecesBloqueado: 0 });
  }
  /** Suma un fallo y, si se pasa del tope, activa el bloqueo temporal con espera creciente. */
  function registrarFallo() {
    const intentos = get().intentosFallidos + 1;
    if (intentos >= MAX_INTENTOS) {
      const veces = get().vecesBloqueado;
      const espera = Math.min(ESPERA_BASE_MS * 2 ** veces, ESPERA_MAX_MS);
      set({ intentosFallidos: 0, bloqueoHasta: Date.now() + espera, vecesBloqueado: veces + 1 });
    } else {
      set({ intentosFallidos: intentos });
    }
  }
  /** ¿El ingreso está bloqueado por demasiados intentos ahora mismo? */
  function estaBloqueado(): boolean {
    const hasta = get().bloqueoHasta;
    return hasta !== null && Date.now() < hasta;
  }

  return {
    necesitaSetup: null,
    vendedorActivo: null,
    bloqueado: false,
    intentosFallidos: 0,
    bloqueoHasta: null,
    vecesBloqueado: 0,

    revisarSetup: async () => {
      const existen = await hayUsuarios();
      set({ necesitaSetup: !existen });
    },

    iniciarSesion: (vendedor) => {
      set({ vendedorActivo: vendedor, bloqueado: false, necesitaSetup: false });
      registrarAcierto();
    },

    loginConPin: async (id, pin) => {
      if (estaBloqueado()) return false;
      const v = await autenticarPorPin(id, pin);
      if (v) {
        set({ vendedorActivo: v, bloqueado: false });
        registrarAcierto();
        return true;
      }
      registrarFallo();
      return false;
    },

    cerrarSesion: () => set({ vendedorActivo: null, bloqueado: false }),

    bloquear: () => {
      if (get().vendedorActivo) set({ bloqueado: true });
    },

    desbloquear: async (pin) => {
      if (estaBloqueado()) return false;
      const actual = get().vendedorActivo;
      if (!actual) return false;
      const v = await autenticarPorPin(actual.id, pin);
      if (v) {
        set({ bloqueado: false });
        registrarAcierto();
        return true;
      }
      registrarFallo();
      return false;
    },

    segundosBloqueo: () => {
      const hasta = get().bloqueoHasta;
      if (hasta === null) return 0;
      return Math.max(0, Math.ceil((hasta - Date.now()) / 1000));
    },
  };
});
