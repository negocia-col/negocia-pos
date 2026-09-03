import { and, eq, inArray } from 'drizzle-orm';
import { fetch } from '@tauri-apps/plugin-http';
import { getDb, ejecutarTransaccion, type QueryConstruible } from '@/db';
import {
  paymentMethods,
  sales,
  saleItems,
  expenses,
  credits,
  creditPayments,
  customers,
  products,
  suppliers,
  categories,
  returns,
  wastage,
  quotes,
  syncOutbox,
} from '@/db/schema';
import { WEB_BASE_URL, obtenerCredencial, marcarUltimaSync } from './link-repo';
import { recolectarPendientes } from './sync-collector';

export interface ResultadoSync {
  subidos: number;
  sinPendientes: boolean;
}

/**
 * Sube a la nube lo pendiente (synced=0). One-way. El servidor responde QUÉ ids
 * guardó OK por tabla y el POS marca synced=1 SOLO de esos — así lo que el
 * servidor aún no sepa traducir (p. ej. ventas en Fase C) se reintenta luego sin
 * perderse. Idempotente: el servidor hace upsert por id, reenviar no duplica.
 * Nunca tumba la app: lanza Errores legibles que la UI muestra.
 */
export async function sincronizar(): Promise<ResultadoSync> {
  const cred = await obtenerCredencial();
  if (!cred) throw new Error('Esta caja no está conectada a la nube.');

  const { lote, total } = await recolectarPendientes();
  if (total === 0) return { subidos: 0, sinPendientes: true };

  let resp: Response;
  try {
    resp = await fetch(`${WEB_BASE_URL}/api/sync/ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cred.serviceToken}`,
      },
      body: JSON.stringify({ lote }),
    });
  } catch {
    throw new Error('No hay internet o no se pudo contactar a NegocIA.');
  }

  const data = (await resp.json().catch(() => ({}))) as {
    error?: string;
    ok?: Record<string, string[]>;
  };
  if (!resp.ok) throw new Error(data.error ?? 'No se pudo subir la información.');
  const ok = data.ok ?? {};

  // Marca synced=1 SOLO de los ids que el servidor confirmó, en una transacción.
  const db = getDb();
  const queries: QueryConstruible[] = [];
  const marcar = (lista: string[] | undefined, q: (ids: string[]) => QueryConstruible) => {
    if (lista && lista.length) queries.push(q(lista));
  };
  marcar(ok.payment_methods, (ids) =>
    db.update(paymentMethods).set({ synced: true }).where(inArray(paymentMethods.id, ids))
  );
  marcar(ok.suppliers, (ids) => db.update(suppliers).set({ synced: true }).where(inArray(suppliers.id, ids)));
  marcar(ok.customers, (ids) => db.update(customers).set({ synced: true }).where(inArray(customers.id, ids)));
  marcar(ok.products, (ids) => db.update(products).set({ synced: true }).where(inArray(products.id, ids)));
  marcar(ok.sales, (ids) => db.update(sales).set({ synced: true }).where(inArray(sales.id, ids)));
  marcar(ok.sale_items, (ids) => db.update(saleItems).set({ synced: true }).where(inArray(saleItems.id, ids)));
  marcar(ok.expenses, (ids) => db.update(expenses).set({ synced: true }).where(inArray(expenses.id, ids)));
  marcar(ok.credits, (ids) => db.update(credits).set({ synced: true }).where(inArray(credits.id, ids)));
  marcar(ok.credit_payments, (ids) =>
    db.update(creditPayments).set({ synced: true }).where(inArray(creditPayments.id, ids))
  );
  marcar(ok.categories, (ids) => db.update(categories).set({ synced: true }).where(inArray(categories.id, ids)));
  marcar(ok.returns, (ids) => db.update(returns).set({ synced: true }).where(inArray(returns.id, ids)));
  marcar(ok.wastage, (ids) => db.update(wastage).set({ synced: true }).where(inArray(wastage.id, ids)));
  marcar(ok.quotes, (ids) => db.update(quotes).set({ synced: true }).where(inArray(quotes.id, ids)));
  // Lápidas confirmadas: el payload del outbox es el id de la fila borrada.
  marcar(ok.deletions, (ids) =>
    db
      .update(syncOutbox)
      .set({ sincronizado: true })
      .where(and(eq(syncOutbox.operacion, 'delete'), inArray(syncOutbox.payload, ids)))
  );

  if (queries.length) await ejecutarTransaccion(queries);
  await marcarUltimaSync(new Date());

  const subidos = Object.values(ok).reduce((a, l) => a + (l?.length ?? 0), 0);
  return { subidos, sinPendientes: false };
}
