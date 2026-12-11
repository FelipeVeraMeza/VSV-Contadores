// ============================================================================
// OPERACIÓN RENTA COMO SERVICIO · lo que hace el equipo · 04-12-2026
// ----------------------------------------------------------------------------
// Contratar, cancelar, mandar el link de pago, revisar si pagó, la factura,
// los recordatorios y el alta de las externas. La lógica vive en
// services/renta/servicio.js; acá se revisa quién pide qué y se anota.
// ============================================================================
import { pool } from '../database/db.js';
import { decrypt } from '../utils/crypto.js';
import { formatRut, validateRut } from '../lib/rut.js';
import { empresaPermitida, empresasVisibles } from '../utils/scope.js';
import { registrar } from '../utils/bitacora.js';
import { anioTributarioActual } from '../lib/rentaFormulario.js';
import { MAX_LINKS_BLOQUE, MAX_RECORDATORIOS, TIPO_RECORDATORIO, correoLinkPago, correoRecordatorio } from '../lib/rentaServicio.js';
import * as renta from '../services/renta/servicio.js';

const leerAnio = (v) => {
    const n = Number(v);
    return Number.isInteger(n) && n >= 2020 && n <= 2100 ? n : anioTributarioActual();
};
const org = (req) => req.user?.organizacionId || null;
const CORREO = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const fallo = (res, error, mensaje) => {
    if (error instanceof renta.ErrorRenta) return res.status(error.status).json({ success: false, message: error.message });
    if (error?.name === 'ErrorPago' || error?.constructor?.name === 'ErrorPago') {
        return res.status(error.status || 400).json({ success: false, message: error.message });
    }
    if (error?.name === 'ErrorFlow' || error?.constructor?.name === 'ErrorFlow') {
        return res.status(502).json({ success: false, message: `Flow no respondió: ${error.message}` });
    }
    // 42P01 / 42703: falta la migración del servicio (2026-12-04_renta_servicio.sql).
    if (['42P01', '42703', '23514'].includes(error?.code)) {
        console.error('❌ [RENTA] Falta la migración del servicio:', error.message);
        return res.status(503).json({ success: false, message: 'El servicio de renta todavía no está habilitado (falta la migración).' });
    }
    console.error('❌ [RENTA]', error?.message);
    return res.status(500).json({ success: false, message: mensaje });
};

/** La empresa de la ruta, si este usuario puede verla. */
const empresaDe = async (req, res) => {
    const e = await empresaPermitida(req, req.params.empresaId);
    if (!e) { res.status(404).json({ success: false, message: 'Esa empresa no existe.' }); return null; }
    return e;
};

const accion = (fn, { bitacora = null, mensaje = 'No se pudo completar.' } = {}) => async (req, res) => {
    try {
        const e = await empresaDe(req, res);
        if (!e) return undefined;
        const anio = leerAnio(req.body?.anio);
        const r = await fn({ req, empresaId: e.id, anio });
        if (bitacora) {
            await registrar(req, {
                modulo: 'renta', accion: bitacora, entidad: 'empresa', entidadId: e.id,
                descripcion: typeof r?.descripcion === 'string' ? r.descripcion : `Renta ${anio - 1}: ${bitacora}`,
            });
        }
        const { descripcion: _, ...resto } = r || {};
        return res.json({ success: true, ...resto });
    } catch (error) {
        return fallo(res, error, mensaje);
    }
};

// ---------------------------------------------------------------------------
// EL SERVICIO DE UNA EMPRESA
// ---------------------------------------------------------------------------
export const agregarRenta = accion(async ({ req, empresaId, anio }) => {
    const r = await renta.agregar({ organizacionId: org(req), empresaId, anio, usuario: req.user });
    return { yaEstaba: r.yaEstaba };
}, { bitacora: 'agregar', mensaje: 'No se pudo agregar a la renta.' });

export const contratarRenta = accion(async ({ req, empresaId, anio }) => {
    const r = await renta.marcarContratada({ organizacionId: org(req), empresaId, anio, via: 'manual', nota: req.body?.nota, usuario: req.user });
    return { aviso: r.aviso || null, sinCambios: Boolean(r.sinCambios), descripcion: `Marcó contratada la renta ${anio - 1}` };
}, { bitacora: 'contratar', mensaje: 'No se pudo marcar contratada.' });

