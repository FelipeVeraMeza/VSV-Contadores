-- ===================================================================================
-- 2026-09-11 · RESPALDO DE LAS CREDENCIALES QUE ESTABAN EN TEXTO PLANO
-- ===================================================================================
-- ESTE ARCHIVO NO SE EJECUTA A MANO. Documenta la tabla que crea la migración
-- `2026-09-11_cifrar_credenciales_en_texto_plano.mjs`, que es un `.mjs` porque
-- el cifrado usa `encrypt()` de utils/crypto.js y eso no se puede hacer en SQL.
--
-- Existe para que la tabla quede versionada en el repositorio. La prueba de
-- SEC-008 (`qa/casos/esquema-versionado.test.mjs`) compara las tablas de
-- producción contra los `.sql` del repo, y una tabla sin CREATE acá aparece como
-- «tabla de producción que no crea ningún archivo del repositorio» —que es
-- exactamente el problema que esa prueba vino a resolver: había ONCE así—.
--
-- QUÉ CONTIENE
-- Las 35 filas de `empresa_credenciales` cuyas claves estaban guardadas SIN
-- CIFRAR, tal como estaban antes de cifrarlas: 35 del SII y 2 web.
--
-- POR QUÉ EL RESPALDO VIVE EN LA BASE Y NO EN UN ARCHIVO
-- Un archivo con claves del SII en texto plano, en el disco de alguien, sería
-- peor que el problema que se vino a arreglar.
--
-- CUÁNDO SE PUEDE BORRAR
-- Cuando la migración se dé por firme. Mientras exista, es lo único que permite
-- volver atrás si apareciera una clave que no se lee bien:
--
--     UPDATE empresa_credenciales ec
--        SET sii_password_encrypted = r.sii_password_encrypted,
--            web_password_encrypted = r.web_password_encrypted
--       FROM respaldo_credenciales_sin_cifrar_20260911 r
--      WHERE r.empresa_id = ec.empresa_id;
--
-- Para borrarla:
--     DROP TABLE respaldo_credenciales_sin_cifrar_20260911;
-- ===================================================================================

CREATE TABLE IF NOT EXISTS respaldo_credenciales_sin_cifrar_20260911 (
    empresa_id              UUID,
    sii_password_encrypted  TEXT,
    web_password_encrypted  TEXT,
    updated_at              TIMESTAMPTZ,
    respaldado_at           TIMESTAMPTZ
);
