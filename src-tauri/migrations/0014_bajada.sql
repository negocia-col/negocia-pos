-- PRP-029 · Fase 4: la BAJADA. Lo que cambia en la web llega a la caja.

-- (1) Marca de cambio del catálogo ("gana el último cambio"), en milisegundos.
-- Solo la mueven las ediciones de catálogo hechas en la caja (nombre, precio,
-- costo, código, mínimo, categoría, proveedor, activo…), NUNCA el stock. Viaja
-- con cada fila que sube; la web solo la acepta si es más reciente que la suya.
-- Al bajar, la fila local solo se pisa si la de la web es igual o más reciente.
ALTER TABLE products        ADD COLUMN catalogo_at INTEGER;
ALTER TABLE categories      ADD COLUMN catalogo_at INTEGER;
ALTER TABLE suppliers       ADD COLUMN catalogo_at INTEGER;
ALTER TABLE customers       ADD COLUMN catalogo_at INTEGER;
ALTER TABLE payment_methods ADD COLUMN catalogo_at INTEGER;

-- Relleno: lo ya subido (synced = 1) queda con marca 0 → la web, que tiene lo
-- mismo o algo más nuevo, gana. Lo pendiente de subir queda con la hora de
-- esta actualización → al subir le gana a lo que la web tenía antes.
UPDATE products        SET catalogo_at = CASE WHEN synced = 1 THEN 0 ELSE CAST(strftime('%s', 'now') AS INTEGER) * 1000 END;
UPDATE categories      SET catalogo_at = CASE WHEN synced = 1 THEN 0 ELSE CAST(strftime('%s', 'now') AS INTEGER) * 1000 END;
UPDATE suppliers       SET catalogo_at = CASE WHEN synced = 1 THEN 0 ELSE CAST(strftime('%s', 'now') AS INTEGER) * 1000 END;
UPDATE customers       SET catalogo_at = CASE WHEN synced = 1 THEN 0 ELSE CAST(strftime('%s', 'now') AS INTEGER) * 1000 END;
UPDATE payment_methods SET catalogo_at = CASE WHEN synced = 1 THEN 0 ELSE CAST(strftime('%s', 'now') AS INTEGER) * 1000 END;

-- (2) Cursores de la bajada (los da la web; la caja solo los guarda y los
-- devuelve). bajada_at es la hora del SERVIDOR de la última bajada, no la del PC.
ALTER TABLE cloud_link ADD COLUMN bajada_catalogo INTEGER NOT NULL DEFAULT 0;
ALTER TABLE cloud_link ADD COLUMN bajada_stock    INTEGER NOT NULL DEFAULT 0;
ALTER TABLE cloud_link ADD COLUMN bajada_borrados INTEGER NOT NULL DEFAULT 0;
ALTER TABLE cloud_link ADD COLUMN bajada_at       TEXT;

-- (3) Movimientos de stock de la web (y de otras cajas) ya sumados aquí. La
-- web relee una ventana hacia atrás: con esta tabla un movimiento que llega dos
-- veces se suma una sola vez. Vive aparte de stock_movements a propósito: lo
-- que está allá SUBE a la nube, y esto nunca debe volver a subir.
CREATE TABLE IF NOT EXISTS movimientos_web (
  id          TEXT PRIMARY KEY,
  product_id  TEXT NOT NULL,
  delta       REAL NOT NULL,
  seq         INTEGER,
  aplicado_at INTEGER NOT NULL
);
