// PRP-030 · Fase 4: la cola de comandas vista desde la pantalla de Mesas
// (estado, "Comandas de hoy" y reimprimir). Encolar lo hacen enviarACocina y
// anularPlato (pedidos-repo.ts); imprimir lo hace el trabajador en Rust.
import { and, desc, eq, gte } from 'drizzle-orm';
import { getDb, ejecutarTransaccion } from '@/db';
import { comandas, mesas, pedidos } from '@/db/schema';
import { newId } from '@/shared/lib/id';
import { avisarImpresora, obtenerImpresora } from '@/features/impresoras/services/impresora-repo';
import { inicioDiaColombia, type TipoComanda } from '../lib/comanda';
import { sqlReimprimir } from './pedidos-sql';

/**
 * Lo que lleva más de 12 h en la cola ya no sale solo (un almuerzo de ayer no
 * se cocina hoy). Rust usa la misma ventana: `VENTANA_COLA_MS` en impresion/cola.rs.
 */
export const VENTANA_COLA_MS = 12 * 60 * 60 * 1000;

export interface Comanda {
  id: string;
  mesa: string;
  tipo: TipoComanda;
  texto: string;
  impresa: boolean;
  intentos: number;
  ultimoError: string | null;
  esCopia: boolean;
  createdAt: Date;
  /** Pendiente pero fuera de la ventana: el trabajador ya no la imprime solo. */
  vencida: boolean;
}

export interface EstadoCola {
  hayImpresora: boolean;
  pendientes: number;
  ultimoError: string | null;
}

/** Comandas de hoy (hora Colombia), la más nueva primero. */
export async function comandasDeHoy(ahora: Date = new Date()): Promise<Comanda[]> {
  const filas = await getDb()
    .select({ c: comandas, mesa: mesas.nombre })
    .from(comandas)
    .innerJoin(pedidos, eq(pedidos.id, comandas.pedidoId))
    // PRP-033: un domicilio no tiene mesa (su encabezado ya dice DOMICILIO).
    .leftJoin(mesas, eq(mesas.id, pedidos.mesaId))
    .where(gte(comandas.createdAt, inicioDiaColombia(ahora)))
    .orderBy(desc(comandas.createdAt));
  const limite = ahora.getTime() - VENTANA_COLA_MS;
  return filas.map(({ c, mesa }) => ({
    id: c.id,
    mesa: mesa ?? 'Domicilio',
    tipo: c.tipo,
    texto: c.texto,
    impresa: c.impresa,
    intentos: c.intentos,
    ultimoError: c.ultimoError,
    esCopia: c.copiaDe !== null,
    createdAt: c.createdAt,
    vencida: !c.impresa && c.createdAt.getTime() < limite,
  }));
}

/** Cuántas esperan en la cola vigente y el último error de la impresora. */
export async function estadoCola(ahora: Date = new Date()): Promise<EstadoCola> {
  const limite = new Date(ahora.getTime() - VENTANA_COLA_MS);
  const [pend, impresora] = await Promise.all([
    getDb()
      .select({ error: comandas.ultimoError })
      .from(comandas)
      .where(and(eq(comandas.impresa, false), gte(comandas.createdAt, limite)))
      .orderBy(desc(comandas.createdAt)),
    obtenerImpresora(),
  ]);
  return {
    hayImpresora: !!impresora?.activa,
    pendientes: pend.length,
    ultimoError: pend.find((p) => p.error)?.error ?? null,
  };
}

/**
 * Reimprime una comanda: encola una COPIA (sale con "REIMPRESIÓN"). Si ese
 * papel ya está esperando en la cola, no hace otra (devuelve false).
 */
export async function reimprimir(comandaId: string): Promise<boolean> {
  const ahora = Date.now();
  const copiaId = newId();
  await ejecutarTransaccion([sqlReimprimir(copiaId, comandaId, ahora, ahora - VENTANA_COLA_MS)]);
  const [c] = await getDb().select({ id: comandas.id }).from(comandas).where(eq(comandas.id, copiaId));
  if (c) avisarImpresora();
  return !!c;
}
