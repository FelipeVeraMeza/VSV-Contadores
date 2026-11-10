-- ===================================================================================
-- 2026-11-10 · GASTOS MENORES DEL CLIENTE: LA PLANILLA Y SU AUTORIZACIÓN
-- ===================================================================================
-- «Los gastos se deben contabilizar automático (obvio que se debe autorizar por
--  el contador y ahí contabilizar) una vez el cliente suba la planilla. La
--  planilla va a llegar con datos como nombre del proveedor, RUT, monto y
--  concepto. Con este último sabremos a qué cuenta contable corresponde.»
--  — Víctor, 10-11-2026.
--
-- Cada planilla que sube el cliente es un ENVÍO con sus GASTOS (una fila por
-- gasto, con la cuenta que se propone según el concepto). El contador lo revisa
-- en Contabilidad → Gastos menores, puede cambiar la cuenta de cualquier fila y:
--   · lo AUTORIZA → se generan los asientos (uno por mes) y el envío queda
--     «contabilizado» con los ids de esos comprobantes;
--   · lo RECHAZA con un motivo → al cliente se le avisa por correo.
--
-- ── POR QUÉ SIN CLAVES FORÁNEAS A empresa, tarea NI usuario ──────────────────────
-- Una FK hacia una tabla existente toma un bloqueo sobre ESA tabla mientras dura
-- la transacción que la crea. Las pruebas corren contra la base compartida dentro
-- de una transacción que se deshace: con FK a empresa, bloquearían las escrituras
-- a empresa de producción mientras corren. La pertenencia la controla el código
-- (organizacion_id + empresaPermitida), como en el resto del módulo. La única FK
-- es entre las dos tablas nuevas.
-- ===================================================================================
BEGIN;

CREATE TABLE IF NOT EXISTS gasto_menor_envio (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id  uuid,
    empresa_id       uuid NOT NULL,
    tarea_id         uuid,                       -- el ticket que se le creó al responsable
    estado           varchar(15) NOT NULL DEFAULT 'pendiente'
                     CHECK (estado IN ('pendiente', 'contabilizado', 'rechazado')),
    huella           varchar(32) NOT NULL,       -- para no recibir la misma planilla dos veces
    archivo          varchar(200),
    cantidad         integer NOT NULL CHECK (cantidad > 0),
    total            numeric(14,0) NOT NULL CHECK (total > 0),
    enviado_por      uuid,
    enviado_nombre   varchar(120),
    created_at       timestamptz NOT NULL DEFAULT now(),
    -- La revisión del contador.
    revisado_por     uuid,
    revisado_nombre  varchar(120),
    revisado_at      timestamptz,
    contrapartida    varchar(20),                -- 1101-01 caja · 1106-07 fondos a rendir · 2112-01 socio
    comprobante_ids  uuid[],
    motivo_rechazo   text
);
CREATE INDEX IF NOT EXISTS gasto_menor_envio_empresa_idx ON gasto_menor_envio (empresa_id, estado, created_at DESC);
CREATE INDEX IF NOT EXISTS gasto_menor_envio_huella_idx ON gasto_menor_envio (empresa_id, huella) WHERE estado <> 'rechazado';

CREATE TABLE IF NOT EXISTS gasto_menor (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    envio_id         uuid NOT NULL REFERENCES gasto_menor_envio(id) ON DELETE CASCADE,
    fila             integer,                    -- la fila de la planilla, para hablar con el cliente
    fecha            date NOT NULL,
    proveedor        varchar(200) NOT NULL,
    rut_proveedor    varchar(12),
    concepto         varchar(60) NOT NULL,
    detalle          varchar(200),
    monto            numeric(14,0) NOT NULL CHECK (monto > 0),   -- total pagado: sin factura no se separa IVA
    documento        varchar(60),
    respaldo         varchar(40),
    cuenta_propuesta varchar(20) NOT NULL,       -- la del concepto (o 4201-39 si no tiene respaldo)
    cuenta_final     varchar(20)                 -- la que dejó el contador al autorizar
);
CREATE INDEX IF NOT EXISTS gasto_menor_envio_fk_idx ON gasto_menor (envio_id);

COMMENT ON TABLE gasto_menor_envio IS 'Planillas de gastos menores (sin factura) que sube el cliente; el contador las autoriza y se contabilizan. 10-11-2026.';
COMMENT ON TABLE gasto_menor IS 'Un gasto de la planilla, con la cuenta propuesta por su concepto y la que dejó el contador.';

COMMIT;

-- Reversa:
-- DROP TABLE IF EXISTS gasto_menor; DROP TABLE IF EXISTS gasto_menor_envio;
