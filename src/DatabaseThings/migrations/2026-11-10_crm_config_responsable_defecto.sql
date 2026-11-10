-- ===================================================================================
-- 2026-11-10 · RESPONSABLE POR DEFECTO DE LO QUE PIDE UN CLIENTE
-- ===================================================================================
-- 108 de las 110 empresas activas no tienen responsable. Lo que pide un cliente
-- desde su cuenta (reunión, planilla de gastos, «pedir un cambio») caía en «el
-- administrador más antiguo», que es la cuenta master: nadie lo veía.
--
-- Felipe definió el 10-11-2026 que lo reciba Matías. Se guarda como dato de la
-- organización —no escrito en el código— para poder cambiarlo sin desplegar.
-- Si queda NULL, se sigue usando el administrador más antiguo, como antes.
--
-- Columna nueva, sin valor por defecto: en Postgres es instantáneo y no
-- reescribe la tabla (crm_config tiene una fila por organización).
-- ===================================================================================
BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE crm_config
    ADD COLUMN IF NOT EXISTS responsable_defecto_id uuid REFERENCES usuario(id) ON DELETE SET NULL;

COMMENT ON COLUMN crm_config.responsable_defecto_id IS
    'Quién recibe lo que pide un cliente (reuniones, gastos menores, pedidos) cuando su empresa no tiene responsable. NULL = el administrador más antiguo.';

COMMIT;

-- Reversa:
-- ALTER TABLE crm_config DROP COLUMN IF EXISTS responsable_defecto_id;
