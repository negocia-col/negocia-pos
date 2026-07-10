import { useEffect, useState } from 'react';
import { listarVendedores, type Vendedor } from '../services/users-repo';
import { useAuthStore } from '../store/auth-store';
import { useSegundosBloqueo } from '../lib/use-bloqueo';
import { PinPad } from './pin-pad';
import { Logo } from '@/shared/components/logo';

export function LoginScreen() {
  const loginConPin = useAuthStore((s) => s.loginConPin);
  const bloqueoHasta = useAuthStore((s) => s.bloqueoHasta);
  const [vendedores, setVendedores] = useState<Vendedor[]>([]);
  const [seleccionado, setSeleccionado] = useState<Vendedor | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState(false);
  const [verificando, setVerificando] = useState(false);
  const restante = useSegundosBloqueo(bloqueoHasta);
  const bloqueado = restante > 0;

  useEffect(() => {
    listarVendedores().then(setVendedores);
  }, []);

  async function intentarLogin(pinActual: string) {
    if (!seleccionado) return;
    setVerificando(true);
    const ok = await loginConPin(seleccionado.id, pinActual);
    if (!ok) {
      setError(true);
      setPin('');
      setVerificando(false);
      setTimeout(() => setError(false), 600);
    }
  }

  // Auto-login al completar PIN (UX rápida de POS)
  useEffect(() => {
    if (pin.length >= 4 && seleccionado && !verificando && !bloqueado) {
      const t = setTimeout(() => intentarLogin(pin), 150);
      return () => clearTimeout(t);
    }
  }, [pin]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex h-screen items-center justify-center bg-gray-950 px-6">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="mb-4 flex justify-center">
            <Logo size={60} color="currentColor" dotColor="#84A66B" className="text-gray-200" />
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-white">
            Negoc<span className="text-green-400">IA</span>{' '}
            <span className="font-semibold text-gray-400">POS</span>
          </h1>
          <p className="mt-1 text-sm text-gray-500">
            {seleccionado ? `Hola, ${seleccionado.nombre}` : 'Selecciona tu usuario'}
          </p>
        </div>

        {!seleccionado ? (
          <div className="flex flex-col gap-2">
            {vendedores.map((v) => (
              <button
                key={v.id}
                onClick={() => setSeleccionado(v)}
                className="flex items-center justify-between rounded-xl bg-gray-900 px-5 py-4 text-left transition-colors hover:bg-gray-800"
              >
                <span className="font-medium text-white">{v.nombre}</span>
                <span className="rounded-full bg-gray-800 px-2 py-0.5 text-xs text-gray-400">
                  {v.rol}
                </span>
              </button>
            ))}
            {vendedores.length === 0 && (
              <p className="text-center text-gray-500">No hay vendedores activos</p>
            )}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-6">
            <PinPad pin={pin} onChange={setPin} maxLength={6} error={error || bloqueado} />
            {bloqueado && (
              <p className="text-center text-sm text-red-400">
                Demasiados intentos. Espera {restante}s para volver a intentar.
              </p>
            )}
            <button
              onClick={() => {
                setSeleccionado(null);
                setPin('');
              }}
              className="text-sm text-gray-500 hover:text-gray-300"
            >
              ← Cambiar usuario
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
