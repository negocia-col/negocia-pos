// PRP-030 · Fase 5 (página del mesero): lógica pura de la carta, la cuenta y el PIN.
import type { GrupoOpciones } from '@/features/restaurante/lib/opciones';

export interface PlatoCarta {
  id: string;
  nombre: string;
  precio: number;
  categoria: string | null;
  textoDelDia: string | null;
  agotado: boolean;
  /** Solo con las opciones que hay hoy. */
  grupos: GrupoOpciones[];
}

export interface Seccion {
  categoria: string;
  platos: PlatoCarta[];
}

export const SIN_CATEGORIA = 'Otros';

/** "Fríjol" → "frijol": para buscar sin pelear con tildes ni mayúsculas. */
export const sinTildes = (t: string): string =>
  t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Platos cuyo nombre o texto del día contiene todas las palabras buscadas. */
export function filtrarCarta(platos: PlatoCarta[], busqueda: string): PlatoCarta[] {
  const palabras = sinTildes(busqueda).split(/\s+/).filter(Boolean);
  if (palabras.length === 0) return platos;
  return platos.filter((p) => {
    const texto = sinTildes(`${p.nombre} ${p.textoDelDia ?? ''}`);
    return palabras.every((w) => texto.includes(w));
  });
}

/** Agrupa por categoría en el orden en que llegan (la caja ya los ordena). */
export function porCategoria(platos: PlatoCarta[]): Seccion[] {
  const secciones: Seccion[] = [];
  for (const p of platos) {
    const categoria = p.categoria ?? SIN_CATEGORIA;
    const s = secciones.find((x) => x.categoria === categoria);
    if (s) s.platos.push(p);
    else secciones.push({ categoria, platos: [p] });
  }
  return secciones;
}
