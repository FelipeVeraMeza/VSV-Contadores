-- ============================================================================
-- F29 · LA PROPUESTA DEL SII QUEDA EN LA BASE · 14-12-2026
-- ----------------------------------------------------------------------------
-- Pedido de Felipe: «esa información debe quedar en nuestra base de datos para
-- tener en cuenta qué valores tiene y tomar buenas decisiones». Hoy cada
-- lectura del robot («Iniciar», src/services/propuestaF29Sii.js) queda solo
-- como un evento JSON en f29_evento (tipo 'propuesta_sii'): sirve de historial,
-- pero no se puede consultar por código, mes ni cliente.
--
-- 1. f29_propuesta_sii         una fila por cada vez que el robot entra al SII:
--                              qué dijo el SII (total, mensaje, si ya había
--                              declaración), si se guardó el formulario, la FOTO
--                              de nuestro cálculo en ese momento y si las
--                              compras y ventas cuadraban.
-- 2. f29_propuesta_linea       cada código de la propuesta (538, 511, 504, 62,
--                              151, 91…) con el valor del SII y el nuestro.
-- 3. f29_propuesta_ultima      vista: la última lectura buena de cada F29.
--
-- f29_evento sigue igual (el historial de la pantalla no cambia).
-- Solo agrega. Se puede correr más de una vez.
-- Deshacer: ROLLBACK_2026-12-14_f29_propuesta_sii.sql
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS f29_propuesta_sii (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    declaracion_id      uuid NOT NULL REFERENCES f29_declaracion(id) ON DELETE CASCADE,
    organizacion_id     uuid REFERENCES organizacion(id) ON DELETE SET NULL,
    empresa_id          uuid NOT NULL REFERENCES empresa(id) ON DELETE CASCADE,
    periodo             date NOT NULL,
    -- leida: se leyó la propuesta · ya_declarado: el SII tiene una declaración
    -- vigente · guardada_previa: había un F29 guardado y no se pudo seguir ·
    -- error: no se llegó (clave, SII caído…)
    resultado           varchar(16) NOT NULL,
    total_sii           bigint,
    mensaje_sii         text,
    rut_sii             varchar(14),
    habia_guardada      boolean NOT NULL DEFAULT false,
    -- «Guardar Formulario»: si el SII confirmó y qué dijo. NUNCA se envía.
    guardado_sii        boolean,
    guardado_mensaje    text,
    -- Lo que nosotros calculábamos en ese momento (débito, crédito, remanente,
    -- ppm, retención, total…), para saber contra qué se comparó aunque después
    -- se recalcule.
    calculo_sistema     jsonb,
    total_sistema       bigint,
    -- Compras y ventas contra el SII (538 ↔ débito, 511 ↔ crédito).
    rcv_cuadra          boolean,
    dif_debito          bigint,
    dif_credito         bigint,
    dif_total           bigint,
    -- Lo que mostró cada asistente (PPM, Boletas, Honorarios).
    asistentes          jsonb,
    error               text,
    falla               varchar(16),
    duracion_ms         integer,
    usuario_id          uuid REFERENCES usuario(id) ON DELETE SET NULL,
    usuario_nombre      varchar(120),
    created_at          timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT f29_propuesta_sii_resultado_check
        CHECK (resultado IN ('leida', 'ya_declarado', 'guardada_previa', 'error'))
);
CREATE INDEX IF NOT EXISTS idx_f29_propuesta_decl ON f29_propuesta_sii (declaracion_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_f29_propuesta_empresa ON f29_propuesta_sii (empresa_id, periodo);
CREATE INDEX IF NOT EXISTS idx_f29_propuesta_org_periodo ON f29_propuesta_sii (organizacion_id, periodo);

CREATE TABLE IF NOT EXISTS f29_propuesta_linea (
    propuesta_id        uuid NOT NULL REFERENCES f29_propuesta_sii(id) ON DELETE CASCADE,
    codigo              varchar(5) NOT NULL,
    glosa               text,
    -- numeric: la tasa del PPM (115) viene con decimales (0,125).
    valor_sii           numeric(18, 3),
    valor_sistema       numeric(18, 3),
    diferencia          numeric(18, 3),
    PRIMARY KEY (propuesta_id, codigo)
);
CREATE INDEX IF NOT EXISTS idx_f29_propuesta_linea_codigo ON f29_propuesta_linea (codigo);

CREATE OR REPLACE VIEW f29_propuesta_ultima AS
SELECT DISTINCT ON (p.declaracion_id) p.*
FROM f29_propuesta_sii p
WHERE p.resultado = 'leida'
ORDER BY p.declaracion_id, p.created_at DESC;

COMMIT;
