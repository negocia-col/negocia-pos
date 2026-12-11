import { getDb, ejecutarTransaccion, type QueryConstruible } from '@/db';
import { paymentMethods } from '@/db/schema';
import { anularFiado, fiadosDeLaBajada, type FiadoWeb } from './bajada-fiados';
import { esUnidad, type Unidad } from '@/features/inventario/lib/unidades';

/**
 * PRP-029 · Fase 4: aplica en la caja UNA página de la bajada, en UNA
 * transacción (catálogo, borrados, movimientos de stock y cursores juntos: o
 * todo, o nada; si falla, la misma página se vuelve a pedir).
 *
 * Reglas:
 * - Catálogo, "gana el último cambio": la fila local solo se pisa si la marca
 *   de la web es igual o más reciente (empate → gana la web). La condición va
 *   dentro del mismo INSERT … ON CONFLICT: una edición del cajero en medio no
 *   se pierde. El catálogo NUNCA toca el stock de un producto que ya existe.
 * - Producto nuevo de la web: nace con `stock_base` (el stock de la web menos
 *   los movimientos que esta bajada o las siguientes le van a sumar).
 * - Productos con variantes (tallas/colores): la caja no los vende. No se
 *   crean; si ya existían, se desactivan.
 * - Movimientos de stock: se suman una sola vez (tabla movimientos_web) y
 *   nunca bajan de 0. Un movimiento de un producto que la caja no tiene se
 *   ignora sin anotarlo: el producto llegará con un stock_base que ya lo cuenta.
 * - Borrados: un producto se desactiva (nunca se borra: tiene ventas). Lo demás
 *   se borra si nada local lo necesita; si no, se desactiva o se deja.
 * - Todo lo que baja queda como "ya subido": nunca vuelve a subir como cambio
 *   de la caja. Vendedores no se sincronizan.
 * - Fase 7: fiados y abonos de la web (`bajada-fiados.ts`); un fiado borrado en
 *   la web se anula.
 */

export interface ProductoWeb {
  id: string;
  nombre: string;
  codigo: string | null;
  costo: number;
  precio: number;
  minimo: number;
  categoria_id: string | null;
  proveedor_id: string | null;
  activo: boolean;
  variantes: boolean;
  catalogo_at: string;
  stock_base: number;
  /** PRP-030: false = plato. Una web vieja no lo manda: la caja deja lo que tenía (o 1 si es nuevo). */
  maneja_stock?: boolean;
  /** PRP-030 f7: insumo de cocina. Una web vieja no lo manda: la caja deja lo que tenía (o 0 si es nuevo). */
  es_insumo?: boolean;
  /** PRP-030 f7: unidad del insumo. Si no viene o no es válida, la caja deja la suya (o 'und'). */
  unidad?: string;
  /**
   * Foto del producto (URL del bucket de la web). null = sin foto. undefined = web vieja que no
   * la manda: la caja no toca la foto que ya tenía.
   */
  imagen?: string | null;
}
export interface CategoriaWeb { id: string; nombre: string; catalogo_at: string }
export interface ProveedorWeb {
  id: string; nombre: string; contacto: string | null; notas: string | null; catalogo_at: string;
}
export interface ClienteWeb {
  id: string; nombre: string; telefono: string | null; notas: string | null; catalogo_at: string;
}
export interface FormaWeb {
  id: string; nombre: string; tipo: string; referencia: string | null;
  activo: boolean; orden: number; catalogo_at: string;
}
export interface MovimientoWeb { id: string; product_id: string; delta: number; seq: number }
export interface BorradoWeb {
  tabla: 'products' | 'categories' | 'suppliers' | 'customers' | 'payment_methods' | 'credits';
  id: string;
  seq: number;
}
export interface CursorBajada {
  catalogo: number; stock: number; borrados: number; at: string | null;
  /** Fase 7: cursor de fiados. undefined = la web no lo manda (versión vieja): no se toca. */
  fiados?: number;
}

