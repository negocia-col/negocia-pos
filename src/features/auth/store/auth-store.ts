import { create } from 'zustand';
import {
  hayUsuarios,
  autenticarPorPin,
  type Vendedor,
} from '../services/users-repo';
import { useCartStore } from '@/features/ventas/store/cart-store';

/** Tras este número de PIN errados seguidos, se bloquea el ingreso un rato. */
const MAX_INTENTOS = 5;
/** Espera base del bloqueo; se duplica con cada bloqueo seguido, hasta el tope. */
const ESPERA_BASE_MS = 30_000;
const ESPERA_MAX_MS = 300_000; // 5 minutos
/** Clave en localStorage: el bloqueo sobrevive a cerrar el programa. */
const CLAVE_BLOQUEO = 'negocia-bloqueo-pin';

interface BloqueoGuardado {
  intentosFallidos: number;
  bloqueoHasta: number | null;
  vecesBloqueado: number;
}

/** Lee el bloqueo guardado. Si no hay nada o no se puede leer, arranca sin bloqueo. */
function leerBloqueo(): BloqueoGuardado {
  const sinBloqueo: BloqueoGuardado = { intentosFallidos: 0, bloqueoHasta: null, vecesBloqueado: 0 };
  try {
    const raw = localStorage.getItem(CLAVE_BLOQUEO);
    if (!raw) return sinBloqueo;
    const datos = JSON.parse(raw) as Partial<BloqueoGuardado>;
    return {
      // Los intentos también se guardan: si no, reiniciar el programa regalaría intentos nuevos.
      intentosFallidos: typeof datos.intentosFallidos === 'number' ? datos.intentosFallidos : 0,
      bloqueoHasta: typeof datos.bloqueoHasta === 'number' ? datos.bloqueoHasta : null,
      vecesBloqueado: typeof datos.vecesBloqueado === 'number' ? datos.vecesBloqueado : 0,
    };
  } catch {
    return sinBloqueo;
  }
}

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
}

export const useAuthStore = create<AuthState>((set, get) => {
  const inicial = leerBloqueo();

  /** Guarda el bloqueo para que no se pueda reiniciar el programa para saltárselo. */
  function guardarBloqueo() {
    try {
      const datos: BloqueoGuardado = {
        intentosFallidos: get().intentosFallidos,
        bloqueoHasta: get().bloqueoHasta,
        vecesBloqueado: get().vecesBloqueado,
      };
      localStorage.setItem(CLAVE_BLOQUEO, JSON.stringify(datos));
    } catch {
      // Sin localStorage el bloqueo sigue funcionando en memoria.
    }
  }
  /** Resetea el conteo de intentos tras un acierto. */
  function registrarAcierto() {
    set({ intentosFallidos: 0, bloqueoHasta: null, vecesBloqueado: 0 });
    guardarBloqueo();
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
    guardarBloqueo();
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
    intentosFallidos: inicial.intentosFallidos,
    bloqueoHasta: inicial.bloqueoHasta,
    vecesBloqueado: inicial.vecesBloqueado,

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

    cerrarSesion: () => {
      // La venta a medias es del cajero que sale: el siguiente arranca con el carrito vacío.
      useCartStore.getState().limpiar();
      set({ vendedorActivo: null, bloqueado: false });
    },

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
  };
});
