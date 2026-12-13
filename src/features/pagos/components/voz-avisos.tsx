import { useEffect, useState } from 'react';
import { Volume2 } from 'lucide-react';
import { guardarVoz, hablar, listarVoces, vozGuardada } from '../lib/hablar';

/**
 * Negocio → "Voz de los avisos": qué voz dice "Llegó la transferencia…".
 * Se guarda en este computador (cada caja tiene sus propias voces instaladas).
 */
export function VozAvisos() {
  const [voces, setVoces] = useState<SpeechSynthesisVoice[]>(() => listarVoces());
  const [elegida, setElegida] = useState<string>(() => vozGuardada() ?? '');

  useEffect(() => {
    // Las voces cargan después de abrir la app: se vuelven a leer cuando lleguen.
    const s = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
    if (!s) return;
    const actualizar = () => setVoces(listarVoces());
    s.addEventListener('voiceschanged', actualizar);
    return () => s.removeEventListener('voiceschanged', actualizar);
  }, []);

  const cambiar = (nombre: string) => {
    setElegida(nombre);
    guardarVoz(nombre || null);
    hablar('Llegó la transferencia de veinticinco mil pesos de Juan Pérez', nombre || null);
  };

  return (
    <section className="rounded-2xl bg-gray-900 p-5">
      <div className="mb-1 flex items-center gap-2">
        <Volume2 size={16} className="text-green-400" />
        <h3 className="text-sm font-semibold text-gray-200">Voz de los avisos</h3>
      </div>
      <p className="mb-4 text-xs text-gray-500">
        La voz que anuncia las transferencias que llegan. Al escoger una, suena una prueba.
      </p>
      {voces.length === 0 ? (
        <p className="rounded-xl bg-amber-900/40 px-3 py-2 text-xs text-amber-400">
          Este computador no tiene voces en español instaladas: los avisos solo salen en pantalla.
        </p>
      ) : (
        <div className="flex items-center gap-2">
          <select
            value={elegida}
            onChange={(e) => cambiar(e.target.value)}
            className="w-full rounded-xl bg-gray-800 px-3 py-2 text-sm text-gray-200 outline-none focus:ring-1 focus:ring-green-500"
          >
            <option value="">Automática ({voces[0].name})</option>
            {voces.map((v) => (
              <option key={v.name} value={v.name}>
                {v.name} · {v.lang}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => hablar('Llegó la transferencia de veinticinco mil pesos de Juan Pérez', elegida || null)}
            className="shrink-0 rounded-xl bg-gray-800 px-3 py-2 text-xs font-medium text-gray-200 hover:bg-gray-700"
          >
            Probar
          </button>
        </div>
      )}
    </section>
  );
}
