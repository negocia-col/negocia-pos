/**
 * PRP-032 · Fase 5b — EL SQL DE LOS PAGOS RECIBIDOS (migración 0028).
 *
 * Cada escritura lleva su condición DENTRO de la sentencia (nunca "leer y luego
 * escribir"): dos cruces a la vez, o el cajero y el cruce automático a la vez,
 * no pueden asignar el mismo pago ni la misma venta dos veces. Quien llama
 * relee la fila para saber si su sentencia ganó. Tiempos en ms.
 */
import type { QueryConstruible } from '@/db';
import { sentencia } from '@/features/restaurante/services/pedidos-sql';
import type { PagoWeb } from '../lib/cruce-pagos';

/** Un pago que llega con más de esto de viejo no se anuncia (primera bajada: 3 días de pagos). */
export const ANUNCIAR_HASTA_MS = 30 * 60_000;

/**
 * Guarda (o actualiza) un pago bajado de la web.
 * - Nuevo: se anuncia solo si es reciente y nadie lo asignó aún (si otra caja
 *   ya lo asignó, esa caja ya avisó).
 * - Repetido: si la web dice a qué venta quedó, gana la web (otra caja lo
 *   asignó); si la web no dice nada, se conserva lo de esta caja (puede estar
 *   esperando para subir). `anunciado` y `sin_venta` no se tocan.
 */
export const sqlGuardarPago = (p: PagoWeb, ahora: number): QueryConstruible =>
  sentencia(
    `INSERT INTO pagos_recibidos (id, banco, fuente, referencia, monto, remitente, recibido_en, forma_pos_id,
       venta_id, asignado_por, asignado_subido, anunciado, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       referencia = excluded.referencia,
       remitente = excluded.remitente,
       forma_pos_id = excluded.forma_pos_id,
       asignado_por = CASE WHEN excluded.venta_id IS NOT NULL THEN excluded.asignado_por ELSE pagos_recibidos.asignado_por END,
       asignado_subido = CASE WHEN excluded.venta_id IS NOT NULL THEN 1 ELSE pagos_recibidos.asignado_subido END,
       sin_venta = CASE WHEN excluded.venta_id IS NOT NULL THEN 0 ELSE pagos_recibidos.sin_venta END,
       venta_id = COALESCE(excluded.venta_id, pagos_recibidos.venta_id)`,
    [
      p.id, p.banco, p.fuente, p.referencia, p.monto, p.remitente, p.recibidoEn, p.formaPosId,
      p.venta, p.asignadoPor, p.venta ? 1 : 0,
      p.venta || p.recibidoEn < ahora - ANUNCIAR_HASTA_MS ? 1 : 0,
      ahora,
    ]
  );

export const sqlGuardarCursorPagos = (cursor: number): QueryConstruible =>
  sentencia('UPDATE cloud_link SET bajada_pagos = ? WHERE id = 1', [cursor]);

/**
 * Saldo de una venta (lo que pagó el cliente − los pagos ya asignados), en SQL.
 * Usa el parámetro de la venta dos veces. Una venta que no está en esta caja
 * da NULL: ninguna comparación con NULL pasa (no se asigna).
 */
const saldoSql = (venta: string) =>
  `((SELECT s.total + s.propina + s.valor_domicilio FROM sales s WHERE s.id = ${venta})
    - COALESCE((SELECT SUM(o.monto) FROM pagos_recibidos o WHERE o.venta_id = ${venta}), 0))`;

/**
 * Asigna el pago a la venta. Una venta puede tener VARIOS pagos (abono + resto).
 * La condición va sobre el SALDO dentro de la sentencia, así dos cruces a la
 * vez no pagan de más una venta:
 * - automático: solo si el pago es EXACTAMENTE el saldo de ese momento (y el
 *   cajero no lo marcó "sin venta");
 * - cajero: si a la venta le falta algo (puede pegar un abono menor, o uno
 *   mayor: "Asignar igual"; la venta queda con "pagó de más").
 */
export const sqlAsignarVenta = (pagoId: string, ventaId: string, por: 'auto' | 'cajero'): QueryConstruible =>
  sentencia(
    `UPDATE pagos_recibidos SET venta_id = ?, asignado_por = ?, asignado_subido = 0, sin_venta = 0
     WHERE id = ? AND venta_id IS NULL
       AND (CASE WHEN ? = 'auto'
              THEN sin_venta = 0 AND ROUND(${saldoSql('?')} * 100) = ROUND(monto * 100)
              ELSE ${saldoSql('?')} > 0.005 END)`,
    [ventaId, por, pagoId, por, ventaId, ventaId, ventaId, ventaId]
  );

