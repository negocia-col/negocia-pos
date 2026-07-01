-- Puente de sincronización one-way (POS → web NegocIA). PRP-014.
-- (1) Marca qué filas ya se subieron a la nube. synced=0 → pendiente de subir.
ALTER TABLE sales           ADD COLUMN synced INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sale_items      ADD COLUMN synced INTEGER NOT NULL DEFAULT 0;
ALTER TABLE expenses        ADD COLUMN synced INTEGER NOT NULL DEFAULT 0;
ALTER TABLE credits         ADD COLUMN synced INTEGER NOT NULL DEFAULT 0;
ALTER TABLE credit_payments ADD COLUMN synced INTEGER NOT NULL DEFAULT 0;
ALTER TABLE customers       ADD COLUMN synced INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products        ADD COLUMN synced INTEGER NOT NULL DEFAULT 0;
ALTER TABLE suppliers       ADD COLUMN synced INTEGER NOT NULL DEFAULT 0;

-- Índices para encontrar rápido lo pendiente (synced=0) en cada subida.
CREATE INDEX IF NOT EXISTS idx_sales_synced     ON sales(synced);
CREATE INDEX IF NOT EXISTS idx_expenses_synced  ON expenses(synced);
CREATE INDEX IF NOT EXISTS idx_credits_synced   ON credits(synced);
CREATE INDEX IF NOT EXISTS idx_products_synced  ON products(synced);

-- (2) Vínculo del local con su empresa en la nube. Una sola fila (id=1).
-- El token NO se guarda en claro: se cifra antes de escribir (ver link-repo).
CREATE TABLE IF NOT EXISTS cloud_link (
  id            INTEGER PRIMARY KEY CHECK (id = 1),
  company_id    TEXT NOT NULL,
  company_name  TEXT,
  service_token TEXT NOT NULL,
  vinculado_at  INTEGER NOT NULL,
  ultima_sync   INTEGER
);
