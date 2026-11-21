import { inArray } from 'drizzle-orm';
import { getDb, type QueryConstruible } from '@/db';
import { credits, customers } from '@/db/schema';
import { enBloques } from '@/db/consultas';
import { newId } from '@/shared/lib/id';
import { recalcularSaldo } from '@/features/creditos/services/saldo-sql';

/**
 * PRP-029 · Fase 7: aplica en la caja los FIADOS y ABONOS que bajan de la web
 * (registrados en la web o en otras cajas). Va dentro de la misma transacción
 * de la página de la bajada (`bajada-aplicador.ts`).
 *
 * Reglas:
 * - Abonos: se guardan por id (INSERT OR IGNORE: aplicar la misma bajada dos
 *   veces no suma dos veces), como "ya subidos" y con su origen ('web', 'C2'):
 *   nunca vuelven a subir y NO suman al efectivo de esta caja (no entraron por
 *   este cajón).
 * - Saldo: se recalcula de los abonos (`saldo-sql.ts`). Si los abonos de la
 *   caja (sin internet) y los de la web juntos superan la deuda, ninguno se
 *   borra: el fiado queda pagado y el excedente queda como "pagó de más".
 * - Fiado nacido en la web (o en otra caja) que la caja no tiene: se crea, para
 *   que el cajero vea la deuda completa del cliente. Su cliente se busca por
 *   id, luego por nombre; si no existe, se crea (y sube a la web como cliente,
 *   para que las ventas de la caja a ese cliente no queden huérfanas). Uno ya
 *   pagado y sin excedente no se crea: no hay nada que cobrar.
 * - Fiado de ESTA caja: la caja es la dueña del total (sus devoluciones lo
 *   bajan); de la web solo se toman los abonos.
 * - Fiado borrado en la web: se anula (no se cobra más), pero lo que se cobró
 *   en la caja sigue en su historial y en sus cierres.
 */

export interface AbonoWeb {
  id: string;
  monto: number;
  origen: string;
  fecha: string;
}

export interface FiadoWeb {
  id: string;
  cliente_id: string | null;
  cliente: string;
  telefono: string | null;
  descripcion: string | null;
  total: number;
  abonado_previo: number;
  pagado: number;
  origen: string;
  creado: string;
  abonos: AbonoWeb[];
}

/** Una sentencia SQL cruda para la transacción. */
const crudo = (sql: string, params: unknown[]): QueryConstruible => ({ toSQL: () => ({ sql, params }) });

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0);

/** ISO → segundos Unix (columnas 'timestamp'). Inválida = ahora. */
function seg(iso: string | null | undefined): number {
  const t = iso ? Date.parse(iso) : NaN;
  return Math.floor((Number.isFinite(t) ? t : Date.now()) / 1000);
}

