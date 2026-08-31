import { useEffect, useState } from 'react';
import { useAuthStore } from '@/features/auth/store/auth-store';
import { UsersManager } from '@/features/auth/components/users-manager';
import { InventoryManager } from '@/features/inventario/components/inventory-manager';
import { SalesView } from '@/features/ventas/components/sales-view';
import { SalesHistory } from '@/features/ventas/components/sales-history';
import { CreditsView } from '@/features/creditos/components/credits-view';
import { ExpensesView } from '@/features/gastos/components/expenses-view';
import { CashView } from '@/features/caja/components/cash-view';
import { WastageView } from '@/features/mermas/components/wastage-view';
import { QuotesView } from '@/features/cotizaciones/components/quotes-view';
import { ReportsView } from '@/features/reportes/components/reports-view';
import { ActivityView } from '@/features/actividad/components/activity-view';
import { BackupView } from '@/features/respaldo/components/backup-view';
import { SyncView } from '@/features/sync/components/sync-view';
import { sincronizar } from '@/features/sync/services/sync-uploader';
import { BusinessView } from '@/features/negocio/components/business-view';
import { type EstadoLicencia } from '@/features/licencia/services/license-repo';
import { Logo } from '@/shared/components/logo';
import { alternarTema, temaGuardado, type Tema } from '@/shared/lib/tema';

type Vista =
  | 'ventas'
  | 'historial'
  | 'cotizaciones'
  | 'fiados'
  | 'gastos'
  | 'caja'
  | 'inventario'
  | 'mermas'
  | 'reportes'
  | 'actividad'
  | 'vendedores'
  | 'negocio'
  | 'respaldo'
  | 'nube';

