import { eq } from 'drizzle-orm';
import { getDb } from '@/db';
import {
  sales,
  saleItems,
  expenses,
  credits,
  creditPayments,
  customers,
  products,
  suppliers,
  users,
} from '@/db/schema';

/**
 * Recolecta lo pendiente de subir (synced=0). La mayoría va CRUDO (el servidor
 * traduce). Excepción: ventas, líneas y fiados se enriquecen con los NOMBRES
 * (vendedor, producto, cliente) porque la web los guarda como texto y el POS
 * solo tiene los ids — resolverlos aquí evita que el servidor adivine.
 * Las fechas (Date) se vuelven ISO al serializar a JSON.
 */
type SaleRow = typeof sales.$inferSelect & { vendedorNombre: string | null };
type SaleItemRow = typeof saleItems.$inferSelect & { productoNombre: string };
type CreditRow = typeof credits.$inferSelect & {
  clienteNombre: string;
  clienteTelefono: string | null;
};

export interface LotePendiente {
  suppliers: (typeof suppliers.$inferSelect)[];
  customers: (typeof customers.$inferSelect)[];
  products: (typeof products.$inferSelect)[];
  sales: SaleRow[];
  saleItems: SaleItemRow[];
  expenses: (typeof expenses.$inferSelect)[];
  credits: CreditRow[];
  creditPayments: (typeof creditPayments.$inferSelect)[];
}

export interface Recoleccion {
  lote: LotePendiente;
  total: number;
}

export async function recolectarPendientes(): Promise<Recoleccion> {
  const db = getDb();
  // Catálogos completos (no solo synced=0) para resolver nombres aunque el
  // producto/cliente/vendedor ya se haya subido en una sync anterior.
  const [su, cu, p, sRaw, siRaw, e, cRaw, cp, todosUsers, todosProductos, todosClientes] =
    await Promise.all([
      db.select().from(suppliers).where(eq(suppliers.synced, false)),
      db.select().from(customers).where(eq(customers.synced, false)),
      db.select().from(products).where(eq(products.synced, false)),
      db.select().from(sales).where(eq(sales.synced, false)),
      db.select().from(saleItems).where(eq(saleItems.synced, false)),
      db.select().from(expenses).where(eq(expenses.synced, false)),
      db.select().from(credits).where(eq(credits.synced, false)),
      db.select().from(creditPayments).where(eq(creditPayments.synced, false)),
      db.select().from(users),
      db.select().from(products),
      db.select().from(customers),
    ]);

  const nombreUser = new Map(todosUsers.map((u) => [u.id, u.nombre]));
  const nombreProd = new Map(todosProductos.map((pr) => [pr.id, pr.nombre]));
  const clientePorId = new Map(todosClientes.map((c) => [c.id, c]));

  const ventas: SaleRow[] = sRaw.map((v) => ({
    ...v,
    vendedorNombre: v.vendedorId ? nombreUser.get(v.vendedorId) ?? null : null,
  }));
  const lineas: SaleItemRow[] = siRaw.map((it) => ({
    ...it,
    productoNombre: nombreProd.get(it.productId) ?? 'Producto',
  }));
  const creditos: CreditRow[] = cRaw.map((cr) => {
    const cl = cr.clienteId ? clientePorId.get(cr.clienteId) : undefined;
    return { ...cr, clienteNombre: cl?.nombre ?? 'Cliente', clienteTelefono: cl?.telefono ?? null };
  });

  const lote: LotePendiente = {
    suppliers: su,
    customers: cu,
    products: p,
    sales: ventas,
    saleItems: lineas,
    expenses: e,
    credits: creditos,
    creditPayments: cp,
  };
  const total =
    su.length +
    cu.length +
    p.length +
    ventas.length +
    lineas.length +
    e.length +
    creditos.length +
    cp.length;
  return { lote, total };
}
