/**
 * PRP-030 · Fase 3 — EL SQL DE LAS CUENTAS DE MESA (fuente única).
 *
 * Cada operación es SQL plano con parámetros `?` en orden, y la condición que
 * la protege va DENTRO de la misma sentencia (nunca "leer y luego escribir").
 * En la fase 5 el servidor local en Rust (sqlx, misma base) escribirá estas
 * mismas tablas para los meseros: debe repetir ESTAS sentencias tal cual, en el
 * mismo orden y dentro de una transacción (como `aplicar_transaccion`).
 *
 * Tiempos: `pedidos.*_at` y `pedido_items.*_at` en milisegundos (Date.now()).
 *
 * 1. AGREGAR UN PLATO A UNA MESA (abre la cuenta si no hay) — una transacción:
 *    a) INSERT INTO pedidos (id, mesa_id, mesero_id, estado, abierto_at)
 *         SELECT ?nuevoId, id, ?meseroId, 'abierto', ?ahora FROM mesas WHERE id = ?mesaId AND activa = 1
 *         ON CONFLICT (mesa_id) WHERE estado = 'abierto' DO NOTHING
 *       → si la mesa ya tiene cuenta abierta no hace nada (el índice único
 *         parcial `pedidos_mesa_abierta` decide: dos aperturas a la vez → una gana).
 *    b) INSERT INTO pedido_items (…, pedido_id, …) VALUES (…, (SELECT id FROM pedidos
 *         WHERE mesa_id = ?mesaId AND estado = 'abierto'), …, 'borrador', …)
 *       → si no hay cuenta abierta (mesa inactiva) pedido_id sale NULL y el
 *         NOT NULL tumba toda la transacción.
 * 2. BORRADORES: cantidad, nota y quitar solo `WHERE id = ? AND estado = 'borrador'`.
 * 3. ENVIAR A COCINA (fase 4) — una transacción; el texto de la comanda se arma
 *    ANTES con los borradores leídos (lib/comanda.ts) y viaja como parámetro:
 *    a) INSERT INTO comandas (id, pedido_id, tipo, texto, created_at)
 *         SELECT ?, id, ?tipo, ?texto, ?ahora FROM pedidos WHERE id = ?pedido AND estado = 'abierto'
 *           AND EXISTS (lo que ya recibió la cocina) = ?cocinaYaRecibio
 *       → si la cuenta se cerró, o el tipo nueva/adición ya no es cierto, no inserta…
 *    b) Por cada plato leído: UPDATE pedido_items SET estado = 'enviado', enviado_at, comanda_id = ?comanda
 *         WHERE id = ? AND pedido_id = ? AND estado = 'borrador' AND cantidad = ? AND nota IS ?
 *       → …y entonces la llave foránea de comanda_id tumba la transacción. Un plato
 *         que cambió (cantidad/nota) o se quitó no se toca; uno que llegó después
 *         se queda en borrador para el siguiente envío (no sale en esta comanda).
 *    c) UPDATE comandas SET texto = (texto SOLO si salieron ?n platos; si no, NULL)
 *       → el NOT NULL de texto tumba todo si algún plato leído ya no era igual:
 *         la comanda impresa dice EXACTAMENTE lo que quedó enviado.
 *    Después del commit: comando Tauri `despertar_impresion` (el trabajador Rust
 *    imprime ya; si no llega, igual lo toma en su vuelta de ~2 s).
 * 4. ANULAR UN ENVIADO: el PIN se verifica antes (PBKDF2); el UPDATE exige además
 *    que `anulado_por` sea un admin activo y que la cuenta siga abierta. La tabla
 *    tiene CHECK: un anulado sin quién/motivo/cuándo no se puede guardar.
 *    En la MISMA transacción (fase 4): INSERT de la comanda 'anulado' SELECT … FROM
 *    pedido_items WHERE id = ? AND estado = 'anulado' AND anulado_por = ? AND anulado_at = ?ahora
 *    → solo se encola si ESTA anulación pasó.
 * 5. COBRAR (dentro de la transacción de la venta, `registrarVenta`):
 *    a) UPDATE pedidos SET estado = 'cobrado', venta_id = ?venta, cerrado_at = ?ahora
 *         WHERE id = ?pedido AND estado = 'abierto'
 *           AND (platos vivos) = ?conteo AND (suma de lo que se cobra) = ?subtotal
 *       → si otro ya la cobró, o la cuenta cambió desde que se leyó, no toca nada…
 *    b) INSERT INTO sales (…, propina) VALUES (…, (SELECT ?propina FROM pedidos
 *         WHERE id = ?pedido AND estado = 'cobrado' AND venta_id = ?venta))
 *       → …y entonces la propina sale NULL: el NOT NULL tumba la venta entera.
 *    c) Lo no enviado que NO se cobra se borra (solo borradores de esta cuenta).
 *    `pedidos.venta_id` es DEFERRABLE: (a) corre antes de que exista la venta.
 * 6. LIBERAR (cuenta abierta por error / todo anulado): estado = 'anulado' solo si
 *    no tiene platos enviados vivos.
 * 7. CAMBIAR DE MESA: UPDATE mesa_id; el índice único impide caer en una ocupada.
 * 8. REIMPRIMIR (fase 4): INSERT de una COPIA pendiente (copia_de = original),
 *    solo si nada de ese papel (original ni copias) espera en la cola vigente:
 *    dos clics seguidos no sacan dos papeles.
 */
