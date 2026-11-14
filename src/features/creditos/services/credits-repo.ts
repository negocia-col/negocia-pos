import { eq, and, asc, desc, inArray, sql } from 'drizzle-orm';
import { getDb, ejecutarTransaccion, type QueryConstruible } from '@/db';
import { credits, creditPayments, customers, users } from '@/db/schema';
import { newId } from '@/shared/lib/id';
import { repartirAbono } from '../lib/reparto-abono';
import { enBloques, nombresPorId } from '@/db/consultas';

/** Una venta fiada con su saldo pendiente. */
export interface Credito {
  id: string;
  saleId: string | null;
  montoTotal: number;
  saldo: number;
  estado: 'activo' | 'pagado';
  fecha: Date;
}

/** Un cliente que debe dinero (resumen para el listado de deudores). */
export interface Deudor {
  clienteId: string;
  clienteNombre: string;
  telefono: string | null;
  saldoTotal: number;
  numCreditos: number;
  desde: Date;
}

/** Un abono registrado contra la deuda de un cliente. */
export interface Abono {
  id: string;
  fecha: Date;
  monto: number;
  vendedorNombre: string | null;
}

/** Clientes con deuda pendiente (un renglón por cliente), mayor saldo primero. */
export async function listarDeudores(): Promise<Deudor[]> {
  const db = getDb();
  const activos = await db.select().from(credits).where(eq(credits.estado, 'activo'));
  const conSaldo = activos.filter((c) => c.saldo > 0);
  if (conSaldo.length === 0) return [];

  // Solo id, nombre y teléfono de los clientes con deuda (no toda la tabla).
  const clientes = new Map<string, { nombre: string; telefono: string | null }>();
  for (const bloque of enBloques([...new Set(conSaldo.map((c) => c.clienteId))])) {
    const cs = await db
      .select({ id: customers.id, nombre: customers.nombre, telefono: customers.telefono })
      .from(customers)
      .where(inArray(customers.id, bloque));
    for (const c of cs) clientes.set(c.id, { nombre: c.nombre, telefono: c.telefono });
  }

  const acc = new Map<string, Deudor>();
  for (const c of conSaldo) {
    const prev = acc.get(c.clienteId);
    if (prev) {
      prev.saldoTotal += c.saldo;
      prev.numCreditos += 1;
      if (c.createdAt < prev.desde) prev.desde = c.createdAt;
    } else {
      const cliente = clientes.get(c.clienteId);
      acc.set(c.clienteId, {
        clienteId: c.clienteId,
        clienteNombre: cliente?.nombre ?? 'Cliente',
        telefono: cliente?.telefono ?? null,
        saldoTotal: c.saldo,
        numCreditos: 1,
        desde: c.createdAt,
      });
    }
  }
  return [...acc.values()].sort((a, b) => b.saldoTotal - a.saldoTotal);
}

/** Créditos (ventas fiadas) de un cliente, más recientes primero. */
export async function creditosDeCliente(clienteId: string): Promise<Credito[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(credits)
    .where(eq(credits.clienteId, clienteId))
    .orderBy(desc(credits.createdAt));
  return rows.map((r) => ({
    id: r.id,
    saleId: r.saleId,
    montoTotal: r.montoTotal,
    saldo: r.saldo,
    estado: r.estado,
    fecha: r.createdAt,
  }));
}

/** Historial de abonos de un cliente, más recientes primero. */
export async function abonosDeCliente(clienteId: string): Promise<Abono[]> {
  const db = getDb();
  const cred = await db
    .select({ id: credits.id })
    .from(credits)
    .where(eq(credits.clienteId, clienteId));
  if (cred.length === 0) return [];

  const pagos = await db
    .select()
    .from(creditPayments)
    .where(inArray(creditPayments.creditId, cred.map((c) => c.id)))
    .orderBy(desc(creditPayments.fecha));
  const nombres = await nombresPorId(users, pagos.map((p) => p.vendedorId));

  return pagos.map((p) => ({
    id: p.id,
    fecha: p.fecha,
    monto: p.monto,
    vendedorNombre: p.vendedorId ? nombres.get(p.vendedorId) ?? null : null,
  }));
}

/**
 * Registra un abono del cliente y lo reparte entre sus créditos activos,
 * pagando primero los más viejos (como el cuaderno del fiado). Cada porción
 * queda registrada contra su venta para mantener la trazabilidad.
 */
export async function registrarAbono(
  clienteId: string,
  monto: number,
  vendedorId: string | null
): Promise<void> {
  if (!Number.isFinite(monto) || monto <= 0) throw new Error('El abono debe ser mayor a cero');
  const db = getDb();
  const activos = await db
    .select()
    .from(credits)
    .where(and(eq(credits.clienteId, clienteId), eq(credits.estado, 'activo')))
    .orderBy(asc(credits.createdAt));

  // El reparto FIFO se calcula con los saldos leídos; los cambios (abono + nuevo
  // saldo de cada crédito) se guardan juntos en una transacción atómica.
  // Tolerancia mínima (1 centavo) solo para ruido de floats; no permite "regalar" vuelto a la deuda.
  const porciones = repartirAbono(monto, activos);
  const fecha = new Date();
  const queries: QueryConstruible[] = [];
  for (const { creditId, aplicar } of porciones) {
    queries.push(
      db.insert(creditPayments).values({
        id: newId(),
        creditId,
        fecha,
        monto: aplicar,
        vendedorId,
      })
    );
    // Saldo y estado relativos en SQL: nunca queda negativo y se marca pagado al saldar.
    // synced=false: el saldo cambió → re-subir el crédito para que la web actualice paid_amount.
    queries.push(
      db
        .update(credits)
        .set({
          saldo: sql`MAX(0, ${credits.saldo} - ${aplicar})`,
          estado: sql`CASE WHEN ${credits.saldo} - ${aplicar} <= 0.001 THEN 'pagado' ELSE 'activo' END`,
          synced: false,
        })
        .where(eq(credits.id, creditId))
    );
  }

  await ejecutarTransaccion(queries);
}
