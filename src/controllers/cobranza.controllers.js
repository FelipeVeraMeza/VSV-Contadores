// ============================================================================
// GESTIÓN DE COBRANZA · 27-10-2026
// ----------------------------------------------------------------------------
// Felipe: «hay que ver qué podemos mejorar en la cobranza… dale full, haz todo».
// Lo que el Cobro del Mes no tenía dónde guardar ni de dónde sacar:
//   · el seguimiento de cada cliente (notas, llamadas, WhatsApp, correos) y
//     las promesas de pago, con aviso cuando una vence sin pago;
//   · la ficha del cliente con TODOS sus cobros, de todos los meses;
//   · el saldo a favor (lo pagado de más) y cómo aplicarlo a otra factura;
//   · qué pago pendiente de aprobar calza con cada factura;
//   · los indicadores (tasa de cobro, días que tardan en pagar, proyección,
//     ranking de los que se atrasan);
//   · la configuración de los recordatorios programados.
// Tablas: src/DatabaseThings/migrations/2026-10-27_gestion_cobranza.sql.
// La lógica sin base vive en src/lib/cobranza.js.
// ============================================================================
import { pool } from '../database/db.js';
import { registrar } from '../utils/bitacora.js';
import { hoyChile, sumarDias } from '../lib/hoyChile.js';
import { saldoDeCobro } from '../lib/montosCobro.js';
import { decrypt } from '../utils/crypto.js';
import { normalizarDias, indicadoresDe, diasEntre } from '../lib/cobranza.js';
import { cobroConAbonos, ajustarEstadoPorAbonos } from './cobros.controllers.js';
import * as pf from '../services/flow/pagosFlow.js';
import { vaEnBloque } from '../lib/bandejaPagos.js';
import { hayPlan } from '../services/cobranza/plan.js';

const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const org = (req) => req.user?.organizacionId || null;
const TIPOS = ['nota', 'llamada', 'whatsapp', 'correo', 'promesa', 'suspension'];
const fallo = (res, e, que) => {
    console.error(`❌ Cobranza · ${que}:`, e.message);
    return res.status(500).json({ success: false, message: `No se pudo ${que}.` });
};
const fila = (r) => ({
    id: r.id, empresaId: r.empresa_id, cobroId: r.cobro_id, tipo: r.tipo, texto: r.texto,
    promesaFecha: r.promesa_fecha ? String(r.promesa_fecha instanceof Date ? r.promesa_fecha.toISOString() : r.promesa_fecha).slice(0, 10) : null,
    promesaMonto: r.promesa_monto === null ? null : Number(r.promesa_monto),
    promesaEstado: r.promesa_estado, usuario: r.usuario_nombre, fecha: r.created_at,
    folio: r.folio || null,
});

// ---------------------------------------------------------------------------
// Lo que la tabla del Cobro del Mes pinta junto a cada empresa: último
// contacto, promesa abierta, saldo a favor, teléfono y responsable. Una sola
// consulta por organización: pedirlo fila por fila serían cien viajes.
// ---------------------------------------------------------------------------
export const resumenGestion = async (req, res) => {
    try {
        const o = org(req);
        const conPlan = await hayPlan();
        const { rows } = await pool.query(
            `SELECT e.id AS empresa_id,
                    ${conPlan ? 'COALESCE(uc.nombre, u.nombre)' : 'u.nombre'} AS responsable,
                    COALESCE(NULLIF(e.whatsapp, ''), NULLIF(e.telefono_corporativo, ''),
                             (SELECT ec.telefono FROM empresa_contacto ec
                               WHERE ec.empresa_id = e.id AND ec.activo IS NOT FALSE AND NULLIF(ec.telefono, '') IS NOT NULL
                               ORDER BY ec.created_at LIMIT 1)) AS telefono,
                    (SELECT json_build_object('tipo', g.tipo, 'fecha', g.created_at, 'usuario', g.usuario_nombre, 'texto', g.texto)
                       FROM cobro_gestion g WHERE g.empresa_id = e.id AND g.tipo <> 'reversion'
                      ORDER BY g.created_at DESC LIMIT 1) AS ultimo,
                    (SELECT json_build_object('id', g.id, 'fecha', g.promesa_fecha, 'monto', g.promesa_monto, 'usuario', g.usuario_nombre)
                       FROM cobro_gestion g WHERE g.empresa_id = e.id AND g.tipo = 'promesa' AND g.promesa_estado = 'pendiente'
                      ORDER BY g.promesa_fecha ASC LIMIT 1) AS promesa,
                    (SELECT COALESCE(SUM(s.monto), 0) FROM saldo_favor s
                      WHERE s.empresa_id = e.id AND s.estado = 'disponible') AS saldo_favor
               FROM empresa e
               LEFT JOIN usuario u ON u.id = e.responsable_id
               ${conPlan ? 'LEFT JOIN usuario uc ON uc.id = e.cobranza_responsable_id' : ''}
              WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid
                AND EXISTS (SELECT 1 FROM cobro_mensual cm WHERE cm.empresa_id = e.id)`,
            [o]);
        const porEmpresa = {};
        for (const r of rows) {
            porEmpresa[r.empresa_id] = {
                responsable: r.responsable || null,
                telefono: r.telefono || null,
                ultimo: r.ultimo || null,
                promesa: r.promesa ? { ...r.promesa, fecha: String(r.promesa.fecha || '').slice(0, 10) } : null,
                saldoFavor: Number(r.saldo_favor) || 0,
            };
        }
        return res.json({ success: true, porEmpresa, hoy: hoyChile() });
    } catch (e) { return fallo(res, e, 'leer la gestión de cobranza'); }
};

