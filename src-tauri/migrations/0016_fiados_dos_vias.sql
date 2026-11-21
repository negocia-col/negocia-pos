-- PRP-029 · Fase 7: FIADOS Y ABONOS EN LAS DOS VÍAS.
--
-- La web calcula lo abonado de cada fiado sumando abonos (ya no recibe el
-- saldo de la caja). Los abonos hechos en la web (y en otras cajas) bajan aquí
-- y bajan el saldo; los fiados creados en la web también bajan, para que el
-- cajero vea la deuda completa del cliente.
--
-- credit_payments.origen — NULL = lo cobró ESTA caja (entró por este cajón).
--                          'web' o la serie de otra caja (C2…) = llegó de la
--                          nube: nunca sube de nuevo y NO suma al efectivo.
-- credits.origen         — NULL = fiado de esta caja (ella es la dueña del
--                          total). 'web' / 'C2' = bajó de la nube.
-- credits.abonado_previo — lo que la web ya tenía abonado sin detalle de cada
--                          abono (fiados viejos). Cuenta como pagado.
-- credits.a_favor        — "pagó de más": abonos de la caja (sin internet) y de
--                          la web que juntos superan la deuda. Ninguno se borra;
--                          el excedente se muestra para que el dueño decida.
-- credits.anulado_at     — el dueño borró ese fiado en la web: ya no se cobra,
--                          pero lo cobrado en la caja sigue en su historial.
-- credits.descripcion    — lo que escribió el dueño en la web ("Mercado…").
-- cloud_link.bajada_fiados — cursor de la bajada de fiados (lo da la web).
--
-- Invariante (ya se cumplía): saldo = monto_total − abonado_previo − Σ abonos.
ALTER TABLE credit_payments ADD COLUMN origen TEXT;
ALTER TABLE credits ADD COLUMN origen TEXT;
ALTER TABLE credits ADD COLUMN abonado_previo REAL NOT NULL DEFAULT 0;
ALTER TABLE credits ADD COLUMN a_favor REAL NOT NULL DEFAULT 0;
ALTER TABLE credits ADD COLUMN anulado_at INTEGER;
ALTER TABLE credits ADD COLUMN descripcion TEXT;
ALTER TABLE cloud_link ADD COLUMN bajada_fiados INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_credit_payments_credit ON credit_payments (credit_id);
CREATE INDEX IF NOT EXISTS idx_credits_cliente ON credits (cliente_id);
