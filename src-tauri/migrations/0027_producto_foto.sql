-- Foto de cada producto (miniatura del carrito). Baja de la web con el catálogo.
-- imagen_url = la que dijo la web; imagen_data = esa foto REDUCIDA (data URL) para verla sin
-- internet; imagen_de = de qué URL se sacó imagen_data (si la web cambia la foto, se vuelve a bajar).
CREATE TABLE producto_foto (
  product_id TEXT PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
  imagen_url TEXT,
  imagen_data TEXT,
  imagen_de TEXT
);
