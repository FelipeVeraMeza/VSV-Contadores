-- ===================================================================================
-- 2026-11-18 · El nombre que ve el cliente en el remitente
-- ===================================================================================
-- EL PROBLEMA
-- El remitente se armaba con `usuario.nombre`, que es el nombre legal completo y en
-- mayúsculas: los correos de Víctor llegaban como «VICTOR IGNACIO VOLLAIRE SILVA».
-- Cambiar `usuario.nombre` no sirve: ese nombre se usa en todo el sistema (bitácora,
-- responsables, contratos).
--
-- LA SOLUCIÓN
-- Un nombre propio para el remitente, por usuario, como el correo y la firma.
-- NULL = se usa `usuario.nombre`, como antes.
--
-- Idempotente.
-- ===================================================================================

BEGIN;

ALTER TABLE usuario ADD COLUMN IF NOT EXISTS nombre_remitente varchar(80);

COMMENT ON COLUMN usuario.nombre_remitente IS
    'Nombre que ve el cliente en el remitente («Víctor Vollaire»). NULL = usuario.nombre.';

COMMIT;
