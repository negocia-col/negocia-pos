// PRP-030 · Fase 2: lógica pura de los platos con opciones (sin base de datos).
// La usan el selector de la caja, el formulario del plato y las pruebas.
import { formatoCOP } from '@/shared/lib/format';

export interface Opcion {
  id: string;
  nombre: string;
  precioExtra: number;
  /** false = hoy no hay ("hoy no hay cerdo"). */
  disponibleHoy: boolean;
}

export interface GrupoOpciones {
  id: string;
  nombre: string;
  obligatorio: boolean;
  /** Cuántas se pueden escoger (≥ 1). */
  maxEscoger: number;
  opciones: Opcion[];
}

/** Lo escogido en el selector: id del grupo → ids de las opciones. */
export type Seleccion = Record<string, string[]>;

/** Línea lista para el carrito: precio unitario con extras y el texto del detalle. */
export interface LineaConOpciones {
  precioUnit: number;
  detalle: string | null;
}

export const MAX_NOMBRE = 60;
export const MAX_TEXTO_DIA = 120;
/** Tope del detalle guardado en la venta. */
export const MAX_DETALLE = 300;

/** Solo las opciones que hay hoy. */
export const opcionesDeHoy = (g: GrupoOpciones): Opcion[] => g.opciones.filter((o) => o.disponibleHoy);

/** Etiqueta de una opción en el detalle: "Res (+$ 2.000)" o "Fríjol". */
export function etiquetaOpcion(o: Pick<Opcion, 'nombre' | 'precioExtra'>): string {
  return o.precioExtra > 0 ? `${o.nombre} (+${formatoCOP(o.precioExtra)})` : o.nombre;
}

/**
 * Primer problema de lo escogido, en palabras para el cajero; null si está bien.
 * Revisa: opciones que no son del grupo o que hoy no hay, el tope de cada grupo
 * y los grupos obligatorios.
 */
export function errorDeSeleccion(grupos: GrupoOpciones[], sel: Seleccion): string | null {
  for (const g of grupos) {
    const escogidas = sel[g.id] ?? [];
    for (const id of escogidas) {
      const o = g.opciones.find((x) => x.id === id);
      if (!o) return `Esa opción no es de "${g.nombre}".`;
      if (!o.disponibleHoy) return `Hoy no hay "${o.nombre}".`;
    }
    if (new Set(escogidas).size !== escogidas.length) return `En "${g.nombre}" se repitió una opción.`;
    if (escogidas.length > g.maxEscoger) {
      return `En "${g.nombre}" se escogen máximo ${g.maxEscoger}.`;
    }
    if (g.obligatorio && escogidas.length === 0) {
      return opcionesDeHoy(g).length === 0 ? `Hoy no hay opciones de "${g.nombre}".` : `Falta escoger "${g.nombre}".`;
    }
  }
  const otro = Object.keys(sel).find((id) => (sel[id]?.length ?? 0) > 0 && !grupos.some((g) => g.id === id));
  return otro ? 'Se escogió una opción de otro plato.' : null;
}

/** Une el texto del día y las opciones en un solo texto legible; null si no hay nada. */
export function armarDetalle(textoDelDia: string | null | undefined, escogidas: Opcion[]): string | null {
  const partes = [textoDelDia?.trim() ?? '', ...escogidas.map(etiquetaOpcion)].filter(Boolean);
  return partes.length > 0 ? partes.join(' · ').slice(0, MAX_DETALLE) : null;
}

/**
 * Precio unitario (base + extras) y detalle de un plato con lo escogido.
 * Lanza error si la selección no es válida: es la última puerta antes del carrito.
 */
export function armarLinea(
  plato: { precio: number; textoDelDia?: string | null },
  grupos: GrupoOpciones[],
  sel: Seleccion
): LineaConOpciones {
  const error = errorDeSeleccion(grupos, sel);
  if (error) throw new Error(error);
  // En el orden del plato (grupo y opción), no en el orden en que se tocaron.
  const escogidas = grupos.flatMap((g) => g.opciones.filter((o) => (sel[g.id] ?? []).includes(o.id)));
  const extra = escogidas.reduce((acc, o) => acc + o.precioExtra, 0);
  return { precioUnit: plato.precio + extra, detalle: armarDetalle(plato.textoDelDia, escogidas) };
}

/**
 * Tocar una opción en el selector. Con tope 1 reemplaza la escogida (como un
 * radio); con tope mayor la prende/apaga y no deja pasar del tope.
 */
export function tocarOpcion(sel: Seleccion, g: GrupoOpciones, opcionId: string): Seleccion {
  const actual = sel[g.id] ?? [];
  if (actual.includes(opcionId)) return { ...sel, [g.id]: actual.filter((id) => id !== opcionId) };
  if (g.maxEscoger === 1) return { ...sel, [g.id]: [opcionId] };
  if (actual.length >= g.maxEscoger) return sel;
  return { ...sel, [g.id]: [...actual, opcionId] };
}

/** Clave de una línea del carrito: mismo plato con opciones distintas = líneas distintas. */
export function claveLinea(productId: string, detalle: string | null | undefined): string {
  return detalle ? `${productId}|${detalle}` : productId;
}

/** Detalle que se guarda en la venta: recortado y sin vacíos. */
export function limpiarDetalle(detalle: string | null | undefined): string | null {
  const t = detalle?.trim();
  return t ? t.slice(0, MAX_DETALLE) : null;
}

/** Texto del día que se guarda: recortado, vacío = null. */
export function limpiarTextoDelDia(texto: string | null | undefined): string | null {
  const t = texto?.trim().replace(/\s+/g, ' ');
  return t ? t.slice(0, MAX_TEXTO_DIA) : null;
}

/**
 * Valida y normaliza los grupos que arma el dueño en el formulario del plato.
 * Lanza error con el primer problema. Los precios extra se redondean a pesos.
 */
export function validarGrupos(grupos: GrupoOpciones[]): GrupoOpciones[] {
  return grupos.map((g) => {
    const nombre = g.nombre.trim().slice(0, MAX_NOMBRE);
    if (!nombre) throw new Error('Cada grupo de opciones necesita un nombre (ej: Proteína).');
    if (g.opciones.length === 0) throw new Error(`El grupo "${nombre}" no tiene opciones.`);
    if (!Number.isInteger(g.maxEscoger) || g.maxEscoger < 1) {
      throw new Error(`En "${nombre}", cuántas se escogen debe ser un número entero desde 1.`);
    }
    if (g.maxEscoger > g.opciones.length) {
      throw new Error(`En "${nombre}" no se pueden escoger ${g.maxEscoger}: solo hay ${g.opciones.length} opciones.`);
    }
    const opciones = g.opciones.map((o) => {
      const n = o.nombre.trim().slice(0, MAX_NOMBRE);
      if (!n) throw new Error(`Hay una opción sin nombre en "${nombre}".`);
      if (!Number.isFinite(o.precioExtra) || o.precioExtra < 0) {
        throw new Error(`El precio extra de "${n}" no puede ser negativo.`);
      }
      return { ...o, nombre: n, precioExtra: Math.round(o.precioExtra) };
    });
    return { ...g, nombre, opciones };
  });
}