/**
 * Asigna JUNTOS los pagos en partes de una misma persona (todos o ninguno, en
 * UNA sentencia). Las condiciones no dependen del orden en que SQLite recorre
 * las filas: el saldo se calcula SIN los pagos del grupo, y el conteo acepta un
 * pago del grupo que esta misma sentencia ya pegó a la venta.
 */
export const sqlAsignarEnPartes = (pagoIds: string[], ventaId: string): QueryConstruible => {
  const ids = pagoIds.map(() => '?').join(', ');
  return sentencia(
    `UPDATE pagos_recibidos SET venta_id = ?, asignado_por = 'auto', asignado_subido = 0, sin_venta = 0
     WHERE id IN (${ids}) AND venta_id IS NULL AND sin_venta = 0
       AND (SELECT COUNT(*) FROM pagos_recibidos g
             WHERE g.id IN (${ids}) AND (g.venta_id IS NULL OR g.venta_id = ?) AND g.sin_venta = 0
               AND g.forma_pos_id = (SELECT s.metodo_pago_id FROM sales s WHERE s.id = ?)
               AND NOT EXISTS (SELECT 1 FROM domicilios d WHERE d.pago_id = g.id)) = ?
       AND ROUND(((SELECT s.total + s.propina + s.valor_domicilio FROM sales s WHERE s.id = ?)
             - COALESCE((SELECT SUM(o.monto) FROM pagos_recibidos o WHERE o.venta_id = ? AND o.id NOT IN (${ids})), 0)) * 100)
         = ROUND((SELECT SUM(g.monto) FROM pagos_recibidos g WHERE g.id IN (${ids})) * 100)`,
    [ventaId, ...pagoIds, ...pagoIds, ventaId, ventaId, pagoIds.length, ventaId, ventaId, ...pagoIds, ...pagoIds]
  );
};

/** El domicilio confirmado con un pago ya se liquidó: su venta queda con ese pago. */
const VENTA_DEL_DOMICILIO = `(SELECT pe.venta_id FROM domicilios d JOIN pedidos pe ON pe.id = d.pedido_id
  WHERE d.pago_id = pagos_recibidos.id AND pe.estado = 'cobrado')`;

export const sqlEnlazarDomiciliosLiquidados = (): QueryConstruible =>
  sentencia(
    `UPDATE pagos_recibidos SET
       venta_id = ${VENTA_DEL_DOMICILIO},
       asignado_por = (SELECT CASE d.pago_confirmado_por WHEN 'auto' THEN 'auto' ELSE 'cajero' END
                       FROM domicilios d WHERE d.pago_id = pagos_recibidos.id),
       asignado_subido = 0, sin_venta = 0
     WHERE venta_id IS NULL AND ${VENTA_DEL_DOMICILIO} IS NOT NULL
       AND ${saldoSql(VENTA_DEL_DOMICILIO)} > 0.005`,
    []
  );

/** "No es de ninguna venta" (solo local). Un pago ya asignado no se toca. */
export const sqlMarcarSinVenta = (pagoId: string): QueryConstruible =>
  sentencia('UPDATE pagos_recibidos SET sin_venta = 1 WHERE id = ? AND venta_id IS NULL', [pagoId]);

/** La web confirmó la asignación (solo si la venta sigue siendo la misma que se subió). */
export const sqlMarcarSubido = (pagoId: string, ventaId: string): QueryConstruible =>
  sentencia('UPDATE pagos_recibidos SET asignado_subido = 1 WHERE id = ? AND venta_id = ?', [pagoId, ventaId]);

/** 409: otra caja ya lo asignó a otra venta. Gana la web. */
export const sqlRespetarWeb = (pagoId: string, ventaActual: string): QueryConstruible =>
  sentencia(
    `UPDATE pagos_recibidos SET venta_id = ?, asignado_por = COALESCE(asignado_por, 'cajero'), asignado_subido = 1,
       sin_venta = 0 WHERE id = ?`,
    [ventaActual, pagoId]
  );

/** Marca como anunciados (una sola vez, aunque la web los repita). */
export const sqlMarcarAnunciado = (pagoId: string): QueryConstruible =>
  sentencia('UPDATE pagos_recibidos SET anunciado = 1 WHERE id = ? AND anunciado = 0', [pagoId]);
