import { useEffect, useState } from 'react';
import { initDb } from '@/db';
import { useAuthStore } from '@/features/auth/store/auth-store';
import { FirstAdminSetup } from '@/features/auth/components/first-admin-setup';
import { LoginScreen } from '@/features/auth/components/login-screen';
import { LockScreen } from '@/features/auth/components/lock-screen';
import { MainShell } from '@/shared/components/main-shell';

export default function App() {
  const [dbLista, setDbLista] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const necesitaSetup = useAuthStore((s) => s.necesitaSetup);
  const vendedorActivo = useAuthStore((s) => s.vendedorActivo);
  const bloqueado = useAuthStore((s) => s.bloqueado);
  const revisarSetup = useAuthStore((s) => s.revisarSetup);

  useEffect(() => {
    initDb()
      .then(() => revisarSetup())
      .then(() => setDbLista(true))
      .catch((e: unknown) => setError(String(e)));
  }, [revisarSetup]);

  if (error) {
    return (
      <Centro>
        <p className="text-red-400">Error al iniciar: {error}</p>
      </Centro>
    );
  }

  if (!dbLista || necesitaSetup === null) {
    return (
      <Centro>
        <p className="animate-pulse text-gray-400">Iniciando NegocIA POS…</p>
      </Centro>
    );
  }

  if (necesitaSetup) return <FirstAdminSetup />;
  if (!vendedorActivo) return <LoginScreen />;
  if (bloqueado) return <LockScreen />;
  return <MainShell />;
}

function Centro({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-screen items-center justify-center bg-gray-950">{children}</div>
  );
}
