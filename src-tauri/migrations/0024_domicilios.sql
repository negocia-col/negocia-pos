-- PRP-033 · Fase 1: domicilios del restaurante, todo en la caja (sin celulares).
-- Un domicilio es un PEDIDO sin mesa (tipo 'domicilio') con sus datos de
-- entrega en `domicilios`. Se vuelve venta normal al liquidarlo y el efectivo
-- entra al arqueo cuando se CUADRA con el domiciliario. Los domicilios son solo
-- de la caja (no suben); la VENTA sube como siempre y lleva además canal,
-- domiciliario y valor del domicilio (campos opcionales: una web vieja los ignora).
-- El SQL de las operaciones está en src/features/domicilios/services/domicilios-sql.ts.

-- (1) pedidos: mesa_id deja de ser obligatorio (un domicilio no tiene mesa).
-- SQLite no quita un NOT NULL con ALTER: se reconstruye la tabla. La migración
-- corre DENTRO de una transacción con llaves foráneas prendidas (sqlx), donde
-- `PRAGMA foreign_keys = OFF` no hace nada. Por eso: llaves diferidas hasta el
-- COMMIT, se vacía la tabla (los platos y comandas quedan "huérfanos" un
-- instante), se crea la nueva con el MISMO nombre y se devuelven las filas con
-- los mismos ids: cada fila devuelta vuelve a amarrar a sus hijos. Si faltara
-- una sola, el COMMIT falla y no cambia nada.
PRAGMA defer_foreign_keys = ON;
CREATE TEMP TABLE pedidos_antes_0024 AS SELECT * FROM pedidos;
DELETE FROM pedidos;
DROP TABLE pedidos;
CREATE TABLE pedidos (
  id TEXT PRIMARY KEY,
  mesa_id TEXT REFERENCES mesas(id),
  mesero_id TEXT REFERENCES users(id),
  estado TEXT NOT NULL DEFAULT 'abierto' CHECK (estado IN ('abierto', 'cobrado', 'anulado')),
  venta_id TEXT REFERENCES sales(id) DEFERRABLE INITIALLY DEFERRED,
  abierto_at INTEGER NOT NULL,
  cerrado_at INTEGER,
  -- PRP-033: 'mesa' (la de siempre) | 'domicilio' (sin mesa).
  tipo TEXT NOT NULL DEFAULT 'mesa' CHECK (tipo IN ('mesa', 'domicilio')),
  -- Cobrada ⇔ tiene venta.
  CHECK ((estado = 'cobrado') = (venta_id IS NOT NULL)),
  -- Una mesa siempre tiene mesa; un domicilio nunca (nada de "mesa Domicilio" falsa).
  CHECK ((tipo = 'mesa') = (mesa_id IS NOT NULL))
);
INSERT INTO pedidos (id, mesa_id, mesero_id, estado, venta_id, abierto_at, cerrado_at, tipo)
  SELECT id, mesa_id, mesero_id, estado, venta_id, abierto_at, cerrado_at, 'mesa' FROM pedidos_antes_0024;
DROP TABLE pedidos_antes_0024;
-- El mismo índice de siempre: una sola cuenta abierta por mesa. Los domicilios
-- (mesa_id NULL) quedan fuera solos: en un índice único dos NULL no chocan.
CREATE UNIQUE INDEX pedidos_mesa_abierta ON pedidos(mesa_id) WHERE estado = 'abierto';

-- (2) Quién es domiciliario. NULL = no lo es. 'fijo' = empleado (el valor del
-- domicilio es del negocio); 'externo' = por carrera (el valor es suyo).
ALTER TABLE users ADD COLUMN tipo_domiciliario TEXT
  CHECK (tipo_domiciliario IN ('fijo', 'externo'));

-- (3) Valor del domicilio por defecto (el cajero lo puede cambiar en cada uno).
ALTER TABLE business ADD COLUMN valor_domicilio REAL NOT NULL DEFAULT 0
  CHECK (valor_domicilio >= 0);

-- (4) Cuadre de un domiciliario: la foto de lo que debía entregar y lo que contó
-- el cajero. Se amarra a los domicilios que cierra (domicilios.cuadre_id), no
-- al día: un domicilio de las 11:50 p. m. se cuadra a las 12:20 a. m. sin perderse.
-- efectivo_esperado = base + efectivo_cobrado − pago_domiciliario (solo externos).
CREATE TABLE cuadres_domiciliario (
  id TEXT PRIMARY KEY,
  domiciliario_id TEXT NOT NULL REFERENCES users(id),
  domicilios INTEGER NOT NULL CHECK (domicilios > 0),
  base REAL NOT NULL CHECK (base >= 0),
  efectivo_cobrado REAL NOT NULL CHECK (efectivo_cobrado >= 0),
  pago_domiciliario REAL NOT NULL CHECK (pago_domiciliario >= 0),
  efectivo_esperado REAL NOT NULL,
  -- Lo que contó el cajero. Negativo = la caja le pagó al domiciliario.
  efectivo_entregado REAL NOT NULL,
  diferencia REAL NOT NULL,
  transferencias REAL NOT NULL DEFAULT 0,
  transferencias_sin_confirmar INTEGER NOT NULL DEFAULT 0,
  cerrado_por TEXT REFERENCES users(id),
  created_at INTEGER NOT NULL,
  CHECK (ROUND(efectivo_esperado, 2) = ROUND(base + efectivo_cobrado - pago_domiciliario, 2)),
  CHECK (ROUND(diferencia, 2) = ROUND(efectivo_entregado - efectivo_esperado, 2))
);
CREATE INDEX cuadres_domiciliario_fecha ON cuadres_domiciliario(created_at);

