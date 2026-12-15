-- Deshace 2026-12-14_f29_propuesta_sii.sql.
-- Se pierden las lecturas de la propuesta del SII guardadas en tablas. El
-- historial de la pantalla sigue en f29_evento (tipo 'propuesta_sii').
BEGIN;
SET LOCAL lock_timeout = '3s';

DROP VIEW IF EXISTS f29_propuesta_ultima;
DROP TABLE IF EXISTS f29_propuesta_linea;
DROP TABLE IF EXISTS f29_propuesta_sii;

COMMIT;
