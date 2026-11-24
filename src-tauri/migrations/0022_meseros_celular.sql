-- PRP-030 · Fase 5: meseros en el celular. Interruptor en Ajustes (apagado por
-- defecto): con 1 y el negocio en modo restaurante, la caja abre el servidor de
-- meseros en la red del local (puerto 8787). Solo de la caja: no sube a la web.
ALTER TABLE business ADD COLUMN meseros_celular INTEGER NOT NULL DEFAULT 0
  CHECK (meseros_celular IN (0, 1));
