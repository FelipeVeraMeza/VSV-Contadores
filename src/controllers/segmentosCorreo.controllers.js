// Los datos con que se arman los grupos de «Casos» en Correo Masivo. Solo lee.
// Las reglas de cada caso están en lib/casosCorreo.js.
import { pool } from '../database/db.js';
import { leerReglas } from '../services/correo/reglas.js';
import { numeroDe } from '../lib/correoReglas.js';

export const segmentosCorreo = async (req, res) => {
    try {
        const org = req.user?.organizacionId || null;
        const { rows: fichas } = await pool.query(
            `WITH hoy AS (SELECT (now() AT TIME ZONE 'America/Santiago')::date AS d),
             cob AS (
                SELECT c.empresa_id,
                       count(*) FILTER (WHERE c.estado = 'PENDIENTE_PAGO')::int AS impagas,
                       count(*) FILTER (WHERE c.estado = 'PENDIENTE_PAGO' AND c.fecha_vencimiento < hoy.d)::int AS vencidas,
                       count(*) FILTER (WHERE c.estado = 'PAGADA' AND c.periodo > hoy.d - 150) AS pagadas,
                       count(*) FILTER (WHERE c.estado = 'PAGADA' AND c.periodo > hoy.d - 150 AND c.fecha_pago > c.fecha_vencimiento) AS tarde,
                       bool_or(c.medio_pago = 'transferencia' AND c.periodo > hoy.d - 100) AS transfiere
                  FROM cobro_mensual c, hoy
                 WHERE c.organizacion_id IS NOT DISTINCT FROM $1::uuid AND c.es_prueba IS NOT TRUE
                 GROUP BY c.empresa_id)
             SELECT e.id, COALESCE(e.email_corporativo, '') LIKE '%@%' AS "conCorreo", e.estado_f29 AS f29,
                    ARRAY(SELECT DISTINCT p.nombre::text FROM empresa_plan ep JOIN plan p ON p.id = ep.plan_id
                           WHERE ep.empresa_id = e.id AND (ep.fecha_termino IS NULL OR ep.fecha_termino > now())) AS planes,
                    ARRAY(SELECT s.nombre::text FROM empresa_servicio es JOIN servicio s ON s.id = es.servicio_id
                           WHERE es.empresa_id = e.id AND es.estado::text = 'Activo') AS servicios,
                    COALESCE(cob.impagas, 0) AS impagas, COALESCE(cob.vencidas, 0) AS vencidas,
                    COALESCE(cob.transfiere, false) AS transfiere,
                    COALESCE(cob.pagadas >= 3 AND cob.tarde = 0 AND cob.vencidas = 0, false) AS puntual,
                    (COALESCE(e.contrato_renta, false) OR EXISTS (SELECT 1 FROM renta_contrato r
                        WHERE r.empresa_id = e.id AND r.estado::text IN ('pagada', 'contratada'))) AS renta,
                    NOT EXISTS (SELECT 1 FROM empresa_credenciales k WHERE k.empresa_id = e.id AND k.sii_password_encrypted IS NOT NULL) AS "sinClaveSii",
                    (COALESCE(NULLIF(e.giro, 'Sin especificar'), '') = '' OR COALESCE(NULLIF(e.telefono_corporativo, ''), NULLIF(e.whatsapp, '')) IS NULL) AS "faltanDatos",
                    EXISTS (SELECT 1 FROM usuario u WHERE u.empresa_id = e.id AND u.activo AND u.rol::text ILIKE 'cliente') AS cuenta,
                    EXISTS (SELECT 1 FROM correo_envio x WHERE x.empresa_id = e.id AND x.tipo = 'campana' AND NOT x.es_prueba
                               AND x.estado IN ('enviado', 'programado') AND x.created_at > now() - interval '7 days') AS "campanaReciente",
                    lower(split_part(trim(e.email_corporativo), ' ', 1)) AS correo,
                    EXISTS (SELECT 1 FROM correo_preferencia pr WHERE pr.organizacion_id = $1 AND NOT pr.ofertas AND position(lower(pr.correo) IN lower(e.email_corporativo)) > 0) AS "sinOfertas",
                    (SELECT count(*) FROM correo_envio x WHERE x.empresa_id = e.id AND NOT x.es_prueba AND x.estado = 'enviado' AND x.created_at > now() - interval '30 days')::int AS correos30,
                    -- Lo que se le facturó en el último año: cubre fichas sin servicios anotados.
                    ARRAY(SELECT DISTINCT upper(f.datos->'producto'->>'nombre') FROM correos_facturas f JOIN cobro_mensual cm ON TRIM(cm.folio) = TRIM(f.folio)
                           WHERE cm.empresa_id = e.id AND f.fecha > now() - interval '13 months' AND jsonb_typeof(f.datos) = 'object' AND jsonb_typeof(f.datos->'producto') = 'object' AND f.datos->'producto'->>'nombre' IS NOT NULL) AS facturado
               FROM empresa e LEFT JOIN cob ON cob.empresa_id = e.id
              WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid
                AND e.en_cartera IS NOT FALSE AND e.activo AND e.es_prueba IS NOT TRUE`, [org]);

        // Ex clientes sin deuda y contactos que no contrataron. Nunca alguien que
        // hoy es cliente, ni quien se dio de baja. Cada correo, una sola vez.
        const { rows: contactos } = await pool.query(
            `WITH k AS (
                SELECT 'ex' AS lista, e.razon_social AS nombre, lower(trim(e.email_corporativo)) AS correo
                  FROM empresa e
                 WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid AND e.es_prueba IS NOT TRUE
                   AND (e.en_cartera IS FALSE OR NOT e.activo)
                   AND NOT EXISTS (SELECT 1 FROM cobro_mensual c WHERE c.empresa_id = e.id AND c.estado = 'PENDIENTE_PAGO')
                UNION ALL
                SELECT CASE WHEN p.estado_comercial IN ('Propuesta enviada', 'Reunión', 'Negociando') THEN 'propuesta' ELSE 'perdido' END,
                       initcap(p.nombre), lower(trim(pc.correo))
                  FROM persona p JOIN persona_correo pc ON pc.persona_id = p.id
                 WHERE p.organizacion_id IS NOT DISTINCT FROM $1::uuid AND p.estado::text = 'perdido' AND p.activo
                   AND p.es_prueba IS NOT TRUE AND p.consentimiento_contacto IS NOT FALSE
                   AND COALESCE(p.estado_comercial, '') <> 'Ganado')
             SELECT DISTINCT ON (k.correo) k.lista, k.nombre, k.correo,
                    EXISTS (SELECT 1 FROM correo_preferencia pr WHERE lower(pr.correo) = k.correo AND pr.organizacion_id = $1 AND pr.acepta_at IS NOT NULL) AS acepta FROM k
              WHERE k.correo ~ '^[^@[:space:],;]+@[^@[:space:],;]+[.][^@[:space:],;]+$'
                AND NOT EXISTS (SELECT 1 FROM correo_baja b WHERE lower(b.correo) = k.correo AND b.organizacion_id IS NOT DISTINCT FROM $1::uuid)
                AND NOT EXISTS (SELECT 1 FROM correo_preferencia pr WHERE lower(pr.correo) = k.correo AND pr.organizacion_id = $1 AND NOT pr.ofertas)
                AND NOT EXISTS (SELECT 1 FROM empresa a WHERE a.organizacion_id IS NOT DISTINCT FROM $1::uuid
                                   AND a.en_cartera IS NOT FALSE AND a.activo AND position(k.correo IN lower(a.email_corporativo)) > 0)
              ORDER BY k.correo, k.lista`, [org]);
        const reglas = org ? await leerReglas(org) : {};
        const tope = reglas.tope_mensual?.activa ? numeroDe('tope_mensual', reglas.tope_mensual.config) : null;
        const { rows: serv } = await pool.query('SELECT nombre FROM servicio WHERE activo ORDER BY nombre');
        return res.json({ success: true, fichas, contactos, catalogo: serv.map(s => s.nombre), tope });
    } catch (error) {
        console.error('❌ Error armando los grupos de correo:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudieron cargar los casos.' });
    }
};
