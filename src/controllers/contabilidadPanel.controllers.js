// ============================================================================
// PANEL GENERAL DE CONTABILIDAD («Todas las empresas») · 23-12-2026
// ----------------------------------------------------------------------------
//   GET  /api/contabilidad/panel              una fila por empresa + por mes
//   GET  /api/contabilidad/registro           extracciones y cambios de clave
//   POST /api/contabilidad/extraer-todas      la extracción de todas (solo admin)
//   GET  /api/contabilidad/extraer-todas      cómo va
//   POST /api/contabilidad/extraer-todas/detener
//   POST /api/contabilidad/extraer-todas/agregar   una a la que recién se le puso la clave
//
// La clave se cambia con PUT /api/iva/clave-sii/:empresaId, la misma de siempre.
// ============================================================================
import { empresasVisibles, veSoloAsignadas } from '../utils/scope.js';
import { registrar } from '../utils/bitacora.js';
import { notificar } from '../utils/notificaciones.js';
import { credencialesSiiDeEmpresa } from '../utils/credencialesSii.js';
import { progresoManual, claveProgresoManual } from '../utils/progresoExtraccionManual.js';
import { estadoSincronizacion, comenzarSincronizacion, avanzarSincronizacion, terminarSincronizacion } from '../utils/estadoSincronizacion.js';
import { diaDe } from '../lib/hoyChile.js';
import { MENSAJE_PROPIA, MESES_MAXIMO_TODAS, totalesDelPanel } from '../lib/panelContable.js';
import { rangoDeMeses, periodoDeIndice } from '../services/extraccionSii.js';
import { leerPanel, leerRegistro, leerCorte, empresasConSituacion } from '../services/contabilidadPanel.js';
import { correrLote, nuevoLote, sumarAlLote } from '../services/extraccionTodas.js';
import { cupoSii, extraerEmpresaCompleta, registrarExtraccion } from './extraccionSii.controllers.js';
import { estadoRobot } from '../components/facturacion/scripts/factura_masiva.mjs';
import { paraleloF29 } from './iva.controllers.js';
import { ES_UUID } from '../middleware/uuid.middleware.js';

// La vista de todas las empresas es del administrador, o de quien ya está
// recortado a las suyas (utils/scope.js). El cliente no entra a Contabilidad.
const sinPanel = (req) => req.user?.rol === 'Cliente' || (req.user?.rol !== 'Administrador' && !veSoloAsignadas(req));
const NO_PUEDE = 'El panel de todas las empresas es para administradores. Elige una empresa para ver su contabilidad.';
const fallo = (res, donde, e) => {
    console.error(`❌ [CONTAB] ${donde}:`, e.message);
    return res.status(500).json({ success: false, message: `No se pudo ${donde}.` });
};

export const panel = async (req, res) => {
    if (sinPanel(req)) return res.status(403).json({ success: false, message: NO_PUEDE });
    const desde = diaDe(req.query.desde), hasta = diaDe(req.query.hasta);
    if (!desde || !hasta || desde > hasta) return res.status(400).json({ success: false, message: 'El rango de fechas no es válido.' });
    try {
        const p = await leerPanel({ organizacionId: req.user?.organizacionId, visibles: await empresasVisibles(req), desde, hasta });
        return res.json({ success: true, desde, hasta, ...p, totales: totalesDelPanel(p.empresas) });
    } catch (e) { return fallo(res, 'armar el panel de todas las empresas', e); }
};

export const registro = async (req, res) => {
    if (sinPanel(req)) return res.status(403).json({ success: false, message: NO_PUEDE });
    const { empresaId, ver, buscar } = req.query;
    if (empresaId && !ES_UUID.test(String(empresaId))) return res.status(400).json({ success: false, message: 'Esa empresa no existe.' });
    try {
        return res.json({ success: true, ...(await leerRegistro({
            organizacionId: req.user?.organizacionId, visibles: await empresasVisibles(req), empresaId: empresaId || null,
            ver: ['fallas', 'claves'].includes(ver) ? ver : 'todo', buscar,
            limite: Number.parseInt(req.query.limite, 10) || 50, pagina: Number.parseInt(req.query.pagina, 10) || 0,
        })) });
    } catch (e) { return fallo(res, 'leer el registro de extracciones', e); }
};

// ---------------------------------------------------------------------------
// EXTRAER TODAS
// ---------------------------------------------------------------------------
const lotes = new Map(); // organización → estado del último lote
const colas = new Map(); // organización → las empresas de ese lote, para poder agregarle
const orgDe = (req) => req.user?.organizacionId || 'sin-org';