// ---------------------------------------------------------------------------
// La ficha de cobranza de UN cliente: todos sus cobros (todos los meses), el
// historial de gestión y el saldo a favor.
// ---------------------------------------------------------------------------
export const fichaEmpresa = async (req, res) => {
    try {
        const { empresaId } = req.params;
        if (!ES_UUID.test(empresaId)) return res.status(400).json({ success: false, message: 'Empresa inválida.' });
        const o = org(req);
        const { rows: [emp] } = await pool.query(
            `SELECT e.id, e.razon_social, e.rut_encrypted, e.email_corporativo, e.nombre_rep,
                    COALESCE(NULLIF(e.whatsapp, ''), NULLIF(e.telefono_corporativo, '')) AS telefono,
                    (e.activo IS FALSE OR e.en_cartera IS FALSE) AS suspendida, p.nombre AS plan
               FROM empresa e LEFT JOIN plan p ON p.id = e.plan_id
              WHERE e.id = $1 AND e.organizacion_id IS NOT DISTINCT FROM $2::uuid`, [empresaId, o]);
        if (!emp) return res.status(404).json({ success: false, message: 'No existe esa empresa.' });

        const [{ rows: cobros }, { rows: gestion }, { rows: saldos }] = await Promise.all([
            pool.query(
                `SELECT cm.id, cm.periodo, cm.estado, cm.folio, cm.tipo_dte, cm.monto_esperado, cm.monto_facturado,
                        cm.monto_anulado, cm.fecha_emision, cm.fecha_vencimiento, cm.fecha_pago, cm.medio_pago,
                        COALESCE((SELECT SUM(a.monto) FROM cobro_abono a WHERE a.cobro_id = cm.id), 0) AS monto_pagado
                   FROM cobro_mensual cm
                  WHERE cm.empresa_id = $1 AND cm.organizacion_id IS NOT DISTINCT FROM $2::uuid
                    AND cm.es_prueba IS NOT TRUE
                  ORDER BY cm.periodo DESC, cm.fecha_emision DESC NULLS LAST`, [empresaId, o]),
            pool.query(
                `SELECT g.*, cm.folio FROM cobro_gestion g LEFT JOIN cobro_mensual cm ON cm.id = g.cobro_id
                  WHERE g.empresa_id = $1 ORDER BY g.created_at DESC LIMIT 200`, [empresaId]),
            pool.query(
                `SELECT s.*, o.folio AS origen_folio, a.folio AS aplicado_folio FROM saldo_favor s
                   LEFT JOIN cobro_mensual o ON o.id = s.origen_cobro_id
                   LEFT JOIN cobro_mensual a ON a.id = s.aplicado_cobro_id
                  WHERE s.empresa_id = $1 ORDER BY s.created_at DESC`, [empresaId]),
        ]);
        const hoy = hoyChile();
        const lista = cobros.map((r) => {
            const s = saldoDeCobro({
                montoEsperado: Number(r.monto_esperado) || 0,
                montoFacturado: r.monto_facturado === null ? null : Number(r.monto_facturado),
                montoAnulado: Number(r.monto_anulado) || 0, tipoDte: r.tipo_dte, estado: r.estado,
                montoPagado: Number(r.monto_pagado) || 0,
            });
            const vence = r.fecha_vencimiento ? new Date(r.fecha_vencimiento).toISOString().slice(0, 10) : null;
            return {
                id: r.id, periodo: r.periodo, estado: r.estado, folio: r.folio, tipoDte: r.tipo_dte,
                fechaEmision: r.fecha_emision, fechaVencimiento: vence, fechaPago: r.fecha_pago, medioPago: r.medio_pago,
                montoEsperado: Number(r.monto_esperado) || 0, montoBruto: s.bruto, pagado: s.pagado, falta: s.falta,
                vencido: r.estado === 'PENDIENTE_PAGO' && !!vence && vence < hoy,
            };
        });
        return res.json({
            success: true,
            empresa: {
                id: emp.id, razonSocial: emp.razon_social, correo: emp.email_corporativo || '',
                rut: (() => { try { return decrypt(emp.rut_encrypted) || ''; } catch { return ''; } })(),
                nombreRep: emp.nombre_rep || '', telefono: emp.telefono || null, plan: emp.plan || 'Sin plan',
                suspendida: emp.suspendida === true,
            },
            cobros: lista,
            deuda: lista.filter((c) => c.estado === 'PENDIENTE_PAGO').reduce((a, c) => a + c.falta, 0),
            vencida: lista.filter((c) => c.vencido).reduce((a, c) => a + c.falta, 0),
            gestion: gestion.map(fila),
            saldos: saldos.map((s) => ({
                id: s.id, monto: Number(s.monto), estado: s.estado, nota: s.nota, fecha: s.created_at,
                origenFolio: s.origen_folio, aplicadoFolio: s.aplicado_folio, usuario: s.usuario_nombre,
            })),
        });
    } catch (e) { return fallo(res, e, 'leer la ficha de cobranza'); }
};

