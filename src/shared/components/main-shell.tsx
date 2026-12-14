import { useEffect, useRef, useState } from 'react';
import { useAuthStore } from '@/features/auth/store/auth-store';
import { useAutoBloqueo } from '@/features/auth/lib/use-auto-bloqueo';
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
import { SyncIndicator } from '@/features/sync/components/sync-indicator';
import { SyncRecordatorio } from '@/features/sync/components/sync-recordatorio';
import { BusinessView } from '@/features/negocio/components/business-view';
import { CartaHoyView } from '@/features/restaurante/components/carta-hoy-view';
import { sincronizarMeseros } from '@/features/restaurante/services/meseros-repo';
import { MesasView } from '@/features/restaurante/components/mesas-view';
import { SalidaCocinaView } from '@/features/restaurante/components/salida-cocina-view';
import { DomiciliosView } from '@/features/domicilios/components/domicilios-view';
import { ControlesView } from '@/features/controles/components/controles-view';
import { BotonPagos } from '@/features/pagos/components/boton-pagos';
import { BandejaPagos } from '@/features/pagos/components/bandeja-pagos';
import { AvisosPagos } from '@/features/pagos/components/avisos-pagos';
import { PanelEspera } from '@/features/pagos/components/panel-espera';
import { VigiaEspera } from '@/features/pagos/components/vigia-espera';
import { getDb } from '@/db';
import { cloudLink } from '@/db/schema';
import { useTipoNegocio } from '@/features/negocio/store/tipo-negocio-store';
import { type EstadoLicencia } from '@/features/licencia/services/license-repo';
import {
  ShoppingCart, History, FileText, CreditCard, Receipt, Wallet, Package,
  AlertTriangle, BarChart3, Activity, Users, Store, HardDrive, RefreshCcw,
  Moon, Sun, Lock, LogOut, UtensilsCrossed, LayoutGrid, ChefHat, Bike, Cpu, type LucideIcon,
} from 'lucide-react';
import { Logo } from '@/shared/components/logo';
import { alternarTema, temaGuardado, type Tema } from '@/shared/lib/tema';

type Vista =
  | 'mesas'
  | 'domicilios'
  | 'ventas'
  | 'historial'
  | 'cotizaciones'
  | 'fiados'
  | 'gastos'
  | 'caja'
  | 'inventario'
  | 'controles'
  | 'carta'
  | 'cocina'
  | 'mermas'
  | 'reportes'
  | 'actividad'
  | 'vendedores'
  | 'negocio'
  | 'respaldo'
  | 'nube';

/**
 * Las 14 pestanas (16 con "Mesas" y "Carta de hoy" en modo restaurante), con el MISMO icono que negocia-web le da a cada concepto
 * (ver src/config/business-modules.ts alla): Ventas->ShoppingCart,
 * Fiados->CreditCard, Gastos->Receipt, Inventario->Package, Mermas->AlertTriangle.
 * Historial, Caja, Respaldo y Nube no existen en la web; se eligieron por
 * cercania. Si alla se cambia un icono, cambiarlo aqui tambien.
 */