export interface PaginaBajada {
  productos: ProductoWeb[];
  categorias: CategoriaWeb[];
  proveedores: ProveedorWeb[];
  clientes: ClienteWeb[];
  formas: FormaWeb[];
  movimientos: MovimientoWeb[];
  borrados: BorradoWeb[];
  /** Fase 7: fiados (con sus abonos de fuera) de la web y de otras cajas. */
  fiados?: FiadoWeb[];
  cursor: CursorBajada;
  hay_mas: boolean;
}

export interface ResumenPagina {
  /** Filas de catálogo, movimientos y borrados recibidos (aunque no cambiaran nada). */
  recibidos: number;
  /** Formas de cobro que no se aplicaron porque su nombre ya lo usa otra forma de la caja. */
  formasEnConflicto: string[];
}

const TIPOS = new Set(['efectivo', 'transferencia', 'tarjeta', 'fiado']);

/** Una sentencia SQL cruda para la transacción. */
const crudo = (sql: string, params: unknown[]): QueryConstruible => ({ toSQL: () => ({ sql, params }) });

/** Marca ISO de la web → ms. Inválida = 0 (pierde contra cualquier marca local). */
function ms(iso: string | null | undefined): number {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : 0;
}

const b = (v: boolean) => (v ? 1 : 0);

// La condición de "gana el último cambio" (empate → gana la web).
const GANA_WEB = (t: string) => `WHERE coalesce(${t}.catalogo_at, 0) <= excluded.catalogo_at`;

function categorias(filas: CategoriaWeb[]): QueryConstruible[] {
  return filas.map((c) =>
    crudo(
      'INSERT INTO categories (id, nombre, synced, catalogo_at) VALUES (?, ?, 1, ?) ' +
        'ON CONFLICT(id) DO UPDATE SET nombre = excluded.nombre, catalogo_at = excluded.catalogo_at, synced = 1 ' +
        GANA_WEB('categories'),
      [c.id, c.nombre, ms(c.catalogo_at)]
    )
  );
}

// La web guarda contacto y teléfono juntos ("Juan · 300…"): si lo que baja es
// exactamente lo que la caja subió, se conservan separados como están.
const COMPUESTO =
  "CASE WHEN suppliers.contacto IS NOT NULL AND suppliers.telefono IS NOT NULL " +
  "THEN suppliers.contacto || ' · ' || suppliers.telefono ELSE coalesce(suppliers.contacto, suppliers.telefono) END";

function proveedores(filas: ProveedorWeb[]): QueryConstruible[] {
  return filas.map((s) =>
    crudo(
      'INSERT INTO suppliers (id, nombre, contacto, telefono, notas, synced, catalogo_at) VALUES (?, ?, ?, NULL, ?, 1, ?) ' +
        'ON CONFLICT(id) DO UPDATE SET nombre = excluded.nombre, notas = excluded.notas, ' +
        `telefono = CASE WHEN excluded.contacto IS (${COMPUESTO}) THEN suppliers.telefono ELSE NULL END, ` +
        `contacto = CASE WHEN excluded.contacto IS (${COMPUESTO}) THEN suppliers.contacto ELSE excluded.contacto END, ` +
        'catalogo_at = excluded.catalogo_at, synced = 1 ' +
        GANA_WEB('suppliers'),
      [s.id, s.nombre, s.contacto, s.notas, ms(s.catalogo_at)]
    )
  );
}

function clientes(filas: ClienteWeb[]): QueryConstruible[] {
  // La dirección solo existe en la caja: no se toca.
  return filas.map((c) =>
    crudo(
      'INSERT INTO customers (id, nombre, telefono, notas, synced, catalogo_at) VALUES (?, ?, ?, ?, 1, ?) ' +
        'ON CONFLICT(id) DO UPDATE SET nombre = excluded.nombre, telefono = excluded.telefono, ' +
        'notas = excluded.notas, catalogo_at = excluded.catalogo_at, synced = 1 ' +
        GANA_WEB('customers'),
      [c.id, c.nombre, c.telefono, c.notas, ms(c.catalogo_at)]
    )
  );
}

