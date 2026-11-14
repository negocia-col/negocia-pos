-- Índices que faltaban en las consultas más usadas (reportes por fecha, historial
-- de abonos y devoluciones, y las búsquedas de lo pendiente de subir a la nube).
-- Sin ellos, a medida que el negocio acumula meses de ventas, cada reporte y
-- cada sincronización recorre tablas completas. Solo agregan velocidad: no
-- cambian datos ni estructura.

-- Detalle de ventas: se consulta por venta y por pendientes de sincronizar.
CREATE INDEX IF NOT EXISTS idx_sale_items_sale_id   ON sale_items(sale_id);
CREATE INDEX IF NOT EXISTS idx_sale_items_synced    ON sale_items(synced);

-- Abonos a fiados: historial por crédito, por fecha y pendientes de subir.
CREATE INDEX IF NOT EXISTS idx_credit_payments_credit_id ON credit_payments(credit_id);
CREATE INDEX IF NOT EXISTS idx_credit_payments_fecha     ON credit_payments(fecha);
CREATE INDEX IF NOT EXISTS idx_credit_payments_synced    ON credit_payments(synced);

-- Fiados por cliente.
CREATE INDEX IF NOT EXISTS idx_credits_cliente_id ON credits(cliente_id);

-- Devoluciones: por venta y por fecha de reporte.
CREATE INDEX IF NOT EXISTS idx_returns_sale_id ON returns(sale_id);
CREATE INDEX IF NOT EXISTS idx_returns_fecha   ON returns(fecha);

-- Gastos y mermas por fecha (arqueo y reportes del día).
CREATE INDEX IF NOT EXISTS idx_expenses_fecha ON expenses(fecha);
CREATE INDEX IF NOT EXISTS idx_wastage_fecha  ON wastage(fecha);

-- Clientes, proveedores y formas de cobro pendientes de subir.
CREATE INDEX IF NOT EXISTS idx_customers_synced       ON customers(synced);
CREATE INDEX IF NOT EXISTS idx_suppliers_synced       ON suppliers(synced);
CREATE INDEX IF NOT EXISTS idx_payment_methods_synced ON payment_methods(synced);
