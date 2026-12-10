-- ============================================================================
-- OPERACIÓN RENTA · LA LISTA DE PRECIOS · 10-12-2026
-- ----------------------------------------------------------------------------
-- Felipe pasó la lista: cada cliente tiene un precio BASE (el de diciembre) y
-- cada mes que pasa sin pagar el precio sube ×1,5, hasta mayo
-- (src/lib/rentaServicio.js · precioRentaDelMes).
--
-- renta_contrato.precio_base   el precio de diciembre, NETO. NO es el pactado:
--                              precio_neto sigue siendo lo que se cobró (el
--                              link o el pago registrado).
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE renta_contrato ADD COLUMN IF NOT EXISTS precio_base numeric(12,0);
ALTER TABLE renta_contrato DROP CONSTRAINT IF EXISTS renta_contrato_precio_base_check;
ALTER TABLE renta_contrato ADD CONSTRAINT renta_contrato_precio_base_check CHECK (precio_base IS NULL OR precio_base > 0);

COMMENT ON COLUMN renta_contrato.precio_base IS
  'Precio de lista de diciembre, neto. Sube x1,5 por mes hasta mayo (lib/rentaServicio.js precioRentaDelMes).';

COMMIT;