/**
 * Formas de cobro. La caja tiene un índice único por nombre: una forma de la
 * web cuyo nombre ya usa OTRA forma de la caja no se aplica (tumbaría la página
 * entera); queda reportada. `predeterminado` no viaja (es de cada pantalla).
 */
async function formas(filas: FormaWeb[]): Promise<{ qs: QueryConstruible[]; conflicto: string[] }> {
  if (!filas.length) return { qs: [], conflicto: [] };
  const locales = await getDb().select({ id: paymentMethods.id, nombre: paymentMethods.nombre }).from(paymentMethods);
  const duenoDe = new Map(locales.map((f) => [f.nombre, f.id]));
  const qs: QueryConstruible[] = [];
  const conflicto: string[] = [];
  for (const f of filas) {
    const dueno = duenoDe.get(f.nombre);
    if ((dueno && dueno !== f.id) || !TIPOS.has(f.tipo)) {
      conflicto.push(f.nombre);
      continue;
    }
    duenoDe.set(f.nombre, f.id);
    qs.push(
      crudo(
        'INSERT INTO payment_methods (id, nombre, tipo, referencia, activo, predeterminado, orden, updated_at, synced, catalogo_at) ' +
          'VALUES (?, ?, ?, ?, ?, 0, ?, ?, 1, ?) ' +
          'ON CONFLICT(id) DO UPDATE SET nombre = excluded.nombre, tipo = excluded.tipo, referencia = excluded.referencia, ' +
          'activo = excluded.activo, orden = excluded.orden, catalogo_at = excluded.catalogo_at, synced = 1, ' +
          'predeterminado = CASE WHEN excluded.activo = 0 THEN 0 ELSE payment_methods.predeterminado END ' +
          GANA_WEB('payment_methods'),
        [f.id, f.nombre, f.tipo, f.referencia, b(f.activo), f.orden, Math.floor(Date.now() / 1000), ms(f.catalogo_at)]
      )
    );
  }
  return { qs, conflicto };
}

/** maneja_stock de la web → 1/0, o null si no vino (web vieja). */
const manejaStock = (p: ProductoWeb): number | null =>
  typeof p.maneja_stock === 'boolean' ? b(p.maneja_stock) : null;

/** es_insumo de la web → 1/0, o null si no vino (web vieja). */
const esInsumo = (p: ProductoWeb): number | null => (typeof p.es_insumo === 'boolean' ? b(p.es_insumo) : null);

/** Unidad de la web si es una de las 5; si no, null (la caja conserva la suya). */
const unidadWeb = (p: ProductoWeb): Unidad | null => (esUnidad(p.unidad) ? p.unidad : null);

/** La foto del producto: se guarda la URL; la descarga la hace aparte la sincronización. */
function fotoDe(p: ProductoWeb): QueryConstruible[] {
  if (p.variantes || p.imagen === undefined) return [];
  const url = typeof p.imagen === 'string' && p.imagen ? p.imagen : null;
  return [
    crudo(
      'INSERT INTO producto_foto (product_id, imagen_url) SELECT ?, ? WHERE EXISTS (SELECT 1 FROM products WHERE id = ?) ' +
        // Sin foto en la web: se borra también la copia. Con otra URL se conserva la vieja hasta bajar la nueva.
        'ON CONFLICT (product_id) DO UPDATE SET imagen_url = excluded.imagen_url, ' +
        'imagen_data = CASE WHEN excluded.imagen_url IS NULL THEN NULL ELSE imagen_data END',
      [p.id, url, p.id]
    ),
  ];
}

