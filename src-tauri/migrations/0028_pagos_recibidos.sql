-- PRP-032 · Fase 5b: pagos recibidos (transferencias que la web confirmó leyendo
-- el correo del banco). La caja los baja, avisa y los cruza con la venta.
-- Tiempos en milisegundos. El SQL de las operaciones está en
-- src/features/pagos/services/pagos-sql.ts.
CREATE TABLE pagos_recibidos (
  -- El id que le dio la web (uuid). La web puede repetir un pago: upsert por id.
  id TEXT PRIMARY KEY,
  banco TEXT NOT NULL,
  fuente TEXT NOT NULL,
  referencia TEXT,
  monto REAL NOT NULL CHECK (monto > 0),
  remitente TEXT,
  -- Cuándo llegó la plata según el banco (ms).
  recibido_en INTEGER NOT NULL,
  -- La forma de cobro de la caja a la que llegó (payment_methods.id), o NULL.
  -- Sin llave foránea: la web puede nombrar una forma que esta caja aún no bajó.
  forma_pos_id TEXT,
  -- La venta (sales.id) que pagó. Puede ser de otra caja (lo dice la web).
  venta_id TEXT,
  asignado_por TEXT CHECK (asignado_por IN ('auto', 'cajero')),
  -- 1 = la web ya sabe a qué venta quedó (o ella misma lo dijo).
  asignado_subido INTEGER NOT NULL DEFAULT 0 CHECK (asignado_subido IN (0, 1)),
  -- El cajero dijo "no es de ninguna venta". Solo local: no sube.
  sin_venta INTEGER NOT NULL DEFAULT 0 CHECK (sin_venta IN (0, 1)),
  -- Ya se avisó en pantalla y en voz (una sola vez, aunque la web lo repita).
  anunciado INTEGER NOT NULL DEFAULT 0 CHECK (anunciado IN (0, 1)),
  created_at INTEGER NOT NULL,
  CHECK (venta_id IS NULL OR asignado_por IS NOT NULL),
  CHECK (venta_id IS NULL OR sin_venta = 0)
);
CREATE INDEX pagos_recibidos_fecha ON pagos_recibidos(recibido_en);
CREATE INDEX pagos_recibidos_venta ON pagos_recibidos(venta_id) WHERE venta_id IS NOT NULL;

-- Cursor de la bajada de pagos (lo da la web; la caja solo lo devuelve).
ALTER TABLE cloud_link ADD COLUMN bajada_pagos INTEGER NOT NULL DEFAULT 0;

-- Ajuste del dueño: una venta cobrada con una forma que se confirma por correo
-- queda esperando su transferencia. Si a los 10 min sigue sin pago se avisa UNA
-- vez (sin voz); aquí queda cuáles ya se avisaron, aunque la caja se reinicie.
CREATE TABLE ventas_espera_avisada (
  venta_id TEXT PRIMARY KEY,
  avisada_at INTEGER NOT NULL
);
