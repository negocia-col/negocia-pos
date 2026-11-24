import { and, desc, eq, gte, inArray, isNull } from 'drizzle-orm';
import { getDb } from '@/db';
import { users, sales, creditPayments, expenses, wastage, returns, cashCounts, pedidoItems, pedidos, mesas, products } from '@/db/schema';
import { nombresPorId, porIds } from '@/db/consultas';
import { inicioDePeriodo } from '@/shared/lib/fechas';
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

/**
 * Consolida la actividad de cada vendedor en el periodo: ventas, abonos cobrados,
 * gastos, devoluciones, mermas y cierres de caja. Da control de quién hace qué
 * sin tener que estar en el local. Ordena por monto vendido (el más activo arriba).
 */
export async function actividadPorVendedor(periodo: Periodo): Promise<ActividadVendedor[]> {
  const db = getDb();
  const desde = inicioDePeriodo(periodo);
  // Con periodo acotado el filtro va en SQL; solo se piden las columnas que se usan.
  const rango = (col: Parameters<typeof gte>[0]) => (desde ? gte(col, desde) : undefined);

  const [us, ventas, abonos, gastos, mermas, devs, cierres] = await Promise.all([
    db.select({ id: users.id, nombre: users.nombre, rol: users.rol }).from(users),
    db.select({ vendedorId: sales.vendedorId, total: sales.total }).from(sales).where(rango(sales.fecha)),
    db
      .select({ vendedorId: creditPayments.vendedorId, monto: creditPayments.monto })
      .from(creditPayments)
      // Solo lo cobrado por los vendedores de esta caja (no lo que bajó de la web).
      .where(and(rango(creditPayments.fecha), isNull(creditPayments.origen))),
    db
      .select({ vendedorId: expenses.vendedorId, monto: expenses.monto })
      .from(expenses)
      .where(rango(expenses.fecha)),
    db.select({ vendedorId: wastage.vendedorId }).from(wastage).where(rango(wastage.fecha)),
    db.select({ vendedorId: returns.vendedorId }).from(returns).where(rango(returns.fecha)),
    db.select({ vendedorId: cashCounts.vendedorId }).from(cashCounts).where(rango(cashCounts.fecha)),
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
    const a = buscar(v.vendedorId);
    if (a) {
      a.ventasNum += 1;
      a.ventasMonto += v.total;
    }
  }
  for (const p of abonos) {
    const a = buscar(p.vendedorId);
    if (a) a.abonosMonto += p.monto;
  }
  for (const g of gastos) {
    const a = buscar(g.vendedorId);
    if (a) a.gastosMonto += g.monto;
  }
  for (const m of mermas) {
    const a = buscar(m.vendedorId);
    if (a) a.mermasNum += 1;
  }
  for (const d of devs) {
    const a = buscar(d.vendedorId);
    if (a) a.devolucionesNum += 1;
  }
  for (const c of cierres) {
    const a = buscar(c.vendedorId);
    if (a) a.cierresNum += 1;
  }

  return [...base.values()].sort((a, b) => b.ventasMonto - a.ventasMonto);
}

/** PRP-030: un plato enviado a cocina que se anuló (quién autorizó, qué, cuándo, por qué). */
export interface PlatoAnulado {
  id: string;
  fecha: Date;
  mesaNombre: string;
  plato: string;
  cantidad: number;
  valor: number;
  motivo: string;
  autorizo: string;
}

/** Platos anulados en el periodo, más recientes primero. */
export async function platosAnulados(periodo: Periodo): Promise<PlatoAnulado[]> {
  const db = getDb();
  const desde = inicioDePeriodo(periodo);
  const filas = await db
    .select()
    .from(pedidoItems)
    .where(and(eq(pedidoItems.estado, 'anulado'), desde ? gte(pedidoItems.anuladoAt, desde) : undefined))
    .orderBy(desc(pedidoItems.anuladoAt));
  if (filas.length === 0) return [];
  const peds = await porIds(filas.map((f) => f.pedidoId), (b) =>
    db.select({ id: pedidos.id, mesaId: pedidos.mesaId }).from(pedidos).where(inArray(pedidos.id, b))
  );
  const mesaDe = new Map(peds.map((p) => [p.id, p.mesaId]));
  const [nombresMesa, platos, admins] = await Promise.all([
    nombresPorId(mesas, peds.map((p) => p.mesaId)),
    nombresPorId(products, filas.map((f) => f.productId)),
    nombresPorId(users, filas.map((f) => f.anuladoPor)),
  ]);
  return filas.map((f) => ({
    id: f.id,
    fecha: f.anuladoAt ?? f.createdAt,
    mesaNombre: nombresMesa.get(mesaDe.get(f.pedidoId) ?? '') ?? 'Mesa',
    plato: platos.get(f.productId) ?? 'Producto',
    cantidad: f.cantidad,
    valor: f.cantidad * f.precioUnit,
    motivo: f.motivoAnulacion ?? '',
    autorizo: f.anuladoPor ? admins.get(f.anuladoPor) ?? '—' : '—',
  }));
}
