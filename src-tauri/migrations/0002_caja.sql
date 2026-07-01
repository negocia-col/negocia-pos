-- Base de caja (el efectivo para dar vueltas).
-- Una fila con fecha NULL = base predeterminada que se usa todos los dias.
-- Una fila con fecha = ajuste puntual de ese dia (no afecta a los demas).
CREATE TABLE IF NOT EXISTS cash_base (
  id         TEXT PRIMARY KEY,
  fecha      INTEGER,
  monto      REAL NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cash_base_fecha ON cash_base(fecha);