function productos(filas: ProductoWeb[]): QueryConstruible[] {
  const ahora = Math.floor(Date.now() / 1000);
  return filas.flatMap((p) => {
    if (p.variantes) {
      // Con tallas/colores: la caja no lo vende. Si ya estaba, sale de la venta.
      return [crudo('UPDATE products SET activo = 0 WHERE id = ?', [p.id])];
    }
    return [crudo(
      'INSERT INTO products (id, codigo_barras, nombre, categoria_id, proveedor_id, costo, precio, stock, stock_min, ' +
        'activo, created_at, synced, catalogo_at, maneja_stock, es_insumo, unidad) VALUES (?, ?, ?, ' +
        '(SELECT id FROM categories WHERE id = ?), (SELECT id FROM suppliers WHERE id = ?), ?, ?, ?, ?, ?, ?, 1, ?, ' +
        // Un insumo nuevo de la web nace manejando stock.
        "CASE WHEN coalesce(?, 0) = 1 THEN 1 ELSE coalesce(?, 1) END, coalesce(?, 0), coalesce(?, 'und')) " +
        // El stock NO está en el SET: un producto que ya existe conserva el suyo.
        'ON CONFLICT(id) DO UPDATE SET codigo_barras = excluded.codigo_barras, nombre = excluded.nombre, ' +
        'categoria_id = excluded.categoria_id, proveedor_id = excluded.proveedor_id, costo = excluded.costo, ' +
        'precio = excluded.precio, stock_min = excluded.stock_min, activo = excluded.activo, ' +
        // Sin maneja_stock en lo que baja (web vieja) se conserva el de la caja.
        // PRP-030 f6/f7: un insumo SIEMPRE lleva inventario. El "es insumo" que
        // vale es el de la web si lo manda (f7); si no (web vieja), el de la caja.
        'maneja_stock = CASE WHEN excluded.es_insumo = 1 OR (? IS NULL AND products.es_insumo = 1) THEN 1 ' +
        'ELSE coalesce(?, products.maneja_stock) END, ' +
        'es_insumo = CASE WHEN ? IS NULL THEN products.es_insumo ELSE excluded.es_insumo END, ' +
        'unidad = CASE WHEN ? IS NULL THEN products.unidad ELSE excluded.unidad END, ' +
        'catalogo_at = excluded.catalogo_at, synced = 1 ' +
        GANA_WEB('products'),
      [
        p.id, p.codigo, p.nombre, p.categoria_id, p.proveedor_id, p.costo, p.precio,
        Math.max(0, Math.trunc(p.stock_base ?? 0)), p.minimo, b(p.activo), ahora, ms(p.catalogo_at),
        esInsumo(p), manejaStock(p), esInsumo(p), unidadWeb(p),
        esInsumo(p), manejaStock(p), esInsumo(p), unidadWeb(p),
      ]
    ), ...fotoDe(p)];
  });
}