export const extraerTodas = async (req, res) => {
    let marcado = false;
    try {
        const org = orgDe(req);
        if (lotes.get(org)?.activo) return res.status(409).json({ success: false, message: 'Ya se están extrayendo todas las empresas. Espera a que termine.' });
        if (estadoSincronizacion.activo) {
            return res.status(409).json({ success: false, message: `Ya hay una extracción del SII en curso${estadoSincronizacion.lanzadoPor ? ` (la lanzó ${estadoSincronizacion.lanzadoPor})` : ''}. Espera a que termine.` });
        }
        if (estadoRobot.activo) return res.status(409).json({ success: false, message: 'El facturador masivo está emitiendo en el SII. Espera a que termine.' });

        let rango;
        try { rango = rangoDeMeses(req.body || {}); } catch (e) { return res.status(400).json({ success: false, message: e.message }); }
        if (rango.hasta - rango.desde >= MESES_MAXIMO_TODAS) {
            return res.status(400).json({ success: false, message: `Con todas las empresas el máximo es de ${MESES_MAXIMO_TODAS} meses por vez.` });
        }
        const ids = req.body?.empresaIds;
        if (ids !== undefined && (!Array.isArray(ids) || !ids.length || ids.length > 500 || !ids.every(i => ES_UUID.test(String(i))))) {
            return res.status(400).json({ success: false, message: 'La lista de empresas no es válida.' });
        }
        // Se toma el turno ANTES de esperar a la base: dos clics no abren dos lotes.
        comenzarSincronizacion(req.user?.nombre || null);
        marcado = true;
        const pedidas = await empresasConSituacion({ organizacionId: req.user?.organizacionId, visibles: await empresasVisibles(req), soloIds: ids || null });
        // La propia no se extrae y una clave rechazada no se vuelve a probar, aunque
        // la pantalla las pida: se decide aquí, no en el navegador.
        const empresas = pedidas.filter(e => !['propia', 'clave'].includes(e.situacion));
        if (!empresas.length) {
            terminarSincronizacion(true, 'No había empresas que extraer.');
            return res.status(400).json({ success: false, message: !pedidas.length ? 'No hay empresas que extraer.'
                : pedidas.every(e => e.situacion === 'propia') ? MENSAJE_PROPIA
                    : 'El SII ya rechazó la clave de esas empresas. Coloca la nueva antes de extraer: con varios intentos el SII bloquea la cuenta.' });
        }
        const desde = periodoDeIndice(rango.desde), hasta = periodoDeIndice(rango.hasta);
        const estado = nuevoLote({ empresas, desde, hasta, paralelo: paraleloF29(), lanzadoPor: req.user?.nombre || null });
        // Antes de empezar: con la lista de empresas se puede retomar si el servidor
        // se reinicia, y el «inicio» nunca queda anotado después del «fin».
        await registrar(req, {
            modulo: 'contabilidad', accion: 'extraer_todas',
            descripcion: `Lanzó la extracción del SII de ${empresas.length} empresas (${desde === hasta ? desde : `${desde} a ${hasta}`})`,
            detalle: { desde, hasta, total: empresas.length, paralelo: estado.paralelo, empresas: empresas.map(e => e.empresaId) },
        });
        lotes.set(org, estado);
        colas.set(org, empresas);
        cupoSii.ajustar(estado.paralelo);
        estadoSincronizacion.total = estado.total;
        const usuario = { user: { ...req.user } };
        const claveDe = (e) => claveProgresoManual(req.user?.organizacionId, e.empresaId);

        const huellas = new Map(); // con qué clave se probó cada una
        correrLote(empresas, estado, {
            cupo: cupoSii,
            credencialesDe: async (e) => {
                const c = await credencialesSiiDeEmpresa(e.empresaId, req.user?.organizacionId);
                huellas.set(e.empresaId, c.huella);
                return c;
            },
            ocupada: (e) => { const p = progresoManual.get(claveDe(e)); return Boolean(p && p.etapa !== 'fin'); },
            extraer: (e, credenciales) => extraerEmpresaCompleta({ clave: claveDe(e), empresaId: e.empresaId, credenciales, rango, usuario, avisar: false }),
            alTerminarEmpresa: (e, r) => registrarExtraccion(usuario, { empresaId: e.empresaId, razonSocial: e.razonSocial, resultado: r, lote: true, huella: huellas.get(e.empresaId) }),
            alAvanzar: (s) => avanzarSincronizacion('contabilidad', s.terminadas, `Extrayendo todas las empresas del SII: ${s.terminadas} de ${s.total}`),
        }).then(async () => {
            const texto = `${estado.listas} de ${estado.total} empresas listas`
                + `${estado.conProblema ? `, ${estado.conProblema} con problemas` : ''}${estado.omitidas ? `, ${estado.omitidas} quedaron sin extraer` : ''}`;
            terminarSincronizacion(estado.conProblema === 0, `${texto}.`);
            await registrar(usuario, {
                modulo: 'contabilidad', accion: 'extraer_todas_fin', resultado: estado.conProblema ? 'parcial' : 'ok',
                descripcion: `Terminó la extracción de todas las empresas (${desde === hasta ? desde : `${desde} a ${hasta}`}): ${texto}`,
                detalle: { desde, hasta, total: estado.total, listas: estado.listas, conProblema: estado.conProblema, omitidas: estado.omitidas, compras: estado.compras, ventas: estado.ventas, honorarios: estado.honorarios },
            });
            // UN aviso por el lote, no uno por empresa: con 92 empresas serían 92.
            await notificar({
                para: req.user?.usuarioId, organizacionId: req.user?.organizacionId || null, tipo: 'extraccion_todas', entidad: 'contabilidad_panel',
                titulo: 'Terminó la extracción de todas las empresas',
                descripcion: `${texto}. Entraron ${estado.compras} compras, ${estado.ventas} ventas y ${estado.honorarios} boletas de honorarios nuevas.`,
                prioridad: estado.conProblema ? 'alta' : 'media',
            });
        }).catch((e) => {
            console.error('❌ [CONTAB] Se cortó la extracción de todas las empresas:', e);
            terminarSincronizacion(false, 'La extracción de todas las empresas se cortó por un error.', e.message);
        }).finally(() => { estado.activo = false; estado.terminado = new Date().toISOString(); });

        return res.json({ success: true, iniciado: true, total: empresas.length });
    } catch (e) {
        if (marcado && !lotes.get(orgDe(req))?.activo) terminarSincronizacion(false, 'No se pudo iniciar la extracción.', e.message);
        return fallo(res, 'iniciar la extracción de todas las empresas', e);
    }
};