/** Nombre comparable: sin tildes, sin mayúsculas ni espacios de más. */
export function nombreComparable(n: string): string {
  return n.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Origen local de los fiados que ya están en la caja (null = de esta caja). */
async function fiadosLocales(ids: string[]): Promise<Map<string, string | null>> {
  const m = new Map<string, string | null>();
  for (const bloque of enBloques(ids)) {
    const filas = await getDb()
      .select({ id: credits.id, origen: credits.origen })
      .from(credits)
      .where(inArray(credits.id, bloque));
    for (const f of filas) m.set(f.id, f.origen);
  }
  return m;
}

/** Busca (o prepara el alta de) el cliente de un fiado que la caja no tenía. */
function resolverCliente(
  f: FiadoWeb,
  porId: Set<string>,
  porNombre: Map<string, string>,
  qs: QueryConstruible[]
): string {
  if (f.cliente_id && porId.has(f.cliente_id)) return f.cliente_id;
  const clave = nombreComparable(f.cliente || 'Cliente');
  const existente = porNombre.get(clave);
  if (existente) return existente;
  const id = f.cliente_id || newId();
  qs.push(
    crudo(
      'INSERT OR IGNORE INTO customers (id, nombre, telefono, notas, synced, catalogo_at) VALUES (?, ?, ?, NULL, 0, ?)',
      [id, (f.cliente || 'Cliente').trim(), f.telefono, Date.now()]
    )
  );
  porId.add(id);
  porNombre.set(clave, id);
  return id;
}

/** Las sentencias que aplican los fiados de una página de la bajada. */
export async function fiadosDeLaBajada(filas: FiadoWeb[]): Promise<QueryConstruible[]> {
  const validos = filas.filter((f) => f && typeof f.id === 'string' && f.id);
  if (!validos.length) return [];
  const locales = await fiadosLocales(validos.map((f) => f.id));

  // Clientes: solo si hay fiados nuevos que ubicar.
  const porId = new Set<string>();
  const porNombre = new Map<string, string>();
  if (validos.some((f) => !locales.has(f.id))) {
    const cs = await getDb().select({ id: customers.id, nombre: customers.nombre }).from(customers);
    for (const c of cs) {
      porId.add(c.id);
      const clave = nombreComparable(c.nombre);
      if (!porNombre.has(clave)) porNombre.set(clave, c.id);
    }
  }

  const qs: QueryConstruible[] = [];
  const vistos = new Set<string>();
  for (const f of validos) {
    if (vistos.has(f.id)) continue;
    vistos.add(f.id);
    const total = num(f.total);
    const previo = Math.max(0, num(f.abonado_previo));
    const pagado = num(f.pagado);

    if (locales.has(f.id)) {
      // De la web u otra caja: la web es la dueña del total. De esta caja: no se toca.
      if (locales.get(f.id) !== null) {
        qs.push(
          crudo('UPDATE credits SET monto_total = ?, abonado_previo = ?, descripcion = ?, synced = 1 WHERE id = ?', [
            total, previo, f.descripcion ?? null, f.id,
          ])
        );
      }
    } else {
      const debe = total - pagado > 0.001;
      const deMas = pagado - total > 0.5;
      if (!debe && !deMas) continue; // pagado en la web y sin excedente: nada que cobrar aquí
      const clienteId = resolverCliente(f, porId, porNombre, qs);
      qs.push(
        crudo(
          'INSERT OR IGNORE INTO credits (id, cliente_id, sale_id, monto_total, saldo, estado, created_at, synced, ' +
            'origen, abonado_previo, a_favor, descripcion) VALUES (?, ?, NULL, ?, ?, ?, ?, 1, ?, ?, 0, ?)',
          [
            f.id, clienteId, total, Math.max(0, total - previo), debe ? 'activo' : 'pagado', seg(f.creado),
            f.origen || 'web', previo, f.descripcion ?? null,
          ]
        )
      );
    }

    for (const a of Array.isArray(f.abonos) ? f.abonos : []) {
      const monto = num(a.monto);
      if (!a.id || !(monto > 0)) continue;
      qs.push(
        crudo(
          'INSERT OR IGNORE INTO credit_payments (id, credit_id, fecha, monto, vendedor_id, synced, origen) ' +
            'SELECT ?, ?, ?, ?, NULL, 1, ? WHERE EXISTS (SELECT 1 FROM credits WHERE id = ?)',
          [a.id, f.id, seg(a.fecha), monto, a.origen || 'web', f.id]
        )
      );
    }
    // Saldo, saldo a favor y estado, desde los abonos (idempotente).
    qs.push(recalcularSaldo(f.id));
  }
  return qs;
}

/** Fiado borrado en la web: deja de cobrarse; lo cobrado aquí sigue en el historial. */
export function anularFiado(id: string): QueryConstruible[] {
  return [
    crudo('UPDATE credits SET anulado_at = ? WHERE id = ? AND anulado_at IS NULL', [Math.floor(Date.now() / 1000), id]),
    recalcularSaldo(id),
  ];
}
