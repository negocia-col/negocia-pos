-- PRP-030 · Fase 2: carta del día y platos con opciones. Todo es SOLO de la
-- caja: nada de esto sube a la web ni lo pisa la bajada.

-- (1) Carta del día: 1 = hay hoy (todo lo que ya existe). Un plato apagado no
-- aparece al vender en modo restaurante. Se queda así hasta que el dueño lo
-- cambie (no hay reinicio diario).
ALTER TABLE products ADD COLUMN disponible_hoy INTEGER NOT NULL DEFAULT 1
  CHECK (disponible_hoy IN (0, 1));
-- Texto del día del plato ("Sopa de hoy: ajiaco"). null = sin texto.
ALTER TABLE products ADD COLUMN texto_del_dia TEXT;

-- (2) Grupos de opciones de un plato: "Proteína" (obligatorio, se escoge 1).
CREATE TABLE grupos_opciones (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL,
  obligatorio INTEGER NOT NULL DEFAULT 0 CHECK (obligatorio IN (0, 1)),
  max_escoger INTEGER NOT NULL DEFAULT 1 CHECK (max_escoger >= 1),
  orden INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX grupos_opciones_producto ON grupos_opciones(product_id, orden);

-- (3) Opciones de un grupo: "Res" (+$2.000). disponible_hoy: "hoy no hay cerdo".
CREATE TABLE opciones (
  id TEXT PRIMARY KEY,
  grupo_id TEXT NOT NULL REFERENCES grupos_opciones(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL,
  precio_extra REAL NOT NULL DEFAULT 0 CHECK (precio_extra >= 0),
  disponible_hoy INTEGER NOT NULL DEFAULT 1 CHECK (disponible_hoy IN (0, 1)),
  orden INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX opciones_grupo ON opciones(grupo_id, orden);

-- (4) Lo escogido en la línea vendida, como texto legible
-- ("Sopa de hoy: ajiaco · Fríjol · Res (+$ 2.000)"). null = venta sin opciones.
ALTER TABLE sale_items ADD COLUMN detalle TEXT;

-- (5) Devolución por LÍNEA: el mismo plato puede venir en dos líneas con
-- opciones y precios distintos. null = devolución vieja (se reparte por producto).
ALTER TABLE returns ADD COLUMN sale_item_id TEXT REFERENCES sale_items(id);
