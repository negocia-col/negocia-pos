-- PRP-034: foto y precio mayorista de cada control, que bajan de la web con la sincronización.
-- imagen_url = la que dijo la web; imagen_data = esa foto REDUCIDA (data URL) para verla sin
-- internet; imagen_de = de qué URL se sacó imagen_data (si la web cambia la foto, se vuelve a bajar).
CREATE TABLE control_producto (
  product_id TEXT PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
  imagen_url TEXT,
  imagen_data TEXT,
  imagen_de TEXT,
  mayorista INTEGER NOT NULL DEFAULT 0
);
