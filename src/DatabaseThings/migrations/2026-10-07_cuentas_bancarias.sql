-- CUENTAS BANCARIAS · 07-10-2026
--
-- Pedido de Felipe: en Bancos, la cartola del banco elegido (BCI por defecto),
-- poder agregar cualquier otro banco o cuenta, y que la conexión QUEDE GUARDADA:
-- no volver a ingresar las credenciales cada vez que se sincroniza.
--
-- Hasta hoy no existía la cuenta: los movimientos colgaban de la empresa con un
-- texto «banco», y conectar el robot pedía RUT y clave en cada uso. Ahora:
--   · cuenta_bancaria: banco, número, tipo, alias y —si se eligió guardarlas—
--     las credenciales de la banca en línea, CIFRADAS con la misma llave que las
--     claves del SII (utils/crypto.js).
--   · cada movimiento apunta a su cuenta (cuenta_id).
--   · los 555 movimientos que ya había se asignan a una cuenta creada a partir
--     de su empresa y banco.
-- Idempotente.

CREATE TABLE IF NOT EXISTS cuenta_bancaria (
    id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizacion_id       uuid REFERENCES organizacion(id) ON DELETE SET NULL,
    empresa_id            uuid NOT NULL REFERENCES empresa(id) ON DELETE CASCADE,
    banco                 varchar(40) NOT NULL,
    numero_cuenta         varchar(40),
    tipo                  varchar(10) NOT NULL DEFAULT 'corriente'
                          CHECK (tipo IN ('corriente', 'vista', 'ahorro', 'otra')),
    alias                 varchar(80),
    moneda                varchar(3) NOT NULL DEFAULT 'CLP',
    -- La conexión guardada (opcional). Nunca en texto plano.
    usuario_encrypted     text,
    clave_encrypted       text,
    credenciales_at       timestamptz,
    ultima_sincronizacion timestamptz,
    ultimo_resultado      text,
    activo                boolean NOT NULL DEFAULT true,
    creado_por            uuid REFERENCES usuario(id) ON DELETE SET NULL,
    created_at            timestamptz NOT NULL DEFAULT now(),
    updated_at            timestamptz NOT NULL DEFAULT now()
);
-- Una misma cuenta no se registra dos veces en la empresa.
CREATE UNIQUE INDEX IF NOT EXISTS cuenta_bancaria_unica
    ON cuenta_bancaria (empresa_id, banco, COALESCE(numero_cuenta, '')) WHERE activo;
CREATE INDEX IF NOT EXISTS cuenta_bancaria_empresa_idx ON cuenta_bancaria (empresa_id) WHERE activo;

ALTER TABLE movimientos_bancarios
    ADD COLUMN IF NOT EXISTS cuenta_id uuid REFERENCES cuenta_bancaria(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS mov_banc_cuenta_fecha_idx ON movimientos_bancarios (cuenta_id, fecha DESC);

-- Las cuentas de lo que ya estaba cargado.
INSERT INTO cuenta_bancaria (organizacion_id, empresa_id, banco, numero_cuenta)
SELECT DISTINCT e.organizacion_id, m.empresa_id, upper(m.banco), NULLIF(trim(m.numero_cuenta), '')
  FROM movimientos_bancarios m
  JOIN empresa e ON e.id = m.empresa_id
 WHERE m.empresa_id IS NOT NULL
ON CONFLICT DO NOTHING;

UPDATE movimientos_bancarios m
   SET cuenta_id = c.id
  FROM cuenta_bancaria c
 WHERE m.cuenta_id IS NULL
   AND c.activo
   AND c.empresa_id = m.empresa_id
   AND c.banco = upper(m.banco)
   AND COALESCE(c.numero_cuenta, '') = COALESCE(NULLIF(trim(m.numero_cuenta), ''), '');
