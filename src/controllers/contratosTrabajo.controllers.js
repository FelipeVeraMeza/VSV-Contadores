// SOLICITUDES DE CONTRATO DE TRABAJO · 16-12-2026
// La lógica está en src/services/rrhh/solicitudesContrato.js.
import * as S from '../services/rrhh/solicitudesContrato.js';
import { organizacionDelSistema } from '../utils/credencialesFacturacion.js';
import { registrar } from '../utils/bitacora.js';

const org = (req) => req.user?.organizacionId || null;
const responder = (res, e, que) => {
    if (e instanceof S.ErrorContrato) {
        return res.status(e.status).json({ success: false, message: e.message, ...(e.errores ? { errores: e.errores } : {}) });
    }
    if (e?.status && e?.message && e.name === 'ErrorTesoreria') return res.status(e.status).json({ success: false, message: e.message });
    console.error(`❌ Contratos · ${que}:`, e?.message);
    return res.status(500).json({ success: false, message: `No se pudo ${que}.` });
};
const bitacora = (req, accion, descripcion, extra = {}) => registrar(req, { modulo: 'rrhh', accion, entidad: 'solicitud_contrato', descripcion, ...extra });

// ---------------------------------------------------------------------------
// PÚBLICO (sin sesión)
// ---------------------------------------------------------------------------
export const empresaPublica = async (req, res) => {
    try {
        const r = await S.empresaParaFormulario({ organizacionId: await organizacionDelSistema(), rut: req.body?.rut });
        return res.json({ success: true, ...r });
    } catch (e) { return responder(res, e, 'buscar la empresa'); }
};

export const enviarPublico = async (req, res) => {
    try {
        // Trampa para robots: un campo que una persona no ve ni llena.
        if (String(req.body?.sitio || '').trim()) return res.status(201).json({ success: true, cantidad: 0 });
        const r = await S.crearSolicitudes({
            organizacionId: await organizacionDelSistema(), empresa: req.body?.empresa || {},
            trabajadores: req.body?.trabajadores || [], ip: req.ip,
        });
        await registrar({ user: { organizacionId: await organizacionDelSistema(), nombre: 'Formulario público' } }, {
            modulo: 'rrhh', accion: 'solicitud_contrato_recibida', entidad: 'solicitud_contrato', entidadId: r.ids[0],
            descripcion: `${r.razonSocial} pidió ${r.cantidad} contrato(s) de trabajo${r.empresaConocida ? '' : ' (empresa nueva, por dar de alta)'}`,
            detalle: { envioId: r.envioId, cantidad: r.cantidad, claveUnica: r.claveUnica },
        });
        return res.status(201).json({ success: true, cantidad: r.cantidad, total: r.total, razonSocial: r.razonSocial, empresaConocida: r.empresaConocida });
    } catch (e) { return responder(res, e, 'enviar la solicitud'); }
};

// ---------------------------------------------------------------------------
// LA BANDEJA (RRHH)
// ---------------------------------------------------------------------------
export const listar = async (req, res) => {
    try {
        return res.json({ success: true, ...await S.listarSolicitudes({ organizacionId: org(req), filtro: req.query.filtro, q: req.query.q, empresaId: req.query.empresaId }) });
    } catch (e) { return responder(res, e, 'leer las solicitudes'); }
};

export const detalle = async (req, res) => {
    try { return res.json({ success: true, solicitud: await S.detalleSolicitud({ organizacionId: org(req), id: req.params.id }) }); } catch (e) { return responder(res, e, 'abrir la solicitud'); }
};

export const estado = async (req, res) => {
    try {
        const r = await S.cambiarEstado({ organizacionId: org(req), id: req.params.id, estado: req.body?.estado, motivo: req.body?.motivo, usuario: req.user });
        await bitacora(req, 'solicitud_contrato_estado', `Contrato de ${r.trabajador}: ${r.antes} → ${r.estado}`, { entidadId: r.id });
        return res.json({ success: true, ...r });
    } catch (e) { return responder(res, e, 'cambiar el estado'); }
};

