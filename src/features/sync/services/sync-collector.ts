import { and, eq, inArray, sql } from 'drizzle-orm';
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
  users,
  categories,
  returns,
  wastage,
  quotes,
  syncOutbox,
} from '@/db/schema';
import { partir } from '../lib/tandas';
import { contarMovimientosPendientes } from './sync-movimientos';

/**
 * Recolecta lo pendiente de subir. La mayoría va CRUDO (el servidor traduce).
 * Excepción: ventas, líneas y fiados se enriquecen con los NOMBRES (vendedor,
 * producto, cliente) porque la web los guarda como texto y el POS solo tiene
 * los ids — resolverlos aquí evita que el servidor adivine.
 * Las fechas (Date) se vuelven ISO al serializar a JSON.
 *
 * Estados de `synced`: 0 = pendiente, 1 = subido, 2 = "subiendo". Cualquier
 * edición en la app vuelve la fila a 0; por eso, al confirmar, solo pasa a 1 la
 * que SIGUE en 2 (si cambió en medio del envío, queda pendiente). Pendiente =
 * `synced <> 1` (0 o 2: un 2 que quedó colgado por un fallo se reintenta).
 * La columna es booleana en Drizzle, así que el 2 se lee/escribe con `sql` crudo.
 */

/** Tablas con `synced`, con la clave con que el servidor responde sus ids OK. */
export const TABLAS_SYNC = [
  { clave: 'payment_methods', tabla: paymentMethods },
  { clave: 'suppliers', tabla: suppliers },
  { clave: 'customers', tabla: customers },
  { clave: 'products', tabla: products },
  { clave: 'sales', tabla: sales },
  { clave: 'sale_items', tabla: saleItems },
  { clave: 'expenses', tabla: expenses },
  { clave: 'credits', tabla: credits },
  { clave: 'credit_payments', tabla: creditPayments },
  { clave: 'categories', tabla: categories },
  { clave: 'returns', tabla: returns },
  { clave: 'wastage', tabla: wastage },
  { clave: 'quotes', tabla: quotes },
] as const;

export type TablaSync = (typeof TABLAS_SYNC)[number]['tabla'];

/** SQL de "pendiente de subir" para una tabla. */
export const pendiente = (t: TablaSync) => sql`${t.synced} <> 1`;

/** PRP-030: la carta del día es solo de la caja; no viaja a la web. */
type ProductRow = Omit<typeof products.$inferSelect, 'disponibleHoy' | 'textoDelDia'>;
/**
 * PRP-032 (0029): la venta viaja cruda, así que `estadoPago`, `confirmadoPor`,
 * `confirmadoAt`, `confirmadoAdminId` y `formaEsperadaId` ya van en el envío; la
 * web hoy no los lee (su Zod los quita) y el contrato no cambia. Cambiar el
 * estado deja la venta pendiente de subir otra vez (upsert por línea): "cobrar
 * de otra forma" sí actualiza la forma de cobro en la web. PENDIENTE en la web:
 * leer `estadoPago` para no contar como cobrada una venta que espera su pago.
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
  products: ProductRow[];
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

/** Ejecuta `consulta` por bloques de ids (sin repetidos) y junta los resultados. */
async function porBloques<T>(
  ids: Iterable<string>,
  consulta: (bloque: string[]) => Promise<T[]>
): Promise<T[]> {
  const resultado: T[] = [];
  for (const bloque of partir([...new Set(ids)])) resultado.push(...(await consulta(bloque)));
  return resultado;
}

/** Cuántos registros esperan subir (COUNT por tabla; no carga filas), movimientos de stock incluidos. */
export async function contarPendientes(): Promise<number> {
  const db = getDb();
  const cuentas = await Promise.all([
    ...TABLAS_SYNC.map(async ({ tabla }) => {
      const r = await db
        .select({ n: sql<number>`count(*)` })
        .from(tabla)
        .where(pendiente(tabla));
      return Number(r[0]?.n ?? 0);
    }),
    (async () => {
      const r = await db
        .select({ n: sql<number>`count(*)` })
        .from(syncOutbox)
        .where(and(eq(syncOutbox.operacion, 'delete'), eq(syncOutbox.sincronizado, false)));
      return Number(r[0]?.n ?? 0);
    })(),
    contarMovimientosPendientes(),
  ]);
  return cuentas.reduce((a, n) => a + n, 0);
}

/**
 * Marca como "subiendo" (synced=2) todo lo pendiente (0 o 2), en UNA
 * transacción. Se hace ANTES de leer: así una edición posterior (que vuelve la
 * fila a 0) nunca se confunde con lo que se está enviando.
 */
async function marcarSubiendo(): Promise<void> {
  const db = getDb();
  const queries: QueryConstruible[] = TABLAS_SYNC.map(({ tabla }) =>
    db.update(tabla).set({ synced: sql`2` }).where(pendiente(tabla))
  );
  await ejecutarTransaccion(queries);
}

