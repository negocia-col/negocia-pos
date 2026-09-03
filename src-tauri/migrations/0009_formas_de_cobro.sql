-- PRP-021 · Fase 7: las formas de cobro del dueño, espejo del catálogo de la web.
--
-- EL MÉTODO ES ABIERTO (lo crea el dueño, con su llave o número) y EL TIPO ES
-- CERRADO (4 valores). Los reportes suman por tipo, así el POS y la web dan el
-- mismo número por la misma plata — que es lo que hoy no pasa: el POS conoce 3
-- formas de cobro y la web 9.
--
-- El POS sigue funcionando 100% sin internet: arranca con sus tres formas de
-- siempre ya creadas, y el dueño puede agregar las suyas sin estar vinculado.

CREATE TABLE IF NOT EXISTS payment_methods (
  id             TEXT PRIMARY KEY,
  nombre         TEXT NOT NULL,
  -- Los mismos 4 tipos que la web (migración 009 allá). El CHECK es el que
  -- impide inventar uno nuevo y descuadrar el reporte.
  tipo           TEXT NOT NULL CHECK (tipo IN ('efectivo','transferencia','tarjeta','fiado')),
  -- Llave, número o celular. Se le dicta al cliente al cobrar y sale en el recibo.
  referencia     TEXT,
  activo         INTEGER NOT NULL DEFAULT 1,
  predeterminado INTEGER NOT NULL DEFAULT 0,
  orden          INTEGER NOT NULL DEFAULT 0,
  updated_at     INTEGER,
  synced         INTEGER NOT NULL DEFAULT 0
);

-- Un solo nombre por forma de cobro, y una sola preferida.
CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_methods_nombre ON payment_methods(nombre);
CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_methods_pref
  ON payment_methods(predeterminado) WHERE predeterminado = 1;

-- Las tres de siempre, para que la caja abra funcionando el primer día.
-- Los ids son fijos: así una caja recién instalada y otra con meses de uso
-- hablan de la misma "Efectivo" cuando sincronizan.
INSERT OR IGNORE INTO payment_methods (id, nombre, tipo, activo, predeterminado, orden) VALUES
  ('pm-efectivo',      'Efectivo',      'efectivo',      1, 1, 0),
  ('pm-transferencia', 'Transferencia', 'transferencia', 1, 0, 1),
  ('pm-fiado',         'Fiado',         'fiado',         1, 0, 2);

-- ── Enganche en las ventas ───────────────────────────────────────────────────
-- `metodo_pago` (el enum de 3) se conserva: es la historia y lo que hoy lee el
-- puente. Las columnas nuevas conviven con él.
ALTER TABLE sales ADD COLUMN metodo_pago_id TEXT REFERENCES payment_methods(id);
ALTER TABLE sales ADD COLUMN metodo_tipo TEXT;

-- Las ventas ya registradas apuntan a la forma de cobro que les corresponde.
-- 'credito' en el POS es 'fiado' en el vocabulario nuevo.
UPDATE sales SET metodo_pago_id = 'pm-efectivo',      metodo_tipo = 'efectivo'
  WHERE metodo_pago = 'efectivo'      AND metodo_pago_id IS NULL;
UPDATE sales SET metodo_pago_id = 'pm-transferencia', metodo_tipo = 'transferencia'
  WHERE metodo_pago = 'transferencia' AND metodo_pago_id IS NULL;
UPDATE sales SET metodo_pago_id = 'pm-fiado',         metodo_tipo = 'fiado'
  WHERE metodo_pago = 'credito'       AND metodo_pago_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_sales_metodo ON sales(metodo_pago_id);

-- Los gastos también se cobran de alguna forma.
ALTER TABLE expenses ADD COLUMN metodo_pago_id TEXT REFERENCES payment_methods(id);
ALTER TABLE expenses ADD COLUMN metodo_tipo TEXT;
UPDATE expenses SET metodo_pago_id = 'pm-efectivo', metodo_tipo = 'efectivo'
  WHERE metodo_pago_id IS NULL;
