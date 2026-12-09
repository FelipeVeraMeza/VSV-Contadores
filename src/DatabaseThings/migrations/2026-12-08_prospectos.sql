-- =============================================================================
-- PROSPECTOS · 08-12-2026 (docs/prospectos-requerimientos.md)
-- Solo AGREGA columnas opcionales a `persona`. No cambia ni borra datos.
-- Sin esta migración la pantalla funciona igual; estos campos no se guardan.
-- =============================================================================
BEGIN;

-- #58 Valor estimado del negocio (neto mensual, en pesos). Suma el embudo.
ALTER TABLE persona ADD COLUMN IF NOT EXISTS valor_estimado numeric(12,0);

-- #19 Quién lo recomendó (texto libre: el nombre del cliente o de la persona).
ALTER TABLE persona ADD COLUMN IF NOT EXISTS referido_por text;

-- #18 Campaña de origen (p. ej. «Meta · renta 2027»), además del origen.
ALTER TABLE persona ADD COLUMN IF NOT EXISTS campana text;

-- #54 Calificación: qué es, ventas aproximadas, trabajadores, urgencia.
--     { "tipo": "empresa_nueva", "ventas": "0-2M", "trabajadores": 0, "urgencia": "alta" }
ALTER TABLE persona ADD COLUMN IF NOT EXISTS calificacion jsonb;

-- Para listar rápido la cartera abierta por organización.
CREATE INDEX IF NOT EXISTS idx_persona_org_estado ON persona (organizacion_id, estado) WHERE activo;

COMMIT;
