-- PRP-034 · Controles remoto: qué control le sirve a cada equipo.
-- Espejo de equipos_control / control_equipo / control_equipo_intentos de la web (migraciones 045-046).
-- Un control ES un producto del inventario. Los equipos se identifican por nombre_norm
-- (minúsculas, sin tildes): así caja y web no necesitan compartir ids de equipos.
--
-- Cuánto "sirvió" / "falló" un control se muestra como: base (lo que dijo la web) +
-- intentos de esta caja que la web todavía no confirmó. Así reenviar nunca suma doble.

CREATE TABLE equipos_control (
  id TEXT PRIMARY KEY,
  nombre TEXT NOT NULL,
  nombre_norm TEXT NOT NULL UNIQUE,
  marca TEXT NOT NULL DEFAULT '',
  -- 1 = la web aún no lo confirmó
  pendiente INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE control_equipo (
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  equipo_id TEXT NOT NULL REFERENCES equipos_control(id) ON DELETE CASCADE,
  base_sirvio INTEGER NOT NULL DEFAULT 0,
  base_fallo INTEGER NOT NULL DEFAULT 0,
  pendiente INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (product_id, equipo_id)
);
CREATE INDEX idx_control_equipo_equipo ON control_equipo(equipo_id);

CREATE TABLE control_intentos (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  equipo_id TEXT NOT NULL REFERENCES equipos_control(id) ON DELETE CASCADE,
  sirvio INTEGER NOT NULL,
  at INTEGER NOT NULL,
  -- 0 = pendiente de subir · 1 = la web lo confirmó
  synced INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_control_intentos_pend ON control_intentos(synced, product_id, equipo_id);

-- La web dice si esta empresa tiene el módulo Controles activo (la pestaña solo sale si sí).
ALTER TABLE cloud_link ADD COLUMN controles_activo INTEGER NOT NULL DEFAULT 0;
