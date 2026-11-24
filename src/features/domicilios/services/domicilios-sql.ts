/**
 * PRP-033 · Fase 1 — EL SQL DE LOS DOMICILIOS (fuente única, como pedidos-sql.ts).
 *
 * Un domicilio es un PEDIDO sin mesa (tipo 'domicilio') con sus datos de
 * entrega en `domicilios` (migración 0024). Cada operación es SQL plano con
 * parámetros `?` en orden, y la condición que la protege va DENTRO de la misma
 * sentencia (nunca "leer y luego escribir"). La fase 2 (servidor local en Rust)
 * debe repetir ESTAS sentencias tal cual y en este orden.
 *
 * Tiempos en milisegundos (Date.now()).
 *
 * 1. CREAR (una transacción; la comanda se arma ANTES y viaja como parámetro):
 *    a) cliente nuevo → INSERT INTO customers; frecuente con otra dirección → UPDATE.
 *    b) INSERT INTO pedidos (tipo 'domicilio', mesa_id NULL, 'abierto').
 *    c) INSERT INTO domicilios (estado 'preparando').
 *    d) INSERT INTO comandas ('nueva', encabezado "DOMICILIO · María · 12:41").
 *    e) Cada plato: INSERT INTO pedido_items … 'enviado' SELECT … FROM products
 *       WHERE id = ? AND activo AND disponible hoy AND no es insumo
 *       → un plato que ya no está en la carta no se inserta…
 *    f) UPDATE comandas SET texto = (texto SOLO si quedaron ?n platos; si no, NULL)
 *       → …y el NOT NULL de texto tumba todo: nunca sale media comanda.
 * 2. DESPACHAR: UPDATE … estado 'en_calle', salio_at, base y valor_domicilio_de =
 *    (CASE tipo_domiciliario del usuario, ACTIVO) WHERE estado = 'preparando'.
 *    Si el usuario no es domiciliario, valor_domicilio_de sale NULL y el CHECK
 *    "despachado ⇔ domiciliario y de quién es el valor" tumba la sentencia.
 *    El valor queda CONGELADO: cambiar después el tipo del domiciliario no lo toca.
 * 3. NO ENTREGADO: estado 'no_entregado' + motivo, solo desde 'en_calle'/'entregado'.
 * 4. ANULAR (PIN de admin verificado antes): el UPDATE exige además un admin
 *    activo y un estado anulable. En la misma transacción: el pedido pasa a
 *    'anulado' y, si no había salido, se encola la comanda "ANULADO" a cocina.
 * 5. LIQUIDAR = cobrar-mesa (sales-repo, UNA transacción):
 *    a) sqlCerrarCuenta (pedidos-sql 5a): pedido 'cobrado' con ESTA venta.
 *    b) UPDATE domicilios SET 'liquidado' WHERE estado IN ('en_calle','entregado')
 *         AND su pedido quedó cobrado por ESTA venta.
 *    c) INSERT INTO sales (…, valor_domicilio = (SELECT … WHERE liquidado por ESTA venta))
 *       → si (a) o (b) no pasaron, sale NULL y el NOT NULL tumba la venta entera:
 *         liquidar dos veces NO crea dos ventas.
 * 6. CUADRAR: INSERT del cuadre + UPDATE domicilios SET cuadre_id WHERE id IN (los
 *    leídos) AND cuadre_id IS NULL AND terminado; luego el cuadre verifica que
 *    amarró EXACTAMENTE ?n (si no, domicilios = NULL → NOT NULL tumba todo):
 *    dos cuadres a la vez del mismo domicilio → uno gana.
 * 7. CONFIRMAR UNA TRANSFERENCIA (enganche del PRP-032, bandeja "Pagos recibidos"):
 *    UPDATE … pago_id WHERE pago_id IS NULL; `pago_id` es UNIQUE: un pago no
 *    confirma dos domicilios. En la fase 1 nadie la llama: toda transferencia
 *    queda "sin confirmar" y sale en rojo en el cuadre.
 */
import { sql, type SQL } from 'drizzle-orm';
import type { QueryConstruible } from '@/db';
import { sentencia } from '@/features/restaurante/services/pedidos-sql';

export interface ClienteDelDomicilio {
  /** id existente o el nuevo. */
  id: string;
  nuevo: boolean;
  nombre: string;
  telefono: string;
  direccion: string;
}

/** 1a. Guarda el cliente nuevo, o actualiza nombre/dirección del frecuente. */
export function sqlGuardarCliente(c: ClienteDelDomicilio, ahora: number): QueryConstruible {
  if (c.nuevo) {
    return sentencia(
      `INSERT INTO customers (id, nombre, telefono, direccion, catalogo_at, synced) VALUES (?, ?, ?, ?, ?, 0)`,
      [c.id, c.nombre, c.telefono, c.direccion, ahora]
    );
  }
  return sentencia(
    `UPDATE customers SET nombre = ?, direccion = ?, catalogo_at = ?, synced = 0
     WHERE id = ? AND (nombre IS NOT ? OR direccion IS NOT ?)`,
    [c.nombre, c.direccion, ahora, c.id, c.nombre, c.direccion]
  );
}

