-- MÓDULOS IVA (F29) Y PREVIRED · 20-10-2026
--
-- QUÉ RESUELVE
-- El F29 y la planilla de Previred de cada cliente se preparaban fuera del
-- sistema: las cifras vivían en el portal del SII, en Previred y en una
-- planilla, y los avisos salían de scripts con los montos escritos a mano
-- dentro del código (f29_disponible_masivo.mjs, f29_declarado_masivo.mjs).
-- La empresa guardaba UN impuesto a pagar y UN estado, sin historia.
--
-- Ver el documento de requerimientos «Módulos IVA (F29) y Previred».
--
-- QUÉ AGREGA
--   f29_declaracion            una fila por cliente y mes, con sus cifras,
--                              de dónde salió cada una y en qué estado está
--   f29_evento                 el historial: cada cambio de estado, ajuste,
--                              extracción y aviso. La tabla tarea no guarda
--                              historial, por eso va aparte.
--   previred_planilla          una fila por cliente y mes
--   previred_linea             una fila por trabajador de esa planilla
--   previred_evento            historial de la planilla
--   empresa_ficha_tributaria   lo que hoy está en la cabeza del analista:
--                              tasa de PPM y su origen, si posterga IVA,
--                              día de vencimiento, caja de compensación…
--   parametro_tributario_anual tasa de retención de honorarios por año
--   feriado                    para correr vencimientos al día hábil
--   empresa_credenciales       + usuario y clave de Previred, CIFRADOS. Cada
--                              cliente entra con SUS claves, nunca con una
--                              credencial compartida del servidor.
--   rem_trabajador             + sexo, nacionalidad y tipo de jornada, que
--                              Previred pide y la ficha no tenía
--   empresa.estado_f29         admite GUARDADO, NOTIFICADO y VENCIDO, los
--                              estados que el equipo ya usa de palabra
--
-- Y CORRIGE UN DATO QUE EL F29 NECESITA
-- Las filas de «total del mes» de boletas y comprobantes de pago (39, 41, 48)
-- se guardaban sin periodo_tributario. Su folio ES el periodo (202609), así
-- que se rellena desde ahí: no es una suposición, es el mismo dato.
--
-- Idempotente: se puede correr dos veces.

BEGIN;

-- ---------------------------------------------------------------------------
-- PARÁMETROS
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS parametro_tributario_anual (
    anio                        int PRIMARY KEY,
    -- Retención de boletas de honorarios (Ley 21.133: sube cada año).
    tasa_retencion_honorarios   numeric(5,2) NOT NULL,
    updated_at                  timestamptz NOT NULL DEFAULT now()
);

INSERT INTO parametro_tributario_anual (anio, tasa_retencion_honorarios) VALUES
    (2025, 14.50), (2026, 15.25), (2027, 16.00), (2028, 17.00)
ON CONFLICT (anio) DO NOTHING;

-- Feriados nacionales: los vencimientos que caen en uno pasan al día hábil
-- siguiente. Es una tabla y no una lista en el código porque cambian por ley
-- de un año para otro; se corrige desde la base sin desplegar.
CREATE TABLE IF NOT EXISTS feriado (
    fecha   date PRIMARY KEY,
    nombre  varchar(120) NOT NULL
);

INSERT INTO feriado (fecha, nombre) VALUES
    ('2026-10-12', 'Encuentro de Dos Mundos'),
    ('2026-10-31', 'Día de las Iglesias Evangélicas'),
    ('2026-11-01', 'Día de Todos los Santos'),
    ('2026-12-08', 'Inmaculada Concepción'),
    ('2026-12-25', 'Navidad'),
    ('2027-01-01', 'Año Nuevo'),
    ('2027-03-26', 'Viernes Santo'),
    ('2027-03-27', 'Sábado Santo'),
    ('2027-05-01', 'Día del Trabajo'),
    ('2027-05-21', 'Día de las Glorias Navales'),
    ('2027-06-21', 'Día Nacional de los Pueblos Indígenas'),
    ('2027-06-28', 'San Pedro y San Pablo'),
    ('2027-07-16', 'Virgen del Carmen'),
    ('2027-08-15', 'Asunción de la Virgen'),
    ('2027-09-18', 'Independencia Nacional'),
    ('2027-09-19', 'Glorias del Ejército'),
    ('2027-10-11', 'Encuentro de Dos Mundos'),
    ('2027-10-31', 'Día de las Iglesias Evangélicas'),
    ('2027-11-01', 'Día de Todos los Santos'),
    ('2027-12-08', 'Inmaculada Concepción'),
    ('2027-12-25', 'Navidad')
