-- EL INICIO DE CADA PERSONA · 22-12-2026
--
-- Dashboard, requerimientos 11, 23, 24 y 100. Solo AGREGA dos tablas; no toca
-- nada existente. Idempotente. Sin esta migración el inicio funciona igual: los
-- atajos quedan solo en el navegador y no se proponen otros.
--   · inicio_preferencia: los atajos, lo dejado para mañana y los últimos
--     clientes abiertos (solo ids), para que sigan a la persona a otro computador.
--   · inicio_uso: cuántas veces abrió cada sección, por día. Sin contenido: ni
--     clientes, ni montos, ni lo que escribió en el buscador.
-- Vuelta atrás: ROLLBACK_2026-12-22_inicio_por_persona.sql

CREATE TABLE IF NOT EXISTS inicio_preferencia (
    usuario_id uuid PRIMARY KEY REFERENCES usuario(id) ON DELETE CASCADE,
    datos      jsonb NOT NULL DEFAULT '{}'::jsonb,
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS inicio_uso (
    usuario_id uuid NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
    clave      varchar(40) NOT NULL,
    dia        date NOT NULL,
    veces      int NOT NULL DEFAULT 1,
    PRIMARY KEY (usuario_id, clave, dia)
);
CREATE INDEX IF NOT EXISTS inicio_uso_dia_idx ON inicio_uso (dia);

-- Supabase expone las tablas de public por su API: con RLS y sin políticas, la
-- llave pública no lee nada. El sistema entra como dueño y no le afecta. Van
-- también las dos de Cobranza, que nacieron ayer sin esto.
ALTER TABLE inicio_preferencia ENABLE ROW LEVEL SECURITY;
ALTER TABLE inicio_uso         ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS cobranza_caso     ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS cobro_comprobante ENABLE ROW LEVEL SECURITY;
