-- LIBROS AUXILIARES · 28-10-2026
--
-- Pedido de Felipe: «necesito un módulo de auxiliares —ventas, compras,
-- honorarios, clientes (cuentas por cobrar), proveedores (cuentas por pagar),
-- inventario y mercadería, remuneraciones, activos fijos y retiros— dentro de
-- una reportería en Contabilidad».
--
-- Ventas, compras, clientes, proveedores y remuneraciones YA tienen su fuente
-- (los registros del SII, la caja, el Cobro del Mes y rem_liquidacion) y no
-- necesitan tablas. Estas cuatro no tenían dónde vivir:
--
--   honorario_recibido      → boletas de honorarios recibidas (BHE/BTE).
--                             En pantalla la pestaña Honorarios era un arreglo
--                             vacío fijo: nunca hubo dónde guardarlas.
--   activo_fijo             → la ficha del bien; la depreciación se CALCULA,
--                             no se guarda (así un cambio de vida útil no deja
--                             cuotas viejas mal calculadas).
--   inventario_producto +
--   inventario_movimiento   → el kardex. El saldo y el costo promedio se
--                             CALCULAN desde los movimientos, por la misma razón.
--   retiro_socio            → retiros de los dueños (1111-01 / 1111-02).
--
-- Todas llevan organizacion_id Y empresa_id NOT NULL: Contabilidad trabaja sobre
-- una empresa a la vez y no se acepta una fila sin dueño (ver el caso de los 29
-- asientos con empresa_id NULL del 25-08-2026).
--
-- Solo crea; no altera nada existente. Idempotente.
-- Rollback: ROLLBACK_2026-10-28_libros_auxiliares.sql

-- ─────────────────────────────────────────────── honorarios recibidos
CREATE TABLE IF NOT EXISTS honorario_recibido (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id  uuid NOT NULL REFERENCES organizacion(id) ON DELETE CASCADE,
    empresa_id       uuid NOT NULL REFERENCES empresa(id) ON DELETE CASCADE,
    fecha            date NOT NULL,
    folio            bigint NOT NULL,
    -- BHE: boleta electrónica que emite el prestador (retiene quien la recibe).
    -- BTE: boleta de prestación de servicios de terceros (la emite quien paga).
    tipo             varchar(3) NOT NULL DEFAULT 'BHE' CHECK (tipo IN ('BHE','BTE')),
    rut_prestador    varchar(12) NOT NULL,
    nombre_prestador varchar(255) NOT NULL,
    descripcion      text,
    monto_bruto      numeric(14,0) NOT NULL CHECK (monto_bruto > 0),
    -- La tasa se copia al registrar: si mañana cambia la tabla anual, la boleta
    -- vieja conserva la retención con la que se declaró en su F29.
    tasa_retencion   numeric(5,2) NOT NULL CHECK (tasa_retencion >= 0 AND tasa_retencion < 100),
    monto_retencion  numeric(14,0) NOT NULL CHECK (monto_retencion >= 0),
    monto_liquido    numeric(14,0) NOT NULL CHECK (monto_liquido >= 0),
    fecha_pago       date,
    anulada          boolean NOT NULL DEFAULT false,
    creado_por       varchar(255),
    created_at       timestamptz NOT NULL DEFAULT now()
);
-- El mismo prestador no repite folio en el mismo tipo de boleta.
CREATE UNIQUE INDEX IF NOT EXISTS honorario_recibido_doc_key
    ON honorario_recibido (empresa_id, tipo, rut_prestador, folio);
CREATE INDEX IF NOT EXISTS idx_honorario_recibido_empresa_fecha
    ON honorario_recibido (empresa_id, fecha);