import { sql, type SQL } from 'drizzle-orm';
import type { QueryConstruible } from '@/db';

/** Una sentencia SQL cruda lista para `ejecutarTransaccion` (y para copiar en Rust). */
export function sentencia(sql: string, params: unknown[]): QueryConstruible {
  return { toSQL: () => ({ sql, params }) };
}

const ABIERTA = "SELECT id FROM pedidos WHERE mesa_id = ? AND estado = 'abierto'";

/** 1a. Abre la cuenta de la mesa si no tiene una abierta (si ya la tiene, no hace nada). */
export const sqlAbrirCuenta = (pedidoId: string, mesaId: string, meseroId: string | null, ahora: number) =>
  sentencia(
    `INSERT INTO pedidos (id, mesa_id, mesero_id, estado, abierto_at)
     SELECT ?, id, ?, 'abierto', ? FROM mesas WHERE id = ? AND activa = 1
     ON CONFLICT (mesa_id) WHERE estado = 'abierto' DO NOTHING`,
    [pedidoId, meseroId, ahora, mesaId]
  );

export interface NuevoItem {
  id: string;
  mesaId: string;
  productId: string;
  cantidad: number;
  precioUnit: number;
  detalle: string | null;
  nota: string | null;
}

/** 1b. Agrega un plato en 'borrador' a la cuenta abierta de la mesa. */
export const sqlAgregarItem = (it: NuevoItem, ahora: number) =>
  sentencia(
    `INSERT INTO pedido_items (id, pedido_id, product_id, cantidad, precio_unit, detalle, nota, estado, created_at)
     VALUES (?, (${ABIERTA}), ?, ?, ?, ?, ?, 'borrador', ?)`,
    [it.id, it.mesaId, it.productId, it.cantidad, it.precioUnit, it.detalle, it.nota, ahora]
  );

/** 2. Borradores: se cambian y se quitan libres (lo enviado, no). */
export const sqlCantidadBorrador = (itemId: string, cantidad: number) =>
  sentencia("UPDATE pedido_items SET cantidad = ? WHERE id = ? AND estado = 'borrador'", [cantidad, itemId]);
export const sqlNotaBorrador = (itemId: string, nota: string | null) =>
  sentencia("UPDATE pedido_items SET nota = ? WHERE id = ? AND estado = 'borrador'", [nota, itemId]);
export const sqlQuitarBorrador = (itemId: string) =>
  sentencia("DELETE FROM pedido_items WHERE id = ? AND estado = 'borrador'", [itemId]);

/** Un borrador tal como se leyó para armar la comanda. */
export interface BorradorLeido {
  id: string;
  cantidad: number;
  nota: string | null;
}

export interface EnvioACocina {
  pedidoId: string;
  comandaId: string;
  tipo: 'nueva' | 'adicion';
  texto: string;
  platos: BorradorLeido[];
}

/** 3. Enviar a cocina: comanda + platos enviados, o nada (ver 3a–3c arriba). */
export function sqlEnviarConComanda(e: EnvioACocina, ahora: number): QueryConstruible[] {
  const insertar = sentencia(
    `INSERT INTO comandas (id, pedido_id, tipo, texto, created_at)
     SELECT ?, id, ?, ?, ? FROM pedidos WHERE id = ? AND estado = 'abierto'
       AND EXISTS (SELECT 1 FROM pedido_items WHERE pedido_id = ? AND estado <> 'borrador') = ?`,
    [e.comandaId, e.tipo, e.texto, ahora, e.pedidoId, e.pedidoId, e.tipo === 'adicion' ? 1 : 0]
  );
  const enviar = e.platos.map((p) =>
    sentencia(
      `UPDATE pedido_items SET estado = 'enviado', enviado_at = ?, comanda_id = ?
       WHERE id = ? AND pedido_id = ? AND estado = 'borrador' AND cantidad = ? AND nota IS ?`,
      [ahora, e.comandaId, p.id, e.pedidoId, p.cantidad, p.nota]
    )
  );
  const verificar = sentencia(
    `UPDATE comandas SET texto = (SELECT ? WHERE (SELECT COUNT(*) FROM pedido_items WHERE comanda_id = ?) = ?)
     WHERE id = ?`,
    [e.texto, e.comandaId, e.platos.length, e.comandaId]
  );
  return [insertar, ...enviar, verificar];
}

/** 4. Anular un plato enviado: solo con un admin activo y con la cuenta abierta. */
export const sqlAnular = (itemId: string, adminId: string, motivo: string, ahora: number) =>
  sentencia(
    `UPDATE pedido_items SET estado = 'anulado', anulado_por = ?, motivo_anulacion = ?, anulado_at = ?
     WHERE id = ? AND estado = 'enviado'
       AND EXISTS (SELECT 1 FROM users WHERE id = ? AND rol = 'admin' AND activo = 1)
       AND pedido_id IN (SELECT id FROM pedidos WHERE estado = 'abierto')`,
    [adminId, motivo, ahora, itemId, adminId]
  );