export async function recolectarPendientes(): Promise<Recoleccion> {
  const db = getDb();
  await marcarSubiendo();

  const [su, cu, p, formasDeCobro, ventasPend, lineasPend, e, cRaw, cp, cat, retRaw, wasRaw, quoRaw, outboxRaw] =
    await Promise.all([
      db.select().from(suppliers).where(pendiente(suppliers)),
      db.select().from(customers).where(pendiente(customers)),
      db.select().from(products).where(pendiente(products)),
      db.select().from(paymentMethods).where(pendiente(paymentMethods)),
      db.select().from(sales).where(pendiente(sales)),
      db.select().from(saleItems).where(pendiente(saleItems)),
      db.select().from(expenses).where(pendiente(expenses)),
      db.select().from(credits).where(pendiente(credits)),
      db.select().from(creditPayments).where(pendiente(creditPayments)),
      db.select().from(categories).where(pendiente(categories)),
      db.select().from(returns).where(pendiente(returns)),
      db.select().from(wastage).where(pendiente(wastage)),
      db.select().from(quotes).where(pendiente(quotes)),
      db
        .select()
        .from(syncOutbox)
        .where(and(eq(syncOutbox.operacion, 'delete'), eq(syncOutbox.sincronizado, false))),
    ]);

  // El servidor solo procesa las líneas si su venta va en el MISMO envío, y
  // hace upsert: (a) líneas pendientes cuya venta ya figura subida → se
  // reenvía esa venta; (b) venta pendiente cuyas líneas ya estaban subidas →
  // se reenvían sus líneas. Sin esto, esas filas no se confirmarían nunca.
  const idsVentas = new Set(ventasPend.map((v) => v.id));
  const ventasFaltantes = await porBloques(
    lineasPend.map((l) => l.saleId).filter((id) => !idsVentas.has(id)),
    (b) => db.select().from(sales).where(inArray(sales.id, b))
  );
  const ventasRaw = [...ventasPend, ...ventasFaltantes];
  const idsLineas = new Set(lineasPend.map((l) => l.id));
  const lineasDeVentasPend = await porBloques(
    ventasPend.map((v) => v.id),
    (b) => db.select().from(saleItems).where(inArray(saleItems.saleId, b))
  );
  const lineasRaw = [...lineasPend, ...lineasDeVentasPend.filter((l) => !idsLineas.has(l.id))];

  // Nombres: solo las filas de los ids que hacen falta (no los catálogos enteros).
  const [vendedores, productosNombre, clientes, lineasDeDevolucion] = await Promise.all([
    porBloques(
      ventasRaw.flatMap((v) => (v.vendedorId ? [v.vendedorId] : [])),
      (b) => db.select({ id: users.id, nombre: users.nombre }).from(users).where(inArray(users.id, b))
    ),
    porBloques(
      [...lineasRaw.map((l) => l.productId), ...retRaw.map((r) => r.productId), ...wasRaw.map((w) => w.productId)],
      (b) => db.select({ id: products.id, nombre: products.nombre }).from(products).where(inArray(products.id, b))
    ),
    porBloques(
      cRaw.flatMap((c) => (c.clienteId ? [c.clienteId] : [])),
      (b) =>
        db
          .select({ id: customers.id, nombre: customers.nombre, telefono: customers.telefono })
          .from(customers)
          .where(inArray(customers.id, b))
    ),
    // Devoluciones: el precio se congela al de la línea vendida (venta+producto).
    porBloques(
      retRaw.map((r) => r.saleId),
      (b) =>
        db
          .select({
            id: saleItems.id,
            saleId: saleItems.saleId,
            productId: saleItems.productId,
            precioUnit: saleItems.precioUnit,
          })
          .from(saleItems)
          .where(inArray(saleItems.saleId, b))
    ),
  ]);

  const nombreUser = new Map(vendedores.map((u) => [u.id, u.nombre]));
  const nombreProd = new Map(productosNombre.map((pr) => [pr.id, pr.nombre]));
  const clientePorId = new Map(clientes.map((c) => [c.id, c]));
  const precioLinea = new Map(lineasDeDevolucion.map((l) => [`${l.saleId}|${l.productId}`, l.precioUnit]));
  // PRP-030: con la línea guardada, el precio es el de ESA línea (el mismo plato
  // puede venir dos veces con opciones y precios distintos).
  const precioPorLinea = new Map(lineasDeDevolucion.map((l) => [l.id, l.precioUnit]));

  const ventas: SaleRow[] = ventasRaw.map((v) => ({
    ...v,
    vendedorNombre: v.vendedorId ? nombreUser.get(v.vendedorId) ?? null : null,
  }));
  const lineas: SaleItemRow[] = lineasRaw.map((it) => ({
    ...it,
    productoNombre: nombreProd.get(it.productId) ?? 'Producto',
  }));
  const creditos: CreditRow[] = cRaw.map((cr) => {
    const cl = cr.clienteId ? clientePorId.get(cr.clienteId) : undefined;
    return { ...cr, clienteNombre: cl?.nombre ?? 'Cliente', clienteTelefono: cl?.telefono ?? null };
  });
  const devoluciones: ReturnRow[] = retRaw.map((r) => ({
    ...r,
    productoNombre: nombreProd.get(r.productId) ?? 'Producto',
    precioUnit:
      (r.saleItemId ? precioPorLinea.get(r.saleItemId) : undefined) ??
      precioLinea.get(`${r.saleId}|${r.productId}`) ??
      0,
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
    products: p.map(({ disponibleHoy: _d, textoDelDia: _t, ...fila }) => fila),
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