const VISTAS: { id: Vista; label: string; icon: LucideIcon; soloAdmin?: boolean; soloRestaurante?: boolean; soloControles?: boolean }[] = [
  // PRP-030 · Fase 3: en restaurante el cajero arranca aquí (plano de mesas).
  { id: 'mesas',        label: 'Mesas',        icon: LayoutGrid, soloRestaurante: true },
  // PRP-033: domicilios desde la caja (pedido, ticket, liquidar, cuadre).
  { id: 'domicilios',   label: 'Domicilios',   icon: Bike,       soloRestaurante: true },
  { id: 'ventas',       label: 'Ventas',       icon: ShoppingCart },
  { id: 'historial',    label: 'Historial',    icon: History },
  { id: 'cotizaciones', label: 'Cotizaciones', icon: FileText },
  { id: 'fiados',       label: 'Fiados',       icon: CreditCard },
  { id: 'gastos',       label: 'Gastos',       icon: Receipt },
  { id: 'caja',         label: 'Caja',         icon: Wallet },
  { id: 'inventario',   label: 'Inventario',   icon: Package },
  { id: 'controles',    label: 'Controles',    icon: Cpu, soloControles: true },
  // PRP-030: qué platos y opciones hay hoy. Solo restaurante y solo el dueño.
  { id: 'carta',        label: 'Carta de hoy', icon: UtensilsCrossed, soloAdmin: true, soloRestaurante: true },
  // PRP-030 f6: lo que sale de la bodega cada día (admin y vendedor).
  { id: 'cocina',       label: 'Salida a cocina', icon: ChefHat, soloRestaurante: true },
  { id: 'mermas',       label: 'Mermas',       icon: AlertTriangle },
  { id: 'reportes',     label: 'Reportes',     icon: BarChart3 },
  { id: 'actividad',    label: 'Actividad',    icon: Activity,   soloAdmin: true },
  { id: 'vendedores',   label: 'Vendedores',   icon: Users,      soloAdmin: true },
  { id: 'negocio',      label: 'Negocio',      icon: Store,      soloAdmin: true },
  { id: 'respaldo',     label: 'Respaldo',     icon: HardDrive,  soloAdmin: true },
  { id: 'nube',         label: 'Nube',         icon: RefreshCcw, soloAdmin: true },
];

