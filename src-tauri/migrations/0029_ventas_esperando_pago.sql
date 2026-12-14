-- Ajuste del dueño (PRP-032): una venta cobrada con una forma que se confirma
-- por correo queda ESPERANDO su pago. No cuenta como cobrada (ni en el cuadre ni
-- en lo cobrado de los reportes) hasta que se confirme. El SQL de las
-- operaciones está en src/features/pagos/services/estado-pago-sql.ts.
--
-- estado_pago: NULL = venta normal (todas las viejas quedan NULL);
--   'esperando' → 'confirmada' (llegó el pago, otra forma o PIN de admin)
--   'esperando' → 'anulada' (se anuló con una devolución completa).
ALTER TABLE sales ADD COLUMN estado_pago TEXT
  CHECK (estado_pago IS NULL OR estado_pago IN ('esperando', 'confirmada', 'anulada'));
-- Quién la confirmó: el cruce ('auto'), el cajero en la bandeja ('cajero'),
-- cobrándola de otra forma ('otra_forma') o un admin con su PIN ('admin').
ALTER TABLE sales ADD COLUMN confirmado_por TEXT
  CHECK (confirmado_por IS NULL OR confirmado_por IN ('auto', 'cajero', 'otra_forma', 'admin'));
-- Cuándo se confirmó o se anuló (ms).
ALTER TABLE sales ADD COLUMN confirmado_at INTEGER;
-- El admin que la confirmó con su PIN (users.id). Sin llave foránea, como los
-- demás "quién" que viajan a la web.
ALTER TABLE sales ADD COLUMN confirmado_admin_id TEXT;
-- La forma por transferencia que se esperaba, si al final se cobró de otra forma.
ALTER TABLE sales ADD COLUMN forma_esperada_id TEXT;

CREATE INDEX sales_esperando ON sales(estado_pago) WHERE estado_pago IS NOT NULL;

-- El tono de los 5 min suena UNA vez por venta, aunque la caja se reinicie.
CREATE TABLE ventas_espera_tono (
  venta_id TEXT NOT NULL PRIMARY KEY,
  sonado_at INTEGER NOT NULL
);

-- Anulaciones de ventas que esperaban pago. venta_id NOT NULL es el candado:
-- la fila se inserta con un SELECT que solo da el id si la venta SIGUE
-- esperando; si no (ya se confirmó o ya se anuló), es NULL o se repite y la
-- transacción entera (con la devolución) se deshace. Así el stock se repone UNA vez.
CREATE TABLE ventas_anuladas (
  venta_id TEXT NOT NULL PRIMARY KEY,
  anulada_at INTEGER NOT NULL,
  vendedor_id TEXT,
  motivo TEXT
);