-- ─────────────────────────────────────────────── activo fijo
CREATE TABLE IF NOT EXISTS activo_fijo (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id    uuid NOT NULL REFERENCES organizacion(id) ON DELETE CASCADE,
    empresa_id         uuid NOT NULL REFERENCES empresa(id) ON DELETE CASCADE,
    codigo             varchar(30) NOT NULL,
    descripcion        varchar(255) NOT NULL,
    -- Cuenta del plan donde vive el bien (1202-01, 1204-01, 1205-01, 1209-01…).
    cuenta_codigo      varchar(20) NOT NULL,
    fecha_adquisicion  date NOT NULL,
    valor_adquisicion  numeric(14,0) NOT NULL CHECK (valor_adquisicion > 0),
    -- Vida útil NORMAL de la tabla del SII, en años. La acelerada es un tercio.
    vida_util_anios    numeric(5,1) NOT NULL CHECK (vida_util_anios > 0),
    metodo             varchar(10) NOT NULL DEFAULT 'normal' CHECK (metodo IN ('normal','acelerada','sin')),
    -- Valor residual. Tributariamente el bien queda en $1 mientras siga en uso.
    valor_residual     numeric(14,0) NOT NULL DEFAULT 1 CHECK (valor_residual >= 0),
    rut_proveedor      varchar(12),
    folio_factura      bigint,
    fecha_baja         date,
    motivo_baja        varchar(255),
    creado_por         varchar(255),
    created_at         timestamptz NOT NULL DEFAULT now(),
    CHECK (valor_residual < valor_adquisicion),
    CHECK (fecha_baja IS NULL OR fecha_baja >= fecha_adquisicion)
);
CREATE UNIQUE INDEX IF NOT EXISTS activo_fijo_codigo_key ON activo_fijo (empresa_id, codigo);

-- ─────────────────────────────────────────────── inventario
CREATE TABLE IF NOT EXISTS inventario_producto (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id  uuid NOT NULL REFERENCES organizacion(id) ON DELETE CASCADE,
    empresa_id       uuid NOT NULL REFERENCES empresa(id) ON DELETE CASCADE,
    codigo           varchar(40) NOT NULL,
    descripcion      varchar(255) NOT NULL,
    unidad           varchar(20) NOT NULL DEFAULT 'UN',
    cuenta_codigo    varchar(20) NOT NULL DEFAULT '1109-01',
    activo           boolean NOT NULL DEFAULT true,
    created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS inventario_producto_codigo_key ON inventario_producto (empresa_id, codigo);

CREATE TABLE IF NOT EXISTS inventario_movimiento (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    producto_id      uuid NOT NULL REFERENCES inventario_producto(id) ON DELETE CASCADE,
    fecha            date NOT NULL,
    -- entrada: compra o devolución de cliente (con costo)
    -- salida:  venta o consumo (el costo lo pone el promedio ponderado)
    -- ajuste:  diferencia de toma de inventario, en cantidad (+ o -)
    tipo             varchar(10) NOT NULL CHECK (tipo IN ('entrada','salida','ajuste')),
    cantidad         numeric(14,3) NOT NULL CHECK (cantidad <> 0),
    costo_unitario   numeric(14,2),
    documento        varchar(60),
    glosa            text,
    creado_por       varchar(255),
    created_at       timestamptz NOT NULL DEFAULT now(),
    CHECK (tipo = 'ajuste' OR cantidad > 0),
    CHECK (tipo <> 'entrada' OR (costo_unitario IS NOT NULL AND costo_unitario >= 0))
);
CREATE INDEX IF NOT EXISTS idx_inventario_movimiento_producto
    ON inventario_movimiento (producto_id, fecha, created_at);

-- ─────────────────────────────────────────────── retiros de socios
CREATE TABLE IF NOT EXISTS retiro_socio (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id  uuid NOT NULL REFERENCES organizacion(id) ON DELETE CASCADE,
    empresa_id       uuid NOT NULL REFERENCES empresa(id) ON DELETE CASCADE,
    fecha            date NOT NULL,
    rut_socio        varchar(12) NOT NULL,
    nombre_socio     varchar(255) NOT NULL,
    -- retiro → 1111-01 RETIRO SOCIOS · reinversion → 1111-02 RETIROS REINVERSION
    tipo             varchar(12) NOT NULL DEFAULT 'retiro' CHECK (tipo IN ('retiro','reinversion')),
    monto            numeric(14,0) NOT NULL CHECK (monto > 0),
    medio_pago       varchar(20) NOT NULL DEFAULT 'transferencia',
    glosa            text,
    creado_por       varchar(255),
    created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_retiro_socio_empresa_fecha ON retiro_socio (empresa_id, fecha);
