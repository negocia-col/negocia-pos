/**
 * Armado de tandas de subida. Función PURA (sin base de datos ni red): recibe
 * lo pendiente ya recolectado y lo reparte en envíos pequeños, en el orden en
 * que el servidor necesita las dependencias. Un solo POST con meses de
 * historia supera el límite del servidor (~4,5 MB) y fallaba siempre.
 */

/** Filas máximas por envío (una venta cuenta como ella + sus líneas). */
export const TOPE_FILAS = 300;

/** Tamaño de bloque para consultas con `IN (…)` (evita pasarse de parámetros). */
export const BLOQUE_IDS = 500;

/**
 * Orden de dependencias: formas de cobro → categorías, proveedores, clientes →
 * productos → ventas (con sus líneas) → créditos → abonos → gastos →
 * devoluciones → mermas → cotizaciones → borrados.
 * `saleItems` NO va aquí: viaja siempre dentro del grupo de su venta.
 */
export const ORDEN_TABLAS = [
  'paymentMethods',
  'categories',
  'suppliers',
  'customers',
  'products',
  'sales',
  'credits',
  'creditPayments',
  'expenses',
  'returns',
  'wastage',
  'quotes',
  'deletions',
] as const;

export interface EntradaLote {
  paymentMethods: unknown[];
  categories: unknown[];
  suppliers: unknown[];
  customers: unknown[];
  products: unknown[];
  sales: { id: string }[];
  saleItems: { saleId: string }[];
  credits: unknown[];
  creditPayments: unknown[];
  expenses: unknown[];
  returns: unknown[];
  wastage: unknown[];
  quotes: unknown[];
  deletions: unknown[];
}

export interface Tanda<L> {
  /** Solo trae las claves que tienen filas. */
  lote: Partial<L>;
  /** Filas que lleva (ventas + líneas + el resto). */
  filas: number;
}

/** Parte una lista en bloques de `n` elementos. */
export function partir<T>(lista: T[], n: number = BLOQUE_IDS): T[][] {
  const bloques: T[][] = [];
  for (let i = 0; i < lista.length; i += n) bloques.push(lista.slice(i, i + n));
  return bloques;
}

/**
 * Reparte el lote en tandas de máximo `tope` filas, respetando el orden de
 * dependencias. Una venta y sus líneas NUNCA se separan (el servidor solo
 * procesa las líneas si su venta va en el mismo envío); si una sola venta con
 * sus líneas supera el tope, va sola en su propia tanda. Las líneas cuya venta
 * no está en el lote se omiten: el recolector garantiza que no existan.
 * Lote vacío → [].
 */
export function armarTandas<L extends EntradaLote>(lote: L, tope: number = TOPE_FILAS): Tanda<L>[] {
  const lineasPorVenta = new Map<string, unknown[]>();
  for (const it of lote.saleItems) {
    const arr = lineasPorVenta.get(it.saleId);
    if (arr) arr.push(it);
    else lineasPorVenta.set(it.saleId, [it]);
  }

  const tandas: Tanda<L>[] = [];
  let actual: Record<string, unknown[]> = {};
  let filas = 0;

  const cerrar = () => {
    if (filas > 0) tandas.push({ lote: actual as Partial<L>, filas });
    actual = {};
    filas = 0;
  };
  const agregar = (peso: number, ...elementos: [string, unknown][]) => {
    if (filas > 0 && filas + peso > tope) cerrar();
    for (const [c, fila] of elementos) (actual[c] ??= []).push(fila);
    filas += peso;
  };

  for (const clave of ORDEN_TABLAS) {
    if (clave === 'sales') {
      for (const venta of lote.sales) {
        const lineas = lineasPorVenta.get(venta.id) ?? [];
        agregar(1 + lineas.length, ['sales', venta], ...lineas.map((l): [string, unknown] => ['saleItems', l]));
      }
      continue;
    }
    for (const fila of lote[clave]) agregar(1, [clave, fila]);
  }
  cerrar();
  return tandas;
}
