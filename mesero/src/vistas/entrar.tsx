// Entrar con el PIN de vendedor: teclado numérico grande para el pulgar.
import { useEffect, useState } from 'preact/hooks';
import { api, textoError } from '../api';
import { MAX_PIN, pinCompleto, teclearPin } from '../lib/cuenta';

const TECLAS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'limpiar', '0', 'borrar'];

function Teclado({ pin, ocupado, onTecla }: { pin: string; ocupado: boolean; onTecla: (t: string) => void }) {
  return (
    <div class="teclado">
      {TECLAS.map((t) => (
        <button
          key={t}
          class={t.length > 1 ? 'tecla secundaria' : 'tecla'}
          disabled={ocupado || (t.length === 1 && pin.length >= MAX_PIN)}
          onClick={() => onTecla(t)}
        >
          {t === 'borrar' ? '⌫' : t === 'limpiar' ? 'C' : t}
        </button>
      ))}
    </div>
  );
}

export function Entrar({ onListo }: { onListo: (nombre: string) => void }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [entrando, setEntrando] = useState(false);

  async function entrar() {
    if (!pinCompleto(pin) || entrando) return;
    setEntrando(true);
    setError(null);
    try {
      onListo((await api.entrar(pin)).nombre);
    } catch (e) {
      setError(textoError(e));
      setPin('');
    }
    setEntrando(false);
  }

  // Con teclado físico o el numérico del celular también funciona.
  useEffect(() => {
    const tecla = (ev: KeyboardEvent) => {
      if (ev.key === 'Enter') entrar();
      else setPin((p) => teclearPin(p, ev.key === 'Backspace' ? 'borrar' : ev.key));
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  });

  return (
    <main class="entrar">
      <h1>NegocIA · Meseros</h1>
      <p class="tenue">Escribe tu PIN de vendedor</p>
      <div class="puntos" aria-label={`${pin.length} dígitos`}>
        {Array.from({ length: Math.max(4, pin.length) }, (_, i) => (
          <span class={i < pin.length ? 'lleno' : ''} />
        ))}
      </div>
      {error && <p class="aviso error">{error}</p>}
      <Teclado pin={pin} ocupado={entrando} onTecla={(t) => setPin((p) => teclearPin(p, t))} />
      <button class="boton grande principal" disabled={!pinCompleto(pin) || entrando} onClick={entrar}>
        {entrando ? 'Entrando…' : 'Entrar'}
      </button>
    </main>
  );
}
