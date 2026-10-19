// =====================================================================
// INTERACCIONES · el historial de todo lo que pasó con clientes y prospectos
// ---------------------------------------------------------------------
// POR QUÉ · 19-10-2026
// La pestaña «Interacciones» del CRM era una maqueta: clientes inventados
// («ACME SpA»), nada se guardaba y un aviso decía «en construcción». Mientras
// tanto la base YA tenía todo para un historial de verdad, repartido en ocho
// tablas que nadie miraba juntas:
//   · whatsapp_mensaje          3.293 mensajes en 83 conversaciones
//   · correo_campana / _envio   28 campañas reales, 1.130 correos
//   · correos_facturas          387 facturas enviadas por correo
//   · reunion                   21 reuniones
//   · bitacora_gestion          notas, tickets y cambios de plan de clientes
//   · nota                      notas de prospectos
//   · persona_accion            acciones de prospectos (llamar, seguimiento)
//   · persona_estado_historial  470 cambios de etapa de prospectos
// Esto las junta en una sola línea de tiempo, de lo más nuevo a lo más viejo.
//
// QUÉ SE AGRUPA (si no, no se lee)
//   · WhatsApp: una fila por conversación y día, no por mensaje.
//   · Correo masivo: una fila por campaña («a 104 empresas»), salvo que se
//     mire UNA empresa: ahí sale cada correo que se le mandó.
//   · Facturas por correo: una fila por día, salvo con una empresa elegida.
//
// REGISTRAR
// Llamadas y notas quedan donde ya se leían: en la ficha del cliente
// (bitacora_gestion, tipo «llamada» o «conversacion») o del prospecto
// (nota; la llamada como acción «llamar» completada). No hay tabla nueva.
// =====================================================================
import { pool } from '../database/db.js';
import { registrar } from '../utils/bitacora.js';
import { empresaPermitida, empresasVisibles } from '../utils/scope.js';

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POR_PAGINA = 40;
const MAX_TEXTO = 5000;

// Qué fuentes alimenta cada filtro de la pantalla.
export const FUENTES_POR_FILTRO = {
    whatsapp: ['whatsapp'],
    correo: ['campana', 'correo', 'facturas'],
    reunion: ['reunion'],
    llamada: ['bitacora', 'accion'],
    nota: ['bitacora', 'nota'],
    cambio: ['bitacora', 'etapa'],
};
const TODAS = ['whatsapp', 'campana', 'correo', 'facturas', 'reunion', 'bitacora', 'nota', 'accion', 'etapa'];

// bitacora_gestion.tipo_mensaje → tipo de la línea de tiempo
const TIPO_BITACORA = { conversacion: 'nota', ticket: 'ticket', llamada: 'llamada', cambio_plan: 'cambio', servicio: 'cambio', sistema: 'cambio' };
// Qué tipos de la línea de tiempo deja pasar cada filtro (la bitácora alimenta tres).
const TIPOS_POR_FILTRO = {
    whatsapp: ['whatsapp'], correo: ['campana', 'correo', 'facturas'], reunion: ['reunion'],
    llamada: ['llamada'], nota: ['nota', 'ticket'], cambio: ['cambio', 'etapa'],
};

// Persona → la empresa principal a la que pertenece (para mostrar «Persona · Empresa»).
const EMPRESA_DE_PERSONA = `LEFT JOIN LATERAL (
        SELECT pe.empresa_id, e2.razon_social
          FROM persona_empresa pe JOIN empresa e2 ON e2.id = pe.empresa_id
         WHERE pe.persona_id = p.id
         ORDER BY pe.principal DESC NULLS LAST LIMIT 1) pe ON TRUE`;
const NOMBRE_PERSONA = `NULLIF(TRIM(CONCAT_WS(' ', p.nombre, p.apellidos)), '')`;

/**
 * Cada fuente: una consulta que devuelve las mismas columnas —
 * id, tipo, fecha, empresa_id, empresa_nombre, persona_id, persona_nombre,
 * texto, autor, direccion, cantidad, extra— filtrada por organización ($1),
 * antes de ($2), tope ($3), texto ($4, ILIKE o null), empresa ($5),
 * persona ($6) y, si el usuario solo ve sus empresas, la lista ($7).
 * `conEmpresa` = hay una empresa elegida (cambia cómo se agrupan los correos).
 */
