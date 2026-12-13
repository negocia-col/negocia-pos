import { useCallback, useEffect, useState } from 'react';
import { initDb } from '@/db';
import { useAuthStore } from '@/features/auth/store/auth-store';
import { FirstAdminSetup } from '@/features/auth/components/first-admin-setup';
import { LoginScreen } from '@/features/auth/components/login-screen';
import { LockScreen } from '@/features/auth/components/lock-screen';
import { LicenseScreen } from '@/features/licencia/components/license-screen';
import { obtenerEstadoLicencia, type EstadoLicencia } from '@/features/licencia/services/license-repo';
import { respaldoAutomatico } from '@/features/respaldo/services/auto-backup';
import { MainShell } from '@/shared/components/main-shell';
import { motorSync } from '@/features/sync/services/motor-caja';
import { motorPagos } from '@/features/pagos/services/motor-pagos-caja';
import { sincronizarMeseros } from '@/features/restaurante/services/meseros-repo';

export default function App() {
  const [dbLista, setDbLista] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [licencia, setLicencia] = useState<EstadoLicencia | null>(null);

  const necesitaSetup = useAuthStore((s) => s.necesitaSetup);
  const vendedorActivo = useAuthStore((s) => s.vendedorActivo);
  const bloqueado = useAuthStore((s) => s.bloqueado);
  const revisarSetup = useAuthStore((s) => s.revisarSetup);

  useEffect(() => {
    initDb()
      .then(() => revisarSetup())
      .then(() => obtenerEstadoLicencia())
      .then((lic) => {
        setLicencia(lic);
        setDbLista(true);
        // Copia de seguridad diaria en segundo plano; silenciosa a propósito.
        respaldoAutomatico().catch(() => {});
      })
      .catch((e: unknown) => setError(String(e)));
  }, [revisarSetup]);

  // Sincronización automática con la nube (PRP-029 · fase 5). Vive aquí y no en
  // la pantalla principal para seguir corriendo con la pantalla bloqueada o en
  // el inicio de sesión. Si la caja no está conectada a la nube, no hace nada.
  const puedeSincronizar = dbLista && necesitaSetup === false && licencia?.tipo !== 'vencida';
  useEffect(() => {
    if (!puedeSincronizar) return;
    motorSync.iniciar();
    // PRP-032: los pagos recibidos (transferencias confirmadas por correo) cada ~10 s.
    motorPagos.iniciar();
    return () => {
      motorSync.detener();
      motorPagos.detener();
    };
  }, [puedeSincronizar]);

  // PRP-030 f5: con la base lista, el servidor de meseros arranca si el negocio
  // es restaurante y "Meseros en celular" está prendido (aunque nadie haya
  // entrado aún a la caja: el mesero entra con su propio PIN).
  useEffect(() => {
    if (dbLista && licencia?.tipo !== 'vencida') sincronizarMeseros().catch(() => {});
  }, [dbLista, licencia?.tipo]);

  const refrescarLicencia = useCallback(() => {
    obtenerEstadoLicencia().then(setLicencia);
  }, []);

  // La pestaña Negocio dispara este evento al activar, para refrescar el chip del header.
  useEffect(() => {
    window.addEventListener('licencia-activada', refrescarLicencia);
    return () => window.removeEventListener('licencia-activada', refrescarLicencia);
  }, [refrescarLicencia]);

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
  if (licencia?.tipo === 'vencida') return <LicenseScreen onActivada={refrescarLicencia} />;
  if (!vendedorActivo) return <LoginScreen />;
  if (bloqueado) return <LockScreen />;
  return <MainShell licencia={licencia} />;
}

function Centro({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-screen items-center justify-center bg-gray-950">{children}</div>
  );
}
