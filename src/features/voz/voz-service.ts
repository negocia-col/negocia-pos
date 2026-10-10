import { fetch } from '@tauri-apps/plugin-http';
import { WEB_BASE_URL, obtenerCredencial } from '@/features/sync/services/link-repo';

const RATE = 16000;

/** ¿Se puede dictar ahora? Hace falta internet y que la caja esté vinculada. */
export async function vozDisponible(): Promise<boolean> {
  if (!navigator.onLine) return false;
  return (await obtenerCredencial()) !== null;
}

/** Envía el audio a NegocIA y devuelve lo que se dijo. Lanza Error legible. */
export async function transcribir(wavBase64: string): Promise<string> {
  const cred = await obtenerCredencial();
  if (!cred) throw new Error('Conecta esta caja a NegocIA para usar la voz.');
  let resp: Response;
  try {
    resp = await fetch(`${WEB_BASE_URL}/api/sync/transcribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cred.serviceToken}` },
      body: JSON.stringify({ audio: wavBase64 }),
    });
  } catch {
    throw new Error('Sin internet. Escribe la venta en la casilla.');
  }
  const data = (await resp.json().catch(() => ({}))) as { text?: string; error?: string };
  if (!resp.ok) throw new Error(data.error ?? 'No se pudo entender el audio.');
  return (data.text ?? '').trim();
}

export interface Grabacion {
  /** Termina y devuelve el audio en WAV (16 kHz, mono) codificado en base64. */
  detener(): Promise<string>;
  cancelar(): void;
}

/** Empieza a grabar del micrófono. Genera WAV directo para no depender de códecs. */
export async function grabar(): Promise<Grabacion> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    throw new Error('No se pudo usar el micrófono. Revisa el permiso del equipo.');
  }
  const ctx = new AudioContext();
  const fuente = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  const trozos: Float32Array[] = [];
  proc.onaudioprocess = (e) => trozos.push(new Float32Array(e.inputBuffer.getChannelData(0)));
  fuente.connect(proc);
  proc.connect(ctx.destination);

  const cerrar = () => {
    proc.disconnect();
    fuente.disconnect();
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close();
  };

  return {
    cancelar: cerrar,
    async detener() {
      const origen = ctx.sampleRate;
      cerrar();
      return aWavBase64(trozos, origen);
    },
  };
}

function aWavBase64(trozos: Float32Array[], origen: number): string {
  const total = trozos.reduce((n, t) => n + t.length, 0);
  const plano = new Float32Array(total);
  let o = 0;
  for (const t of trozos) { plano.set(t, o); o += t.length; }

  // Baja a 16 kHz promediando (suficiente para voz).
  const paso = origen / RATE;
  const n = Math.floor(total / paso);
  const pcm = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const ini = Math.floor(i * paso);
    const fin = Math.min(total, Math.floor((i + 1) * paso));
    let suma = 0;
    for (let j = ini; j < fin; j++) suma += plano[j];
    const v = Math.max(-1, Math.min(1, suma / Math.max(1, fin - ini)));
    pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }

  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const dv = new DataView(buf);
  const txt = (off: number, s: string) => [...s].forEach((c, i) => dv.setUint8(off + i, c.charCodeAt(0)));
  txt(0, 'RIFF'); dv.setUint32(4, 36 + pcm.length * 2, true); txt(8, 'WAVE');
  txt(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, RATE, true); dv.setUint32(28, RATE * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  txt(36, 'data'); dv.setUint32(40, pcm.length * 2, true);
  new Int16Array(buf, 44).set(pcm);

  let bin = '';
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
