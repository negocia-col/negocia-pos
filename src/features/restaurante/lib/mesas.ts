// PRP-030 · Fase 3: lógica pura de mesas, cuentas y propina (sin base de datos).
// Aquí también se validan las entradas del cajero (la caja no usa Zod: mismas
// reglas, a mano). En la fase 5 el servidor del mesero valida con estas mismas reglas.
import { formatoCOP } from '@/shared/lib/format';
import { limpiarDetalle } from './opciones';

export const MAX_NOMBRE_MESA = 30;
export const MAX_MESAS_DE_UN_GOLPE = 50;
export const MAX_NOTA = 120;
export const MAX_CANTIDAD = 99;
export const MIN_MOTIVO = 3;
export const MAX_MOTIVO = 120;

export type EstadoItem = 'borrador' | 'enviado' | 'anulado';

/** Un plato de la cuenta, como lo necesita la pantalla y el cobro. */
export interface ItemCuenta {
  id: string;
  productId: string;
  nombre: string;
  cantidad: number;
  precioUnit: number;
  detalle: string | null;
  nota: string | null;
  estado: EstadoItem;
}

/** Nombre de mesa limpio; lanza error si está vacío. */
export function validarNombreMesa(nombre: string): string {
  const limpio = nombre.trim().replace(/\s+/g, ' ').slice(0, MAX_NOMBRE_MESA);
  if (!limpio) throw new Error('La mesa necesita un nombre (ej: Mesa 4, Barra 1, Para llevar).');
  return limpio;
}

/** Cuántas mesas crear de un golpe: entero de 1 a 50. */
export function validarCuantasMesas(n: number): number {
  if (!Number.isInteger(n) || n < 1 || n > MAX_MESAS_DE_UN_GOLPE) {
    throw new Error(`Escribe cuántas mesas crear (de 1 a ${MAX_MESAS_DE_UN_GOLPE}).`);
  }
  return n;
}

/** "Mesa 1…N" continuando después de la "Mesa N" más alta que ya exista. */
export function nombresNuevasMesas(existentes: string[], cuantas: number): string[] {
  const max = existentes.reduce((m, n) => {
    const k = /^Mesa (\d+)$/i.exec(n.trim());
    return k ? Math.max(m, Number(k[1])) : m;
  }, 0);
  return Array.from({ length: validarCuantasMesas(cuantas) }, (_, i) => `Mesa ${max + i + 1}`);
}

/** Cantidad de un plato: entero de 1 a 99. */
export function validarCantidad(n: number): number {
  if (!Number.isInteger(n) || n < 1 || n > MAX_CANTIDAD) {
    throw new Error(`La cantidad debe ser un número entero de 1 a ${MAX_CANTIDAD}.`);
  }
  return n;
}

/** Nota del plato ("sin cebolla"): recortada; vacía = null. */
export function limpiarNota(nota: string | null | undefined): string | null {
  const t = nota?.trim().replace(/\s+/g, ' ');
  return t ? t.slice(0, MAX_NOTA) : null;
}

/** Motivo de anulación: obligatorio, de 3 a 120 caracteres. */
export function validarMotivo(motivo: string): string {
  const t = motivo.trim().replace(/\s+/g, ' ');
  if (t.length < MIN_MOTIVO) throw new Error('Escribe por qué se anula el plato (ej: el cliente lo cambió).');
  return t.slice(0, MAX_MOTIVO);
}

/** Porcentaje de propina sugerida: de 0 (apagada) a 100. */
export function validarPorcentajePropina(pct: number): number {
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
    throw new Error('La propina sugerida debe ser un porcentaje de 0 a 100 (0 la apaga).');
  }
  return pct;
}

/** Propina sugerida, redondeada a pesos. */
export function propinaSugerida(subtotal: number, pct: number): number {
  return pct > 0 ? Math.round((subtotal * pct) / 100) : 0;
}

/**
 * Propina que se va a guardar. Entero ≥ 0, no mayor que la cuenta (atrapa un
 * cero de más) y 0 en un fiado (lo fiado no entra al cajón: no hay propina que guardar).
 */
export function validarPropina(propina: number, subtotal: number, esFiado: boolean): number {
  if (!Number.isFinite(propina) || propina < 0 || !Number.isInteger(propina)) {
    throw new Error('La propina debe ser un valor en pesos, sin decimales.');
  }
  if (esFiado && propina > 0) throw new Error('Una cuenta fiada no lleva propina. Usa "Sin propina".');
  if (propina > subtotal) throw new Error('La propina no puede ser mayor que la cuenta. Revisa el valor.');
  return propina;
}

/** Los platos que cuentan (no anulados). */
export const vivos = (items: ItemCuenta[]): ItemCuenta[] => items.filter((it) => it.estado !== 'anulado');

/** Subtotal de los platos dados. */
export const subtotalItems = (items: Pick<ItemCuenta, 'cantidad' | 'precioUnit'>[]): number =>
  items.reduce((a, it) => a + it.cantidad * it.precioUnit, 0);

/** Detalle de la línea de venta: opciones + nota ("… · Nota: sin cebolla"). */
export function detalleConNota(detalle: string | null, nota: string | null): string | null {
  const partes = [detalle?.trim() ?? '', nota ? `Nota: ${nota}` : ''].filter(Boolean);
  return limpiarDetalle(partes.join(' · '));
}

/** Minutos que lleva abierta una cuenta. */
export function minutosAbierta(abiertoAt: Date, ahora: Date = new Date()): number {
  return Math.max(0, Math.floor((ahora.getTime() - abiertoAt.getTime()) / 60000));
}

/** "45 min" o "1 h 05 min". */
export function textoMinutos(min: number): string {
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
}

/** Texto de la propina sugerida para la pre-cuenta. */
export function textoPropinaSugerida(pct: number, valor: number): string {
  return `Propina voluntaria sugerida (${pct.toLocaleString('es-CO')} %): ${formatoCOP(valor)}`;
}