export const cancelarRenta = accion(async ({ req, empresaId, anio }) => {
    const r = await renta.cancelar({ organizacionId: org(req), empresaId, anio, motivo: req.body?.motivo, usuario: req.user });
    return { aviso: r.aviso || null, descripcion: `Canceló la renta ${anio - 1}` };
}, { bitacora: 'cancelar', mensaje: 'No se pudo cancelar.' });

export const linkPagoRenta = accion(async ({ req, empresaId, anio }) => {
    const r = await renta.linkDePago({
        organizacionId: org(req), empresaId, anio, precioNeto: req.body?.precioNeto, correo: req.body?.correo, usuario: req.user,
    });
    return { ...r, descripcion: `Link de pago de la renta ${anio - 1} por $${r.neto.toLocaleString('es-CL')} neto (${r.correo})` };
}, { bitacora: 'link_pago', mensaje: 'No se pudo crear el link de pago.' });

// «Registrar pago» (10-12-2026): lo registra el equipo, diciendo con qué pagó
// (el abono de la cartola u otro medio) y con qué factura (la que sale sola o
// una que ya existía). Pagó primero: le llega solo «recibimos tu pago» + el formulario.
export const pagoRenta = accion(async ({ req, empresaId, anio }) => {
    const b = req.body || {};
    const r = await renta.registrarPago({
        organizacionId: org(req), empresaId, anio, precioNeto: b.precioNeto, fecha: b.fecha, medio: b.medio || 'transferencia',
        movimientoId: b.movimientoId || null, folio: b.folio, nota: b.nota, bienvenida: b.bienvenida !== false, usuario: req.user,
    });
    return {
        aviso: r.aviso || null, bienvenidaEnviada: r.bienvenidaEnviada, bienvenidaCorreos: r.bienvenidaCorreos,
        bienvenidaError: r.bienvenidaError, facturaPagada: r.facturaPagada,
        descripcion: `Registró el pago de la renta ${anio - 1}: $${r.neto.toLocaleString('es-CL')} neto (${b.movimientoId ? 'abono de la cartola' : b.medio || 'transferencia'}${b.folio ? `, factura N° ${b.folio}` : ''})`,
    };
}, { bitacora: 'registrar_pago', mensaje: 'No se pudo registrar el pago.' });

/** Los abonos de la cartola que pueden ser el pago de esta renta. */
export const abonosRenta = async (req, res) => {
    try {
        const e = await empresaDe(req, res);
        if (!e) return undefined;
        return res.json({ success: true, ...(await renta.abonosParaRenta({ organizacionId: org(req), empresaId: e.id, anio: leerAnio(req.query.anio) })) });
    } catch (error) {
        return fallo(res, error, 'No se pudieron leer los abonos.');
    }
};

/** «Ver correos»: lo que le llegó al cliente de la renta, tal cual salió (11-12-2026). */
export const correosRenta = async (req, res) => {
    try {
        const e = await empresaDe(req, res);
        if (!e) return undefined;
        return res.json({ success: true, ...(await renta.correosDeRenta({ organizacionId: org(req), empresaId: e.id, anio: leerAnio(req.query.anio) })) });
    } catch (error) {
        return fallo(res, error, 'No se pudieron leer los correos.');
    }
};

// En qué etapa va la declaración; si se pide, el cliente recibe un correo.
export const etapaRentaCliente = accion(async ({ req, empresaId, anio }) => {
    const r = await renta.cambiarEtapa({
        organizacionId: org(req), empresaId, anio, etapa: req.body?.etapa, mensaje: req.body?.mensaje,
        avisar: req.body?.avisar !== false, usuario: req.user,
    });
    return { ...r, descripcion: `Renta ${anio - 1}: etapa «${req.body?.etapa}»${r.avisado ? ' (avisó al cliente)' : ''}` };
}, { bitacora: 'etapa', mensaje: 'No se pudo cambiar la etapa.' });

// El correo con el formulario y la reunión, a mano (o de nuevo).
export const bienvenidaRenta = accion(async ({ req, empresaId, anio }) => {
    const r = await renta.mandarBienvenida({ organizacionId: org(req), empresaId, anio, usuario: req.user, reenviar: true });
    return { ...r, descripcion: `Mandó el correo de bienvenida de la renta ${anio - 1} (${r.correos.join(', ')})` };
}, { bitacora: 'bienvenida', mensaje: 'No se pudo mandar el correo.' });

export const revisarPagoRenta = accion(async ({ req, empresaId, anio }) =>
    renta.revisarPago({ organizacionId: org(req), empresaId, anio }), { mensaje: 'No se pudo revisar el pago.' });

