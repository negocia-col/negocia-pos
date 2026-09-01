import { Lock } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAuthStore } from '../store/auth-store';
import { useSegundosBloqueo } from '../lib/use-bloqueo';
import { PinPad } from './pin-pad';

export function LockScreen() {
  const vendedor = useAuthStore((s) => s.vendedorActivo);
  const desbloquear = useAuthStore((s) => s.desbloquear);
  const cerrarSesion = useAuthStore((s) => s.cerrarSesion);
  const bloqueoHasta = useAuthStore((s) => s.bloqueoHasta);
  const [pin, setPin] = useState('');
  const [error, setError] = useState(false);
  const [verificando, setVerificando] = useState(false);
  const restante = useSegundosBloqueo(bloqueoHasta);
  const bloqueado = restante > 0;

  async function intentar(pinActual: string) {
    setVerificando(true);
    const ok = await desbloquear(pinActual);
    if (!ok) {
      setError(true);
      setPin('');
      setVerificando(false);
      setTimeout(() => setError(false), 600);
    }
  }

  useEffect(() => {
    if (pin.length >= 4 && !verificando && !bloqueado) {
      const t = setTimeout(() => intentar(pin), 150);
      return () => clearTimeout(t);
    }
  }, [pin]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex h-screen flex-col items-center justify-center gap-8 bg-gray-950 px-6">
      <div className="text-center">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-gray-900 text-3xl">
          <Lock size={30} />
        </div>
        <h1 className="text-xl font-semibold text-white">Pantalla bloqueada</h1>
        <p className="mt-1 text-sm text-gray-500">
          Ingresa el PIN de {vendedor?.nombre} para continuar
        </p>
      </div>

      <PinPad pin={pin} onChange={setPin} maxLength={6} error={error || bloqueado} />

      {bloqueado && (
        <p className="text-center text-sm text-red-400">
          Demasiados intentos. Espera {restante}s para volver a intentar.
        </p>
      )}

      <button
        onClick={cerrarSesion}
        className="text-sm text-gray-500 hover:text-gray-300"
      >
        Cerrar sesión y cambiar de usuario
      </button>
    </div>
  );
}
