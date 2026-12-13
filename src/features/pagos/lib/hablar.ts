/**
 * Dice un texto en voz alta con la voz del sistema (español; si hay una voz de
 * Colombia, esa). Si el equipo no tiene voz, no pasa nada: el aviso en
 * pantalla sigue. Nunca lanza.
 */
export function hablar(texto: string): void {
  try {
    const voz = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
    if (!voz || typeof SpeechSynthesisUtterance === 'undefined') return;
    const frase = new SpeechSynthesisUtterance(texto);
    const voces = voz.getVoices();
    const elegida = voces.find((v) => v.lang === 'es-CO') ?? voces.find((v) => v.lang.startsWith('es'));
    frase.lang = elegida?.lang ?? 'es-CO';
    if (elegida) frase.voice = elegida;
    frase.rate = 1;
    voz.speak(frase);
  } catch {
    // Sin voz: queda el aviso en pantalla.
  }
}