export const reintentarFacturaRenta = accion(async ({ req, empresaId, anio }) =>
    renta.reintentarFactura({ organizacionId: org(req), empresaId, anio }), { bitacora: 'reintentar_factura', mensaje: 'No se pudo reintentar.' });

export const anotarFolioRenta = accion(async ({ req, empresaId, anio }) => {
    const r = await renta.anotarFolio({ organizacionId: org(req), empresaId, anio, folio: req.body?.folio, usuario: req.user });
    return { ...r, descripcion: `Anotó la factura N° ${String(req.body?.folio).trim()} de la renta ${anio - 1}` };
}, { bitacora: 'anotar_folio', mensaje: 'No se pudo anotar el folio.' });

/** Empresas del CRM para agregar a la renta: por nombre o por RUT. */
export const candidatasRenta = async (req, res) => {
    try {
        const q = String(req.query.q || '').trim().slice(0, 80);
        if (q.length < 2) return res.json({ success: true, empresas: [] });
        const anio = leerAnio(req.query.anio);
        const porRut = validateRut(q) ? renta.hashRut(q) : null;
        const { rows } = await pool.query(
            `SELECT e.id, e.razon_social, e.rut_encrypted, e.activo, e.en_cartera,
                    rc.estado AS contrato_estado
               FROM empresa e
               LEFT JOIN renta_contrato rc ON rc.empresa_id = e.id AND rc.anio_tributario = $4
              WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid
                AND ($2::uuid[] IS NULL OR e.id = ANY($2::uuid[]))
                AND e.es_principal IS NOT TRUE AND e.es_prueba IS NOT TRUE
                AND (e.razon_social ILIKE '%' || $3 || '%' OR e.rut_hash = $5)
              ORDER BY e.activo DESC NULLS LAST, e.razon_social LIMIT 15`,
            [org(req), await empresasVisibles(req), q.replace(/[%_\\]/g, (m) => `\\${m}`), anio, porRut]);
        return res.json({
            success: true,
            empresas: rows.map(({ rut_encrypted, ...e }) => {
                const r = rut_encrypted ? decrypt(rut_encrypted) : null;
                return { ...e, rut: r ? formatRut(r) : null };
            }),
        });
    } catch (error) {
        return fallo(res, error, 'No se pudo buscar.');
    }
};

// ---------------------------------------------------------------------------
// RECORDATORIOS
// ---------------------------------------------------------------------------
const leerTipo = (v) => (TIPO_RECORDATORIO[v] ? v : null);

export const vistaRecordatorio = async (req, res) => {
    try {
        const tipo = leerTipo(req.query.tipo);
        if (!tipo) return res.status(400).json({ success: false, message: 'Tipo de recordatorio desconocido.' });
        const anio = leerAnio(req.query.anio);
        const { incluidos, excluidos } = await renta.destinatariosRecordatorio({
            organizacionId: org(req), anio, visibles: await empresasVisibles(req), tipo,
        });
        const ejemplo = incluidos[0]
            ? correoRecordatorio({ tipo, anio, razonSocial: incluidos[0].razonSocial, enlace: incluidos[0].enlace, neto: incluidos[0].neto, clave: incluidos[0].clave })
            : null;
        const pruebaHecha = await renta.hizoPrueba({ usuarioId: req.user?.usuarioId || null, tipo, anio });
        return res.json({
            success: true, tipo, anio, maximo: MAX_RECORDATORIOS, pruebaHecha,
            incluidos: incluidos.map(({ enlace, clave, ...i }) => i), excluidos, ejemplo,
        });
    } catch (error) {
        return fallo(res, error, 'No se pudo armar la lista.');
    }
};

