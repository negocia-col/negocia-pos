-- Costo del producto al momento de la venta. Sin esta columna, la ganancia de
-- meses pasados cambiaba cada vez que se editaba el costo de un producto: el
-- reporte usaba el costo de HOY, no el del día en que se vendió.
ALTER TABLE sale_items ADD COLUMN costo_unit REAL;

-- Las ventas ya registradas toman el costo actual (es lo mejor que se sabe de ellas).
UPDATE sale_items
   SET costo_unit = (SELECT costo FROM products WHERE products.id = sale_items.product_id)
 WHERE costo_unit IS NULL;
