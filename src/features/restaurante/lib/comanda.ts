// PRP-030 · Fase 4: armado de la comanda de cocina (puro, sin base de datos).
// El texto que sale de aquí se guarda TAL CUAL en `comandas.texto`: la pantalla
// lo muestra y el trabajador en Rust (src-tauri/src/impresion/escpos.rs) lo
// convierte a bytes ESC/POS. Marcas por renglón (las mismas en los dos lados):
//   "## "  → letra grande (doble alto y ancho)
//   "!! "  → resaltado (negrita, invertido)
//   "--"   → raya de lado a lado
//   otro   → letra normal (los espacios del comienzo se respetan al cortar)
// El corte de renglones por palabras lo hace Rust: depende del ancho del papel.

export type TipoComanda = 'nueva' | 'adicion' | 'anulado';
export type EstiloRenglon = 'grande' | 'resaltado' | 'raya' | 'normal';

export const MARCA_GRANDE = '## ';
export const MARCA_RESALTADO = '!! ';
export const RAYA = '--';

/** Colombia no tiene horario de verano: siempre UTC−5. */
const OFFSET_COLOMBIA_MS = 5 * 60 * 60 * 1000;
const DIA_MS = 24 * 60 * 60 * 1000;

export interface PlatoComanda {
  cantidad: number;
  nombre: string;
  /** Opciones y texto del día, como se guardan en la línea ("Sopa: ajiaco · Res (+$ 2.000)"). */
  detalle: string | null;
  /** "sin cebolla". */
  nota: string | null;
}

export interface DatosComanda {
  tipo: TipoComanda;
  mesa: string;
  mesero: string | null;
  fecha: Date;
  platos: PlatoComanda[];
  /** PRP-033: "Tomó" en un domicilio (por defecto "Mesero"). */
  etiquetaMesero?: string;
  /** Solo 'anulado': por qué y quién lo autorizó. */
  motivo?: string | null;
  autorizo?: string | null;
}

const dos = (n: number) => String(n).padStart(2, '0');

/** "12:41 · 23/11" en hora de Colombia (sin depender de la zona del PC). */
export function horaColombia(fecha: Date): string {
  const co = new Date(fecha.getTime() - OFFSET_COLOMBIA_MS);
  return `${dos(co.getUTCHours())}:${dos(co.getUTCMinutes())} · ${dos(co.getUTCDate())}/${dos(co.getUTCMonth() + 1)}`;
}

/** Medianoche de hoy en Colombia (para "Comandas de hoy"). */
export function inicioDiaColombia(ahora: Date): Date {
  const co = ahora.getTime() - OFFSET_COLOMBIA_MS;
  return new Date(co - (co % DIA_MS) + OFFSET_COLOMBIA_MS);
}

/** 'nueva' si la cocina aún no recibió nada de esta cuenta; si ya recibió, 'adicion'. */
export const tipoDeEnvio = (cocinaYaRecibio: boolean): 'nueva' | 'adicion' => (cocinaYaRecibio ? 'adicion' : 'nueva');

/** "MESA 4", "ADICIÓN MESA 4" o "ANULADO MESA 4". */
export function encabezadoComanda(tipo: TipoComanda, mesa: string): string {
  const m = unRenglon(mesa).toLocaleUpperCase('es-CO');
  if (tipo === 'adicion') return `ADICIÓN ${m}`;
  if (tipo === 'anulado') return `ANULADO ${m}`;
  return m;
}

/** Sin saltos de línea ni espacios repetidos, y en forma NFC (tildes de un solo carácter). */
function unRenglon(t: string): string {
  return t.normalize('NFC').replace(/\s+/g, ' ').trim();
}

/** Cada opción en su renglón y sin el precio extra (a la cocina no le importa). */
export function partesDetalle(detalle: string | null): string[] {
  if (!detalle) return [];
  return unRenglon(detalle)
    .split(' · ')
    .map((p) => p.replace(/\s*\(\+\$[^)]*\)\s*$/, '').trim())
    .filter(Boolean);
}

function renglonesPlato(p: PlatoComanda): string[] {
  const nota = p.nota ? unRenglon(p.nota) : '';
  return [
    `${MARCA_GRANDE}${p.cantidad} x ${unRenglon(p.nombre)}`,
    ...partesDetalle(p.detalle).map((d) => `  ${d}`),
    ...(nota ? [`${MARCA_RESALTADO}NOTA: ${nota}`] : []),
  ];
}

/** El papel completo de la comanda, listo para guardar en `comandas.texto`. */
export function armarComanda(d: DatosComanda): string {
  if (d.platos.length === 0) throw new Error('Una comanda necesita al menos un plato.');
  const renglones = [
    `${MARCA_GRANDE}${encabezadoComanda(d.tipo, d.mesa)}`,
    `${d.etiquetaMesero ?? 'Mesero'}: ${d.mesero ? unRenglon(d.mesero) : '—'}`,
    `Hora: ${horaColombia(d.fecha)}`,
    RAYA,
    ...d.platos.flatMap((p) => [...renglonesPlato(p), RAYA]),
  ];
  if (d.tipo === 'anulado') {
    renglones.push(`${MARCA_RESALTADO}MOTIVO: ${unRenglon(d.motivo ?? '—')}`);
    if (d.autorizo) renglones.push(`Autorizó: ${unRenglon(d.autorizo)}`);
  }
  return renglones.join('\n');
}

/** Para pintar la comanda en pantalla: cada renglón con su estilo y sin la marca. */
export function lineasComanda(texto: string): { estilo: EstiloRenglon; texto: string }[] {
  return texto.split('\n').map((r) => {
    if (r.startsWith(MARCA_GRANDE)) return { estilo: 'grande', texto: r.slice(MARCA_GRANDE.length) };
    if (r.startsWith(MARCA_RESALTADO)) return { estilo: 'resaltado', texto: r.slice(MARCA_RESALTADO.length) };
    if (r === RAYA) return { estilo: 'raya', texto: '' };
    return { estilo: 'normal', texto: r };
  });
}