export const enviarRecordatorio = async (req, res) => {
    try {
        const { lanzarAvisos } = await import('../utils/avisosDeclaracion.js');
        const tipo = leerTipo(req.body?.tipo);
        if (!tipo) return res.status(400).json({ success: false, message: 'Tipo de recordatorio desconocido.' });
        const anio = leerAnio(req.body?.anio);
        const prueba = req.body?.prueba === true;
        const correoPrueba = String(req.body?.correoPrueba || '').trim();
        if (prueba && !CORREO.test(correoPrueba)) return res.status(400).json({ success: false, message: 'Para la prueba, indica a qué correo mandarla.' });

        const { incluidos } = await renta.destinatariosRecordatorio({
            organizacionId: org(req), anio, visibles: await empresasVisibles(req), tipo,
        });
        // Se recalcula acá: quien envió o pagó mientras tanto sale solo.
        const elegidos = Array.isArray(req.body?.empresaIds) ? new Set(req.body.empresaIds.map(String)) : null;
        let items = incluidos.filter((i) => !elegidos || elegidos.has(i.id));
        if (!items.length) return res.status(400).json({ success: false, message: 'No queda nadie a quien recordarle.' });
        if (prueba) {
            items = items.slice(0, 1);
        } else {
            if (!await renta.hizoPrueba({ usuarioId: req.user?.usuarioId || null, tipo, anio })) {
                return res.status(409).json({ success: false, message: 'Primero manda la prueba a tu correo y revísala.' });
            }
            if (items.length > MAX_RECORDATORIOS) {
                return res.status(400).json({ success: false, message: `Son ${items.length}: manda como máximo ${MAX_RECORDATORIOS} por vez para no gastar el cupo diario de correos.` });
            }
        }
        // Recién ahora (envío real, ya validado) nace la clave de quien no tenía:
        // va en este mismo correo. La vista previa y la prueba no crean claves.
        if (tipo === 'formulario' && !prueba) {
            for (const it of items) {
                if (it.clave) continue;
                it.clave = await renta.claveAccesoDe(pool, { empresaId: it.empresaId, anio });
                if (it.clave) it.enlace = `${it.enlace}&clave=${it.clave}`;
            }
        }
        const correos = items.map((it) => ({
            id: it.id, empresaId: it.empresaId, razonSocial: it.razonSocial, correos: it.correos,
            ...correoRecordatorio({ tipo, anio, razonSocial: it.razonSocial, enlace: it.enlace, neto: it.neto, clave: it.clave }),
        }));
        const estado = await lanzarAvisos({
            req, modulo: 'renta', items: correos, prueba, correoPrueba,
            alEnviar: async (it, usuario) => {
                await renta.anotarEvento(pool, {
                    organizacionId: usuario.organizacionId, empresaId: it.empresaId, anio, tipo: 'recordatorio', usuario,
                    texto: `Recordatorio por correo: ${TIPO_RECORDATORIO[tipo].label.toLowerCase()} (${it.correos.join(', ')})`,
                }).catch((e) => console.warn('⚠️ [RENTA] No se anotó el recordatorio:', e.message));
            },
        });
        await registrar(req, {
            modulo: 'renta', accion: prueba ? 'recordatorio_prueba' : 'recordatorio',
            descripcion: `${prueba ? `Prueba de recordatorio a ${correoPrueba}` : `Recordatorio a ${items.length} cliente(s)`}: ${TIPO_RECORDATORIO[tipo].label} (renta ${anio - 1})`,
            detalle: { tipo, anio: String(anio), total: items.length },
        });
        return res.json({ success: true, iniciado: true, total: items.length, progreso: estado });
    } catch (error) {
        if (error.status && !(error instanceof renta.ErrorRenta)) return res.status(error.status).json({ success: false, message: error.message });
        return fallo(res, error, 'No se pudieron enviar los recordatorios.');
    }
};

export const progresoRecordatorio = async (req, res) => {
    const { progresoAvisos } = await import('../utils/avisosDeclaracion.js');
    return res.json({ success: true, progreso: progresoAvisos('renta', org(req)) });
};

// ---------------------------------------------------------------------------
// LINKS DE PAGO EN BLOQUE · 10-12-2026: los seleccionados en el panel
// ---------------------------------------------------------------------------
const idsDe = (v) => (Array.isArray(v) ? v.map(String).filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 500) : []);

/** Vista previa: a quién le llega (con su precio), a quién no y el correo del primero. */
export const vistaLinksBloque = async (req, res) => {
    try {
        const anio = leerAnio(req.body?.anio);
        const { incluidos, excluidos } = await renta.destinatariosLinks({
            organizacionId: org(req), anio, visibles: await empresasVisibles(req), empresaIds: idsDe(req.body?.empresaIds),
        });
        const p = incluidos[0];
        const ejemplo = p ? correoLinkPago({
            anio, razonSocial: p.razonSocial, enlace: 'https://www.flow.cl/', neto: p.neto, base: p.base, deLista: p.deLista,
        }) : null;
        return res.json({ success: true, anio, maximo: MAX_LINKS_BLOQUE, incluidos, excluidos, ejemplo, progreso: renta.progresoLinks(org(req)) });
    } catch (error) {
        return fallo(res, error, 'No se pudo armar la lista.');
    }
};

