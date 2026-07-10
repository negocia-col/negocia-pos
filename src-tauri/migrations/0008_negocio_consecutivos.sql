-- Consecutivos por documento (numeración corrida por instalación):
-- facturas de venta, cotizaciones y gastos llevan su propia serie.
-- Las devoluciones NO llevan serie propia: muestran el consecutivo de su venta
-- (se resuelve por sale_id).
ALTER TABLE sales ADD COLUMN consecutivo INTEGER;
ALTER TABLE quotes ADD COLUMN consecutivo INTEGER;
ALTER TABLE expenses ADD COLUMN consecutivo INTEGER;

-- Numerar lo ya registrado en orden cronológico (empates se desempatan por id
-- para que el resultado sea estable).
UPDATE sales SET consecutivo = (
  SELECT COUNT(*) FROM sales s2
  WHERE s2.fecha < sales.fecha OR (s2.fecha = sales.fecha AND s2.id <= sales.id)
);
UPDATE quotes SET consecutivo = (
  SELECT COUNT(*) FROM quotes q2
  WHERE q2.fecha < quotes.fecha OR (q2.fecha = quotes.fecha AND q2.id <= quotes.id)
);
UPDATE expenses SET consecutivo = (
  SELECT COUNT(*) FROM expenses e2
  WHERE e2.fecha < expenses.fecha OR (e2.fecha = expenses.fecha AND e2.id <= expenses.id)
);

-- Licencia del programa (fila única id=1). primer_uso arranca los días de prueba;
-- codigo/cliente/activada_at se llenan al activar con un código firmado.
CREATE TABLE IF NOT EXISTS license (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  codigo      TEXT,
  cliente     TEXT,
  activada_at INTEGER,
  primer_uso  INTEGER NOT NULL
);
