-- FLOW Y CONCILIACIÓN BANCARIA · 06-10-2026
--
-- QUÉ RESUELVE
-- Saber qué pago corresponde a qué factura. Hasta hoy:
--   · los clientes pagaban por un botón de Flow genérico (escribían el monto) o
--     por transferencia, y nada en el sistema ligaba ese pago con su factura;
--   · la cartola del BCI (555 movimientos) estaba cargada pero todos seguían en
--     PENDIENTE: la «conciliación» de cobros se hacía con la planilla de deudores,
--     no con el banco.
--
-- DOS TABLAS NUEVAS
--   pago_flow                 cada cobro creado en Flow (enlace personalizado,
--                             con su factura) y cada pago que entró por el botón
--                             genérico (origen «historico»), con lo que Flow
--                             informa: comisión, neto y fecha en que lo deposita.
--   movimiento_conciliacion   qué movimiento del banco paga qué factura (o qué
--                             pagos de Flow trae un depósito de Flow). Una
--                             transferencia puede pagar dos meses y un depósito
--                             de Flow junta varios pagos: por eso es una tabla
--                             aparte y no una columna en el movimiento.
--
-- Y A movimientos_bancarios, columnas para saber quién lo concilió y cuándo.
--
-- Idempotente: se puede correr dos veces.