const CONSULTAS = {
    whatsapp: () => `
        WITH conv AS (
            SELECT wc.id, wc.nombre_contacto, wc.telefono,
                   (SELECT pt.persona_id FROM persona_telefono pt JOIN persona px ON px.id = pt.persona_id
                     WHERE px.organizacion_id IS NOT DISTINCT FROM $1::uuid
                       AND length(regexp_replace(wc.telefono, '[^0-9]', '', 'g')) >= 8
                       AND right(regexp_replace(pt.telefono, '[^0-9]', '', 'g'), 9) = right(regexp_replace(wc.telefono, '[^0-9]', '', 'g'), 9)
                     LIMIT 1) AS persona_id
              FROM whatsapp_conversacion wc
              JOIN whatsapp_sesion ws ON ws.id = wc.sesion_id
             WHERE ws.organizacion_id IS NOT DISTINCT FROM $1::uuid
        )
        SELECT 'wa-' || c.id || '-' || to_char(MIN(m.timestamp AT TIME ZONE 'America/Santiago'), 'YYYYMMDD') AS id,
               'whatsapp' AS tipo, MAX(m.timestamp) AS fecha,
               pe.empresa_id, pe.razon_social AS empresa_nombre,
               c.persona_id, COALESCE(${NOMBRE_PERSONA}, NULLIF(c.nombre_contacto, ''), c.telefono) AS persona_nombre,
               (ARRAY_AGG(m.cuerpo ORDER BY m.timestamp DESC) FILTER (WHERE COALESCE(m.cuerpo, '') <> ''))[1] AS texto,
               NULL::text AS autor, NULL::text AS direccion, COUNT(*)::int AS cantidad,
               jsonb_build_object('entrantes', COUNT(*) FILTER (WHERE m.direccion = 'in'),
                                  'salientes', COUNT(*) FILTER (WHERE m.direccion <> 'in'),
                                  'ia', COUNT(*) FILTER (WHERE m.es_ia),
                                  'telefono', c.telefono, 'conversacionId', c.id) AS extra
          FROM whatsapp_mensaje m
          JOIN conv c ON c.id = m.conversacion_id
          LEFT JOIN persona p ON p.id = c.persona_id
          ${EMPRESA_DE_PERSONA}
         WHERE ($6::uuid IS NULL OR c.persona_id = $6::uuid)
           AND ($5::uuid IS NULL OR c.persona_id IN (SELECT persona_id FROM persona_empresa WHERE empresa_id = $5::uuid))
           AND $7::uuid[] IS NULL
         GROUP BY c.id, c.persona_id, c.nombre_contacto, c.telefono, p.nombre, p.apellidos, pe.empresa_id, pe.razon_social,
                  (m.timestamp AT TIME ZONE 'America/Santiago')::date
        HAVING MAX(m.timestamp) < $2
           AND ($4::text IS NULL OR COALESCE(${NOMBRE_PERSONA}, c.nombre_contacto, '') ILIKE $4 OR c.telefono ILIKE $4
                OR COALESCE(pe.razon_social, '') ILIKE $4 OR BOOL_OR(m.cuerpo ILIKE $4))
         ORDER BY fecha DESC LIMIT $3`,

    // Sin empresa elegida: una fila por campaña.
    campana: (conEmpresa) => (conEmpresa ? null : `
        SELECT 'camp-' || cc.id AS id, 'campana' AS tipo, COALESCE(cc.terminada_at, cc.created_at) AS fecha,
               NULL::uuid AS empresa_id, NULL::text AS empresa_nombre, NULL::uuid AS persona_id, NULL::text AS persona_nombre,
               cc.asunto AS texto, u.nombre AS autor, 'out' AS direccion, COALESCE(cc.total, 0)::int AS cantidad,
               jsonb_build_object('enviados', cc.enviados, 'fallidos', cc.fallidos, 'campanaId', cc.id) AS extra
          FROM correo_campana cc
          LEFT JOIN usuario u ON u.id = cc.enviado_por
         WHERE cc.organizacion_id IS NOT DISTINCT FROM $1::uuid
           AND NOT COALESCE(cc.es_prueba, false)
           AND COALESCE(cc.terminada_at, cc.created_at) < $2
           AND $6::uuid IS NULL AND $5::uuid IS NULL AND $7::uuid[] IS NULL
           AND ($4::text IS NULL OR cc.asunto ILIKE $4
                OR EXISTS (SELECT 1 FROM correo_envio ce WHERE ce.campana_id = cc.id AND ce.razon_social ILIKE $4))
         ORDER BY fecha DESC LIMIT $3`),

    // Con una empresa elegida (o si solo ve sus empresas): cada correo que se le mandó.
    correo: (conEmpresa) => `
        SELECT 'env-' || ce.id AS id, 'correo' AS tipo, COALESCE(ce.enviado_at, ce.created_at) AS fecha,
               ce.empresa_id, COALESCE(e.razon_social, ce.razon_social) AS empresa_nombre,
               NULL::uuid AS persona_id, NULL::text AS persona_nombre,
               ce.asunto_final AS texto, u.nombre AS autor, 'out' AS direccion, 1 AS cantidad,
               jsonb_build_object('estado', ce.estado, 'destinatario', ce.destinatario, 'motivo', ce.motivo) AS extra
          FROM correo_envio ce
          LEFT JOIN empresa e ON e.id = ce.empresa_id
          LEFT JOIN correo_campana cc ON cc.id = ce.campana_id
          LEFT JOIN usuario u ON u.id = cc.enviado_por
         WHERE ce.organizacion_id IS NOT DISTINCT FROM $1::uuid
           AND NOT COALESCE(ce.es_prueba, false)
           AND COALESCE(ce.enviado_at, ce.created_at) < $2
           AND $6::uuid IS NULL
           AND (${conEmpresa ? 'TRUE' : 'FALSE'} OR $7::uuid[] IS NOT NULL)
           AND ($5::uuid IS NULL OR ce.empresa_id = $5::uuid)
           AND ($7::uuid[] IS NULL OR ce.empresa_id = ANY($7::uuid[]))
           AND ($4::text IS NULL OR ce.asunto_final ILIKE $4 OR COALESCE(e.razon_social, ce.razon_social) ILIKE $4)
         ORDER BY fecha DESC LIMIT $3`,

    // Facturas por correo: por día, o una a una con empresa elegida (calza por razón social).
    facturas: (conEmpresa) => (conEmpresa ? `
        SELECT 'fac-' || cf.id AS id, 'facturas' AS tipo, (cf.fecha AT TIME ZONE 'America/Santiago') AS fecha,
               e.id AS empresa_id, e.razon_social AS empresa_nombre, NULL::uuid AS persona_id, NULL::text AS persona_nombre,
               'Factura N° ' || cf.folio AS texto, NULL::text AS autor, 'out' AS direccion, 1 AS cantidad,
               jsonb_build_object('estado', cf.estado, 'destinatario', cf.correo, 'motivo', cf.motivo, 'folio', cf.folio) AS extra
          FROM correos_facturas cf
          JOIN empresa e ON e.id = $5::uuid AND UPPER(TRIM(e.razon_social)) = UPPER(TRIM(cf.razon_social))
         WHERE cf.organizacion_id IS NOT DISTINCT FROM $1::uuid
           AND (cf.fecha AT TIME ZONE 'America/Santiago') < $2
           AND $6::uuid IS NULL
           AND ($7::uuid[] IS NULL OR $5::uuid = ANY($7::uuid[]))
           AND ($4::text IS NULL OR cf.folio ILIKE $4)
         ORDER BY fecha DESC LIMIT $3` : `
        SELECT 'facd-' || to_char(cf.fecha, 'YYYYMMDD') AS id, 'facturas' AS tipo, MAX(cf.fecha AT TIME ZONE 'America/Santiago') AS fecha,
               NULL::uuid AS empresa_id, NULL::text AS empresa_nombre, NULL::uuid AS persona_id, NULL::text AS persona_nombre,
               NULL::text AS texto, NULL::text AS autor, 'out' AS direccion, COUNT(*)::int AS cantidad,
               jsonb_build_object('enviados', COUNT(*) FILTER (WHERE cf.estado = 'enviado'),
                                  'fallidos', COUNT(*) FILTER (WHERE cf.estado <> 'enviado'),
                                  'folios', (ARRAY_AGG(cf.folio ORDER BY cf.fecha DESC))[1:3]) AS extra
          FROM correos_facturas cf
         WHERE cf.organizacion_id IS NOT DISTINCT FROM $1::uuid
           AND $5::uuid IS NULL AND $6::uuid IS NULL AND $7::uuid[] IS NULL
           AND ($4::text IS NULL OR cf.razon_social ILIKE $4 OR cf.folio ILIKE $4)
         GROUP BY cf.fecha::date, to_char(cf.fecha, 'YYYYMMDD')
        HAVING MAX(cf.fecha AT TIME ZONE 'America/Santiago') < $2
         ORDER BY fecha DESC LIMIT $3`),

    reunion: () => `
        SELECT 'reu-' || r.id AS id, 'reunion' AS tipo, COALESCE(r.inicia_at, r.created_at) AS fecha,
               COALESCE(r.empresa_id, pe.empresa_id) AS empresa_id, COALESCE(e.razon_social, pe.razon_social) AS empresa_nombre,
               r.persona_id, ${NOMBRE_PERSONA} AS persona_nombre,
               r.titulo AS texto, u.nombre AS autor, NULL::text AS direccion, 1 AS cantidad,
               jsonb_build_object('estado', r.estado, 'duracionMin', r.duracion_min, 'notas', LEFT(r.notas, 300), 'reunionId', r.id) AS extra
          FROM reunion r
          LEFT JOIN empresa e ON e.id = r.empresa_id
          LEFT JOIN persona p ON p.id = r.persona_id
          ${EMPRESA_DE_PERSONA}
          LEFT JOIN usuario u ON u.id = r.creado_por
         WHERE r.organizacion_id IS NOT DISTINCT FROM $1::uuid
           AND COALESCE(r.inicia_at, r.created_at) < $2
           AND ($5::uuid IS NULL OR r.empresa_id = $5::uuid OR pe.empresa_id = $5::uuid)
           AND ($6::uuid IS NULL OR r.persona_id = $6::uuid)
           AND ($7::uuid[] IS NULL OR r.empresa_id = ANY($7::uuid[]))
           AND ($4::text IS NULL OR r.titulo ILIKE $4 OR COALESCE(e.razon_social, '') ILIKE $4 OR COALESCE(${NOMBRE_PERSONA}, '') ILIKE $4)
         ORDER BY fecha DESC LIMIT $3`,

    bitacora: () => `
        SELECT 'bit-' || b.id AS id, b.tipo_mensaje AS tipo, b.created_at AS fecha,
               b.empresa_id, e.razon_social AS empresa_nombre, NULL::uuid AS persona_id, NULL::text AS persona_nombre,
               b.texto, b.usuario_nombre AS autor, NULL::text AS direccion, 1 AS cantidad,
               jsonb_build_object('prioridad', b.prioridad, 'responsable', b.responsable_nombre, 'vence', b.fecha_vencimiento) AS extra
          FROM bitacora_gestion b
          JOIN empresa e ON e.id = b.empresa_id
         WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid
           AND b.created_at < $2
           AND $6::uuid IS NULL
           AND ($5::uuid IS NULL OR b.empresa_id = $5::uuid)
           AND ($7::uuid[] IS NULL OR b.empresa_id = ANY($7::uuid[]))
           AND ($4::text IS NULL OR b.texto ILIKE $4 OR e.razon_social ILIKE $4)
         ORDER BY fecha DESC LIMIT $3`,

    nota: () => `
        SELECT 'nota-' || n.id AS id, 'nota' AS tipo, n.created_at AS fecha,
               pe.empresa_id, pe.razon_social AS empresa_nombre, n.persona_id, ${NOMBRE_PERSONA} AS persona_nombre,
               n.texto, n.usuario_nombre AS autor, NULL::text AS direccion, 1 AS cantidad,
               jsonb_build_object('esIa', n.es_ia) AS extra
          FROM nota n
          JOIN persona p ON p.id = n.persona_id
          ${EMPRESA_DE_PERSONA}
         WHERE p.organizacion_id IS NOT DISTINCT FROM $1::uuid
           AND n.created_at < $2
           AND ($5::uuid IS NULL OR pe.empresa_id = $5::uuid)
           AND ($6::uuid IS NULL OR n.persona_id = $6::uuid)
           AND $7::uuid[] IS NULL
           AND ($4::text IS NULL OR n.texto ILIKE $4 OR COALESCE(${NOMBRE_PERSONA}, '') ILIKE $4)
         ORDER BY fecha DESC LIMIT $3`,

    // Solo lo hecho: las acciones pendientes son agenda, no historial.
    accion: () => `
        SELECT 'acc-' || a.id AS id, CASE WHEN a.tipo = 'llamar' THEN 'llamada' ELSE 'accion' END AS tipo,
               COALESCE(a.completed_at, a.fecha_hora, a.created_at) AS fecha,
               pe.empresa_id, pe.razon_social AS empresa_nombre, a.persona_id, ${NOMBRE_PERSONA} AS persona_nombre,
               COALESCE(NULLIF(a.nota, ''), a.titulo) AS texto, u.nombre AS autor, NULL::text AS direccion, 1 AS cantidad,
               jsonb_build_object('accion', a.tipo, 'titulo', a.titulo) AS extra
          FROM persona_accion a
          JOIN persona p ON p.id = a.persona_id
          ${EMPRESA_DE_PERSONA}
          LEFT JOIN usuario u ON u.id = a.creado_por
         WHERE p.organizacion_id IS NOT DISTINCT FROM $1::uuid
           AND a.estado = 'completada'
           AND COALESCE(a.completed_at, a.fecha_hora, a.created_at) < $2
           AND ($5::uuid IS NULL OR pe.empresa_id = $5::uuid)
           AND ($6::uuid IS NULL OR a.persona_id = $6::uuid)
           AND $7::uuid[] IS NULL
           AND ($4::text IS NULL OR COALESCE(a.nota, '') ILIKE $4 OR COALESCE(a.titulo, '') ILIKE $4 OR COALESCE(${NOMBRE_PERSONA}, '') ILIKE $4)
         ORDER BY fecha DESC LIMIT $3`,

    etapa: () => `
        SELECT 'eta-' || h.id AS id, 'etapa' AS tipo, h.created_at AS fecha,
               pe.empresa_id, pe.razon_social AS empresa_nombre, h.persona_id, ${NOMBRE_PERSONA} AS persona_nombre,
               h.motivo AS texto, h.usuario_nombre AS autor, NULL::text AS direccion, 1 AS cantidad,
               jsonb_build_object('de', h.estado_anterior::text, 'a', h.estado_nuevo::text) AS extra
          FROM persona_estado_historial h
          JOIN persona p ON p.id = h.persona_id
          ${EMPRESA_DE_PERSONA}
         WHERE p.organizacion_id IS NOT DISTINCT FROM $1::uuid
           AND h.created_at < $2
           AND ($5::uuid IS NULL OR pe.empresa_id = $5::uuid)
           AND ($6::uuid IS NULL OR h.persona_id = $6::uuid)
           AND $7::uuid[] IS NULL
           AND ($4::text IS NULL OR COALESCE(h.motivo, '') ILIKE $4 OR COALESCE(${NOMBRE_PERSONA}, '') ILIKE $4)
         ORDER BY fecha DESC LIMIT $3`,
};

