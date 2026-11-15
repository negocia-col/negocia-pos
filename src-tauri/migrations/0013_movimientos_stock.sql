-- PRP-029 · Fase 3: la caja anota su stock como MOVIMIENTOS (vendí 3, devolví 1,
-- entraron 12), no como un total. Así una venta hecha en la web ya no se pierde
-- cuando la caja sube lo suyo: la web suma los movimientos de la caja.

-- (1) El libro local. Cada cosa que cambia products.stock escribe aquí su fila
-- DENTRO de la misma transacción.
-- synced: 0 = pendiente · 1 = subido · 2 = subiendo · 3 = detenido (la web lo
-- rechazó varias veces; se ve en la pestaña Nube) · 4 = incluido en la foto del
-- arranque (no se sube como delta: ya va dentro de la foto).
CREATE TABLE IF NOT EXISTS stock_movements (
  id          TEXT PRIMARY KEY,
  product_id  TEXT NOT NULL REFERENCES products(id),
  delta       REAL NOT NULL,
  motivo      TEXT NOT NULL CHECK (motivo IN ('venta', 'devolucion', 'merma', 'entrada', 'ajuste', 'arranque')),
  referencia  TEXT,
  fecha       INTEGER NOT NULL,
  synced      INTEGER NOT NULL DEFAULT 0,
  intentos    INTEGER NOT NULL DEFAULT 0,
  error       TEXT
);
CREATE INDEX IF NOT EXISTS idx_stock_movements_synced ON stock_movements (synced);

-- (2) Arranque (una sola vez por vínculo): la foto del stock de la caja que fija
-- el punto de partida en la web. Se congela junto con los movimientos que ya
-- incluye, y se reenvía IGUAL si la subida falla a medias.
CREATE TABLE IF NOT EXISTS arranque_foto (
  product_id  TEXT PRIMARY KEY,
  stock       REAL NOT NULL
);

-- arranque_id: id de la foto congelada (mientras espera subir).
-- arranque_at: cuándo la web confirmó el arranque. Desde ahí solo viajan deltas.
ALTER TABLE cloud_link ADD COLUMN arranque_id TEXT;
ALTER TABLE cloud_link ADD COLUMN arranque_at INTEGER;
