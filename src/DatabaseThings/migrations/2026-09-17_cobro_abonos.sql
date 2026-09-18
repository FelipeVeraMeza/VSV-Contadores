-- ===================================================================================
-- 2026-09-17 · PAGO PARCIAL DE UN COBRO
-- ===================================================================================
-- «Agregar un monto de pago parcial que se pueda ingresar manual, agregar un
--  mostrador de información que diga de lo facturado cuánto ya se pagó y cuánto
--  falta por pagar» — Víctor, 15-09-2026, en COBRO DEL MES (MEJORAS).
--
-- Hoy un cobro solo sabe decir PAGADA o PENDIENTE_PAGO. El cliente que abona la
-- mitad no tiene dónde quedar: o se le marca pagado —y se deja de perseguir la
-- otra mitad— o se le deja impago, y entonces el recordatorio le pide el total
-- a alguien que ya transfirió.
--
-- ── POR QUÉ UNA TABLA Y NO UNA COLUMNA `monto_pagado` ──────────────────────────
--
-- Una columna guarda el CUÁNTO y pierde el CUÁNDO, el CÓMO y el QUIÉN. Con dos
-- abonos de $30.000 no se puede contestar «¿cuándo entró el segundo?» ni deshacer
-- el que se cargó mal sin adivinar el saldo anterior. Y es plata: la regla de la
-- casa es que toda acción sobre dinero deje rastro de quién la hizo y sobre qué.
--
-- La suma vive donde siempre debió: SUM(cobro_abono.monto). El cobro no guarda
-- un total desnormalizado que se pueda desincronizar del detalle.
--
-- ── EL ABONO ES EN PESOS RECIBIDOS, O SEA CON IVA ──────────────────────────────
--
-- `cobro_mensual` guarda NETO (así están los 951 cobros con documento al lado),
-- pero el cliente transfiere el total con IVA. Si el abono se comparara contra el
-- neto, una factura de $50.000 quedaría «pagada» con $50.000 cuando el cliente
-- debía $59.500 y faltarían $9.500 que nadie volvería a mirar.
-- La regla del bruto vive en src/lib/montosCobro.js, probada contra los 1.174
-- documentos afectos ya emitidos.
--
-- ── AISLAMIENTO ────────────────────────────────────────────────────────────────
--
-- El abono NO repite `organizacion_id`: se llega a él por su cobro, y el cobro ya
-- filtra por organización. Copiar la columna abre la puerta a que un día el abono
-- diga una organización y su cobro otra, y entonces hay que decidir cuál miente.
-- Todas las consultas pasan por el JOIN con `cobro_mensual`.
-- ===================================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS cobro_abono (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    cobro_id          uuid NOT NULL REFERENCES cobro_mensual(id) ON DELETE CASCADE,

    -- En pesos recibidos (con IVA). Mayor que cero: un abono de $0 no es un
    -- pago, y uno negativo sería una nota de crédito — que tiene su propio
    -- camino (`monto_anulado`).
    monto             numeric(14,2) NOT NULL CHECK (monto > 0),

    -- Cuándo entró la plata, que no es lo mismo que cuándo se cargó al sistema.
    fecha             date NOT NULL DEFAULT CURRENT_DATE,

    medio_pago        varchar(30),
    nota              text,

    -- Quién lo cargó. El nombre se copia porque un usuario puede darse de baja y
    -- el registro de un pago tiene que seguir diciendo quién lo anotó.
    registrado_por    uuid REFERENCES usuario(id) ON DELETE SET NULL,
    registrado_nombre varchar(120),

    created_at        timestamptz NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE cobro_abono IS
    'Pagos parciales de un cobro. El monto va en pesos recibidos (con IVA), '
    'porque es lo que el cliente transfiere. La suma de los abonos es lo pagado; '
    'no se guarda un total en cobro_mensual para que no se desincronice.';

-- Se consulta siempre «los abonos de estos cobros»: sin este índice, pintar el
-- mes son 100 recorridos de toda la tabla.
CREATE INDEX IF NOT EXISTS cobro_abono_cobro_idx ON cobro_abono (cobro_id);

-- Para el mostrador del mes, que suma por fecha de pago.
CREATE INDEX IF NOT EXISTS cobro_abono_fecha_idx ON cobro_abono (fecha);

COMMIT;

-- ===================================================================================
-- VOLVER ATRÁS
-- ===================================================================================
-- Borra los pagos parciales registrados. Los cobros que hayan quedado en PAGADA
-- por completarse con abonos NO vuelven solos a PENDIENTE_PAGO: eso hay que
-- decidirlo mirando, no con un DROP.
--
-- BEGIN;
-- DROP TABLE IF EXISTS cobro_abono;
-- COMMIT;
-- ===================================================================================
