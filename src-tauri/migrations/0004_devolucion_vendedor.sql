-- Registra quien hizo cada devolucion, para el historial de actividad por vendedor.
-- Las devoluciones viejas quedan con vendedor_id NULL (no se sabia quien las hizo).
ALTER TABLE returns ADD COLUMN vendedor_id TEXT;