CREATE TABLE IF NOT EXISTS pago_flow (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id  uuid REFERENCES organizacion(id) ON DELETE SET NULL,
    -- Nuestro número de orden. Flow lo devuelve en cada aviso: es lo que liga el
    -- pago con el cobro sin depender de nada más.
    commerce_order   varchar(45) NOT NULL UNIQUE,
    flow_order       bigint UNIQUE,
    token            varchar(100),
    url              text,
    origen           varchar(12) NOT NULL
                     CHECK (origen IN ('cobro', 'whatsapp', 'manual', 'historico')),
    cobro_id         uuid REFERENCES cobro_mensual(id) ON DELETE SET NULL,
    empresa_id       uuid REFERENCES empresa(id) ON DELETE SET NULL,
    persona_id       uuid REFERENCES persona(id) ON DELETE SET NULL,
    conversacion_id  uuid REFERENCES whatsapp_conversacion(id) ON DELETE SET NULL,
    asunto           text NOT NULL,
    detalle          jsonb,
    monto            numeric NOT NULL CHECK (monto > 0),
    email            varchar(200),
    estado           varchar(10) NOT NULL DEFAULT 'pendiente'
                     CHECK (estado IN ('pendiente', 'pagado', 'rechazado', 'anulado')),
    medio            varchar(60),
    pagador          varchar(200),
    fecha_pago       timestamptz,
    comision         numeric,
    impuesto         numeric,
    neto             numeric,
    fecha_deposito   date,
    vence_at         timestamptz,
    -- Cuándo se aplicaron los efectos del pago (cobro pagado, aviso al cliente).
    -- Flow puede avisar dos veces el mismo pago: esto es lo que impide marcar
    -- dos veces o mandar dos «recibimos tu pago».
    aplicado_at      timestamptz,
    creado_por       uuid REFERENCES usuario(id) ON DELETE SET NULL,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pago_flow_cobro_idx    ON pago_flow (cobro_id);
CREATE INDEX IF NOT EXISTS pago_flow_estado_idx   ON pago_flow (organizacion_id, estado, created_at DESC);
CREATE INDEX IF NOT EXISTS pago_flow_deposito_idx ON pago_flow (fecha_deposito) WHERE estado = 'pagado';

-- QUÉ PAGO SE APLICÓ A QUÉ FACTURA, Y QUIÉN LO APROBÓ
-- Nada se da por pagado solo (decisión de Felipe, 06-10-2026): el sistema
-- PROPONE a qué factura corresponde cada pago y una persona da el visto bueno.
-- Recién con esa fila la factura pasa a pagada.
--   · origen 'flow'  → un pago de Flow (pago_flow_id)
--   · origen 'banco' → un abono de la cartola (movimiento_id), típicamente una
--                      transferencia directa a la cuenta
-- Una transferencia puede pagar dos meses: dos filas con el mismo movimiento.
CREATE TABLE IF NOT EXISTS conciliacion_pago (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id  uuid REFERENCES organizacion(id) ON DELETE SET NULL,
    origen           varchar(6) NOT NULL CHECK (origen IN ('flow', 'banco')),
    pago_flow_id     uuid REFERENCES pago_flow(id) ON DELETE CASCADE,
    movimiento_id    uuid REFERENCES movimientos_bancarios(id) ON DELETE CASCADE,
    cobro_id         uuid NOT NULL REFERENCES cobro_mensual(id) ON DELETE CASCADE,
    monto            numeric NOT NULL CHECK (monto > 0),
    -- Cómo se llegó a la factura: 'orden' (enlace personalizado), 'sugerida'
    -- (el sistema la propuso y se aprobó tal cual) o 'manual' (se eligió otra).
    via              varchar(10) NOT NULL CHECK (via IN ('orden', 'sugerida', 'manual')),
    confianza        varchar(6),
    aprobado_por     uuid REFERENCES usuario(id) ON DELETE SET NULL,
    aprobado_nombre  varchar(150),
    created_at       timestamptz NOT NULL DEFAULT now(),
    CHECK ((origen = 'flow' AND pago_flow_id IS NOT NULL AND movimiento_id IS NULL)
        OR (origen = 'banco' AND movimiento_id IS NOT NULL AND pago_flow_id IS NULL))
);
-- Para DESHACER con exactitud: qué abono creó la aprobación (pago parcial) y si
-- fue ella la que dejó la factura en PAGADA.
ALTER TABLE conciliacion_pago
    ADD COLUMN IF NOT EXISTS abono_id     uuid REFERENCES cobro_abono(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS marco_pagada boolean NOT NULL DEFAULT false;
-- «registrado»: el pago se liga a una factura que YA figuraba pagada (se marcó
-- a mano con la planilla). No cambia la factura: solo deja trazado qué pago fue.
ALTER TABLE conciliacion_pago ALTER COLUMN confianza TYPE varchar(12);
CREATE INDEX IF NOT EXISTS conc_pago_cobro_idx ON conciliacion_pago (cobro_id);
CREATE INDEX IF NOT EXISTS conc_pago_flow_idx  ON conciliacion_pago (pago_flow_id);
CREATE INDEX IF NOT EXISTS conc_pago_mov_idx   ON conciliacion_pago (movimiento_id);

-- El estado de revisión de un pago de Flow, aparte de su estado en Flow.
ALTER TABLE pago_flow
    ADD COLUMN IF NOT EXISTS revision        varchar(11) NOT NULL DEFAULT 'por_revisar'
        CHECK (revision IN ('por_revisar', 'aprobado', 'descartado')),
    ADD COLUMN IF NOT EXISTS revisado_por    uuid REFERENCES usuario(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS revisado_nombre varchar(150),
    ADD COLUMN IF NOT EXISTS revisado_at     timestamptz,
    ADD COLUMN IF NOT EXISTS nota_revision   text;

-- El depósito de Flow en el banco: el abono que trae juntos los netos de los
-- pagos con una misma fecha de depósito. NO paga facturas (eso ya lo hicieron
-- los pagos de Flow): solo se marca como explicado, para que no aparezca como
-- una transferencia más.
ALTER TABLE pago_flow
    ADD COLUMN IF NOT EXISTS deposito_movimiento_id uuid REFERENCES movimientos_bancarios(id) ON DELETE SET NULL;

ALTER TABLE movimientos_bancarios
    ADD COLUMN IF NOT EXISTS conciliado_at     timestamptz,
    ADD COLUMN IF NOT EXISTS conciliado_por    uuid REFERENCES usuario(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS conciliado_nombre varchar(150),
    ADD COLUMN IF NOT EXISTS nota_conciliacion text;

-- Los estados que usa la conciliación. Los 555 de hoy están en PENDIENTE.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'movimientos_bancarios_estado_check') THEN
        ALTER TABLE movimientos_bancarios
            ADD CONSTRAINT movimientos_bancarios_estado_check
            CHECK (estado IN ('PENDIENTE', 'CONCILIADO', 'IGNORADO'));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS mov_banc_empresa_fecha_idx ON movimientos_bancarios (empresa_id, fecha DESC);
