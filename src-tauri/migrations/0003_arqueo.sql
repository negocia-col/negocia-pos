-- Arqueo / cierre de caja: el conteo fisico del cajon contra lo que deberia haber.
-- Cada fila es un cierre puntual con su foto del momento (esperado vs contado),
-- para que el historial no cambie aunque despues se ajusten base, ventas o gastos.
CREATE TABLE IF NOT EXISTS cash_counts (
  id              TEXT PRIMARY KEY,
  fecha           INTEGER NOT NULL,
  base            REAL NOT NULL,
  ventas_efectivo REAL NOT NULL,
  gastos          REAL NOT NULL,
  esperado        REAL NOT NULL,
  contado         REAL NOT NULL,
  diferencia      REAL NOT NULL,
  vendedor_id     TEXT,
  nota            TEXT,
  created_at      INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cash_counts_fecha ON cash_counts(fecha);