export interface NuevoDomicilio {
  id: string;
  pedidoId: string;
  comandaId: string;
  tomadoPor: string | null;
  clienteId: string | null;
  nombre: string;
  telefono: string;
  direccion: string;
  indicaciones: string | null;
  domiciliarioId: string | null;
  formaPago: 'efectivo' | 'transferencia';
  metodoPagoId: string | null;
  pagaCon: number | null;
  baseCambio: number;
  valorDomicilio: number;
  /** Texto ya armado de la comanda (lib/comanda.ts). */
  texto: string;
  platos: PlatoDomicilio[];
}

export interface PlatoDomicilio {
  id: string;
  productId: string;
  cantidad: number;
  precioUnit: number;
  detalle: string | null;
  nota: string | null;
}

/** 1b–1f. Pedido + domicilio + comanda + platos enviados, o nada. */
export function sqlCrearDomicilio(d: NuevoDomicilio, ahora: number): QueryConstruible[] {
  const pedido = sentencia(
    `INSERT INTO pedidos (id, mesa_id, mesero_id, estado, abierto_at, tipo) VALUES (?, NULL, ?, 'abierto', ?, 'domicilio')`,
    [d.pedidoId, d.tomadoPor, ahora]
  );
  const domicilio = sentencia(
    `INSERT INTO domicilios (id, pedido_id, cliente_id, nombre, telefono, direccion, indicaciones, domiciliario_id,
       forma_pago, metodo_pago_id, paga_con, base_cambio, valor_domicilio, estado, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'preparando', ?)`,
    [
      d.id, d.pedidoId, d.clienteId, d.nombre, d.telefono, d.direccion, d.indicaciones, d.domiciliarioId,
      d.formaPago, d.metodoPagoId, d.pagaCon, d.baseCambio, d.valorDomicilio, ahora,
    ]
  );
  const comanda = sentencia(
    `INSERT INTO comandas (id, pedido_id, tipo, texto, created_at) VALUES (?, ?, 'nueva', ?, ?)`,
    [d.comandaId, d.pedidoId, d.texto, ahora]
  );
  const platos = d.platos.map((p) =>
    sentencia(
      `INSERT INTO pedido_items (id, pedido_id, product_id, cantidad, precio_unit, detalle, nota, estado, enviado_at, comanda_id, created_at)
       SELECT ?, ?, id, ?, ?, ?, ?, 'enviado', ?, ?, ? FROM products
       WHERE id = ? AND activo = 1 AND disponible_hoy = 1 AND es_insumo = 0`,
      [p.id, d.pedidoId, p.cantidad, p.precioUnit, p.detalle, p.nota, ahora, d.comandaId, ahora, p.productId]
    )
  );
  const verificar = sentencia(
    `UPDATE comandas SET texto = (SELECT ? WHERE (SELECT COUNT(*) FROM pedido_items WHERE comanda_id = ?) = ?)
     WHERE id = ?`,
    [d.texto, d.comandaId, d.platos.length, d.comandaId]
  );
  return [pedido, domicilio, comanda, ...platos, verificar];
}

/** 2. Sale a la calle con su domiciliario; congela de quién es el valor del domicilio. */
export const sqlDespachar = (id: string, domiciliarioId: string, baseCambio: number, ahora: number) =>
  sentencia(
    `UPDATE domicilios SET estado = 'en_calle', domiciliario_id = ?, base_cambio = ?, salio_at = ?,
       valor_domicilio_de = (SELECT CASE tipo_domiciliario WHEN 'fijo' THEN 'negocio' WHEN 'externo' THEN 'domiciliario' END
                             FROM users WHERE id = ? AND activo = 1)
     WHERE id = ? AND estado = 'preparando'`,
    [domiciliarioId, baseCambio, ahora, domiciliarioId, id]
  );

/** 3. El cliente no recibió: vuelve con el pedido (se anula luego con PIN). */
export const sqlNoEntregado = (id: string, motivo: string) =>
  sentencia(
    `UPDATE domicilios SET estado = 'no_entregado', motivo = ? WHERE id = ? AND estado IN ('en_calle', 'entregado')`,
    [motivo, id]
  );

