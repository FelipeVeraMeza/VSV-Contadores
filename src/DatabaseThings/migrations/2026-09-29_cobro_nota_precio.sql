-- ===================================================================================
-- 2026-09-29 · Por qué cambió el precio, para decírselo al cliente
-- ===================================================================================
-- POR QUÉ
-- La planilla mensual de facturación trae, por cliente, si el honorario SUBE,
-- BAJA o se mantiene y por qué (el tramo de movimiento de la empresa, los
-- trabajadores, una corrección). Esa explicación no llegaba al cliente: le
-- aparecía una factura por otro monto sin una palabra.
--
-- QUÉ GUARDA
-- `nota_precio`: la frase YA REDACTADA PARA EL CLIENTE (no la nota interna de la
-- planilla, que habla de "contrato PENDIENTE" y "reglas actuales"). Se arma con
-- src/lib/motivoPrecio.js y viaja al correo de la factura. NULL = no hay nada
-- que explicar (el precio se mantiene), y el correo no agrega ningún párrafo.
--
-- Va en el cobro y no en la empresa: el motivo es de ESE mes.
-- Idempotente.
-- ===================================================================================

ALTER TABLE cobro_mensual ADD COLUMN IF NOT EXISTS nota_precio text;