-- (5) Los datos de entrega de un pedido tipo 'domicilio'. Tiempos en ms.
-- Estados: preparando → en_calle → (entregado) → liquidado, o
--          en_calle → no_entregado → anulado (PIN de admin); preparando → anulado.
CREATE TABLE domicilios (
  id TEXT PRIMARY KEY,
  pedido_id TEXT NOT NULL UNIQUE REFERENCES pedidos(id),
  cliente_id TEXT REFERENCES customers(id),
  nombre TEXT NOT NULL CHECK (length(trim(nombre)) > 0),
  telefono TEXT NOT NULL CHECK (length(trim(telefono)) > 0),
  direccion TEXT NOT NULL CHECK (length(trim(direccion)) > 0),
  indicaciones TEXT,
  domiciliario_id TEXT REFERENCES users(id),
  forma_pago TEXT NOT NULL CHECK (forma_pago IN ('efectivo', 'transferencia')),
  -- La forma de cobro concreta (qué Nequi, qué cuenta) con que se liquida.
  metodo_pago_id TEXT REFERENCES payment_methods(id),
  paga_con REAL CHECK (paga_con IS NULL OR paga_con >= 0),
  base_cambio REAL NOT NULL DEFAULT 0 CHECK (base_cambio >= 0),
  valor_domicilio REAL NOT NULL DEFAULT 0 CHECK (valor_domicilio >= 0),
  -- De quién es el valor del domicilio, CONGELADO al despachar según el tipo
  -- del domiciliario en ese momento: 'negocio' (fijo) | 'domiciliario' (externo).
  valor_domicilio_de TEXT CHECK (valor_domicilio_de IN ('negocio', 'domiciliario')),
  estado TEXT NOT NULL DEFAULT 'preparando'
    CHECK (estado IN ('preparando', 'en_calle', 'entregado', 'no_entregado', 'liquidado', 'anulado')),
  -- Por qué no se entregó / por qué se anuló.
  motivo TEXT,
  anulado_por TEXT REFERENCES users(id),
  -- Enganche del PRP-032 (bandeja "Pagos recibidos" del confirmador): el pago
  -- que confirmó esta transferencia. UNIQUE: un pago confirma UNA sola cosa.
  -- En la fase 1 nadie los llena: toda transferencia queda "sin confirmar".
  pago_id TEXT UNIQUE,
  pago_confirmado_por TEXT CHECK (pago_confirmado_por IN ('auto', 'domiciliario', 'cajero')),
  salio_at INTEGER,
  entregado_at INTEGER,
  liquidado_at INTEGER,
  anulado_at INTEGER,
  cuadre_id TEXT REFERENCES cuadres_domiciliario(id),
  created_at INTEGER NOT NULL,
  -- Solo el efectivo lleva "paga con".
  CHECK (forma_pago = 'efectivo' OR paga_con IS NULL),
  -- Despachado ⇔ tiene domiciliario y de quién es el valor del domicilio.
  CHECK (salio_at IS NULL OR (domiciliario_id IS NOT NULL AND valor_domicilio_de IS NOT NULL)),
  -- Fuera de 'preparando' (y de un anulado antes de salir) ya salió.
  CHECK (estado IN ('preparando', 'anulado') OR salio_at IS NOT NULL),
  CHECK (estado <> 'liquidado' OR liquidado_at IS NOT NULL),
  CHECK (estado <> 'anulado' OR (anulado_por IS NOT NULL AND motivo IS NOT NULL AND anulado_at IS NOT NULL)),
  -- Solo se cuadra lo que ya terminó.
  CHECK (cuadre_id IS NULL OR estado IN ('liquidado', 'anulado')),
  CHECK (pago_id IS NULL OR pago_confirmado_por IS NOT NULL)
);
CREATE INDEX domicilios_estado ON domicilios(estado);
CREATE INDEX domicilios_por_cuadrar ON domicilios(domiciliario_id) WHERE cuadre_id IS NULL;

-- (6) La venta recuerda que fue domicilio, quién lo llevó y el valor del
-- domicilio. Ese valor NO va dentro de total (como la propina): si es del
-- negocio (fijo) los reportes lo suman a ventas y utilidad; si es del
-- domiciliario (externo) no suma en nada.
ALTER TABLE sales ADD COLUMN canal TEXT CHECK (canal IN ('domicilio'));
ALTER TABLE sales ADD COLUMN domiciliario_nombre TEXT;
ALTER TABLE sales ADD COLUMN valor_domicilio REAL NOT NULL DEFAULT 0 CHECK (valor_domicilio >= 0);
ALTER TABLE sales ADD COLUMN valor_domicilio_de TEXT CHECK (valor_domicilio_de IN ('negocio', 'domiciliario'));

-- (7) El cierre de caja guarda también lo que entró por cuadres de domicilios
-- (neto: lo entregado menos las bases que habían salido del cajón).
ALTER TABLE cash_counts ADD COLUMN domicilios REAL NOT NULL DEFAULT 0;
