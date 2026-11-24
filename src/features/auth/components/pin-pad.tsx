import { useEffect } from 'react';

interface PinPadProps {
  pin: string;
  onChange: (pin: string) => void;
  maxLength?: number;
  error?: boolean;
}

const TECLAS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

/** Teclado numérico con display de puntos. Soporta teclado físico también. */
export function PinPad({ pin, onChange, maxLength = 6, error = false }: PinPadProps) {
  function agregar(d: string) {
    if (pin.length < maxLength) onChange(pin + d);
  }
  function borrar() {
    onChange(pin.slice(0, -1));
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      // Si se escribe en un campo de texto de la misma pantalla (p. ej. el motivo), no es el PIN.
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key >= '0' && e.key <= '9') agregar(e.key);
      else if (e.key === 'Backspace') borrar();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div className="flex flex-col items-center gap-6">
      <div className="flex gap-3">
        {Array.from({ length: maxLength }).map((_, i) => (
          <span
            key={i}
            className={`h-4 w-4 rounded-full border-2 transition-colors ${
              i < pin.length
                ? error
                  ? 'border-red-500 bg-red-500'
                  : 'border-green-500 bg-green-500'
                : 'border-gray-600 bg-transparent'
            }`}
          />
        ))}
      </div>

      <div className="grid grid-cols-3 gap-3">
        {TECLAS.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => agregar(t)}
            className="h-16 w-16 rounded-full border border-gray-700 bg-gray-800 text-2xl font-semibold text-white transition-colors hover:bg-gray-700 active:bg-green-600 active:text-ink"
          >
            {t}
          </button>
        ))}
        <span />
        <button
          type="button"
          onClick={() => agregar('0')}
          className="h-16 w-16 rounded-full border border-gray-700 bg-gray-800 text-2xl font-semibold text-white transition-colors hover:bg-gray-700 active:bg-green-600 active:text-ink"
        >
          0
        </button>
        <button
          type="button"
          onClick={borrar}
          className="h-16 w-16 rounded-full border border-gray-700 bg-gray-800 text-xl text-gray-400 transition-colors hover:bg-gray-700"
          aria-label="Borrar"
        >
          ⌫
        </button>
      </div>
    </div>
  );
}
