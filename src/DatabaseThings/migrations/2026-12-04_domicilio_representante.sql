-- ============================================================================
-- CRM · DOMICILIO DEL REPRESENTANTE LEGAL · 04-12-2026
-- ----------------------------------------------------------------------------
-- La ficha guardaba la dirección de la empresa (casa matriz, en `sucursal`) y
-- del representante solo el nombre y el RUT. El contrato de oficina virtual
-- exige dónde VIVE el representante, y no había dónde dejarlo en el CRM.
-- Aditivo y sin DEFAULT: no reescribe la tabla. Se puede correr más de una vez.
-- El código funciona sin estas columnas (ver src/utils/domicilioRep.js).
-- Deshacer: ROLLBACK_2026-12-04_domicilio_representante.sql
-- ============================================================================
BEGIN;
-- `empresa` la lee toda la app: si está ocupada, se rinde en vez de dejarla en cola.
SET LOCAL lock_timeout = '3s';
ALTER TABLE empresa
    ADD COLUMN IF NOT EXISTS direccion_rep varchar(255),
    ADD COLUMN IF NOT EXISTS comuna_rep    varchar(100);

-- Lo que ya se sabe: el último contrato enviado de cada empresa, si es del
-- mismo representante que tiene la ficha.
UPDATE empresa e
   SET direccion_rep = u.rep_direccion, comuna_rep = u.rep_comuna
  FROM (SELECT DISTINCT ON (empresa_id) empresa_id, rep_nombre, rep_direccion, rep_comuna
          FROM ov_solicitud
         WHERE empresa_id IS NOT NULL AND codigo NOT LIKE 'PRUEBA-%'
           AND estado IN ('aceptada', 'en_firma', 'firmada', 'entregada')
           AND COALESCE(TRIM(rep_direccion), '') <> ''
         ORDER BY empresa_id, created_at DESC) u
 WHERE u.empresa_id = e.id AND e.direccion_rep IS NULL
   AND lower(TRIM(u.rep_nombre)) = lower(TRIM(e.nombre_rep));
COMMIT;