// ---------------------------------------------------------------------------
// Anotar un contacto de cobranza o una promesa de pago.
// ---------------------------------------------------------------------------
export const registrarGestion = async (req, res) => {
    try {
        const b = req.body || {};
        const tipo = String(b.tipo || '');
        if (!TIPOS.includes(tipo)) return res.status(400).json({ success: false, message: 'Tipo de gestión no válido.' });
        if (!ES_UUID.test(String(b.empresaId || ''))) return res.status(400).json({ success: false, message: 'Falta la empresa.' });
        const cobroId = ES_UUID.test(String(b.cobroId || '')) ? b.cobroId : null;
        const texto = String(b.texto || '').trim().slice(0, 2000) || null;
        let promesaFecha = null, promesaMonto = null;
        if (tipo === 'promesa') {
            promesaFecha = String(b.promesaFecha || '').slice(0, 10);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(promesaFecha)) return res.status(400).json({ success: false, message: 'Indica la fecha en que prometió pagar.' });
            if (promesaFecha < hoyChile()) return res.status(400).json({ success: false, message: 'La fecha prometida no puede ser pasada.' });
            const m = Math.round(Number(String(b.promesaMonto ?? '').replace(/[^0-9]/g, '')) || 0);
            promesaMonto = m > 0 ? m : null;
        } else if (!texto) {
            return res.status(400).json({ success: false, message: 'Escribe qué se habló.' });
        }
        const o = org(req);
        // La empresa (y el cobro, si viene) tienen que ser de la organización.
        const { rows: [ok] } = await pool.query(
            `SELECT e.razon_social,
                    ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM cobro_mensual c WHERE c.id = $3 AND c.empresa_id = e.id)) AS cobro_ok
               FROM empresa e WHERE e.id = $1 AND e.organizacion_id IS NOT DISTINCT FROM $2::uuid`,
            [b.empresaId, o, cobroId]);
        if (!ok || !ok.cobro_ok) return res.status(404).json({ success: false, message: 'No existe esa empresa o factura.' });

        // Una promesa nueva reemplaza a la que estaba abierta: no se persiguen dos fechas a la vez.
        if (tipo === 'promesa') {
            await pool.query(
                `UPDATE cobro_gestion SET promesa_estado = 'incumplida'
                  WHERE empresa_id = $1 AND tipo = 'promesa' AND promesa_estado = 'pendiente'`, [b.empresaId]);
        }
        const { rows: [g] } = await pool.query(
            `INSERT INTO cobro_gestion (organizacion_id, empresa_id, cobro_id, tipo, texto, promesa_fecha, promesa_monto,
                                        promesa_estado, usuario_id, usuario_nombre)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
            [o, b.empresaId, cobroId, tipo, texto, promesaFecha, promesaMonto,
             tipo === 'promesa' ? 'pendiente' : null, req.user?.usuarioId || null, req.user?.nombre || null]);
        await registrar(req, {
            modulo: 'cobros', accion: 'gestion_cobranza', entidad: 'empresa', entidadId: b.empresaId,
            descripcion: tipo === 'promesa'
                ? `Promesa de pago de ${ok.razon_social}: el ${promesaFecha}${promesaMonto ? ` por $${promesaMonto.toLocaleString('es-CL')}` : ''}`
                : `Cobranza · ${tipo} con ${ok.razon_social}${texto ? `: ${texto.slice(0, 140)}` : ''}`,
            detalle: { tipo, cobroId, promesaFecha, promesaMonto },
        });
        return res.json({ success: true, gestion: fila(g) });
    } catch (e) { return fallo(res, e, 'guardar la gestión'); }
};

/** Cerrar una promesa: cumplida o incumplida. */
export const cerrarPromesa = async (req, res) => {
    try {
        const { id } = req.params;
        const estado = String(req.body?.estado || '');
        if (!ES_UUID.test(id) || !['cumplida', 'incumplida'].includes(estado)) {
            return res.status(400).json({ success: false, message: 'Datos inválidos.' });
        }
        const { rows: [g] } = await pool.query(
            `UPDATE cobro_gestion SET promesa_estado = $2
              WHERE id = $1 AND tipo = 'promesa' AND organizacion_id IS NOT DISTINCT FROM $3::uuid
              RETURNING *`, [id, estado, org(req)]);
        if (!g) return res.status(404).json({ success: false, message: 'No existe esa promesa.' });
        await registrar(req, {
            modulo: 'cobros', accion: 'gestion_cobranza', entidad: 'empresa', entidadId: g.empresa_id,
            descripcion: `Promesa de pago del ${String(g.promesa_fecha instanceof Date ? g.promesa_fecha.toISOString() : g.promesa_fecha).slice(0, 10)} marcada ${estado}`,
            detalle: { gestionId: id, estado },
        });
        return res.json({ success: true, gestion: fila(g) });
    } catch (e) { return fallo(res, e, 'cerrar la promesa'); }
};

// ---------------------------------------------------------------------------
// SALDO A FAVOR: aplicar lo pagado de más a otra factura del mismo cliente.
// Se aplica como un abono (cobro_abono): así el saldo de la factura, el estado
// y los reportes lo ven igual que cualquier pago. Si sobra, queda disponible.
// ---------------------------------------------------------------------------
export const aplicarSaldoFavor = async (req, res) => {
    const c = await pool.connect();
    try {
        const { id } = req.params;
        const cobroId = String(req.body?.cobroId || '');
        if (!ES_UUID.test(id) || !ES_UUID.test(cobroId)) return res.status(400).json({ success: false, message: 'Datos inválidos.' });
        const o = org(req);
        await c.query('BEGIN');
        const { rows: [s] } = await c.query(
            `SELECT * FROM saldo_favor WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid
                AND estado = 'disponible' FOR UPDATE`, [id, o]);
        if (!s) { await c.query('ROLLBACK'); return res.status(404).json({ success: false, message: 'Ese saldo a favor ya no está disponible.' }); }
        const cobro = await cobroConAbonos(cobroId, o);
        if (!cobro || cobro.empresa_id !== s.empresa_id) {
            await c.query('ROLLBACK');
            return res.status(400).json({ success: false, message: 'El saldo solo se aplica a una factura del mismo cliente.' });
        }
        if (cobro.estado !== 'PENDIENTE_PAGO' && cobro.estado !== 'PENDIENTE_RECIBO') {
            await c.query('ROLLBACK');
            return res.status(400).json({ success: false, message: 'Esa factura no está pendiente de pago.' });
        }
        const { falta } = saldoDeCobro({ ...cobro });
        const aplicar = Math.min(Number(s.monto), falta);
        if (!(aplicar > 0)) { await c.query('ROLLBACK'); return res.status(400).json({ success: false, message: 'Esa factura no tiene saldo pendiente.' }); }
        await c.query(
            `INSERT INTO cobro_abono (cobro_id, monto, fecha, medio_pago, nota, registrado_por, registrado_nombre)
             VALUES ($1, $2, (now() AT TIME ZONE 'America/Santiago')::date, 'saldo a favor', $3, $4, $5)`,
            [cobroId, aplicar, `Saldo a favor${s.nota ? ` · ${s.nota}` : ''}`.slice(0, 500), req.user?.usuarioId || null, req.user?.nombre || null]);
        const sobra = Number(s.monto) - aplicar;
        await c.query(
            `UPDATE saldo_favor SET estado = 'aplicado', monto = $2, aplicado_cobro_id = $3, aplicado_at = now() WHERE id = $1`,
            [id, aplicar, cobroId]);
        if (sobra > 0) {
            await c.query(
                `INSERT INTO saldo_favor (organizacion_id, empresa_id, monto, origen_cobro_id, nota, usuario_nombre)
                 VALUES ($1, $2, $3, $4, $5, $6)`,
                [o, s.empresa_id, sobra, s.origen_cobro_id, 'Lo que sobró al aplicar un saldo a favor', req.user?.nombre || null]);
        }
        await c.query('COMMIT');
        const estado = await ajustarEstadoPorAbonos(cobroId);
        await registrar(req, {
            modulo: 'cobros', accion: 'saldo_favor_aplicado', entidad: 'cobro', entidadId: cobroId,
            descripcion: `Saldo a favor de $${aplicar.toLocaleString('es-CL')} aplicado a la factura ${cobro.folio || '(sin folio)'} de ${cobro.razon_social}`
                + (sobra > 0 ? ` · quedan $${sobra.toLocaleString('es-CL')} a favor` : ''),
            detalle: { saldoId: id, aplicado: aplicar, sobra, estado },
        });
        return res.json({ success: true, aplicado: aplicar, sobra, estado });
    } catch (e) {
        await c.query('ROLLBACK').catch(() => {});
        return fallo(res, e, 'aplicar el saldo a favor');
    } finally { c.release(); }
};

// ---------------------------------------------------------------------------
// ¿Qué pago por aprobar calza con cada factura? El mismo motor de la bandeja
// de pagos, mirado al revés: por factura y no por pago. Solo SUGIERE; aprobar
// se sigue haciendo en «Marcar pagada» o en la bandeja.
// ---------------------------------------------------------------------------
export const sugerenciasDePago = async (req, res) => {
    try {
        const b = await pf.bandeja(org(req));
        const porCobro = {};
        for (const it of b.items || []) {
            const p = it.propuesta || {};
            // «registrado» es un pago de una factura ya pagada: no es sugerencia para cobrar.
            if (!['exacta', 'alta', 'media'].includes(p.confianza)) continue;
            for (const a of p.aplicaciones || []) {
                (porCobro[a.cobroId] ||= []).push({
                    origen: it.origen, id: it.id, monto: it.monto, fecha: it.fecha, confianza: p.confianza,
                    enBloque: vaEnBloque(it),   // lo que «Aprobar N pagos» de Control aprueba de verdad
                    detalle: it.pagadorNombre || it.pagador || it.detalle || '',
                });
            }
        }
        return res.json({ success: true, porCobro });
    } catch (e) { return fallo(res, e, 'buscar pagos que calcen'); }
};

// ---------------------------------------------------------------------------
// INDICADORES: tasa de cobro y días promedio de pago de los últimos meses,
// proyección de lo que debería entrar y ranking de los que más se atrasan.
// ---------------------------------------------------------------------------
export const indicadoresCobranza = async (req, res) => {
    try {
        const o = org(req);
        const meses = Math.min(12, Math.max(3, Number(req.query.meses) || 6));
        const hoy = hoyChile();
        const { rows } = await pool.query(
            `SELECT cm.id, cm.empresa_id, to_char(cm.periodo, 'YYYY-MM') AS mes, cm.estado, cm.tipo_dte,
                    cm.monto_esperado, cm.monto_facturado, cm.monto_anulado,
                    to_char(cm.fecha_emision AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS fecha_emision,
                    to_char(cm.fecha_pago AT TIME ZONE 'America/Santiago', 'YYYY-MM-DD') AS fecha_pago,
                    to_char(cm.fecha_vencimiento, 'YYYY-MM-DD') AS fecha_vencimiento,
                    e.razon_social,
                    COALESCE((SELECT SUM(a.monto) FROM cobro_abono a WHERE a.cobro_id = cm.id), 0) AS monto_pagado
               FROM cobro_mensual cm JOIN empresa e ON e.id = cm.empresa_id
              WHERE cm.organizacion_id IS NOT DISTINCT FROM $1::uuid AND cm.es_prueba IS NOT TRUE
                AND (cm.periodo >= (date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date) - make_interval(months => $2))::date
                     OR cm.estado = 'PENDIENTE_PAGO')`,
            [o, meses - 1]);
        const cobros = rows.map((r) => {
            const s = saldoDeCobro({
                montoEsperado: Number(r.monto_esperado) || 0,
                montoFacturado: r.monto_facturado === null ? null : Number(r.monto_facturado),
                montoAnulado: Number(r.monto_anulado) || 0, tipoDte: r.tipo_dte, estado: r.estado,
                montoPagado: Number(r.monto_pagado) || 0,
            });
            return {
                ...r, empresaId: r.empresa_id, razonSocial: r.razon_social, montoBruto: s.bruto, pagado: s.pagado, falta: s.falta,
                fechaEmision: r.fecha_emision, fechaPago: r.fecha_pago, fechaVencimiento: r.fecha_vencimiento,
            };
        });

        const porMes = {};
        for (const c of cobros) (porMes[c.mes] ||= []).push(c);
        const serie = Object.keys(porMes).sort().slice(-meses).map((mes) => ({ mes, ...indicadoresDe(porMes[mes]) }));

        // PROYECCIÓN: lo pendiente que vence en los próximos 7 días y hasta fin
        // de mes, más lo prometido en esas fechas por clientes con deuda vencida.
        const finMes = (() => { const [a, m] = hoy.split('-').map(Number); return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10); })();
        const en7 = sumarDias(hoy, 7);
        const pendientes = cobros.filter((c) => c.estado === 'PENDIENTE_PAGO' && c.falta > 0);
        const suma = (arr) => arr.reduce((a, c) => a + c.falta, 0);
        const { rows: promesas } = await pool.query(
            `SELECT to_char(g.promesa_fecha, 'YYYY-MM-DD') AS fecha, g.promesa_monto, e.razon_social
               FROM cobro_gestion g JOIN empresa e ON e.id = g.empresa_id
              WHERE g.organizacion_id IS NOT DISTINCT FROM $1::uuid AND g.tipo = 'promesa' AND g.promesa_estado = 'pendiente'`, [o]);
        const prometido = (hasta) => promesas.filter((p) => p.fecha >= hoy && p.fecha <= hasta)
            .reduce((a, p) => a + (Number(p.promesa_monto) || 0), 0);
        const proyeccion = {
            semana: { porVencer: suma(pendientes.filter((c) => c.fechaVencimiento >= hoy && c.fechaVencimiento <= en7)), prometido: prometido(en7) },
            mes: { porVencer: suma(pendientes.filter((c) => c.fechaVencimiento >= hoy && c.fechaVencimiento <= finMes)), prometido: prometido(finMes) },
            vencido: suma(pendientes.filter((c) => c.fechaVencimiento && c.fechaVencimiento < hoy)),
            promesasVencidas: promesas.filter((p) => p.fecha < hoy).length,
        };

        // RANKING: los que más se atrasan. Cuenta facturas pagadas fuera de plazo
        // y las vencidas sin pagar, y suma lo que deben hoy.
        const r = new Map();
        for (const c of cobros) {
            if (c.estado === 'POR_EMITIR' || c.estado === 'ANULADA' || !c.fechaVencimiento) continue;
            const g = r.get(c.empresaId) || { empresaId: c.empresaId, razonSocial: c.razonSocial, atrasos: 0, deuda: 0, maxDias: 0 };
            const pagoTarde = c.estado === 'PAGADA' && c.fechaPago && c.fechaPago > c.fechaVencimiento;
            const vencida = c.estado === 'PENDIENTE_PAGO' && c.fechaVencimiento < hoy;
            if (pagoTarde || vencida) g.atrasos += 1;
            if (vencida) { g.deuda += c.falta; g.maxDias = Math.max(g.maxDias, diasEntre(c.fechaVencimiento, hoy)); }
            r.set(c.empresaId, g);
        }
        const ranking = [...r.values()].filter((g) => g.atrasos >= 2 || g.deuda > 0)
            .sort((a, b) => b.atrasos - a.atrasos || b.deuda - a.deuda).slice(0, 15);

        return res.json({ success: true, meses, serie, proyeccion, ranking, hoy });
    } catch (e) { return fallo(res, e, 'calcular los indicadores'); }
};

// ---------------------------------------------------------------------------
// RECORDATORIOS PROGRAMADOS: la configuración. El envío lo hace
// utils/recordatoriosProgramados.js. Apagados hasta que alguien los active.
// ---------------------------------------------------------------------------
export const leerConfigRecordatorios = async (req, res) => {
    try {
        const { rows: [c] } = await pool.query(`SELECT * FROM cobranza_config WHERE organizacion_id = $1`, [org(req)]);
        return res.json({
            success: true,
            config: {
                activo: c?.activo === true, dias: c?.dias || [5, 10, 20],
                ultimoEnvio: c?.ultimo_envio ? String(c.ultimo_envio instanceof Date ? c.ultimo_envio.toISOString() : c.ultimo_envio).slice(0, 10) : null,
                ultimoResultado: c?.ultimo_resultado || null, actualizadoPor: c?.updated_por || null,
            },
        });
    } catch (e) { return fallo(res, e, 'leer los recordatorios programados'); }
};

export const guardarConfigRecordatorios = async (req, res) => {
    try {
        const dias = normalizarDias(req.body?.dias);
        if (!dias.length) return res.status(400).json({ success: false, message: 'Elige al menos un día del mes (1 al 28).' });
        const activo = req.body?.activo === true;
        await pool.query(
            `INSERT INTO cobranza_config (organizacion_id, activo, dias, updated_por, updated_at)
             VALUES ($1, $2, $3, $4, now())
             ON CONFLICT (organizacion_id) DO UPDATE SET activo = $2, dias = $3, updated_por = $4, updated_at = now()`,
            [org(req), activo, dias, req.user?.nombre || null]);
        await registrar(req, {
            modulo: 'cobros', accion: 'recordatorios_programados',
            descripcion: `Recordatorios programados ${activo ? 'ACTIVADOS' : 'apagados'} · días ${dias.join(', ')}`,
            detalle: { activo, dias },
        });
        return res.json({ success: true, config: { activo, dias } });
    } catch (e) { return fallo(res, e, 'guardar los recordatorios programados'); }
};

// ---------------------------------------------------------------------------
// ¿YA SE EMITIÓ? Antes de emitir una factura a mano: la misma empresa, el mismo
// mes de servicio, ya con folio. No bloquea (a veces corresponde una segunda),
// pero se pregunta antes de que el documento exista en el SII.
// ---------------------------------------------------------------------------
export const posibleDuplicado = async (req, res) => {
    try {
        const empresaId = String(req.query.empresaId || '');
        const periodo = String(req.query.periodo || '').slice(0, 7);
        if (!ES_UUID.test(empresaId) || !/^\d{4}-\d{2}$/.test(periodo)) return res.json({ success: true, existentes: [] });
        const { rows } = await pool.query(
            `SELECT cm.folio, cm.estado, cm.monto_facturado, to_char(cm.fecha_emision AT TIME ZONE 'America/Santiago', 'DD-MM-YYYY') AS emitida
               FROM cobro_mensual cm
              WHERE cm.empresa_id = $1 AND cm.organizacion_id IS NOT DISTINCT FROM $2::uuid
                AND cm.periodo = $3::date AND NULLIF(TRIM(cm.folio), '') IS NOT NULL AND cm.estado <> 'ANULADA'`,
            [empresaId, org(req), `${periodo}-01`]);
        return res.json({
            success: true,
            existentes: rows.map((r) => ({ folio: r.folio, estado: r.estado, monto: Number(r.monto_facturado) || 0, emitida: r.emitida })),
        });
    } catch (e) { return fallo(res, e, 'revisar si ya estaba emitida'); }
};