/** 4. Anular con un admin activo: el domicilio, su pedido y (si no salió) la comanda ANULADO. */
export function sqlAnular(id: string, adminId: string, motivo: string, texto: string | null, comandaId: string, ahora: number) {
  const anular = sentencia(
    `UPDATE domicilios SET estado = 'anulado', anulado_por = ?, motivo = ?, anulado_at = ?
     WHERE id = ? AND estado IN ('preparando', 'en_calle', 'no_entregado')
       AND EXISTS (SELECT 1 FROM users WHERE id = ? AND rol = 'admin' AND activo = 1)`,
    [adminId, motivo, ahora, id, adminId]
  );
  const esta = `SELECT pedido_id FROM domicilios WHERE id = ? AND estado = 'anulado' AND anulado_por = ? AND anulado_at = ?`;
  const pedido = sentencia(
    `UPDATE pedidos SET estado = 'anulado', cerrado_at = ? WHERE id = (${esta}) AND estado = 'abierto'`,
    [ahora, id, adminId, ahora]
  );
  if (!texto) return [anular, pedido];
  const comanda = sentencia(
    `INSERT INTO comandas (id, pedido_id, tipo, texto, created_at)
     SELECT ?, pedido_id, 'anulado', ?, ? FROM domicilios
     WHERE id = ? AND estado = 'anulado' AND anulado_por = ? AND anulado_at = ? AND salio_at IS NULL`,
    [comandaId, texto, ahora, id, adminId, ahora]
  );
  return [anular, pedido, comanda];
}

/** 5b. Liquidado por ESTA venta (va después de sqlCerrarCuenta y antes del INSERT de la venta). */
export const sqlMarcarLiquidado = (id: string, ventaId: string, metodoPagoId: string | null, ahora: number) =>
  sentencia(
    `UPDATE domicilios SET estado = 'liquidado', liquidado_at = ?, entregado_at = COALESCE(entregado_at, ?),
       metodo_pago_id = COALESCE(?, metodo_pago_id)
     WHERE id = ? AND estado IN ('en_calle', 'entregado')
       AND pedido_id IN (SELECT id FROM pedidos WHERE venta_id = ? AND estado = 'cobrado')`,
    [ahora, ahora, metodoPagoId, id, ventaId]
  );

/** 5c. `sales.valor_domicilio`: el del domicilio SOLO si quedó liquidado por esta venta; si no, NULL. */
export const sqlValorDomicilioDeLaVenta = (id: string, ventaId: string): SQL =>
  sql`(SELECT valor_domicilio FROM domicilios WHERE id = ${id} AND estado = 'liquidado'
       AND pedido_id IN (SELECT id FROM pedidos WHERE venta_id = ${ventaId}))`;

export interface NuevoCuadre {
  id: string;
  domiciliarioId: string;
  domicilioIds: string[];
  base: number;
  efectivoCobrado: number;
  pagoDomiciliario: number;
  efectivoEsperado: number;
  efectivoEntregado: number;
  transferencias: number;
  transferenciasSinConfirmar: number;
  cerradoPor: string | null;
}

/** 6. El cuadre y los domicilios que cierra, o nada. */
export function sqlCuadrar(c: NuevoCuadre, ahora: number): QueryConstruible[] {
  const n = c.domicilioIds.length;
  const insertar = sentencia(
    `INSERT INTO cuadres_domiciliario (id, domiciliario_id, domicilios, base, efectivo_cobrado, pago_domiciliario,
       efectivo_esperado, efectivo_entregado, diferencia, transferencias, transferencias_sin_confirmar, cerrado_por, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      c.id, c.domiciliarioId, n, c.base, c.efectivoCobrado, c.pagoDomiciliario, c.efectivoEsperado,
      c.efectivoEntregado, c.efectivoEntregado - c.efectivoEsperado, c.transferencias,
      c.transferenciasSinConfirmar, c.cerradoPor, ahora,
    ]
  );
  const amarrar = sentencia(
    `UPDATE domicilios SET cuadre_id = ?
     WHERE id IN (${c.domicilioIds.map(() => '?').join(', ')}) AND domiciliario_id = ? AND cuadre_id IS NULL
       AND estado IN ('liquidado', 'anulado') AND salio_at IS NOT NULL`,
    [c.id, ...c.domicilioIds, c.domiciliarioId]
  );
  const verificar = sentencia(
    `UPDATE cuadres_domiciliario SET domicilios = (SELECT ? WHERE (SELECT COUNT(*) FROM domicilios WHERE cuadre_id = ?) = ?)
     WHERE id = ?`,
    [n, c.id, n, c.id]
  );
  return [insertar, amarrar, verificar];
}

/** 7. Enganche PRP-032: el pago del confirmador que confirma ESTA transferencia (una sola vez). */
export const sqlConfirmarTransferencia = (id: string, pagoId: string, por: 'auto' | 'domiciliario' | 'cajero') =>
  sentencia(
    `UPDATE domicilios SET pago_id = ?, pago_confirmado_por = ?
     WHERE id = ? AND forma_pago = 'transferencia' AND pago_id IS NULL AND estado <> 'anulado'`,
    [pagoId, por, id]
  );
