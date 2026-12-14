/**
 * PRP-032 (0029): el tono corto de "esta venta lleva 5 min sin pago". Sin voz y
 * sin archivos: un pitido de ~300 ms con Web Audio. Si el equipo no tiene
 * audio, no pasa nada (la tarjeta igual se pone amarilla).
 */
type ConstructorAudio = new () => AudioContext;

export function sonarTono(): void {
  if (typeof window === 'undefined') return;
  const w = window as unknown as { AudioContext?: ConstructorAudio; webkitAudioContext?: ConstructorAudio };
  const Contexto = w.AudioContext ?? w.webkitAudioContext;
  if (!Contexto) return;
  try {
    const ctx = new Contexto();
    const osc = ctx.createOscillator();
    const volumen = ctx.createGain();
    const t = ctx.currentTime;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, t);
    // Sube y baja suave (sin "clic" al empezar y al terminar).
    volumen.gain.setValueAtTime(0.0001, t);
    volumen.gain.exponentialRampToValueAtTime(0.3, t + 0.02);
    volumen.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    osc.connect(volumen).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.3);
    osc.onended = () => void ctx.close().catch(() => undefined);
  } catch {
    // Sin audio disponible: el aviso visual basta.
  }
}