export const progresoTodas = async (req, res) => {
    if (sinPanel(req)) return res.status(403).json({ success: false, message: NO_PUEDE });
    const e = lotes.get(orgDe(req));
    if (!e) {
        // Sin nada en memoria puede ser que nunca se haya corrido, o que se cortara.
        const corte = req.user?.rol === 'Administrador' ? await leerCorte(req.user?.organizacionId).catch(() => null) : null;
        return res.json({ success: true, lote: null, corte });
    }
    const filas = e.filas.map((f) => {
        if (f.etapa !== 'extrayendo') return f;
        const p = progresoManual.get(claveProgresoManual(req.user?.organizacionId, f.empresaId));
        return { ...f, porcentaje: p?.porcentaje || 0, detalle: p?.detalle || f.detalle };
    });
    return res.json({ success: true, lote: { ...e, filas } });
};

/**
 * Se colocó la clave de una empresa mientras corre el lote: se suma al final, con
 * los mismos meses. Así no hay que esperar horas a que termine para probarla.
 */
export const agregarATodas = async (req, res) => {
    const id = String(req.body?.empresaId || '');
    if (!ES_UUID.test(id)) return res.status(400).json({ success: false, message: 'Esa empresa no existe.' });
    const org = orgDe(req);
    if (!lotes.get(org)?.activo) return res.status(409).json({ success: false, message: 'No hay una extracción en curso.' });
    try {
        const [e] = await empresasConSituacion({ organizacionId: req.user?.organizacionId, visibles: await empresasVisibles(req), soloIds: [id] });
        if (!e) return res.status(404).json({ success: false, message: 'Esa empresa no existe.' });
        if (e.situacion === 'propia') return res.status(400).json({ success: false, message: MENSAJE_PROPIA });
        if (['clave', 'sin_clave', 'datos'].includes(e.situacion)) return res.status(400).json({ success: false, message: 'A esa empresa todavía le falta una clave nueva o el RUT.' });
        // El lote pudo terminar mientras se leía la base: se vuelve a mirar aquí.
        if (!sumarAlLote(lotes.get(org), colas.get(org), e)) return res.status(409).json({ success: false, message: 'La extracción ya está terminando o esa empresa ya va en la cola.' });
        estadoSincronizacion.total = lotes.get(org).total;
        return res.json({ success: true, message: `${e.razonSocial} se agregó a la extracción en curso.` });
    } catch (err) { return fallo(res, 'agregar la empresa a la extracción', err); }
};

export const detenerTodas = async (req, res) => {
    const e = lotes.get(orgDe(req));
    if (!e?.activo) return res.status(409).json({ success: false, message: 'No hay una extracción en curso.' });
    e.detener = true;
    await registrar(req, { modulo: 'contabilidad', accion: 'extraer_todas_detener', descripcion: `Detuvo la extracción de todas las empresas en la ${e.terminadas} de ${e.total}` });
    return res.json({ success: true, message: 'Se detiene cuando terminen las empresas que van.' });
};
