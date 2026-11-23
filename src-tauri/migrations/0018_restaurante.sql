-- PRP-030 · Fase 1: la caja reconoce el restaurante y los platos no manejan stock.

-- (1) Tipo de negocio: 'store' (tienda, lo de siempre) | 'restaurant' | lo que
-- mande la web ('bakery', 'electronics', 'services'). Las cajas existentes
-- quedan como tienda: no cambia nada para ellas.
ALTER TABLE business ADD COLUMN tipo_negocio TEXT NOT NULL DEFAULT 'store';

-- (2) ¿El producto lleva inventario? 1 = sí (todo lo que ya existe). Un plato
-- va en 0: se vende sin descontar stock, sin movimiento y sin alerta de mínimo.
ALTER TABLE products ADD COLUMN maneja_stock INTEGER NOT NULL DEFAULT 1;
