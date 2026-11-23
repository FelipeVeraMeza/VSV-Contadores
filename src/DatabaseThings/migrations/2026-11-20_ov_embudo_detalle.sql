-- ============================================================================
-- OFICINA VIRTUAL · EMBUDO CON MÁS DETALLE · 20-11-2026
-- ----------------------------------------------------------------------------
-- Con la campaña de Meta en vivo, el embudo no dejaba ver qué pasaba entre la
-- visita y el pago, y mezclaba las pruebas del equipo con los clientes:
--   ov_visita.contratar_at   cuándo esa visita llegó al paso «Contratar»
--                            (apretó el botón de la landing).
--   ov_visita.interna        visita del equipo: no cuenta en el embudo.
--   ov_solicitud.interna     solicitud del equipo: no cuenta en el embudo.
--                            Se marca sola (navegador con sesión en Octopus,
--                            pruebas del píxel) o a mano desde el embudo.
--
-- Solo agrega columnas con valor por defecto: el código anterior sigue igual.
-- Idempotente. Deshacer: ROLLBACK_2026-11-20_ov_embudo_detalle.sql
-- ============================================================================
BEGIN;

ALTER TABLE ov_visita    ADD COLUMN IF NOT EXISTS contratar_at timestamptz;
ALTER TABLE ov_visita    ADD COLUMN IF NOT EXISTS interna boolean NOT NULL DEFAULT false;
ALTER TABLE ov_solicitud ADD COLUMN IF NOT EXISTS interna boolean NOT NULL DEFAULT false;

-- Lo que ya se sabe que fue del equipo (misma regla que esVisitaInterna en
-- src/lib/ovSolicitud.js): pruebas del píxel desde el Administrador de eventos
-- de Meta, y entradas desde localhost o la dirección de Vercel.
UPDATE ov_visita SET interna = true
 WHERE NOT interna
   AND (COALESCE(utm->>'referrer', '') ~* '^https?://([^/]*\.)?eventsmanager\.facebook\.com'
     OR COALESCE(utm->>'landing_url', '') ~* '^https?://(localhost|127\.0\.0\.1|[^/?#]*\.vercel\.app)([:/?#]|$)');

UPDATE ov_solicitud SET interna = true
 WHERE NOT interna AND origen = 'web'
   AND (COALESCE(utm->>'referrer', '') ~* '^https?://([^/]*\.)?eventsmanager\.facebook\.com'
     OR COALESCE(utm->>'landing_url', '') ~* '^https?://(localhost|127\.0\.0\.1|[^/?#]*\.vercel\.app)([:/?#]|$)');

-- Las cuatro solicitudes del 18 y 19-11-2026 las hizo Matías probando la
-- campaña (matias.olivosb@gmail.com), una de ellas entrando por el anuncio.
UPDATE ov_solicitud SET interna = true
 WHERE NOT interna AND codigo IN ('OV-2026-1640', 'OV-2026-1641', 'OV-2026-1642', 'OV-2026-1643')
   AND lower(correo) = 'matias.olivosb@gmail.com';

COMMIT;
