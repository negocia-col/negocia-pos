/**
 * PRP-032 (ajuste del dueño) — EL SQL DE LAS VENTAS ESPERANDO PAGO (0029).
 *
 * Cada escritura lleva su condición DENTRO de la sentencia (nunca "leer y luego
 * escribir"): el cruce, la bandeja, el PIN y "otra forma" pueden coincidir y
 * solo uno gana. Quien llama relee la fila para saber si su sentencia ganó.
 * `confirmado_at` va en ms; `sales.fecha` está en SEGUNDOS.
 */
import type { QueryConstruible } from '@/db';
import { sentencia } from '@/features/restaurante/services/pedidos-sql';

/** Lo que pagó el cliente por la venta de la fila (propina y domicilio van fuera del total). */
const MONTO = '(sales.total + sales.propina + sales.valor_domicilio)';
/** Lo ya asignado a la venta de la fila desde los pagos recibidos. */
const PAGADO = 'COALESCE((SELECT SUM(p.monto) FROM pagos_recibidos p WHERE p.venta_id = sales.id), 0)';
/** Pagado completo (o de más), al centavo. */
const CUBIERTA = `ROUND(${PAGADO} * 100) >= ROUND(${MONTO} * 100)`;

/**
 * La venta quedó cubierta por los pagos asignados (completa o de más): pasa SOLA
 * a confirmada. 'cajero' si algún pago lo asignó el cajero en la bandeja.
 */
export const sqlConfirmarCubiertas = (ahora: number): QueryConstruible =>
  sentencia(
    `UPDATE sales SET estado_pago = 'confirmada',
       confirmado_por = CASE WHEN EXISTS (SELECT 1 FROM pagos_recibidos p WHERE p.venta_id = sales.id AND p.asignado_por = 'cajero')
                        THEN 'cajero' ELSE 'auto' END,
       confirmado_at = ?, synced = 0
     WHERE sales.estado_pago = 'esperando' AND ${CUBIERTA}`,
    [ahora]
  );

/**
 * La web dijo que un pago era de otra venta (409, otra caja lo asignó): si la
 * venta se había confirmado SOLO por pagos y ya no le alcanzan, vuelve a esperar.
 */
export const sqlReabrirDescubiertas = (): QueryConstruible =>
  sentencia(
    `UPDATE sales SET estado_pago = 'esperando', confirmado_por = NULL, confirmado_at = NULL, synced = 0
     WHERE sales.estado_pago = 'confirmada' AND sales.confirmado_por IN ('auto', 'cajero') AND NOT (${CUBIERTA})`,
    []
  );

/** Las dos, en orden: lo que corre tras cada cruce y cada asignación. */
export const sqlAjustarEstadosPago = (ahora: number): QueryConstruible[] => [
  sqlReabrirDescubiertas(),
  sqlConfirmarCubiertas(ahora),
];

/** Confirmar a mano con el PIN de un admin (ya verificado). */
export const sqlConfirmarConAdmin = (ventaId: string, adminId: string, ahora: number): QueryConstruible =>
  sentencia(
    `UPDATE sales SET estado_pago = 'confirmada', confirmado_por = 'admin', confirmado_admin_id = ?,
       confirmado_at = ?, synced = 0
     WHERE id = ? AND estado_pago = 'esperando'`,
    [adminId, ahora, ventaId]
  );

export interface FormaNueva {
  id: string;
  tipo: 'efectivo' | 'transferencia' | 'tarjeta';
  /** El enum viejo que se sigue escribiendo (`metodo_pago`). */
  legacy: 'efectivo' | 'transferencia';
}

/**
 * "Cobrar de otra forma": la venta cambia de forma y queda confirmada. Solo si
 * sigue esperando y NO tiene abonos por transferencia (no hay cobros partidos).
 * La forma que se esperaba queda guardada (SET lee los valores de antes).
 */
export const sqlCobrarDeOtraForma = (ventaId: string, forma: FormaNueva, ahora: number): QueryConstruible =>
  sentencia(
    `UPDATE sales SET forma_esperada_id = metodo_pago_id, metodo_pago_id = ?, metodo_tipo = ?, metodo_pago = ?,
       estado_pago = 'confirmada', confirmado_por = 'otra_forma', confirmado_at = ?, synced = 0
     WHERE id = ? AND estado_pago = 'esperando'
       AND NOT EXISTS (SELECT 1 FROM pagos_recibidos p WHERE p.venta_id = sales.id)`,
    [forma.id, forma.tipo, forma.legacy, ahora, ventaId]
  );

/**
 * El candado de la anulación (va PRIMERO en la transacción de la devolución):
 * si la venta ya no espera, el SELECT da NULL y `venta_id NOT NULL` tumba todo;
 * si ya se anuló, la llave primaria se repite. El stock se repone UNA vez.
 */
export const sqlCandadoAnular = (
  ventaId: string, ahora: number, vendedorId: string | null, motivo: string | null
): QueryConstruible =>
  sentencia(
    `INSERT INTO ventas_anuladas (venta_id, anulada_at, vendedor_id, motivo)
     VALUES ((SELECT id FROM sales WHERE id = ? AND estado_pago = 'esperando'), ?, ?, ?)`,
    [ventaId, ahora, vendedorId, motivo]
  );

export const sqlMarcarAnulada = (ventaId: string, ahora: number): QueryConstruible =>
  sentencia(
    `UPDATE sales SET estado_pago = 'anulada', confirmado_at = ?, synced = 0 WHERE id = ? AND estado_pago = 'esperando'`,
    [ahora, ventaId]
  );

/** El tono de los 5 min de esta venta ya sonó (una sola vez). */
export const sqlMarcarTono = (ventaId: string, ahora: number): QueryConstruible =>
  sentencia('INSERT INTO ventas_espera_tono (venta_id, sonado_at) VALUES (?, ?) ON CONFLICT(venta_id) DO NOTHING', [
    ventaId, ahora,
  ]);
