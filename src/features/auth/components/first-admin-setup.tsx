import { useState } from 'react';
import { crearVendedor } from '../services/users-repo';
import { useAuthStore } from '../store/auth-store';
import { Logo } from '@/shared/components/logo';

type Paso = 'nombre' | 'pin' | 'confirmar';

export function FirstAdminSetup() {
  const iniciarSesion = useAuthStore((s) => s.iniciarSesion);
  const [paso, setPaso] = useState<Paso>('nombre');
  const [nombre, setNombre] = useState('');
  const [pin, setPin] = useState('');
  const [confirmar, setConfirmar] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function finalizar() {
    if (pin !== confirmar) {
      setError('Los PIN no coinciden');
      setPaso('pin');
      setPin('');
      setConfirmar('');
      return;
    }
    setGuardando(true);
    try {
      const admin = await crearVendedor({ nombre, pin, rol: 'admin' });
      iniciarSesion(admin);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo crear el administrador.');
      setPin('');
      setConfirmar('');
      setPaso('pin');
      setGuardando(false);
    }
  }

  return (
    <div className="flex h-screen items-center justify-center bg-gray-950 px-6">
      <div className="w-full max-w-md rounded-2xl bg-gray-900 p-8 shadow-xl">
        <div className="mb-6 text-center">
          <div className="mb-4 flex justify-center">
            <Logo size={52} color="currentColor" dotColor="#84A66B" className="text-gray-200" />
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-white">
            Bienvenido a Negoc<span className="text-green-400">IA</span> POS
          </h1>
          <p className="mt-1 text-sm text-gray-400">
            Configura el administrador del negocio
          </p>
        </div>

        {paso === 'nombre' && (
          <div className="flex flex-col gap-4">
            <label className="text-sm text-gray-300">Tu nombre</label>
            <input
              autoFocus
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && nombre.trim() && setPaso('pin')}
              placeholder="Ej: Yojhan Castro"
              className="rounded-lg bg-gray-800 px-4 py-3 text-white outline-none ring-green-500 focus:ring-2"
            />
            <button
              disabled={!nombre.trim()}
              onClick={() => setPaso('pin')}
              className="rounded-lg bg-green-600 py-3 font-semibold text-ink transition-colors hover:bg-green-500 disabled:opacity-40"
            >
              Continuar
            </button>
          </div>
        )}

        {paso === 'pin' && (
          <div className="flex flex-col items-center gap-4">
            <p className="text-sm text-gray-300">Crea un PIN de 4 a 6 dígitos</p>
            <PinPadInline value={pin} onChange={setPin} />
            <button
              disabled={pin.length < 4}
              onClick={() => {
                setError(null);
                setPaso('confirmar');
              }}
              className="w-full rounded-lg bg-green-600 py-3 font-semibold text-ink transition-colors hover:bg-green-500 disabled:opacity-40"
            >
              Continuar
            </button>
          </div>
        )}

        {paso === 'confirmar' && (
          <div className="flex flex-col items-center gap-4">
            <p className="text-sm text-gray-300">Confirma tu PIN</p>
            <PinPadInline value={confirmar} onChange={setConfirmar} />
            <button
              disabled={confirmar.length < 4 || guardando}
              onClick={finalizar}
              className="w-full rounded-lg bg-green-600 py-3 font-semibold text-ink transition-colors hover:bg-green-500 disabled:opacity-40"
            >
              {guardando ? 'Creando…' : 'Crear administrador'}
            </button>
          </div>
        )}

        {error && <p className="mt-4 text-center text-sm text-red-400">{error}</p>}
      </div>
    </div>
  );
}

/** PinPad embebido (sin teclado físico global para evitar conflictos en setup). */
import { PinPad } from './pin-pad';
function PinPadInline({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <PinPad pin={value} onChange={onChange} maxLength={6} />;
}
