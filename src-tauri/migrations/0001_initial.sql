PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS business (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre  TEXT NOT NULL,
  nit     TEXT,
  direccion TEXT,
  telefono  TEXT,
  logo_url  TEXT,
  recibo_config TEXT
);

CREATE TABLE IF NOT EXISTS users (
  id         TEXT PRIMARY KEY,
  nombre     TEXT NOT NULL,
  pin_hash   TEXT NOT NULL,
  rol        TEXT NOT NULL DEFAULT 'vendedor'
               CHECK (rol IN ('admin', 'vendedor')),
  activo     INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS categories (
  id     TEXT PRIMARY KEY,
  nombre TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS suppliers (
  id       TEXT PRIMARY KEY,
  nombre   TEXT NOT NULL,
  telefono TEXT,
  contacto TEXT,
  notas    TEXT
);

CREATE TABLE IF NOT EXISTS products (
  id            TEXT PRIMARY KEY,
  codigo_barras TEXT,
  nombre        TEXT NOT NULL,
  categoria_id  TEXT REFERENCES categories(id),
  proveedor_id  TEXT REFERENCES suppliers(id),
  costo         REAL NOT NULL DEFAULT 0,
  precio        REAL NOT NULL,
  stock         REAL NOT NULL DEFAULT 0,
  stock_min     REAL NOT NULL DEFAULT 0,
  activo        INTEGER NOT NULL DEFAULT 1,
  created_at    INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_products_codigo_barras ON products(codigo_barras);
CREATE INDEX IF NOT EXISTS idx_products_nombre        ON products(nombre);

CREATE TABLE IF NOT EXISTS customers (
  id        TEXT PRIMARY KEY,
  nombre    TEXT NOT NULL,
  telefono  TEXT,
  direccion TEXT,
  notas     TEXT
);

CREATE TABLE IF NOT EXISTS sales (
  id           TEXT PRIMARY KEY,
  fecha        INTEGER NOT NULL,
  vendedor_id  TEXT REFERENCES users(id),
  cliente_id   TEXT REFERENCES customers(id),
  total        REAL NOT NULL,
  metodo_pago  TEXT NOT NULL
                 CHECK (metodo_pago IN ('efectivo', 'transferencia', 'credito')),
  es_credito   INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_sales_fecha ON sales(fecha);

CREATE TABLE IF NOT EXISTS sale_items (
  id          TEXT PRIMARY KEY,
  sale_id     TEXT NOT NULL REFERENCES sales(id),
  product_id  TEXT NOT NULL REFERENCES products(id),
  cantidad    REAL NOT NULL,
  precio_unit REAL NOT NULL,
  subtotal    REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS expenses (
  id          TEXT PRIMARY KEY,
  fecha       INTEGER NOT NULL,
  categoria   TEXT NOT NULL,
  monto       REAL NOT NULL,
  descripcion TEXT,
  vendedor_id TEXT REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS credits (
  id           TEXT PRIMARY KEY,
  cliente_id   TEXT NOT NULL REFERENCES customers(id),
  sale_id      TEXT REFERENCES sales(id),
  monto_total  REAL NOT NULL,
  saldo        REAL NOT NULL,
  estado       TEXT NOT NULL DEFAULT 'activo'
                 CHECK (estado IN ('activo', 'pagado')),
  created_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS credit_payments (
  id          TEXT PRIMARY KEY,
  credit_id   TEXT NOT NULL REFERENCES credits(id),
  fecha       INTEGER NOT NULL,
  monto       REAL NOT NULL,
  vendedor_id TEXT REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS returns (
  id         TEXT PRIMARY KEY,
  sale_id    TEXT NOT NULL REFERENCES sales(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  cantidad   REAL NOT NULL,
  fecha      INTEGER NOT NULL,
  motivo     TEXT
);

CREATE TABLE IF NOT EXISTS wastage (
  id          TEXT PRIMARY KEY,
  product_id  TEXT NOT NULL REFERENCES products(id),
  cantidad    REAL NOT NULL,
  motivo      TEXT,
  fecha       INTEGER NOT NULL,
  vendedor_id TEXT REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS quotes (
  id                TEXT PRIMARY KEY,
  cliente_nombre    TEXT,
  items             TEXT NOT NULL,
  total             REAL NOT NULL,
  fecha             INTEGER NOT NULL,
  vigencia          INTEGER,
  convertida_a_sale INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sync_outbox (
  id           TEXT PRIMARY KEY,
  tabla        TEXT NOT NULL,
  operacion    TEXT NOT NULL CHECK (operacion IN ('insert', 'update', 'delete')),
  payload      TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  sincronizado INTEGER NOT NULL DEFAULT 0
);
