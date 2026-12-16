-- Para las pruebas de las solicitudes de contrato (16-12-2026): lo mínimo de la
-- ficha del trabajador de RRHH para que la migración pueda apuntar a ella.
CREATE TABLE IF NOT EXISTS rem_trabajador (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id uuid NOT NULL,
  empresa_id uuid NOT NULL,
  nombres varchar(150) NOT NULL
);
