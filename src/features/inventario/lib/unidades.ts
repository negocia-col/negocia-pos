/**
 * PRP-030 · Fase 6: unidades de los insumos.
 *
 * El stock vive ENTERO en la base, en la unidad base del insumo: kg y l se
 * guardan ×1000 (gramos y mililitros); g, ml y und tal cual. El costo se guarda
 * por unidad base ($4.000/kg → 4 por gramo). La pantalla muestra y recibe en la
 * unidad del insumo, con decimales ("2,5 kg" ↔ 2500 g).
 *
 * Redondeo: lo que se escribe en kg o l se lleva al gramo/ml más cercano
 * (0,3334 l → 333 ml; 1,2345 kg → 1235 g). En g, ml y und no hay decimales.
 */

export const UNIDADES = ['kg', 'g', 'l', 'ml', 'und'] as const;
export type Unidad = (typeof UNIDADES)[number];

/** Nombre corto para la pantalla. */
export const NOMBRE_UNIDAD: Record<Unidad, string> = {
  kg: 'kilos (kg)',
  g: 'gramos (g)',
  l: 'litros (l)',
  ml: 'mililitros (ml)',
  und: 'unidades',
};

export function esUnidad(v: unknown): v is Unidad {
  return typeof v === 'string' && (UNIDADES as readonly string[]).includes(v);
}

/** Cuántas unidades base hay en una unidad del insumo (kg → 1000 g). */
export function factorUnidad(unidad: Unidad): number {
  return unidad === 'kg' || unidad === 'l' ? 1000 : 1;
}

/** Quita el ruido de la coma flotante (2.333 × 1000 = 2332.9999…). */
const limpio = (n: number, decimales: number) => Number(n.toFixed(decimales));

/**
 * Cantidad escrita en la unidad del insumo → entero en unidad base.
 * Lanza error si no es un número ≥ 0 o si trae decimales en g/ml/und.
 */
export function aUnidadBase(cantidad: number, unidad: Unidad): number {
  if (!Number.isFinite(cantidad) || cantidad < 0) {
    throw new Error('La cantidad debe ser un número mayor o igual a cero.');
  }
  const f = factorUnidad(unidad);
  if (f === 1 && !Number.isInteger(limpio(cantidad, 6))) {
    throw new Error(`En ${NOMBRE_UNIDAD[unidad]} va sin decimales.`);
  }
  return Math.round(limpio(cantidad * f, 6));
}

/** Entero en unidad base → número en la unidad del insumo (2500 g → 2,5 kg). */
export function desdeUnidadBase(base: number, unidad: Unidad): number {
  return limpio(base / factorUnidad(unidad), 6);
}

/** Costo por unidad del insumo ($/kg) → costo por unidad base ($/g). */
export function costoPorBase(costoUnidad: number, unidad: Unidad): number {
  return costoUnidad / factorUnidad(unidad);
}

/** Costo por unidad base ($/g) → costo por unidad del insumo ($/kg). */
export function costoPorUnidad(costoBase: number, unidad: Unidad): number {
  return limpio(costoBase * factorUnidad(unidad), 4);
}

/** "2,5 kg", "333 ml", "12 und". Hasta 3 decimales, coma decimal. */
export function formatoCantidad(base: number, unidad: Unidad): string {
  const n = desdeUnidadBase(base, unidad);
  return `${n.toLocaleString('es-CO', { maximumFractionDigits: 3 })} ${unidad}`;
}

/** Cantidad para un campo de texto (sin separador de miles): "2,5". */
export function cantidadParaCampo(base: number, unidad: Unidad): string {
  return String(desdeUnidadBase(base, unidad)).replace('.', ',');
}

/**
 * Lee una cantidad escrita a mano: "2,5" o "2.5" → 2.5. Vacío → 0.
 * null si no es un número (para avisar en vez de guardar basura).
 */
export function leerCantidad(texto: string): number | null {
  const t = texto.trim().replace(',', '.');
  if (t === '') return 0;
  if (!/^\d*\.?\d+$|^\d+\.$/.test(t)) return null;
  return Number(t);
}

/**
 * Lee plata escrita a mano en pesos: "12.000" o "12000" → 12000; "4.500,5" →
 * 4500.5. El punto es de miles (así se escribe en Colombia). null si no es número.
 */
export function leerPlata(texto: string): number | null {
  const t = texto.trim().replace(/[$\s]/g, '').replace(/\./g, '').replace(',', '.');
  if (t === '') return 0;
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}
