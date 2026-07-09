-- Puente de sincronización: facetas restantes (devoluciones, mermas,
-- categorías y cotizaciones). synced=0 → pendiente de subir a la nube.
ALTER TABLE returns    ADD COLUMN synced INTEGER NOT NULL DEFAULT 0;
ALTER TABLE wastage    ADD COLUMN synced INTEGER NOT NULL DEFAULT 0;
ALTER TABLE categories ADD COLUMN synced INTEGER NOT NULL DEFAULT 0;
ALTER TABLE quotes     ADD COLUMN synced INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_returns_synced    ON returns(synced);
CREATE INDEX IF NOT EXISTS idx_wastage_synced    ON wastage(synced);
CREATE INDEX IF NOT EXISTS idx_categories_synced ON categories(synced);
CREATE INDEX IF NOT EXISTS idx_quotes_synced     ON quotes(synced);
