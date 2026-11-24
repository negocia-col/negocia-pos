-- PRP-030 · Fase 6: inventario de insumos (sin recetas).
-- Un insumo es un producto que NO se vende (arroz, pollo, aceite): no sale en
-- la carta, ni en el carrito, ni en la página del mesero; maneja stock y alerta
-- de mínimo. Sale de la bodega por "Salida a cocina".
--
-- Unidades: el stock sigue ENTERO en la base, en la unidad base del insumo
-- (g, ml o und). 'kg' y 'l' se guardan ×1000 (2,5 kg = 2500 g); el costo se
-- guarda por unidad base ($4.000/kg = 4 por gramo). Así la subida a la web
-- (que exige enteros) y las tiendas no cambian.
ALTER TABLE products ADD COLUMN es_insumo INTEGER NOT NULL DEFAULT 0
  CHECK (es_insumo IN (0, 1));
ALTER TABLE products ADD COLUMN unidad TEXT NOT NULL DEFAULT 'und'
  CHECK (unidad IN ('kg', 'g', 'l', 'ml', 'und'));

-- Cada línea de "Salida a cocina". Solo de la caja: a la web viaja el
-- movimiento de stock ('ajuste', referencia 'cocina:<id>'), no esta tabla.
CREATE TABLE salidas_cocina (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id),
  -- En unidad base (g, ml o und), siempre entero y positivo.
  cantidad INTEGER NOT NULL CHECK (cantidad > 0 AND cantidad = CAST(cantidad AS INTEGER)),
  -- Costo por unidad base en el momento de la salida (el costo del día no
  -- cambia si mañana se compra más caro).
  costo_unit REAL NOT NULL CHECK (costo_unit >= 0),
  fecha INTEGER NOT NULL,
  usuario_id TEXT REFERENCES users(id),
  anulada INTEGER NOT NULL DEFAULT 0 CHECK (anulada IN (0, 1)),
  anulada_por TEXT REFERENCES users(id),
  anulada_at INTEGER
);
CREATE INDEX salidas_cocina_fecha ON salidas_cocina(fecha);
