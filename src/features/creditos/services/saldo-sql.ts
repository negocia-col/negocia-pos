import type { QueryConstruible } from '@/db';

/**
 * PRP-029 · Fase 7: el saldo de un fiado SIEMPRE se recalcula desde sus abonos
 * (los de esta caja y los que bajaron de la web), igual que en la web:
 *
 *   pagado  = abonado_previo + Σ abonos
 *   saldo   = max(0, monto_total − pagado)
 *   a_favor = max(0, pagado − monto_total)   ← "pagó de más", nunca se recorta
 *
 * Un fiado anulado en la web queda en 0 y pagado. Recalcular dos veces da lo
 * mismo (idempotente): por eso aplicar la misma bajada otra vez no cambia nada.
 */

const PAGADO =
  '(abonado_previo + (SELECT coalesce(sum(p.monto), 0) FROM credit_payments p WHERE p.credit_id = credits.id))';

const SQL_RECALCULAR =
  'UPDATE credits SET ' +
  `saldo = CASE WHEN anulado_at IS NOT NULL THEN 0 ELSE max(0, monto_total - ${PAGADO}) END, ` +
  `a_favor = CASE WHEN anulado_at IS NOT NULL THEN 0 ELSE max(0, ${PAGADO} - monto_total) END, ` +
  `estado = CASE WHEN anulado_at IS NOT NULL OR monto_total - ${PAGADO} <= 0.001 THEN 'pagado' ELSE 'activo' END ` +
  'WHERE id = ?';

/** La sentencia que recalcula saldo, saldo a favor y estado de un fiado. */
export function recalcularSaldo(creditId: string): QueryConstruible {
  return { toSQL: () => ({ sql: SQL_RECALCULAR, params: [creditId] }) };
}