/** Normaliza una fila de cualquier fuente al formato de la pantalla. */
const aItem = (r) => ({
    id: r.id,
    tipo: r.id.startsWith('bit-') ? (TIPO_BITACORA[r.tipo] || 'nota') : r.tipo,
    fecha: r.fecha,
    empresa: r.empresa_id ? { id: r.empresa_id, nombre: r.empresa_nombre } : null,
    persona: r.persona_id || r.persona_nombre ? { id: r.persona_id, nombre: r.persona_nombre } : null,
    texto: r.texto ? String(r.texto).slice(0, 600) : '',
    autor: r.autor || null,
    direccion: r.direccion || null,
    cantidad: r.cantidad || 1,
    extra: r.extra || {},
});

/** Mezcla las fuentes y corta la página. Pura: se prueba sin base. */
export const mezclar = (listas, limite = POR_PAGINA, filtro = '') => {
    const todos = listas.flat()
        .filter((i) => !filtro || (TIPOS_POR_FILTRO[filtro] || []).includes(i.tipo))
        .sort((a, b) => new Date(b.fecha) - new Date(a.fecha));
    const pagina = todos.slice(0, limite);
    return { items: pagina, siguiente: todos.length > limite ? pagina[pagina.length - 1].fecha : null };
};

// GET /api/clientes/interacciones?tipo=&q=&empresaId=&personaId=&antes=
export const listarInteracciones = async (req, res) => {
    try {
        const org = req.user?.organizacionId || null;
        const filtro = FUENTES_POR_FILTRO[req.query.tipo] ? req.query.tipo : '';
        const empresaId = RE_UUID.test(String(req.query.empresaId || '')) ? req.query.empresaId : null;
        const personaId = RE_UUID.test(String(req.query.personaId || '')) ? req.query.personaId : null;
        const q = String(req.query.q || '').trim().slice(0, 100);
        const patron = q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
        // Por omisión, hasta 60 días adelante: las reuniones agendadas próximas
        // salen arriba de todo.
        const antes = req.query.antes && !Number.isNaN(new Date(req.query.antes).getTime())
            ? new Date(req.query.antes) : new Date(Date.now() + 60 * 864e5);

        if (empresaId && !await empresaPermitida(req, empresaId)) {
            return res.status(404).json({ success: false, message: 'Empresa no encontrada.' });
        }
        // Quien solo ve sus empresas: solo lo ligado a ellas (sin WhatsApp ni
        // prospectos sueltos, que no cuelgan de una empresa asignada).
        const visibles = await empresasVisibles(req);

        const fuentes = filtro ? FUENTES_POR_FILTRO[filtro] : TODAS;
        const params = [org, antes.toISOString(), POR_PAGINA + 1, patron, empresaId, personaId, visibles];
        const listas = await Promise.all(fuentes.map(async (f) => {
            const sql = CONSULTAS[f](Boolean(empresaId));
            if (!sql) return [];
            const { rows } = await pool.query(sql, params);
            return rows.map(aItem);
        }));
        const { items, siguiente } = mezclar(listas, POR_PAGINA, filtro);
        return res.json({ success: true, items, siguiente });
    } catch (error) {
        console.error('❌ Error listando interacciones:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo cargar el historial.' });
    }
};

