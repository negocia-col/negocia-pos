import { and, eq } from 'drizzle-orm';
import { getDb } from '@/db';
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
  users,
  categories,
  returns,
  wastage,
  quotes,
  syncOutbox,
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
type ReturnRow = typeof returns.$inferSelect & { productoNombre: string; precioUnit: number };
type WastageRow = typeof wastage.$inferSelect & { productoNombre: string };
type QuoteRow = Omit<typeof quotes.$inferSelect, 'items'> & {
  items: { productId: string; nombre: string; cantidad: number; precioUnit: number }[];
};
/** Lápida: fila borrada en el POS que la web también debe borrar. */
export interface Deletion { tabla: string; id: string }

export interface LotePendiente {
  /** Las formas de cobro que el dueño creó en la caja. Viajan primero: las
   *  ventas las referencian por id. */
  paymentMethods: (typeof paymentMethods.$inferSelect)[];
  suppliers: (typeof suppliers.$inferSelect)[];
  customers: (typeof customers.$inferSelect)[];
  products: (typeof products.$inferSelect)[];
  sales: SaleRow[];
  saleItems: SaleItemRow[];
  expenses: (typeof expenses.$inferSelect)[];
  credits: CreditRow[];
  creditPayments: (typeof creditPayments.$inferSelect)[];
  categories: (typeof categories.$inferSelect)[];
  returns: ReturnRow[];
  wastage: WastageRow[];
  quotes: QuoteRow[];
  deletions: Deletion[];
}

export interface Recoleccion {
  lote: LotePendiente;
  total: number;
}

export async function recolectarPendientes(): Promise<Recoleccion> {
  const db = getDb();
  // Catálogos completos (no solo synced=0) para resolver nombres aunque el
  // producto/cliente/vendedor ya se haya subido en una sync anterior.
  const [su, cu, p, formasDeCobro, sRaw, siRaw, e, cRaw, cp, todosUsers, todosProductos, todosClientes] =
    await Promise.all([
      db.select().from(suppliers).where(eq(suppliers.synced, false)),
      db.select().from(customers).where(eq(customers.synced, false)),
      db.select().from(products).where(eq(products.synced, false)),
      db.select().from(paymentMethods).where(eq(paymentMethods.synced, false)),
      db.select().from(sales).where(eq(sales.synced, false)),
      db.select().from(saleItems).where(eq(saleItems.synced, false)),
      db.select().from(expenses).where(eq(expenses.synced, false)),
      db.select().from(credits).where(eq(credits.synced, false)),
      db.select().from(creditPayments).where(eq(creditPayments.synced, false)),
      db.select().from(users),
      db.select().from(products),
      db.select().from(customers),
    ]);

  const [cat, retRaw, wasRaw, quoRaw, outboxRaw, todasLineas] = await Promise.all([
    db.select().from(categories).where(eq(categories.synced, false)),
    db.select().from(returns).where(eq(returns.synced, false)),
    db.select().from(wastage).where(eq(wastage.synced, false)),
    db.select().from(quotes).where(eq(quotes.synced, false)),
    db
      .select()
      .from(syncOutbox)
      .where(and(eq(syncOutbox.operacion, 'delete'), eq(syncOutbox.sincronizado, false))),
    db.select().from(saleItems),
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

  // Devoluciones: el precio se congela al de la línea vendida (venta+producto).
  const precioLinea = new Map(todasLineas.map((l) => [`${l.saleId}|${l.productId}`, l.precioUnit]));
  const devoluciones: ReturnRow[] = retRaw.map((r) => ({
    ...r,
    productoNombre: nombreProd.get(r.productId) ?? 'Producto',
    precioUnit: precioLinea.get(`${r.saleId}|${r.productId}`) ?? 0,
  }));

  const mermas: WastageRow[] = wasRaw.map((w) => ({
    ...w,
    productoNombre: nombreProd.get(w.productId) ?? 'Producto',
  }));

  // Cotizaciones: los ítems viven como JSON en la fila → parsearlos aquí.
  const cotizaciones: QuoteRow[] = quoRaw.map((q) => {
    let items: QuoteRow['items'] = [];
    try {
      const arr = JSON.parse(q.items) as unknown;
      if (Array.isArray(arr)) items = arr as QuoteRow['items'];
    } catch {
      /* JSON corrupto → cotización sube sin ítems */
    }
    return { ...q, items };
  });

  const deletions: Deletion[] = outboxRaw.map((o) => ({ tabla: o.tabla, id: o.payload }));

  const lote: LotePendiente = {
    paymentMethods: formasDeCobro,
    suppliers: su,
    customers: cu,
    products: p,
    sales: ventas,
    saleItems: lineas,
    expenses: e,
    credits: creditos,
    creditPayments: cp,
    categories: cat,
    returns: devoluciones,
    wastage: mermas,
    quotes: cotizaciones,
    deletions,
  };
  const total =
    formasDeCobro.length +
    su.length +
    cu.length +
    p.length +
    ventas.length +
    lineas.length +
    e.length +
    creditos.length +
    cp.length +
    cat.length +
    devoluciones.length +
    mermas.length +
    cotizaciones.length +
    deletions.length;
  return { lote, total };
}
