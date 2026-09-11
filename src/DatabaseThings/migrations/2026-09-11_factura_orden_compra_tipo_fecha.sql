-- ===================================================================================
-- 2026-09-11 · TRES DATOS QUE LA FACTURA NO PODÍA GUARDAR
-- ===================================================================================
-- Tres pedidos del módulo FACTURADOR, los tres del mismo tipo: el dato existe en
-- el negocio pero no tenía dónde vivir en la base.
--
--   ORDEN DE COMPRA EN FACTURA
--     «A la factura debe poder asignársele una orden de compra. Es un campo
--      OPCIONAL». Hoy no hay columna: el número de OC que manda el cliente se
--      pierde, y cuando después reclama por qué su factura no la trae, no hay
--      dónde mirar.
--
--   CRÉDITO O DÉBITO
--     «Debe poder seleccionarse si es crédito o débito la factura. Debe poder
--      marcarse ahí qué opción quiere uno como predeterminada».
--
--   FECHA DE FACTURACIÓN
--     «Debe poder ponerse fecha de facturación. Si se factura con fecha del mes
--      anterior, esta no debe poder ponerse si uno se encuentra en el 9no día
--      del mes».
--
-- ── LO QUE ESTA MIGRACIÓN NO HACE ──────────────────────────────────────────────
--
-- NO toca el robot que emite en el SII. Orden de compra, forma de pago y fecha
-- son campos del formulario del SII: guardarlos acá los deja registrados y
-- visibles en el sistema, pero para que salgan IMPRESOS en el documento
-- tributario hay que escribirlos en la página del SII, y eso se decidió a
-- propósito dejarlo aparte (11-09-2026) porque un error ahí emite mal una
-- factura real.
--
-- Hoy `fecha_emision` se escribe siempre con NOW() en el momento en que corre el
-- robot. `fecha_facturacion` es la fecha que la PERSONA eligió; cuando no elige,
-- queda NULL y manda la de emisión, que es el comportamiento de siempre.
--
-- ── POR QUÉ LAS TRES ADMITEN NULL ──────────────────────────────────────────────
--
-- Hay 1.083 cobros ya cargados (883 pagados, 60 anulados). Ninguno tiene estos
-- datos y no se pueden inventar: NULL dice «no se registró», que es la verdad.
-- Poner un valor por omisión afirmaría algo que nadie decidió — y en una factura
-- pagada hace seis meses, afirmar que era «crédito» es inventar contabilidad.
--
-- ── POR QUÉ EL TIPO ES varchar Y NO UN enum ────────────────────────────────────
--
-- `cobro_mensual.tipo_dte` y `estado` ya son varchar con CHECK. Un enum nuevo
-- obligaría a una migración para agregar un valor, y acá el conjunto puede
-- crecer (transferencia, efectivo). El CHECK da la misma garantía y se cambia
-- con un ALTER.
-- ===================================================================================

BEGIN;

-- ── 1. ORDEN DE COMPRA ────────────────────────────────────────────────────────
-- Opcional por definición del pedido. El largo 40 sale del propio SII, que
-- acepta hasta 40 caracteres en el número de orden de compra.
ALTER TABLE cobro_mensual
    ADD COLUMN IF NOT EXISTS orden_compra varchar(40);

COMMENT ON COLUMN cobro_mensual.orden_compra IS
    'Número de orden de compra del cliente. Opcional. NULL = el cliente no la entregó o no aplica.';

-- ── 2. CRÉDITO O DÉBITO ───────────────────────────────────────────────────────
-- NULL = no se eligió (todo lo histórico). No se asume ninguna de las dos.
ALTER TABLE cobro_mensual
    ADD COLUMN IF NOT EXISTS forma_pago varchar(10);

ALTER TABLE cobro_mensual
    DROP CONSTRAINT IF EXISTS cobro_mensual_forma_pago_check;
ALTER TABLE cobro_mensual
    ADD CONSTRAINT cobro_mensual_forma_pago_check
    CHECK (forma_pago IS NULL OR forma_pago IN ('credito', 'debito'));

COMMENT ON COLUMN cobro_mensual.forma_pago IS
    'credito | debito. NULL = no se eligió (así están los 1.083 cobros anteriores al 11-09-2026).';

-- ── 3. FECHA DE FACTURACIÓN ───────────────────────────────────────────────────
-- La fecha que la persona ELIGIÓ. Distinta de `fecha_emision`, que es cuándo el
-- robot emitió de hecho. Cuando nadie elige, queda NULL y manda la de emisión.
--
-- La regla del día 9 NO se pone como CHECK: depende de la fecha de HOY, y un
-- CHECK que consulta CURRENT_DATE se evalúa también al leer, así que una fila
-- válida al escribirla se volvería inválida al mes siguiente y rompería
-- consultas que no tienen nada que ver. Va en el controlador, que es donde se
-- puede explicar el porqué a quien intenta guardarla.
ALTER TABLE cobro_mensual
    ADD COLUMN IF NOT EXISTS fecha_facturacion date;

COMMENT ON COLUMN cobro_mensual.fecha_facturacion IS
    'Fecha elegida a mano para la factura. NULL = se usa fecha_emision. La regla '
    '«no se puede fechar en el mes anterior pasado el día 9» se valida en el '
    'controlador, no acá: depende de CURRENT_DATE y un CHECK la reevaluaría al leer.';

-- ── 4. LA PREFERENCIA DE FORMA DE PAGO ────────────────────────────────────────
-- «Debe poder marcarse ahí qué opción quiere uno como predeterminada».
--
-- Es una preferencia de la ORGANIZACIÓN, no de cada factura: se elige una vez y
-- vale para las siguientes. Va en `organizacion` y no en `usuario` porque lo que
-- se factura es de la oficina — si cada persona tuviera la suya, dos personas
-- emitiendo el mismo lote producirían facturas distintas.
ALTER TABLE organizacion
    ADD COLUMN IF NOT EXISTS forma_pago_default varchar(10);

ALTER TABLE organizacion
    DROP CONSTRAINT IF EXISTS organizacion_forma_pago_default_check;
ALTER TABLE organizacion
    ADD CONSTRAINT organizacion_forma_pago_default_check
    CHECK (forma_pago_default IS NULL OR forma_pago_default IN ('credito', 'debito'));

COMMENT ON COLUMN organizacion.forma_pago_default IS
    'Forma de pago que viene marcada al emitir. NULL = no hay preferencia y no se marca ninguna.';

COMMIT;

-- ===================================================================================
-- VOLVER ATRÁS
-- ===================================================================================
-- BEGIN;
-- ALTER TABLE cobro_mensual DROP CONSTRAINT IF EXISTS cobro_mensual_forma_pago_check;
-- ALTER TABLE cobro_mensual DROP COLUMN IF EXISTS orden_compra;
-- ALTER TABLE cobro_mensual DROP COLUMN IF EXISTS forma_pago;
-- ALTER TABLE cobro_mensual DROP COLUMN IF EXISTS fecha_facturacion;
-- ALTER TABLE organizacion  DROP CONSTRAINT IF EXISTS organizacion_forma_pago_default_check;
-- ALTER TABLE organizacion  DROP COLUMN IF EXISTS forma_pago_default;
-- COMMIT;
-- ===================================================================================
