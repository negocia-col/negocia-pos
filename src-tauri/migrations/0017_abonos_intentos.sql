-- PRP-029 · Fase 7: tope de reintentos de un abono que la web rechaza porque su
-- fiado ya no existe allá (se re-sube el fiado y se reintenta; con tope, sin bucle).
ALTER TABLE credit_payments ADD COLUMN intentos INTEGER NOT NULL DEFAULT 0;
