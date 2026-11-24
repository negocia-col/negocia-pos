-- PRP-030 · Fase 3: mesas y cobro en la caja. Todo vive en SQLite (sobrevive a
-- un reinicio). Mesas y pedidos son SOLO de la caja: no suben a la web. Las
-- operaciones sobre estas tablas están en src/features/restaurante/services/pedidos-sql.ts
-- (SQL simple y atómico, para que el servidor local en Rust de la fase 5 las repita igual).

-- (1) Mesas del local: "Mesa 4", "Barra 1", "Para llevar" (es solo otra mesa).
CREATE TABLE mesas (
  id TEXT PRIMARY KEY,
  nombre TEXT NOT NULL,
  orden INTEGER NOT NULL DEFAULT 0,
  activa INTEGER NOT NULL DEFAULT 1 CHECK (activa IN (0, 1))
);

-- (2) La cuenta de una mesa. Se cierra 'cobrado' (con su venta) o 'anulado'
-- (se abrió por error / todo se anuló). venta_id es DEFERRABLE: al cobrar, la
-- cuenta se cierra ANTES de insertar la venta, dentro de la misma transacción.
CREATE TABLE pedidos (
  id TEXT PRIMARY KEY,
  mesa_id TEXT NOT NULL REFERENCES mesas(id),
  mesero_id TEXT REFERENCES users(id),
  estado TEXT NOT NULL DEFAULT 'abierto' CHECK (estado IN ('abierto', 'cobrado', 'anulado')),
  venta_id TEXT REFERENCES sales(id) DEFERRABLE INITIALLY DEFERRED,
  abierto_at INTEGER NOT NULL,
  cerrado_at INTEGER,
  -- Cobrada ⇔ tiene venta.
  CHECK ((estado = 'cobrado') = (venta_id IS NOT NULL))
);
-- Una sola cuenta abierta por mesa: dos aperturas a la vez → una gana.
CREATE UNIQUE INDEX pedidos_mesa_abierta ON pedidos(mesa_id) WHERE estado = 'abierto';

-- (3) Platos de la cuenta. precio_unit ya trae los extras de las opciones;
-- detalle = mismo formato que sale_items.detalle; nota = "sin cebolla".
-- 'borrador' se quita libre; 'enviado' solo se anula con PIN de admin.
CREATE TABLE pedido_items (
  id TEXT PRIMARY KEY,
  pedido_id TEXT NOT NULL REFERENCES pedidos(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  cantidad REAL NOT NULL CHECK (cantidad > 0),
  precio_unit REAL NOT NULL CHECK (precio_unit >= 0),
  detalle TEXT,
  nota TEXT,
  estado TEXT NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador', 'enviado', 'anulado')),
  enviado_at INTEGER,
  anulado_por TEXT REFERENCES users(id),
  motivo_anulacion TEXT,
  anulado_at INTEGER,
  created_at INTEGER NOT NULL,
  -- Un anulado siempre dice quién lo autorizó, por qué y cuándo.
  CHECK (estado <> 'anulado' OR (anulado_por IS NOT NULL AND motivo_anulacion IS NOT NULL AND anulado_at IS NOT NULL))
);
CREATE INDEX pedido_items_pedido ON pedido_items(pedido_id);

-- (4) La venta recuerda la mesa, el mesero y la propina. La propina NO va en
-- total: no es venta ni utilidad (sí es efectivo del cajón, línea aparte).
ALTER TABLE sales ADD COLUMN mesa_nombre TEXT;
ALTER TABLE sales ADD COLUMN mesero_nombre TEXT;
ALTER TABLE sales ADD COLUMN propina REAL NOT NULL DEFAULT 0 CHECK (propina >= 0);

-- (5) Propina voluntaria sugerida, en %. 0 = apagada.
ALTER TABLE business ADD COLUMN propina_sugerida_pct REAL NOT NULL DEFAULT 10
  CHECK (propina_sugerida_pct >= 0 AND propina_sugerida_pct <= 100);

-- (6) El cierre de caja guarda también las propinas en efectivo (foto del desglose).
ALTER TABLE cash_counts ADD COLUMN propinas REAL NOT NULL DEFAULT 0;