export const enviarLinksBloque = async (req, res) => {
    try {
        const anio = leerAnio(req.body?.anio);
        const progreso = await renta.lanzarLinks({
            organizacionId: org(req), anio, visibles: await empresasVisibles(req), empresaIds: idsDe(req.body?.empresaIds), usuario: req.user,
        });
        await registrar(req, {
            modulo: 'renta', accion: 'links_bloque',
            descripcion: `Mandó el link de pago de la renta ${anio - 1} a ${progreso.total} cliente(s) en bloque`,
            detalle: { anio: String(anio), total: progreso.total },
        });
        return res.json({ success: true, iniciado: true, progreso });
    } catch (error) {
        return fallo(res, error, 'No se pudieron mandar los links.');
    }
};

export const progresoLinksBloque = async (req, res) => res.json({ success: true, progreso: renta.progresoLinks(org(req)) });

// ---------------------------------------------------------------------------
// EXTERNAS
// ---------------------------------------------------------------------------
/** Solo quien ve toda la cartera: una externa todavía no es de nadie. */
const externaPermitida = async (req, res) => {
    if (await empresasVisibles(req) !== null) { res.status(404).json({ success: false, message: 'Ese formulario no existe.' }); return false; }
    return true;
};

export const detalleExterna = async (req, res) => {
    try {
        if (!await externaPermitida(req, res)) return undefined;
        const { rows: [f] } = await pool.query(
            `SELECT f.id, f.anio_tributario, f.rut_hash, f.rut_encrypted, f.razon_social, f.alta_estado, f.alta_at, f.alta_por
               FROM renta_formulario f WHERE f.id = $1 AND f.organizacion_id IS NOT DISTINCT FROM $2::uuid AND f.alta_estado IS NOT NULL`,
            [req.params.id, org(req)]);
        if (!f) return res.status(404).json({ success: false, message: 'Ese formulario no existe.' });
        const { rows: formularios } = await pool.query(
            `SELECT id, version, datos, revisado_at, revisado_por, created_at FROM renta_formulario
              WHERE rut_hash = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid AND anio_tributario = $3 AND empresa_id IS NULL
              ORDER BY version DESC`, [f.rut_hash, org(req), f.anio_tributario]);
        const r = decrypt(f.rut_encrypted);
        const { rut_encrypted, rut_hash, ...resto } = f;
        return res.json({ success: true, externa: { ...resto, rut: r ? formatRut(r) : null }, formularios });
    } catch (error) {
        return fallo(res, error, 'No se pudo leer el formulario.');
    }
};

export const altaExterna = async (req, res) => {
    try {
        if (!await externaPermitida(req, res)) return undefined;
        const r = await renta.darDeAltaExterna({ organizacionId: org(req), formularioId: req.params.id, usuario: req.user });
        await registrar(req, {
            modulo: 'renta', accion: 'alta_externa', entidad: 'empresa', entidadId: r.empresaId,
            descripcion: r.yaExistia ? 'Externa de la renta ligada a una ficha que ya existía' : 'Dio de alta una externa de la renta en el CRM (sin plan mensual, sin F29)',
        });
        return res.json({ success: true, ...r });
    } catch (error) {
        return fallo(res, error, 'No se pudo dar de alta.');
    }
};

export const descartarExternaRenta = async (req, res) => {
    try {
        if (!await externaPermitida(req, res)) return undefined;
        const r = await renta.descartarExterna({ organizacionId: org(req), formularioId: req.params.id, motivo: req.body?.motivo, usuario: req.user });
        await registrar(req, { modulo: 'renta', accion: 'descartar_externa', descripcion: `Descartó una externa de la renta: ${String(req.body?.motivo || '').slice(0, 200)}` });
        return res.json({ success: true, ...r });
    } catch (error) {
        return fallo(res, error, 'No se pudo descartar.');
    }
};

/** Para el Excel de externas: el último envío de cada una. Sin claves. */
export const respuestasExternas = async (req, res) => {
    try {
        if (!await externaPermitida(req, res)) return undefined;
        const anio = leerAnio(req.query.anio);
        const respuestas = await renta.externasDelAnio({ organizacionId: org(req), anio });
        await registrar(req, { modulo: 'renta', accion: 'descargar_externas', descripcion: `Descargó las respuestas de externas de la renta ${anio - 1} (${respuestas.length})` });
        return res.json({ success: true, anio, respuestas });
    } catch (error) {
        return fallo(res, error, 'No se pudieron leer las respuestas.');
    }
};
