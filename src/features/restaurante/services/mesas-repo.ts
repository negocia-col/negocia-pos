// PRP-030 · Fase 3: mesas del local y el plano (libre / ocupada, total, minutos).
// Las mesas son del local físico: viven solo en la caja, no suben a la web.
import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import { getDb, ejecutarTransaccion } from '@/db';
import { mesas, pedidoItems, pedidos } from '@/db/schema';
import { newId } from '@/shared/lib/id';
import { nombresNuevasMesas, validarNombreMesa } from '../lib/mesas';
import { sentencia } from './pedidos-sql';

export interface Mesa {
  id: string;
  nombre: string;
  orden: number;
  activa: boolean;
}

/** Una mesa en el plano: si tiene cuenta abierta, su total y desde cuándo. */
export interface MesaEnPlano extends Mesa {
  pedidoId: string | null;
  total: number;
  platos: number;
  abiertoAt: Date | null;
}

export async function listarMesas(incluirInactivas = false): Promise<Mesa[]> {
  const db = getDb();
  return db
    .select()
    .from(mesas)
    .where(incluirInactivas ? undefined : eq(mesas.activa, true))
    .orderBy(asc(mesas.orden), asc(mesas.nombre));
}

/** El plano: mesas activas con su cuenta abierta (total sin anulados). */
export async function planoMesas(): Promise<MesaEnPlano[]> {
  const db = getDb();
  const [lista, abiertos] = await Promise.all([
    listarMesas(),
    db.select().from(pedidos).where(eq(pedidos.estado, 'abierto')),
  ]);
  const items = abiertos.length
    ? await db
        .select({ pedidoId: pedidoItems.pedidoId, cantidad: pedidoItems.cantidad, precioUnit: pedidoItems.precioUnit })
        .from(pedidoItems)
        .where(and(inArray(pedidoItems.pedidoId, abiertos.map((p) => p.id)), ne(pedidoItems.estado, 'anulado')))
    : [];
  return lista.map((m) => {
    const p = abiertos.find((x) => x.mesaId === m.id);
    const suyos = p ? items.filter((it) => it.pedidoId === p.id) : [];
    return {
      ...m,
      pedidoId: p?.id ?? null,
      total: suyos.reduce((a, it) => a + it.cantidad * it.precioUnit, 0),
      platos: suyos.reduce((a, it) => a + it.cantidad, 0),
      abiertoAt: p?.abiertoAt ?? null,
    };
  });
}

/** Crea "Mesa 1…N" de un golpe, después de las que ya hay. */
export async function crearMesas(cuantas: number): Promise<void> {
  const db = getDb();
  const todas = await listarMesas(true);
  const nombres = nombresNuevasMesas(todas.map((m) => m.nombre), cuantas);
  const base = todas.reduce((max, m) => Math.max(max, m.orden), 0);
  await ejecutarTransaccion(
    nombres.map((nombre, i) => db.insert(mesas).values({ id: newId(), nombre, orden: base + i + 1 }))
  );
}

/** Crea una mesa con nombre propio ("Barra 1", "Para llevar"), al final. */
export async function crearMesa(nombre: string): Promise<void> {
  const limpio = validarNombreMesa(nombre);
  await ejecutarTransaccion([
    sentencia('INSERT INTO mesas (id, nombre, orden) SELECT ?, ?, COALESCE(MAX(orden), 0) + 1 FROM mesas', [
      newId(),
      limpio,
    ]),
  ]);
}

export async function renombrarMesa(id: string, nombre: string): Promise<void> {
  await getDb().update(mesas).set({ nombre: validarNombreMesa(nombre) }).where(eq(mesas.id, id));
}

/** Sube (-1) o baja (+1) una mesa en el plano: intercambia su orden con la vecina. */
export async function moverMesa(id: string, direccion: -1 | 1): Promise<void> {
  const lista = await listarMesas(true);
  const i = lista.findIndex((m) => m.id === id);
  const j = i + direccion;
  if (i < 0 || j < 0 || j >= lista.length) return;
  const db = getDb();
  // Se renumera todo en orden (1…N) con el par intercambiado: sin empates raros.
  const nuevo = [...lista];
  [nuevo[i], nuevo[j]] = [nuevo[j], nuevo[i]];
  await ejecutarTransaccion(nuevo.map((m, k) => db.update(mesas).set({ orden: k + 1 }).where(eq(mesas.id, m.id))));
}

/** Desactiva una mesa LIBRE (con cuenta abierta no se puede: la condición va en el UPDATE). */
export async function desactivarMesa(id: string): Promise<void> {
  await ejecutarTransaccion([
    sentencia(
      `UPDATE mesas SET activa = 0 WHERE id = ?
       AND NOT EXISTS (SELECT 1 FROM pedidos WHERE mesa_id = mesas.id AND estado = 'abierto')`,
      [id]
    ),
  ]);
  const [m] = await getDb().select({ activa: mesas.activa }).from(mesas).where(eq(mesas.id, id));
  if (m?.activa) throw new Error('Esa mesa tiene una cuenta abierta. Cóbrala o libérala antes de quitarla.');
}

export async function reactivarMesa(id: string): Promise<void> {
  await getDb().update(mesas).set({ activa: true }).where(eq(mesas.id, id));
}