// GET /api/clientes/interacciones/destinos?q= · a quién se le registra algo
export const buscarDestinos = async (req, res) => {
    try {
        const org = req.user?.organizacionId || null;
        const q = String(req.query.q || '').trim().slice(0, 80);
        if (q.length < 2) return res.json({ success: true, empresas: [], personas: [] });
        const patron = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
        const visibles = await empresasVisibles(req);
        const [e, p] = await Promise.all([
            pool.query(
                `SELECT id, razon_social AS nombre, activo FROM empresa
                  WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND razon_social ILIKE $2
                    AND ($3::uuid[] IS NULL OR id = ANY($3::uuid[]))
                  ORDER BY activo DESC, razon_social LIMIT 8`, [org, patron, visibles]),
            visibles ? { rows: [] } : pool.query(
                `SELECT p.id, ${NOMBRE_PERSONA} AS nombre, p.estado::text AS estado, pe.razon_social AS empresa
                   FROM persona p ${EMPRESA_DE_PERSONA}
                  WHERE p.organizacion_id IS NOT DISTINCT FROM $1::uuid AND COALESCE(p.activo, true)
                    AND CONCAT_WS(' ', p.nombre, p.apellidos) ILIKE $2
                  ORDER BY p.updated_at DESC NULLS LAST LIMIT 8`, [org, patron]),
        ]);
        return res.json({ success: true, empresas: e.rows, personas: p.rows });
    } catch (error) {
        console.error('❌ Error buscando destinos:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo buscar.' });
    }
};

