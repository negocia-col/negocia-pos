-- PRP-029 · Fase 1: la caja conoce su serie y tiene identidad propia.

-- (1) Serie de esta caja en la empresa (C1, C2…). La asigna la web al vincular
-- y sale impresa en cada documento: C1-000123, COT-C1-0012, G-C1-0034. Sin
-- vincular (o vinculada antes de esta versión, hasta la siguiente subida) queda
-- NULL y se imprime como siempre: No. 000123.
ALTER TABLE cloud_link ADD COLUMN serie TEXT;

-- (2) Id estable de la caja. Vive aparte de cloud_link porque esa fila se borra
-- al desconectar: este id sobrevive para que, si la caja se vuelve a vincular
-- a la misma empresa, la web la reconozca y le devuelva SU serie (y no le dé
-- una nueva cuyos números chocarían con los ya impresos).
CREATE TABLE IF NOT EXISTS caja_identidad (
  id      INTEGER PRIMARY KEY CHECK (id = 1),
  caja_id TEXT NOT NULL
);
INSERT OR IGNORE INTO caja_identidad (id, caja_id) VALUES (1, lower(hex(randomblob(16))));
