-- PRP-030 · Fase 4: comanda impresa en cocina (impresora de RED, TCP 9100).
-- La caja (y en la fase 5 el servidor de meseros) solo INSERTA en la cola
-- `comandas`; un trabajador en Rust (src-tauri/src/impresion/) imprime lo
-- pendiente. Primero se guarda, luego se imprime: si la impresora falla, el
-- pedido no se pierde (queda en la cola y sale solo cuando vuelve).

-- (1) La impresora de cocina. Una sola en uso (id fijo 'cocina' desde la app,
-- y el índice parcial impide dos activas).
CREATE TABLE impresoras (
  id TEXT PRIMARY KEY,
  nombre TEXT NOT NULL DEFAULT 'Cocina',
  ip TEXT NOT NULL,
  puerto INTEGER NOT NULL DEFAULT 9100 CHECK (puerto BETWEEN 1 AND 65535),
  ancho_mm INTEGER NOT NULL DEFAULT 80 CHECK (ancho_mm IN (58, 80)),
  activa INTEGER NOT NULL DEFAULT 1 CHECK (activa IN (0, 1))
);
CREATE UNIQUE INDEX impresoras_una_activa ON impresoras(activa) WHERE activa = 1;

-- (2) La cola de comandas. `texto` es el papel ya armado (marcas por renglón:
-- "## " grande, "!! " resaltado, "--" raya), para mostrarlo en pantalla y
-- reimprimirlo idéntico. `copia_de` = reimpresión de otra comanda (sale con
-- "REIMPRESIÓN" arriba para que la cocina no lo cocine dos veces).
-- Tiempos en milisegundos (Date.now()), como pedidos.
CREATE TABLE comandas (
  id TEXT PRIMARY KEY,
  pedido_id TEXT NOT NULL REFERENCES pedidos(id),
  tipo TEXT NOT NULL CHECK (tipo IN ('nueva', 'adicion', 'anulado')),
  texto TEXT NOT NULL,
  impresa INTEGER NOT NULL DEFAULT 0 CHECK (impresa IN (0, 1)),
  intentos INTEGER NOT NULL DEFAULT 0,
  ultimo_error TEXT,
  copia_de TEXT REFERENCES comandas(id),
  created_at INTEGER NOT NULL,
  impresa_at INTEGER,
  -- Impresa ⇔ sabe cuándo.
  CHECK ((impresa = 1) = (impresa_at IS NOT NULL))
);
CREATE INDEX comandas_cola ON comandas(impresa, created_at);
CREATE INDEX comandas_pedido ON comandas(pedido_id);

-- (3) En qué envío salió cada plato.
ALTER TABLE pedido_items ADD COLUMN comanda_id TEXT REFERENCES comandas(id);