export function MainShell({ licencia }: { licencia?: EstadoLicencia | null }) {
  const vendedor = useAuthStore((s) => s.vendedorActivo);
  const bloquear = useAuthStore((s) => s.bloquear);
  const cerrarSesion = useAuthStore((s) => s.cerrarSesion);
  const [vista, setVista] = useState<Vista>('ventas');
  const [tema, setTema] = useState<Tema>(temaGuardado);
  const esAdmin = vendedor?.rol === 'admin';

  // Sube lo pendiente a la nube en segundo plano: al abrir y cada 6 horas.
  // Silencioso: si no hay vínculo o no hay internet, no molesta al cajero.
  useEffect(() => {
    const subir = () => {
      sincronizar().catch(() => {});
    };
    subir();
    const iv = setInterval(subir, 6 * 60 * 60 * 1000);
    return () => clearInterval(iv);
  }, []);

  return (
    <div className="flex h-screen flex-col bg-gray-950 text-white">
      {/* El nav hace scroll horizontal si no cabe (13 tabs de admin): las acciones
          de la derecha (tema/bloquear/salir) nunca quedan fuera de la ventana. */}
      <header className="flex items-center justify-between gap-3 border-b border-gray-800 px-6 py-3">
        <div className="flex min-w-0 flex-1 items-center gap-6">
          <div className="flex shrink-0 items-center gap-2">
            <Logo size={22} />
            <h1 className="text-lg font-extrabold tracking-tight text-white">
              Negoc<span className="text-green-400">IA</span>{' '}
              <span className="font-semibold text-gray-400">POS</span>
            </h1>
          </div>
          <nav className="flex gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <TabBtn activa={vista === 'ventas'} onClick={() => setVista('ventas')}>
              Ventas
            </TabBtn>
            <TabBtn activa={vista === 'historial'} onClick={() => setVista('historial')}>
              Historial
            </TabBtn>
            <TabBtn activa={vista === 'cotizaciones'} onClick={() => setVista('cotizaciones')}>
              Cotizaciones
            </TabBtn>
            <TabBtn activa={vista === 'fiados'} onClick={() => setVista('fiados')}>
              Fiados
            </TabBtn>
            <TabBtn activa={vista === 'gastos'} onClick={() => setVista('gastos')}>
              Gastos
            </TabBtn>
            <TabBtn activa={vista === 'caja'} onClick={() => setVista('caja')}>
              Caja
            </TabBtn>
            <TabBtn activa={vista === 'inventario'} onClick={() => setVista('inventario')}>
              Inventario
            </TabBtn>
            <TabBtn activa={vista === 'mermas'} onClick={() => setVista('mermas')}>
              Mermas
            </TabBtn>
            <TabBtn activa={vista === 'reportes'} onClick={() => setVista('reportes')}>
              Reportes
            </TabBtn>
            {esAdmin && (
              <TabBtn activa={vista === 'actividad'} onClick={() => setVista('actividad')}>
                Actividad
              </TabBtn>
            )}
            {esAdmin && (
              <TabBtn activa={vista === 'vendedores'} onClick={() => setVista('vendedores')}>
                Vendedores
              </TabBtn>
            )}
            {esAdmin && (
              <TabBtn activa={vista === 'negocio'} onClick={() => setVista('negocio')}>
                Negocio
              </TabBtn>
            )}
            {esAdmin && (
              <TabBtn activa={vista === 'respaldo'} onClick={() => setVista('respaldo')}>
                Respaldo
              </TabBtn>
            )}
            {esAdmin && (
              <TabBtn activa={vista === 'nube'} onClick={() => setVista('nube')}>
                Nube
              </TabBtn>
            )}
          </nav>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {licencia?.tipo === 'prueba' && (
            <button
              onClick={() => esAdmin && setVista('negocio')}
              className="rounded-full bg-amber-900/40 px-3 py-1 text-xs font-medium text-amber-400"
              title={esAdmin ? 'Ir a Negocio para activar' : 'Pídele al administrador activar el programa'}
            >
              Prueba: {licencia.diasRestantes} día(s)
            </button>
          )}
          <span className="text-sm text-gray-400">
            {vendedor?.nombre}
            <span className="ml-2 rounded-full bg-gray-800 px-2 py-0.5 text-xs">
              {vendedor?.rol}
            </span>
          </span>
          <button
            onClick={() => setTema(alternarTema())}
            className="rounded-xl bg-gray-800 px-3 py-1.5 text-sm text-gray-300 hover:bg-gray-700"
            title={tema === 'claro' ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro'}
          >
            {tema === 'claro' ? '🌙' : '☀️'}
          </button>
          <button
            onClick={bloquear}
            className="rounded-xl bg-gray-800 px-3 py-1.5 text-sm text-gray-300 hover:bg-gray-700"
            title="Bloquear pantalla"
          >
            🔒 Bloquear
          </button>
          <button
            onClick={cerrarSesion}
            className="rounded-xl bg-gray-800 px-3 py-1.5 text-sm text-gray-300 hover:bg-gray-700"
          >
            Salir
          </button>
        </div>
      </header>

      <main className="flex-1 overflow-auto">
        {vista === 'ventas' && <SalesView />}
        {vista === 'historial' && <SalesHistory />}
        {vista === 'cotizaciones' && <QuotesView />}
        {vista === 'fiados' && <CreditsView />}
        {vista === 'gastos' && <ExpensesView />}
        {vista === 'caja' && <CashView />}
        {vista === 'inventario' && <InventoryManager />}
        {vista === 'mermas' && <WastageView />}
        {vista === 'reportes' && <ReportsView />}
        {vista === 'actividad' && esAdmin && <ActivityView />}
        {vista === 'vendedores' && esAdmin && <UsersManager />}
        {vista === 'negocio' && esAdmin && <BusinessView />}
        {vista === 'respaldo' && esAdmin && <BackupView />}
        {vista === 'nube' && esAdmin && <SyncView />}
      </main>
    </div>
  );
}

function TabBtn({
  activa,
  onClick,
  children,
}: {
  activa: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={`shrink-0 whitespace-nowrap rounded-xl px-3 py-1.5 text-sm transition-colors ${
        activa ? 'bg-gray-800 text-white' : 'text-gray-400 hover:text-white'
      }`}
    >
      {children}
    </button>
  );
}
