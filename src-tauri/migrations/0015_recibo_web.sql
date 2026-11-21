-- PRP-029 · Fase 6: RECIBO ÚNICO. Con la caja vinculada, el formato del recibo
-- lo define la web (Ajustes → Recibo) y la caja lo guarda aquí para imprimir
-- igual aunque pase días sin internet.
--
-- recibo_web   — el formato de la web tal cual (JSON {header[5], footer[5],
--                headerBig[5], footerBig[5], logo}). NULL = nunca bajó: la caja
--                imprime con su formato local (pestaña Negocio), como siempre.
-- recibo_marca — huella del formato que tiene la caja. Se manda en cada bajada
--                y la web solo devuelve el recibo cuando la suya es distinta.
--
-- Viven en cloud_link a propósito: al desvincular (o vincular a otra empresa)
-- se borran con el vínculo y la caja vuelve a su formato local. El formato
-- local (business.recibo_config) NUNCA se toca: sigue ahí para cuando la caja
-- se desvincule.
ALTER TABLE cloud_link ADD COLUMN recibo_web   TEXT;
ALTER TABLE cloud_link ADD COLUMN recibo_marca TEXT;
