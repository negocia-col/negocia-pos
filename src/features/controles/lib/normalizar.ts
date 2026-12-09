/**
 * Texto de búsqueda de equipos: minúsculas, sin tildes, sin signos, espacios simples.
 * "Televisor L.C.D  Samsung" y "tv lcd samsung" quedan comparables.
 */
const SINONIMOS: Record<string, string> = {
  televisor: 'tv',
  televisores: 'tv',
  television: 'tv',
  televisión: 'tv',
  controles: 'control',
}

export function normalizar(texto: string): string {
  const base = texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/(?<=[a-z])\.(?=[a-z])/g, '') // l.c.d → lcd
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
  if (!base) return ''
  return base
    .split(' ')
    .map(p => SINONIMOS[p] ?? p)
    .join(' ')
}

/** Palabras de una búsqueda, ya normalizadas (para filtrar con AND). */
export function tokens(texto: string): string[] {
  return normalizar(texto).split(' ').filter(Boolean)
}

export type EquipoParseado = { nombre: string; nombre_norm: string; marca: string }

/**
 * Convierte lo que se dicta o escribe ("Samsung LCD 32, LG LED\nChallenger DVD") en equipos.
 * Separa por coma, punto y coma o salto de línea; quita repetidos; la marca es la primera palabra.
 */
export function parsearEquipos(texto: string): EquipoParseado[] {
  const vistos = new Set<string>()
  const salida: EquipoParseado[] = []
  for (const crudo of texto.split(/[,;\n]+/)) {
    const nombre = crudo.replace(/\s+/g, ' ').trim()
    if (!nombre || nombre.length > 120) continue
    const nombre_norm = normalizar(nombre)
    if (!nombre_norm || vistos.has(nombre_norm)) continue
    vistos.add(nombre_norm)
    salida.push({ nombre, nombre_norm, marca: nombre.split(' ')[0] })
  }
  return salida
}