export function MainShell({ licencia }: { licencia?: EstadoLicencia | null }) {
  const vendedor = useAuthStore((s) => s.vendedorActivo);
  const bloquear = useAuthStore((s) => s.bloquear);
  const cerrarSesion = useAuthStore((s) => s.cerrarSesion);
  const [vista, setVista] = useState<Vista>('ventas');
  const [tema, setTema] = useState<Tema>(temaGuardado);
  const esAdmin = vendedor?.rol === 'admin';
  const cargarTipo = useTipoNegocio((s) => s.cargar);
  const esRestaurante = useTipoNegocio((s) => s.tipo === 'restaurant');
  // PRP-034: la pestaña Controles solo sale si la web tiene el módulo activo para la empresa.
  const [controlesActivo, setControlesActivo] = useState(false);
  useAutoBloqueo();

  // PRP-030: en modo restaurante la caja abre en Mesas (una sola vez, al detectarlo).
  const yaInicio = useRef(false);
  useEffect(() => {
    if (esRestaurante && !yaInicio.current) {
      yaInicio.current = true;
      setVista((v) => (v === 'ventas' ? 'mesas' : v));
    }
    if (!esRestaurante && (vista === 'mesas' || vista === 'cocina' || vista === 'domicilios')) setVista('ventas');
  }, [esRestaurante, vista]);

  // PRP-030: el tipo de negocio se relee al cambiar de pestaña (toma lo que se
  // guardó en Negocio o lo que bajó de la web, sin reiniciar la caja).
  useEffect(() => {
    cargarTipo();
    getDb().select({ a: cloudLink.controlesActivo }).from(cloudLink).limit(1)
      .then((f) => setControlesActivo(f[0]?.a === true))
      .catch(() => undefined);
  }, [vista, cargarTipo]);

  // PRP-030 f5: el servidor de meseros sigue al tipo de negocio (prende o apaga
  // según lo guardado) cuando cambia, p. ej. si la web lo pasó a restaurante.
  useEffect(() => {
    sincronizarMeseros().catch(() => {});
  }, [esRestaurante]);

  // La sincronización con la nube la lleva el motor automático (App.tsx):
  // sigue corriendo con la pantalla bloqueada. Aquí solo se muestra su estado.

  return (
    <div className="flex h-screen flex-col bg-gray-950 text-white">
      {/* El nav se envuelve a una segunda línea si no cabe. Antes hacía scroll
          horizontal con la barra oculta, y al ponerle iconos a las pestañas
          dejaron de caber las 14: Negocio, Reportes y las demás quedaban fuera
          de vista sin ninguna pista de que seguían ahí. */}
      <header className="flex items-start justify-between gap-3 border-b border-gray-800 px-6 py-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-6 gap-y-2">
          <div className="flex shrink-0 items-center gap-2">
            <Logo size={22} />
            <h1 className="text-lg font-extrabold tracking-tight text-white">
              Negoc<span className="text-green-400">IA</span>{' '}
              <span className="font-semibold text-gray-400">POS</span>
            </h1>
          </div>
          <nav className="flex flex-wrap gap-1">
            {VISTAS.filter((v) => (!v.soloAdmin || esAdmin) && (!v.soloRestaurante || esRestaurante) && (!v.soloControles || controlesActivo)).map(({ id, label, icon: Icon }) => (
              <TabBtn key={id} activa={vista === id} icon={Icon} onClick={() => setVista(id)}>
                {label}
              </TabBtn>
            ))}
          </nav>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <BotonPagos />
          <SyncIndicator onAbrir={esAdmin ? () => setVista('nube') : undefined} />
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
            className="flex items-center gap-1.5 rounded-xl bg-gray-800 px-3 py-1.5 text-sm text-gray-300 hover:bg-gray-700"
            title={tema === 'claro' ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro'}
          >
            {tema === 'claro' ? <Moon size={15} /> : <Sun size={15} />}
          </button>
          <button
            onClick={bloquear}
            className="flex items-center gap-1.5 rounded-xl bg-gray-800 px-3 py-1.5 text-sm text-gray-300 hover:bg-gray-700"
            title="Bloquear pantalla"
          >
            <Lock size={15} /> Bloquear
          </button>
          <button
            onClick={cerrarSesion}
            className="flex items-center gap-1.5 rounded-xl bg-gray-800 px-3 py-1.5 text-sm text-gray-300 hover:bg-gray-700"
          >
            <LogOut size={15} /> Salir
          </button>
        </div>
      </header>
      {esAdmin && <SyncRecordatorio onAbrir={() => setVista('nube')} />}

      <div className="flex min-h-0 flex-1">
        <main className="flex-1 overflow-auto">
          {vista === 'mesas' && esRestaurante && <MesasView />}
          {vista === 'domicilios' && esRestaurante && <DomiciliosView />}
          {vista === 'ventas' && <SalesView />}
          {vista === 'historial' && <SalesHistory />}
          {vista === 'cotizaciones' && <QuotesView />}
          {vista === 'fiados' && <CreditsView />}
          {vista === 'gastos' && <ExpensesView />}
          {vista === 'caja' && <CashView />}
          {vista === 'inventario' && <InventoryManager />}
          {vista === 'controles' && controlesActivo && <ControlesView />}
          {vista === 'carta' && esAdmin && esRestaurante && <CartaHoyView />}
          {vista === 'cocina' && esRestaurante && <SalidaCocinaView />}
          {vista === 'mermas' && <WastageView />}
          {vista === 'reportes' && <ReportsView />}
          {vista === 'actividad' && esAdmin && <ActivityView />}
          {vista === 'vendedores' && esAdmin && <UsersManager />}
          {vista === 'negocio' && esAdmin && <BusinessView />}
          {vista === 'respaldo' && esAdmin && <BackupView />}
          {vista === 'nube' && esAdmin && <SyncView />}
        </main>
        {/* PRP-032 (0029): ventas esperando su transferencia, al lado de donde se cobra. */}
        {(vista === 'ventas' || vista === 'mesas') && <PanelEspera />}
      </div>
      {/* PRP-032: pagos recibidos por transferencia (aviso flotante y bandeja). */}
      <AvisosPagos />
      <BandejaPagos />
      <VigiaEspera />
    </div>
  );
}

function TabBtn({
  activa,
  onClick,
  icon: Icon,
  children,
}: {
  activa: boolean;
  onClick: () => void;
  icon: LucideIcon;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-1.5 text-sm transition-colors ${
        activa ? 'bg-gray-800 text-white' : 'text-gray-400 hover:text-white'
      }`}
    >
      <Icon size={15} />
      {children}
    </button>
  );
}