export const verClave = async (req, res) => {
    try {
        const r = await S.verClaveUnica({ organizacionId: org(req), id: req.params.id });
        // Mirar una clave queda registrado: quién y cuándo.
        await bitacora(req, 'clave_unica_vista', 'Vio la Clave Única del representante legal', { entidadId: req.params.id, detalle: { empresaId: r.empresaId } });
        return res.json({ success: true, ficha: r.ficha, propuesta: r.propuesta });
    } catch (e) { return responder(res, e, 'mostrar la clave'); }
};

export const resolverClave = async (req, res) => {
    try {
        const r = await S.resolverClaveUnica({ organizacionId: org(req), id: req.params.id, accion: req.body?.accion });
        await bitacora(req, 'clave_unica_resuelta', `Clave Única de la solicitud: ${r.estado}`, { entidadId: req.params.id });
        return res.json({ success: true, ...r });
    } catch (e) { return responder(res, e, 'guardar la decisión'); }
};

export const alta = async (req, res) => {
    try {
        const r = await S.darDeAltaEmpresa({ organizacionId: org(req), id: req.params.id });
        await bitacora(req, 'solicitud_contrato_alta', r.yaExistia ? `Solicitudes de contrato ligadas a ${r.razonSocial}` : `${r.razonSocial} dada de alta en el CRM desde una solicitud de contrato`, { entidad: 'empresa', entidadId: r.empresaId });
        return res.json({ success: true, ...r });
    } catch (e) { return responder(res, e, 'dar de alta la empresa'); }
};

export const trabajador = async (req, res) => {
    try { return res.json({ success: true, ...await S.vincularTrabajador({ organizacionId: org(req), id: req.params.id, trabajadorId: req.body?.trabajadorId }) }); } catch (e) { return responder(res, e, 'ligar el trabajador'); }
};

export const sugerencias = async (req, res) => {
    try { return res.json({ success: true, ...await S.sugerenciasDePago({ organizacionId: org(req), empresaId: req.query.empresaId }) }); } catch (e) { return responder(res, e, 'buscar el pago'); }
};

export const pagar = async (req, res) => {
    try {
        const b = req.body || {};
        const r = await S.registrarPago({ organizacionId: org(req), ids: b.ids, movimientoId: b.movimientoId, medio: b.medio, nota: b.nota, fecha: b.fecha, usuario: req.user });
        await bitacora(req, 'solicitud_contrato_pago', `Pago de ${r.pagadas} contrato(s) de ${r.empresa}: $${r.total.toLocaleString('es-CL')}${r.movimientoId ? ' (abono de la cartola)' : ''}`, { detalle: { ids: b.ids, movimientoId: r.movimientoId } });
        return res.json({ success: true, ...r });
    } catch (e) { return responder(res, e, 'registrar el pago'); }
};

export const deshacerPago = async (req, res) => {
    try {
        const r = await S.deshacerPago({ organizacionId: org(req), id: req.params.id });
        await bitacora(req, 'solicitud_contrato_pago_deshecho', `Pago deshecho (${r.deshechas} contrato(s))`, { entidadId: req.params.id });
        return res.json({ success: true, ...r });
    } catch (e) { return responder(res, e, 'deshacer el pago'); }
};

export const conciliar = async (req, res) => {
    try {
        const r = await S.conciliarAutomatico({ organizacionId: org(req) });
        for (const p of r.pagadas) {
            await bitacora(req, 'solicitud_contrato_pago', `Pago automático de ${p.pagadas} contrato(s) de ${p.empresa}: $${p.total.toLocaleString('es-CL')} (cartola: ${p.glosa})`, { detalle: { movimientoId: p.movimientoId } });
        }
        return res.json({ success: true, ...r });
    } catch (e) { return responder(res, e, 'buscar pagos en la cartola'); }
};

export const previsualizarPlanilla = async (req, res) => {
    try { return res.json({ success: true, ...await S.previsualizarPlanilla({ organizacionId: org(req), texto: req.body?.texto }) }); } catch (e) { return responder(res, e, 'leer la planilla'); }
};

export const importarPlanilla = async (req, res) => {
    try {
        const r = await S.importarPlanilla({ organizacionId: org(req), texto: req.body?.texto, usuario: req.user });
        await bitacora(req, 'solicitud_contrato_importada', `Planilla de contratos importada: ${r.importadas} solicitud(es), ${r.clavesGuardadas} Clave(s) Única(s) a la ficha`);
        return res.json({ success: true, ...r });
    } catch (e) { return responder(res, e, 'importar la planilla'); }
};
