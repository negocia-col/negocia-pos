/**
 * Dice un texto en voz alta con la voz del sistema. Nunca lanza: si el equipo
 * no tiene voz en español, queda el aviso en pantalla.
 *
 * La voz la escoge el dueño en Negocio → "Voz de los avisos" (se guarda en este
 * computador). Sin elección, se usa la mejor voz natural en español: el Mac
 * trae voces de juguete (Eddy, Flo, Grandma…) que no sirven para un local.
 */

const CLAVE = 'negocia.voz-avisos';

/** Voces "de efecto" de Apple: suenan a robot o a caricatura. */
const VOCES_JUGUETE = /^(eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley|albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox)\b/i;

/** Orden de acento: Colombia primero, luego Latinoamérica, al final España. */
const ORDEN_ACENTO = ['es-CO', 'es-419', 'es-MX', 'es-US', 'es-AR', 'es-CL', 'es-PE', 'es-VE', 'es-ES'];

export interface VozDisponible {
  nombre: string;
  idioma: string;
}

function normalizarIdioma(lang: string): string {
  return lang.replace('_', '-');
}

/** Las voces en español que sirven (sin las de juguete), de la mejor a la peor. */
export function ordenarVoces<T extends { name: string; lang: string; localService?: boolean }>(voces: T[]): T[] {
  const rango = (v: T) => {
    const i = ORDEN_ACENTO.indexOf(normalizarIdioma(v.lang));
    return i === -1 ? ORDEN_ACENTO.length : i;
  };
  return voces
    .filter((v) => normalizarIdioma(v.lang).toLowerCase().startsWith('es') && !VOCES_JUGUETE.test(v.name))
    .sort((a, b) => rango(a) - rango(b) || a.name.localeCompare(b.name));
}

export function vozGuardada(): string | null {
  try {
    return localStorage.getItem(CLAVE);
  } catch {
    return null;
  }
}

export function guardarVoz(nombre: string | null): void {
  try {
    if (nombre) localStorage.setItem(CLAVE, nombre);
    else localStorage.removeItem(CLAVE);
  } catch {
    // Sin almacenamiento: se usa la voz automática.
  }
}

/** La voz a usar: la escogida si sigue instalada; si no, la mejor disponible. */
export function elegirVoz<T extends { name: string; lang: string }>(voces: T[], preferida: string | null): T | undefined {
  if (preferida) {
    const escogida = voces.find((v) => v.name === preferida);
    if (escogida) return escogida;
  }
  return ordenarVoces(voces)[0];
}

export function listarVoces(): SpeechSynthesisVoice[] {
  try {
    return typeof window !== 'undefined' && window.speechSynthesis ? ordenarVoces(window.speechSynthesis.getVoices()) : [];
  } catch {
    return [];
  }
}

export function hablar(texto: string, nombreVoz: string | null = vozGuardada()): void {
  try {
    const voz = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
    if (!voz || typeof SpeechSynthesisUtterance === 'undefined') return;
    const frase = new SpeechSynthesisUtterance(texto);
    const elegida = elegirVoz(voz.getVoices(), nombreVoz);
    frase.lang = elegida?.lang ?? 'es-CO';
    if (elegida) frase.voice = elegida;
    frase.rate = 1;
    voz.cancel();
    voz.speak(frase);
  } catch {
    // Sin voz: queda el aviso en pantalla.
  }
}
