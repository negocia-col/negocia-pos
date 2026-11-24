// PRP-030 · Fase 5 (página del mesero): la cuenta de una mesa y el teclado del PIN.

export type EstadoItem = 'borrador' | 'enviado' | 'anulado';

export interface ItemCuenta {
  id: string;
  nombre: string;
  cantidad: number;
  precioUnit: number;
  detalle: string | null;
  nota: string | null;
  estado: EstadoItem;
}

export interface Cuenta {
  mesaId: string;
  mesa: string;
  abierta: boolean;
  mesero: string | null;
  minutos: number;
  items: ItemCuenta[];
}

export interface MesaPlano {
  id: string;
  nombre: string;
  ocupada: boolean;
  total: number;
  platos: number;
  sinEnviar: number;
  minutos: number;
  mesero: string | null;
}

/** Cuántos platos faltan por enviar y el total de la mesa (sin anulados). */
export function resumenCuenta(items: ItemCuenta[]): { sinEnviar: number; total: number } {
  const vivos = items.filter((i) => i.estado !== 'anulado');
  return {
    sinEnviar: items.filter((i) => i.estado === 'borrador').length,
    total: vivos.reduce((a, i) => a + i.cantidad * i.precioUnit, 0),
  };
}

export const MAX_PIN = 6;
export const MIN_PIN = 4;

/** Una tecla del teclado del PIN: dígito, 'borrar' o 'limpiar'. */
export function teclearPin(pin: string, tecla: string): string {
  if (tecla === 'borrar') return pin.slice(0, -1);
  if (tecla === 'limpiar') return '';
  if (/^\d$/.test(tecla) && pin.length < MAX_PIN) return pin + tecla;
  return pin;
}

export const pinCompleto = (pin: string): boolean => pin.length >= MIN_PIN;

/** El mensaje que se muestra cuando la caja no responde o responde con error. */
export function mensajeDeError(estado: number, cuerpo: unknown): string {
  if (estado === 0) return 'No hay conexión con la caja. Revisa que el celular siga en el wifi del local.';
  const error = (cuerpo as { error?: unknown } | null)?.error;
  if (typeof error === 'string' && error.trim()) return error;
  if (estado === 401) return 'Entra con tu PIN.';
  return `La caja respondió con un error (${estado}). Intenta de nuevo.`;
}