// POST /api/clientes/interacciones { tipo: 'llamada'|'nota', empresaId | personaId, texto }
export const registrarInteraccion = async (req, res) => {
    try {
        const { tipo, empresaId, personaId } = req.body || {};
        const texto = String(req.body?.texto || '').trim();
        if (!['llamada', 'nota'].includes(tipo)) return res.status(400).json({ success: false, message: 'Solo se registran llamadas y notas.' });
        if (!texto) return res.status(400).json({ success: false, message: 'Escribe qué pasó.' });
        if (texto.length > MAX_TEXTO) return res.status(400).json({ success: false, message: `Máximo ${MAX_TEXTO} caracteres.` });
        if (Boolean(empresaId) === Boolean(personaId)) return res.status(400).json({ success: false, message: 'Elige un cliente o un prospecto.' });
        const usuarioId = req.user?.usuarioId || null;
        const autor = req.user?.nombre || null;

        if (empresaId) {
            if (!await empresaPermitida(req, empresaId)) return res.status(404).json({ success: false, message: 'Cliente no encontrado.' });
            const { rows: [n] } = await pool.query(
                `INSERT INTO bitacora_gestion (empresa_id, usuario_id, texto, tipo_mensaje, usuario_nombre, leido)
                 VALUES ($1, $2, $3, $4, $5, true) RETURNING id, created_at`,
                [empresaId, usuarioId, texto, tipo === 'llamada' ? 'llamada' : 'conversacion', autor]);
            await registrar(req, { modulo: 'crm', accion: tipo === 'llamada' ? 'registrar_llamada' : 'registrar_nota', entidad: 'empresa', entidadId: empresaId, descripcion: `${tipo === 'llamada' ? 'Llamada' : 'Nota'} registrada desde Interacciones.` });
            return res.status(201).json({ success: true, id: `bit-${n.id}` });
        }

        if (!RE_UUID.test(String(personaId))) return res.status(400).json({ success: false, message: 'Prospecto no válido.' });
        const { rows: mia } = await pool.query(
            `SELECT 1 FROM persona WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
            [personaId, req.user?.organizacionId || null]);
        if (!mia.length) return res.status(404).json({ success: false, message: 'Prospecto no encontrado.' });

        let id;
        if (tipo === 'nota') {
            const { rows: [n] } = await pool.query(
                `INSERT INTO nota (persona_id, texto, usuario_id, usuario_nombre, es_ia)
                 VALUES ($1, $2, $3, $4, false) RETURNING id`, [personaId, texto, usuarioId, autor]);
            id = `nota-${n.id}`;
        } else {
            // La llamada hecha queda como acción «llamar» completada: es donde la
            // ficha del prospecto ya muestra sus llamadas.
            const { rows: [a] } = await pool.query(
                `INSERT INTO persona_accion (persona_id, tipo, titulo, fecha_hora, nota, creado_por, estado, completed_at)
                 VALUES ($1, 'llamar', 'Llamada', NOW(), $2, $3, 'completada', NOW()) RETURNING id`,
                [personaId, texto, usuarioId]);
            id = `acc-${a.id}`;
        }
        // Registrar algo cuenta como contacto, igual que una nota desde la ficha.
        await pool.query('UPDATE persona SET fecha_ultimo_contacto = NOW() WHERE id = $1', [personaId]);
        await registrar(req, { modulo: 'crm', accion: tipo === 'llamada' ? 'registrar_llamada' : 'registrar_nota', entidad: 'persona', entidadId: personaId, descripcion: `${tipo === 'llamada' ? 'Llamada' : 'Nota'} registrada desde Interacciones.` });
        return res.status(201).json({ success: true, id });
    } catch (error) {
        console.error('❌ Error registrando interacción:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo registrar.' });
    }
};