function borrados(filas: BorradoWeb[]): QueryConstruible[] {
  const qs: QueryConstruible[] = [];
  for (const d of filas) {
    switch (d.tabla) {
      case 'products':
        // Tiene ventas, devoluciones y movimientos: se desactiva, no se borra.
        qs.push(crudo('UPDATE products SET activo = 0 WHERE id = ?', [d.id]));
        break;
      case 'categories':
        qs.push(
          crudo('UPDATE products SET categoria_id = NULL WHERE categoria_id = ?', [d.id]),
          crudo('DELETE FROM categories WHERE id = ?', [d.id])
        );
        break;
      case 'suppliers':
        qs.push(
          crudo('UPDATE products SET proveedor_id = NULL WHERE proveedor_id = ?', [d.id]),
          crudo('DELETE FROM suppliers WHERE id = ?', [d.id])
        );
        break;
      case 'customers': {
        // Con fiados se queda: el crédito necesita saber a quién le cobra.
        const sinFiados = 'NOT EXISTS (SELECT 1 FROM credits WHERE cliente_id = ?)';
        qs.push(
          crudo(`UPDATE sales SET cliente_id = NULL WHERE cliente_id = ? AND ${sinFiados}`, [d.id, d.id]),
          crudo(`DELETE FROM customers WHERE id = ? AND ${sinFiados}`, [d.id, d.id])
        );
        break;
      }
      case 'payment_methods':
        // Usada en ventas o gastos: se desactiva (la historia sabe cómo se pagó).
        qs.push(
          crudo('UPDATE payment_methods SET activo = 0, predeterminado = 0 WHERE id = ?', [d.id]),
          crudo(
            'DELETE FROM payment_methods WHERE id = ? ' +
              'AND NOT EXISTS (SELECT 1 FROM sales WHERE metodo_pago_id = ?) ' +
              'AND NOT EXISTS (SELECT 1 FROM expenses WHERE metodo_pago_id = ?)',
            [d.id, d.id, d.id]
          )
        );
        break;
      case 'credits':
        // Fase 7: el dueño lo borró en la web → ya no se cobra.
        qs.push(...anularFiado(d.id));
        break;
    }
  }
  return qs;
}

function movimientos(filas: MovimientoWeb[]): QueryConstruible[] {
  const ahora = Date.now();
  const vistos = new Set<string>();
  const qs: QueryConstruible[] = [];
  for (const m of filas) {
    if (vistos.has(m.id) || !Number.isFinite(m.delta)) continue;
    vistos.add(m.id);
    // Primero el stock (solo si este movimiento no se había sumado), luego la
    // anotación. Mismo orden dentro de la transacción: suma una sola vez.
    qs.push(
      crudo(
        'UPDATE products SET stock = max(0, stock + ?) WHERE id = ? ' +
          'AND NOT EXISTS (SELECT 1 FROM movimientos_web WHERE id = ?)',
        [m.delta, m.product_id, m.id]
      ),
      crudo(
        'INSERT OR IGNORE INTO movimientos_web (id, product_id, delta, seq, aplicado_at) ' +
          'SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM products WHERE id = ?)',
        [m.id, m.product_id, m.delta, m.seq ?? null, ahora, m.product_id]
      )
    );
  }
  return qs;
}

/** Aplica una página completa (y guarda sus cursores) en UNA transacción. */
export async function aplicarPagina(p: PaginaBajada): Promise<ResumenPagina> {
  const f = await formas(p.formas ?? []);
  const qs: QueryConstruible[] = [
    // Orden: lo que otros referencian va primero.
    ...categorias(p.categorias ?? []),
    ...proveedores(p.proveedores ?? []),
    ...clientes(p.clientes ?? []),
    ...f.qs,
    ...productos(p.productos ?? []),
    ...borrados(p.borrados ?? []),
    ...movimientos(p.movimientos ?? []),
    // Después de clientes y borrados: un fiado nuevo puede necesitar a su cliente.
    ...(await fiadosDeLaBajada(p.fiados ?? [])),
    crudo(
      'UPDATE cloud_link SET bajada_catalogo = ?, bajada_stock = ?, bajada_borrados = ?, bajada_at = ?, ' +
        'bajada_fiados = coalesce(?, bajada_fiados) WHERE id = 1',
      [p.cursor.catalogo, p.cursor.stock, p.cursor.borrados, p.cursor.at, p.cursor.fiados ?? null]
    ),
  ];
  await ejecutarTransaccion(qs);
  const recibidos =
    (p.productos?.length ?? 0) + (p.categorias?.length ?? 0) + (p.proveedores?.length ?? 0) +
    (p.clientes?.length ?? 0) + (p.formas?.length ?? 0) + (p.movimientos?.length ?? 0) + (p.borrados?.length ?? 0) +
    (p.fiados?.length ?? 0);
  return { recibidos, formasEnConflicto: f.conflicto };
}
