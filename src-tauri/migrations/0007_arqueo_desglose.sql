-- El efectivo esperado del arqueo ahora resta las devoluciones de ventas en
-- efectivo (esa plata se le devuelve al cliente desde el cajon). La foto del
-- cierre guarda abonos y devoluciones para que el desglose historico cuadre:
-- base + ventas_efectivo + abonos - gastos - devoluciones = esperado.
ALTER TABLE cash_counts ADD COLUMN abonos REAL NOT NULL DEFAULT 0;
ALTER TABLE cash_counts ADD COLUMN devoluciones REAL NOT NULL DEFAULT 0;
