import { create } from 'zustand';
import { obtenerTipoNegocio } from '../services/business-repo';

/**
 * PRP-030: el tipo de negocio de la caja ('store' | 'restaurant' | …). Lo lee
 * la pantalla principal al abrir y al cambiar de pestaña (así toma lo que se
 * guardó en Negocio o lo que bajó de la web, sin reiniciar).
 */
interface TipoNegocioState {
  tipo: string;
  cargar: () => Promise<void>;
}

export const useTipoNegocio = create<TipoNegocioState>((set) => ({
  tipo: 'store',
  cargar: async () => {
    try {
      const tipo = await obtenerTipoNegocio();
      set((s) => (s.tipo === tipo ? s : { tipo }));
    } catch {
      /* sin base aún: se queda el que tenía */
    }
  },
}));

/** ¿La caja está en modo restaurante? */
export const useEsRestaurante = (): boolean => useTipoNegocio((s) => s.tipo === 'restaurant');