/** 4 (fase 4). Encola la comanda 'anulado' SOLO si esta anulación (admin + instante) pasó. */
export const sqlComandaAnulado = (comandaId: string, itemId: string, adminId: string, texto: string, ahora: number) =>
  sentencia(
    `INSERT INTO comandas (id, pedido_id, tipo, texto, created_at)
     SELECT ?, pedido_id, 'anulado', ?, ? FROM pedido_items
     WHERE id = ? AND estado = 'anulado' AND anulado_por = ? AND anulado_at = ?`,
    [comandaId, texto, ahora, itemId, adminId, ahora]
  );

/** Lo que el cobro leyó de la cuenta: si cambió, el cobro no pasa. */
export interface VentaDeMesa {
  pedidoId: string;
  mesaNombre: string;
  meseroNombre: string | null;
  propina: number;
  /** Platos vivos (no anulados) que tenía la cuenta al leerla. */
  conteo: number;
  /** Suma de lo que se cobra (enviados, y borradores si se incluyen). */
  subtotal: number;
  incluirBorradores: boolean;
}

/** 5a + 5c. Cierra la cuenta como cobrada por ESTA venta (van ANTES del INSERT de la venta). */
export function sqlCerrarCuenta(m: VentaDeMesa, ventaId: string, ahora: number): QueryConstruible[] {
  const incluir = m.incluirBorradores ? 1 : 0;
  const cerrar = sentencia(
    `UPDATE pedidos SET estado = 'cobrado', venta_id = ?, cerrado_at = ?
     WHERE id = ? AND estado = 'abierto'
       AND (SELECT COUNT(*) FROM pedido_items WHERE pedido_id = ? AND estado <> 'anulado') = ?
       AND (SELECT ROUND(COALESCE(SUM(cantidad * precio_unit), 0), 2) FROM pedido_items
            WHERE pedido_id = ? AND (estado = 'enviado' OR (? = 1 AND estado = 'borrador'))) = ROUND(?, 2)`,
    [ventaId, ahora, m.pedidoId, m.pedidoId, m.conteo, m.pedidoId, incluir, m.subtotal]
  );
  if (m.incluirBorradores) return [cerrar];
  const borrarNoEnviado = sentencia(
    `DELETE FROM pedido_items WHERE estado = 'borrador'
       AND pedido_id = (SELECT id FROM pedidos WHERE id = ? AND venta_id = ?)`,
    [m.pedidoId, ventaId]
  );
  return [cerrar, borrarNoEnviado];
}

/**
 * 5b. Valor de `sales.propina`: la propina SOLO si la cuenta quedó cobrada por
 * esta venta; si no, NULL → el NOT NULL de la columna aborta la transacción.
 */
export const sqlPropinaDeLaCuenta = (pedidoId: string, ventaId: string, propina: number): SQL =>
  sql`(SELECT ${propina} FROM pedidos WHERE id = ${pedidoId} AND estado = 'cobrado' AND venta_id = ${ventaId})`;

/** 6. Liberar la mesa: anula la cuenta si no tiene platos enviados. */
export const sqlLiberar = (pedidoId: string, ahora: number) =>
  sentencia(
    `UPDATE pedidos SET estado = 'anulado', cerrado_at = ?
     WHERE id = ? AND estado = 'abierto'
       AND NOT EXISTS (SELECT 1 FROM pedido_items WHERE pedido_id = pedidos.id AND estado = 'enviado')`,
    [ahora, pedidoId]
  );

/** 7. Cambiar la cuenta a otra mesa activa (si está ocupada, el índice único lo impide). */
export const sqlMoverCuenta = (pedidoId: string, mesaDestino: string) =>
  sentencia(
    `UPDATE pedidos SET mesa_id = ?
     WHERE id = ? AND estado = 'abierto' AND EXISTS (SELECT 1 FROM mesas WHERE id = ? AND activa = 1)`,
    [mesaDestino, pedidoId, mesaDestino]
  );

/**
 * 8. Reimprimir: copia pendiente del mismo papel (copia_de = el original, aunque
 * se reimprima una copia). Solo si NADA de ese papel (original ni copias) está
 * esperando en la cola vigente (desde `limiteCola`): dos clics no sacan dos papeles.
 */
export const sqlReimprimir = (copiaId: string, comandaId: string, ahora: number, limiteCola: number) =>
  sentencia(
    `INSERT INTO comandas (id, pedido_id, tipo, texto, copia_de, created_at)
     SELECT ?, pedido_id, tipo, texto, COALESCE(copia_de, id), ? FROM comandas c
     WHERE id = ?
       AND NOT EXISTS (SELECT 1 FROM comandas o
                       WHERE (o.id = COALESCE(c.copia_de, c.id) OR o.copia_de = COALESCE(c.copia_de, c.id))
                         AND o.impresa = 0 AND o.created_at >= ?)`,
    [copiaId, ahora, comandaId, limiteCola]
  );
