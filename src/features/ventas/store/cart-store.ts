import { create } from 'zustand';
import type { ItemCarrito } from '../services/sales-repo';

/**
 * La venta en curso. Vive fuera de la vista para que no se pierda al cambiar
 * de pestaña o al bloquear la pantalla.
 */
interface CartState {
  carrito: ItemCarrito[];
  clienteId: string;
  /** Id de la forma de cobro elegida. null = la predeterminada. */
  formaId: string | null;

  setCarrito: (valor: ItemCarrito[] | ((prev: ItemCarrito[]) => ItemCarrito[])) => void;
  setClienteId: (id: string) => void;
  setFormaId: (id: string | null) => void;
  /** Vacía el carrito y el cliente, y vuelve a la forma predeterminada. */
  limpiar: () => void;
}

export const useCartStore = create<CartState>((set) => ({
  carrito: [],
  clienteId: '',
  formaId: null,

  setCarrito: (valor) =>
    set((s) => ({ carrito: typeof valor === 'function' ? valor(s.carrito) : valor })),
  setClienteId: (id) => set({ clienteId: id }),
  setFormaId: (id) => set({ formaId: id }),
  limpiar: () => set({ carrito: [], clienteId: '', formaId: null }),
}));