ON CONFLICT (fecha) DO NOTHING;

-- ---------------------------------------------------------------------------
-- FICHA TRIBUTARIA DEL CLIENTE
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS empresa_ficha_tributaria (
    empresa_id              uuid PRIMARY KEY REFERENCES empresa(id) ON DELETE CASCADE,
    organizacion_id         uuid REFERENCES organizacion(id) ON DELETE SET NULL,
    -- F29
    declara_f29             boolean NOT NULL DEFAULT true,
    tasa_ppm                numeric(6,3),
    -- 'sii' = la sugerida por el SII · 'cliente' = la que pidió el cliente
    tasa_ppm_origen         varchar(10) CHECK (tasa_ppm_origen IN ('sii', 'cliente')),
    tasa_ppm_desde          date,
    -- Día 20 si emite factura electrónica y declara por internet; 12 si no.
    dia_vencimiento_f29     smallint NOT NULL DEFAULT 20 CHECK (dia_vencimiento_f29 IN (12, 20)),
    posterga_iva            boolean NOT NULL DEFAULT false,
    recibe_honorarios       boolean NOT NULL DEFAULT false,
    -- Previred
    declara_previred        boolean NOT NULL DEFAULT false,
    -- Día 13 si declara y paga en línea; 10 si no.
    dia_vencimiento_previred smallint NOT NULL DEFAULT 13 CHECK (dia_vencimiento_previred IN (10, 13)),
    ccaf                    varchar(60),
    -- Avisos
    canal_aviso             varchar(10) NOT NULL DEFAULT 'correo'
                            CHECK (canal_aviso IN ('correo', 'whatsapp', 'ambos')),
    -- Correos extra para los avisos tributarios, separados por coma. Si está
    -- vacío se usa el correo corporativo de la empresa.
    correos_aviso           text,
    notas                   text,
    updated_at              timestamptz NOT NULL DEFAULT now(),
    updated_por             uuid REFERENCES usuario(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_ficha_trib_org ON empresa_ficha_tributaria (organizacion_id);

-- ---------------------------------------------------------------------------
-- F29
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS f29_declaracion (
    id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id         uuid REFERENCES organizacion(id) ON DELETE SET NULL,
    empresa_id              uuid NOT NULL REFERENCES empresa(id) ON DELETE CASCADE,
    periodo                 date NOT NULL CHECK (EXTRACT(DAY FROM periodo) = 1),
    -- Rectificar crea una versión nueva y deja la anterior como no vigente.
    version                 smallint NOT NULL DEFAULT 1,
    vigente                 boolean NOT NULL DEFAULT true,
    estado                  varchar(14) NOT NULL DEFAULT 'pendiente'
                            CHECK (estado IN ('pendiente', 'datos_listos', 'guardado',
                                              'notificado', 'declarado', 'vencido', 'no_declarar')),
    responsable_id          uuid REFERENCES usuario(id) ON DELETE SET NULL,
    vencimiento             date,
    sin_movimiento          boolean NOT NULL DEFAULT false,

    -- Ventas (débito)
    ventas_netas            numeric(16,0) NOT NULL DEFAULT 0,
    ventas_exentas          numeric(16,0) NOT NULL DEFAULT 0,
    debito_fiscal           numeric(16,0) NOT NULL DEFAULT 0,   -- 538
    dte_emitidos            int NOT NULL DEFAULT 0,
    -- Compras (crédito)
    compras_netas           numeric(16,0) NOT NULL DEFAULT 0,
    compras_exentas         numeric(16,0) NOT NULL DEFAULT 0,
    credito_compras         numeric(16,0) NOT NULL DEFAULT 0,   -- IVA de compras con derecho
    dte_recibidos           int NOT NULL DEFAULT 0,
    -- Remanente
    remanente_anterior      numeric(16,0) NOT NULL DEFAULT 0,   -- el 77 del mes anterior
    utm_anterior            numeric(12,2),
    utm_actual              numeric(12,2),
    remanente_reajustado    numeric(16,0) NOT NULL DEFAULT 0,   -- 504
    credito_fiscal          numeric(16,0) NOT NULL DEFAULT 0,   -- 537
    iva_determinado         numeric(16,0) NOT NULL DEFAULT 0,   -- 89 (puede ser negativo)
    remanente_siguiente     numeric(16,0) NOT NULL DEFAULT 0,   -- 77
    iva_pagar               numeric(16,0) NOT NULL DEFAULT 0,
    -- PPM
    base_ppm                numeric(16,0) NOT NULL DEFAULT 0,   -- 563
    tasa_ppm                numeric(6,3)  NOT NULL DEFAULT 0,   -- 115
    ppm                     numeric(16,0) NOT NULL DEFAULT 0,   -- 62
    -- Retenciones
    honorarios_brutos       numeric(16,0) NOT NULL DEFAULT 0,
    tasa_retencion          numeric(5,2)  NOT NULL DEFAULT 0,
    retencion_honorarios    numeric(16,0) NOT NULL DEFAULT 0,   -- 151
    impuesto_unico          numeric(16,0) NOT NULL DEFAULT 0,   -- 48
    total_pagar             numeric(16,0) NOT NULL DEFAULT 0,   -- 91

    -- De dónde salió cada cifra: { "ventas_netas": { "fuente": "sii", "usuario": "…",
    -- "fecha": "…", "motivo": "…" }, … }. Sin esto, un ajuste a mano se ve igual
    -- que un dato del SII y nadie sabe qué revisar.
    origen                  jsonb NOT NULL DEFAULT '{}'::jsonb,
    -- Alertas calculadas al recalcular: [{ "codigo": "…", "nivel": "error|aviso", "texto": "…" }]
    alertas                 jsonb NOT NULL DEFAULT '[]'::jsonb,
    notas                   text,

    extraido_at             timestamptz,
    guardado_at             timestamptz,
    guardado_por            uuid REFERENCES usuario(id) ON DELETE SET NULL,
    notificado_at           timestamptz,
    notificado_por          uuid REFERENCES usuario(id) ON DELETE SET NULL,
    declarado_at            timestamptz,
    declarado_por           uuid REFERENCES usuario(id) ON DELETE SET NULL,
    fecha_pago              date,
    folio_sii               varchar(30),
    fuera_de_plazo          boolean NOT NULL DEFAULT false,

    created_at              timestamptz NOT NULL DEFAULT now(),
    updated_at              timestamptz NOT NULL DEFAULT now()
);

-- Una sola declaración vigente por cliente y mes. Las versiones viejas de una
-- rectificación quedan, pero no cuentan.
CREATE UNIQUE INDEX IF NOT EXISTS uq_f29_vigente
    ON f29_declaracion (empresa_id, periodo) WHERE vigente;
CREATE INDEX IF NOT EXISTS idx_f29_org_periodo ON f29_declaracion (organizacion_id, periodo);
CREATE INDEX IF NOT EXISTS idx_f29_estado ON f29_declaracion (estado) WHERE vigente;

CREATE TABLE IF NOT EXISTS f29_evento (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    declaracion_id      uuid NOT NULL REFERENCES f29_declaracion(id) ON DELETE CASCADE,
    organizacion_id     uuid REFERENCES organizacion(id) ON DELETE SET NULL,
    -- 'estado' | 'ajuste' | 'recalculo' | 'extraccion' | 'aviso' | 'crm' | 'creacion'
    tipo                varchar(14) NOT NULL,
    estado_desde        varchar(14),
    estado_hasta        varchar(14),
    motivo              text,
    detalle             jsonb,
    usuario_id          uuid REFERENCES usuario(id) ON DELETE SET NULL,
    usuario_nombre      varchar(120),
    created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_f29_evento_decl ON f29_evento (declaracion_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- PREVIRED
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS previred_planilla (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id     uuid REFERENCES organizacion(id) ON DELETE SET NULL,
    empresa_id          uuid NOT NULL REFERENCES empresa(id) ON DELETE CASCADE,
    -- Mes de las remuneraciones (las de octubre se pagan en noviembre).
    periodo             date NOT NULL CHECK (EXTRACT(DAY FROM periodo) = 1),
    estado              varchar(16) NOT NULL DEFAULT 'pendiente'
                        CHECK (estado IN ('pendiente', 'datos_listos', 'validada', 'cargada',
                                          'notificada', 'pagada', 'sin_trabajadores', 'dnp', 'vencida')),
    responsable_id      uuid REFERENCES usuario(id) ON DELETE SET NULL,
    vencimiento         date,
    trabajadores        int NOT NULL DEFAULT 0,
    errores             int NOT NULL DEFAULT 0,
    advertencias        int NOT NULL DEFAULT 0,
    -- { "afp": 0, "salud": 0, "afc": 0, "mutual": 0, "ccaf": 0, "ips": 0 }
    totales             jsonb NOT NULL DEFAULT '{}'::jsonb,
    total_pagar         numeric(16,0) NOT NULL DEFAULT 0,
    layout_version      varchar(20),
    archivo_at          timestamptz,
    archivo_por         uuid REFERENCES usuario(id) ON DELETE SET NULL,
    cargada_at          timestamptz,
    notificada_at       timestamptz,
    pagada_at           timestamptz,
    fecha_pago          date,
    folio               varchar(40),
    notas               text,
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    UNIQUE (empresa_id, periodo)
);
CREATE INDEX IF NOT EXISTS idx_previred_org_periodo ON previred_planilla (organizacion_id, periodo);

CREATE TABLE IF NOT EXISTS previred_linea (
    id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    planilla_id             uuid NOT NULL REFERENCES previred_planilla(id) ON DELETE CASCADE,
    trabajador_id           uuid REFERENCES rem_trabajador(id) ON DELETE SET NULL,
    liquidacion_id          uuid REFERENCES rem_liquidacion(id) ON DELETE SET NULL,
    -- 'liquidacion' | 'manual' | 'excel'
    origen                  varchar(12) NOT NULL DEFAULT 'manual',
    -- RUT cifrado como en el resto del sistema; el hash permite buscar sin descifrar.
    rut_encrypted           text,
    rut_hash                varchar(128),
    nombres                 varchar(120),
    apellido_paterno        varchar(80),
    apellido_materno        varchar(80),
    sexo                    varchar(1),
    nacionalidad            varchar(40),
    tipo_jornada            varchar(10),
    dias_trabajados         numeric(5,2) NOT NULL DEFAULT 30,
    renta_imponible         numeric(14,0) NOT NULL DEFAULT 0,
    afp                     varchar(40),
    cotizacion_afp          numeric(14,0) NOT NULL DEFAULT 0,
    sis                     numeric(14,0) NOT NULL DEFAULT 0,
    salud                   varchar(40),
    cotizacion_salud        numeric(14,0) NOT NULL DEFAULT 0,
    renta_imponible_cesantia numeric(14,0) NOT NULL DEFAULT 0,
    cesantia_trabajador     numeric(14,0) NOT NULL DEFAULT 0,
    cesantia_empleador      numeric(14,0) NOT NULL DEFAULT 0,
    mutual                  numeric(14,0) NOT NULL DEFAULT 0,
    cargas                  int NOT NULL DEFAULT 0,
    tramo_asignacion        varchar(2),
    asignacion_familiar     numeric(14,0) NOT NULL DEFAULT 0,
    -- Movimiento de personal del mes: 0 sin movimiento, 1 ingreso, 2 retiro,
    -- 3 licencia, 4 permiso sin goce… (códigos en src/lib/previredLayout.js)
    movimiento              varchar(3) NOT NULL DEFAULT '0',
    movimiento_desde        date,
    movimiento_hasta        date,
    impuesto_unico          numeric(14,0) NOT NULL DEFAULT 0,
    errores                 jsonb NOT NULL DEFAULT '[]'::jsonb,
    advertencias            jsonb NOT NULL DEFAULT '[]'::jsonb,
    orden                   int NOT NULL DEFAULT 0,
    created_at              timestamptz NOT NULL DEFAULT now(),
    updated_at              timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_previred_linea_planilla ON previred_linea (planilla_id, orden);

CREATE TABLE IF NOT EXISTS previred_evento (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    planilla_id         uuid NOT NULL REFERENCES previred_planilla(id) ON DELETE CASCADE,
    organizacion_id     uuid REFERENCES organizacion(id) ON DELETE SET NULL,
    tipo                varchar(14) NOT NULL,
    estado_desde        varchar(16),
    estado_hasta        varchar(16),
    motivo              text,
    detalle             jsonb,
    usuario_id          uuid REFERENCES usuario(id) ON DELETE SET NULL,
    usuario_nombre      varchar(120),
    created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_previred_evento_planilla ON previred_evento (planilla_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- CLAVES DE PREVIRED · cada cliente las suyas
-- ---------------------------------------------------------------------------
ALTER TABLE empresa_credenciales ADD COLUMN IF NOT EXISTS previred_rut_encrypted      text;
ALTER TABLE empresa_credenciales ADD COLUMN IF NOT EXISTS previred_password_encrypted text;

-- ---------------------------------------------------------------------------
-- DATOS DEL TRABAJADOR QUE PIDE PREVIRED
-- ---------------------------------------------------------------------------
ALTER TABLE rem_trabajador ADD COLUMN IF NOT EXISTS sexo         varchar(1);
ALTER TABLE rem_trabajador ADD COLUMN IF NOT EXISTS nacionalidad varchar(40);
ALTER TABLE rem_trabajador ADD COLUMN IF NOT EXISTS tipo_jornada varchar(10);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rem_trabajador_sexo_check') THEN
        ALTER TABLE rem_trabajador ADD CONSTRAINT rem_trabajador_sexo_check
            CHECK (sexo IS NULL OR sexo IN ('M', 'F'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rem_trabajador_jornada_check') THEN
        ALTER TABLE rem_trabajador ADD CONSTRAINT rem_trabajador_jornada_check
            CHECK (tipo_jornada IS NULL OR tipo_jornada IN ('completa', 'parcial'));
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- ESTADOS DEL F29 EN LA EMPRESA
-- ---------------------------------------------------------------------------
-- La empresa sigue guardando el estado del mes que toca (lo leen el CRM, el
-- score y el bot), ahora como reflejo de f29_declaracion. Se suman los tres
-- estados del proceso real que antes no tenían dónde quedar.
ALTER TABLE empresa DROP CONSTRAINT IF EXISTS empresa_estado_f29_check;
ALTER TABLE empresa ADD CONSTRAINT empresa_estado_f29_check
    CHECK (estado_f29 IN ('DECLARADO', 'PENDIENTE', 'NO DECLARAR', 'GUARDADO', 'NOTIFICADO', 'VENCIDO'));

-- El score castigaba solo PENDIENTE. Un F29 vencido es peor que uno pendiente.
CREATE OR REPLACE FUNCTION public.calcular_score_empresa()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE nuevo_score INT := 100;
BEGIN
    IF NEW.estado_pago = 'SERVICIO SUSPENDIDO' THEN nuevo_score := nuevo_score - 70;
    ELSIF NEW.estado_pago = 'NO PAGADO' THEN nuevo_score := nuevo_score - 40; END IF;
    IF NEW.estado_f29 = 'PENDIENTE' THEN nuevo_score := nuevo_score - 20;
    ELSIF NEW.estado_f29 = 'VENCIDO' THEN nuevo_score := nuevo_score - 30; END IF;
    IF nuevo_score < 0 THEN nuevo_score := 0; END IF;
    IF nuevo_score > 100 THEN nuevo_score := 100; END IF;
    NEW.score := nuevo_score;
    RETURN NEW;
END;
$function$;

-- ---------------------------------------------------------------------------
-- EL PERIODO DE LAS FILAS «TOTAL DEL MES» (39, 41, 48)
-- ---------------------------------------------------------------------------
UPDATE documentos_emitidos_empresa
   SET periodo_tributario = make_date((folio / 100)::int, (folio % 100)::int, 1)
 WHERE tipo_dte IN (39, 41, 48) AND periodo_tributario IS NULL
   AND folio BETWEEN 200001 AND 209912 AND folio % 100 BETWEEN 1 AND 12;
UPDATE documentos_recibidos_empresa
   SET periodo_tributario = make_date((folio / 100)::int, (folio % 100)::int, 1)
 WHERE tipo_dte IN (39, 41, 48) AND periodo_tributario IS NULL
   AND folio BETWEEN 200001 AND 209912 AND folio % 100 BETWEEN 1 AND 12;

-- ---------------------------------------------------------------------------
-- VERIFICACIÓN
-- ---------------------------------------------------------------------------
DO $$
DECLARE n int;
BEGIN
    SELECT COUNT(*) INTO n FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name IN ('f29_declaracion', 'f29_evento', 'previred_planilla', 'previred_linea',
                          'previred_evento', 'empresa_ficha_tributaria', 'parametro_tributario_anual', 'feriado');
    IF n <> 8 THEN RAISE EXCEPTION 'Faltan tablas de los módulos IVA/Previred: hay % de 8.', n; END IF;

    SELECT COUNT(*) INTO n FROM information_schema.columns
     WHERE table_name = 'empresa_credenciales'
       AND column_name IN ('previred_rut_encrypted', 'previred_password_encrypted');
    IF n <> 2 THEN RAISE EXCEPTION 'Faltan las columnas de la clave de Previred.'; END IF;

    SELECT COUNT(*) INTO n FROM information_schema.columns
     WHERE table_name = 'rem_trabajador' AND column_name IN ('sexo', 'nacionalidad', 'tipo_jornada');
    IF n <> 3 THEN RAISE EXCEPTION 'Faltan columnas del trabajador para Previred.'; END IF;

    RAISE NOTICE 'Módulos IVA (F29) y Previred: tablas listas.';
END $$;

COMMIT;
