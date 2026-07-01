import { getDb } from '@/db';
import { users, sales, creditPayments, expenses, wastage, returns, cashCounts } from '@/db/schema';
import type { Periodo } from '@/features/reportes/services/reports-repo';

/** Resumen de lo que hizo cada vendedor/admin en el periodo. */
export interface ActividadVendedor {
  vendedorId: string;
  nombre: string;
  rol: string;
  /** Número de ventas registradas y su monto total. */
  ventasNum: number;
  ventasMonto: number;
  /** Abonos a fiados cobrados (plata que entró por su mano). */
  abonosMonto: number;
  /** Gastos registrados. */
  gastosMonto: number;
  devolucionesNum: number;
  mermasNum: number;
  /** Cierres de caja (arqueos) realizados. */
  cierresNum: number;
}

/** Inicio del periodo (null = histórico). Día/semana/mes según la hora local. */
function inicioPeriodo(periodo: Periodo): Date | null {
  const ahora = new Date();
  if (periodo === 'todo') return null;
  if (periodo === 'mes') return new Date(ahora.getFullYear(), ahora.getMonth(), 1);
  const d = new Date(ahora);
  d.setHours(0, 0, 0, 0);
  if (periodo === 'semana') d.setDate(d.getDate() - 6); // hoy + 6 atrás = 7 días
  return d;
}

/**
 * Consolida la actividad de cada vendedor en el periodo: ventas, abonos cobrados,
 * gastos, devoluciones, mermas y cierres de caja. Da control de quién hace qué
 * sin tener que estar en el local. Ordena por monto vendido (el más activo arriba).
 */
export async function actividadPorVendedor(periodo: Periodo): Promise<ActividadVendedor[]> {
  const db = getDb();
  const desde = inicioPeriodo(periodo);
  const enRango = (f: Date) => desde === null || f >= desde;

  const [us, ventas, abonos, gastos, mermas, devs, cierres] = await Promise.all([
    db.select().from(users),
    db.select().from(sales),
    db.select().from(creditPayments),
    db.select().from(expenses),
    db.select().from(wastage),
    db.select().from(returns),
    db.select().from(cashCounts),
  ]);

  const base = new Map<string, ActividadVendedor>();
  for (const u of us) {
    base.set(u.id, {
      vendedorId: u.id,
      nombre: u.nombre,
      rol: u.rol,
      ventasNum: 0,
      ventasMonto: 0,
      abonosMonto: 0,
      gastosMonto: 0,
      devolucionesNum: 0,
      mermasNum: 0,
      cierresNum: 0,
    });
  }
  const buscar = (id: string | null) => (id ? base.get(id) : undefined);

  for (const v of ventas) {
    if (!enRango(v.fecha)) continue;
    const a = buscar(v.vendedorId);
    if (a) {
      a.ventasNum += 1;
      a.ventasMonto += v.total;
    }
  }
  for (const p of abonos) {
    if (!enRango(p.fecha)) continue;
    const a = buscar(p.vendedorId);
    if (a) a.abonosMonto += p.monto;
  }
  for (const g of gastos) {
    if (!enRango(g.fecha)) continue;
    const a = buscar(g.vendedorId);
    if (a) a.gastosMonto += g.monto;
  }
  for (const m of mermas) {
    if (!enRango(m.fecha)) continue;
    const a = buscar(m.vendedorId);
    if (a) a.mermasNum += 1;
  }
  for (const d of devs) {
    if (!enRango(d.fecha)) continue;
    const a = buscar(d.vendedorId);
    if (a) a.devolucionesNum += 1;
  }
  for (const c of cierres) {
    if (!enRango(c.fecha)) continue;
    const a = buscar(c.vendedorId);
    if (a) a.cierresNum += 1;
  }

  return [...base.values()].sort((a, b) => b.ventasMonto - a.ventasMonto);
}
