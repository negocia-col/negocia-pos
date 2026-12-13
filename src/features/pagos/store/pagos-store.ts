import { create } from 'zustand';
import type { Tono } from '../lib/espera-pagos';

/**
 * PRP-032 · Fase 5b: lo que ve el cajero de los pagos recibidos. Lo escribe el
 * motor de pagos; lo leen el aviso flotante, el botón "Pagos" y la bandeja.
 */
export interface AvisoPago {
  /** Única por aviso: el id del pago, o "venta:<id>" para una venta que sigue esperando. */
  clave: string;
  /** El pago del aviso (null en el de una venta que sigue esperando). */
  pagoId: string | null;
  texto: string;
  /** ok = quedó asignado · atencion = monto distinto · normal = a la bandeja · suave = venta esperando. */
  tono: Tono;
  /** El cajero puede ir a la bandeja a asignarlo. */
  porAsignar: boolean;
  at: number;
}

interface EstadoPagos {
  avisos: AvisoPago[];
  /** Pagos de hoy que esperan al cajero (sin venta y sin "sin venta"). */
  sinVenta: number;
  /** Sube cada vez que algo cambia: la bandeja abierta se recarga. */
  version: number;
  bandejaAbierta: boolean;
  /** El pago que se quiere asignar al abrir la bandeja desde un aviso. */
  enFoco: string | null;
}

export const usePagosStore = create<EstadoPagos>(() => ({
  avisos: [],
  sinVenta: 0,
  version: 0,
  bandejaAbierta: false,
  enFoco: null,
}));

/** Máximo de avisos apilados en pantalla. */
const MAX_AVISOS = 4;

export function mostrarAvisos(nuevos: AvisoPago[]): void {
  if (nuevos.length === 0) return;
  usePagosStore.setState((s) => {
    const claves = new Set(nuevos.map((n) => n.clave));
    return { avisos: [...s.avisos.filter((a) => !claves.has(a.clave)), ...nuevos].slice(-MAX_AVISOS) };
  });
}

/** El cruce asignó un pago que ya estaba en pantalla (al registrar la venta): el aviso lo dice. */
export function actualizarAviso(pagoId: string, texto: string): void {
  usePagosStore.setState((s) => ({
    avisos: s.avisos.map((a) => (a.pagoId === pagoId ? { ...a, texto, tono: 'ok' as const, porAsignar: false } : a)),
  }));
}

export function cerrarAviso(clave: string): void {
  usePagosStore.setState((s) => ({ avisos: s.avisos.filter((a) => a.clave !== clave) }));
}

export function abrirBandeja(enFoco: string | null = null): void {
  usePagosStore.setState({ bandejaAbierta: true, enFoco });
}

export function cerrarBandeja(): void {
  usePagosStore.setState({ bandejaAbierta: false, enFoco: null });
}

export function marcarCambio(sinVenta: number): void {
  usePagosStore.setState((s) => ({ sinVenta, version: s.version + 1 }));
}
