import type { Negocio } from '../services/business-repo';

/**
 * PRP-029 · Fase 6 — RECIBO ÚNICO. Lógica pura (sin base de datos) del formato
 * del recibo, para que la caja imprima IGUAL que la web.
 *
 * Dos fuentes:
 * - web   → `companies.receipt_config` bajado en la sincronización: 5 renglones
 *           arriba + 5 abajo, cada uno con su "letra grande", y el logo.
 * - local → la pestaña Negocio de la caja (5 arriba + 3 abajo + logo). Se usa
 *           si la caja no está vinculada o todavía no ha bajado nada.
 * Las dos se llevan al mismo `FormatoRecibo` y se imprimen con el mismo dibujo.
 */

/** Formato de la web tal cual viaja (mismo que `ReciboWeb` en negocia-web). */
export interface ReciboWeb {
  header: string[];
  footer: string[];
  headerBig: boolean[];
  footerBig: boolean[];
  logo: string | null;
}

/**
 * Tamaño de cada renglón, en los mismos px del recibo de la web:
 * grande 22 px negrita · titulo 16 px negrita · normal 11 px · chico 10 px.
 */
export type EstiloRenglon = 'grande' | 'titulo' | 'normal' | 'chico';

export interface Renglon {
  texto: string;
  estilo: EstiloRenglon;
}

export interface FormatoRecibo {
  logo: string | null;
  encabezado: Renglon[];
  pie: Renglon[];
  origen: 'web' | 'local';
}

const RENGLONES_WEB = 5;
/** Tope de la web por renglón y para el logo (validación de Ajustes → Recibo). */
const MAX_RENGLON = 60;
const MAX_LOGO = 200_000;
const GRACIAS = '¡Gracias por su compra!';
/** Nombre que la caja guarda cuando el dueño no escribió ninguno. */
const NOMBRE_POR_DEFECTO = 'Mi Negocio';

/** Lleva lo que venga de la web (o de la base local) a 5+5 fijos. null si no es un objeto. */
export function normalizarReciboWeb(raw: unknown): ReciboWeb | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rc = raw as Record<string, unknown>;
  const textos = (v: unknown) =>
    Array.from({ length: RENGLONES_WEB }, (_, i) => {
      const a = Array.isArray(v) ? v : [];
      return typeof a[i] === 'string' ? (a[i] as string) : '';
    });
  const flags = (v: unknown) =>
    Array.from({ length: RENGLONES_WEB }, (_, i) => Array.isArray(v) && v[i] === true);
  return {
    header: textos(rc.header),
    footer: textos(rc.footer),
    headerBig: flags(rc.headerBig),
    footerBig: flags(rc.footerBig),
    logo: typeof rc.logo === 'string' && rc.logo ? rc.logo : null,
  };
}

/** Sin un renglón escrito ni logo. */
export function reciboWebVacio(r: ReciboWeb): boolean {
  return !r.logo && ![...r.header, ...r.footer].some((l) => l.trim());
}

function renglonesWeb(textos: string[], grandes: boolean[], normal: EstiloRenglon): Renglon[] {
  return textos
    .map((texto, i) => ({ texto: texto.trim(), estilo: grandes[i] ? ('grande' as const) : normal }))
    .filter((r) => r.texto);
}

/**
 * Formato de la web → lo que imprime la caja. Mismas reglas que
 * PrintReceiptModal de la web: sin encabezado sale el nombre de la empresa;
 * sin pie, "¡Gracias por su compra!".
 */
export function formatoDesdeWeb(r: ReciboWeb, empresa: string | null): FormatoRecibo {
  const encabezado = renglonesWeb(r.header, r.headerBig, 'normal');
  const pie = renglonesWeb(r.footer, r.footerBig, 'chico');
  return {
    logo: r.logo,
    encabezado: encabezado.length ? encabezado : [{ texto: empresa?.trim() || NOMBRE_POR_DEFECTO, estilo: 'titulo' }],
    pie: pie.length ? pie : [{ texto: GRACIAS, estilo: 'chico' }],
    origen: 'web',
  };
}

/** Formato local (pestaña Negocio) → lo que imprime la caja, como siempre. */
export function formatoDesdeLocal(n: Negocio): FormatoRecibo {
  const arriba = n.recibo.arriba.map((l) => l.trim()).filter(Boolean);
  const abajo = n.recibo.abajo.map((l) => l.trim()).filter(Boolean);
  const encabezado = arriba.length ? arriba : [n.nombre.trim() || 'NegocIA POS'];
  return {
    logo: n.logo,
    encabezado: encabezado.map((texto, i) => ({ texto, estilo: i === 0 ? 'titulo' : 'normal' })),
    pie: (abajo.length ? abajo : [GRACIAS]).map((texto) => ({ texto, estilo: 'chico' })),
    origen: 'local',
  };
}

const recortar = (l: string) => l.trim().slice(0, MAX_RENGLON);
const completar = (a: string[]) => [...a, ...Array(RENGLONES_WEB).fill('')].slice(0, RENGLONES_WEB);

/**
 * SIEMBRA: el formato local convertido al de la web. Si el dueño escribió
 * renglones de encabezado, van esos (es lo que la caja imprime hoy); si no, los
 * datos del negocio (nombre, NIT, dirección, teléfono) con el nombre en letra
 * grande. null si la caja no tiene nada que aportar.
 */
export function localAWeb(n: Negocio): ReciboWeb | null {
  const nombre = n.nombre.trim() === NOMBRE_POR_DEFECTO ? '' : n.nombre.trim();
  const arriba = n.recibo.arriba.map(recortar).filter(Boolean);
  const abajo = n.recibo.abajo.map(recortar).filter(Boolean);
  const datos = [
    nombre,
    n.nit?.trim() ? `NIT ${n.nit.trim()}` : '',
    n.direccion?.trim() ?? '',
    n.telefono?.trim() ? `Tel. ${n.telefono.trim()}` : '',
  ]
    .map(recortar)
    .filter(Boolean);
  const header = arriba.length ? arriba : datos;
  const logo = n.logo && n.logo.length <= MAX_LOGO ? n.logo : null;
  if (!header.length && !abajo.length && !logo) return null;
  return {
    header: completar(header),
    footer: completar(abajo),
    // Letra grande solo para el nombre: el primer renglón del dueño si lo escribió
    // arriba del todo, o el nombre del negocio si el encabezado sale de los datos.
    // Un aviso que quedó de primero porque había renglones vacíos no va grande.
    headerBig: Array.from({ length: RENGLONES_WEB }, (_, i) =>
      i === 0 && (arriba.length ? recortar(n.recibo.arriba[0] ?? '') !== '' : nombre !== '')),
    footerBig: Array(RENGLONES_WEB).fill(false),
    logo,
  };
}
