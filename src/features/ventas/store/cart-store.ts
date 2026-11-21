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
  /** Un cobro se está guardando ahora mismo (la sincronización espera). */
  cobrando: boolean;
  /** ms del último cambio al carrito (carrito tocado hace poco = cobro abierto). */
  ultimoCambio: number;

  setCarrito: (valor: ItemCarrito[] | ((prev: ItemCarrito[]) => ItemCarrito[])) => void;
  setClienteId: (id: string) => void;
  setFormaId: (id: string | null) => void;
  setCobrando: (v: boolean) => void;
  /** Vacía el carrito y el cliente, y vuelve a la forma predeterminada. */
  limpiar: () => void;
}

export const useCartStore = create<CartState>((set) => ({
  carrito: [],
  clienteId: '',
  formaId: null,
  cobrando: false,
  ultimoCambio: 0,

  setCarrito: (valor) =>
    set((s) => ({ carrito: typeof valor === 'function' ? valor(s.carrito) : valor, ultimoCambio: Date.now() })),
  setClienteId: (id) => set({ clienteId: id }),
  setFormaId: (id) => set({ formaId: id }),
  setCobrando: (v) => set({ cobrando: v }),
  limpiar: () => set({ carrito: [], clienteId: '', formaId: null }),
}));
