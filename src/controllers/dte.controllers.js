import * as siiBase from '../lib/siiBase.js';
import * as utils from '../lib/utils.js';
import { crear_cliente } from '../controllers/clientes.controllers.js';

// ==========================================
// 🤖 IMPORTACIÓN DE ROBOTS PUPPETEER
// ==========================================
// Robots para Factura Electrónica (DTE 33)
import { emitirFacturaPuppeteer, estadoFacturaManual, cancelacionManual } from '../components/facturacion/scripts/factura_manual.mjs';
import { emitirLotePuppeteer, estadoRobot, detenerRobot } from '../components/facturacion/scripts/factura_masiva.mjs';
import { reenviarCorreoIndividual, reenviarCorreosMasivo } from '../components/facturacion/scripts/revisar para envios/mensajes_facturador_masivo.mjs';
import { obtenerDestinatariosRecordatorio, enviarRecordatoriosPago, estadoRecordatorio, fechaSuspensionDe } from '../components/facturacion/scripts/revisar para envios/recordatorio_pago.mjs';
import { credencialesParaFacturar, describirCredenciales, puedeUsarCuentaDelSistema } from '../utils/credencialesFacturacion.js';
import { registrar } from '../utils/bitacora.js';
import { ultimoProceso } from '../utils/procesoEnCurso.js';
import { claveDeCuenta, cuentaOcupada, tomarCuenta, soltarCuenta, motivoOcupada } from '../utils/candadoSii.js';
import { pool } from '../database/db.js';
import { diaDe, hoyChile } from '../lib/hoyChile.js';
import { empresaPermitida } from '../utils/scope.js';
import { ES_UUID } from '../middleware/uuid.middleware.js';

// Robots para Factura Exenta (DTE 34)
import { emitirExentaPuppeteer } from '../components/facturacion/scripts/exenta_manual.mjs';
import { emitirLoteExentaPuppeteer, estadoRobotExenta, detenerRobotExenta } from '../components/facturacion/scripts/exenta_masiva.mjs';

// Robot para Notas (DTE 61 y 56)
import { emitirNotaCDPuppeteer } from '../components/facturacion/scripts/nota_credito_debito.mjs';
import { sincronizarAnulaciones } from './cobros.controllers.js';
import { validarPlanAntesDeEmitir, aplicarPlanDeFactura, empresaPorRut, ErrorPlan } from '../services/planDeFactura.js';
import { generateHash } from '../utils/crypto.js';
import * as pf from '../services/flow/pagosFlow.js';
import { ErrorTesoreria } from '../services/bancos/comun.js';
import { montosDeCobro, saldoDeCobro } from '../lib/montosCobro.js';
import { tomarAbono, soltarAbono } from '../utils/abonosEnEmision.js';

// ==========================================
// 🚀 CONTROLADORES DTE 33 (FACTURA ELECTRÓNICA)
// ==========================================
// Credenciales del SII con las que se va a emitir: las del usuario que apretó el
// botón si las tiene cargadas en su perfil, y si no las del sistema. Queda
// escrito en el log con cuál salió, que hasta ahora era imposible de saber.
// LO QUE VE EL NAVEGADOR CUANDO ALGO FALLA · 03-10-2026
// Los errores del robot («el SII rechazó el RUT», «no se encontró el folio») le
// sirven a quien factura y se dejan pasar. Los de Postgres (traen nombres de
// tablas y restricciones) y los que llevan rutas del servidor no: van al
// registro y al navegador sale un texto genérico.
const mensajeSeguro = (error) => {
    const m = String(error?.message || '');
    const deLaBase = typeof error?.code === 'string' && /^[0-9A-Z]{5}$/.test(error.code);
    const conRutas = /[A-Za-z]:\\|\/(home|app|usr|src|node_modules)\//.test(m);
    return (!m || deLaBase || conRutas) ? 'Error interno. Revisa el registro del servidor.' : m;
};

const credencialesDe = async (req) => {
    const resuelto = await credencialesParaFacturar(req.user?.usuarioId, req.user?.nombre, req.user?.organizacionId || null,
        { soloPropias: req.user?.rol === 'Cliente' });
    console.log(describirCredenciales(resuelto, req.user?.nombre));
    return resuelto.credenciales;
};

// ============================================================================
// 🔒 UN NAVEGADOR POR CUENTA DEL SII
// ----------------------------------------------------------------------------
// El portal del SII no admite dos sesiones abiertas con la MISMA cuenta. Con
// cuentas distintas no hay conflicto, así que el candado va por cuenta: si
// Victor factura con su RUT, Mati puede facturar con el suyo al mismo tiempo.
//
// El detalle está en utils/candadoSii.js.
// ============================================================================
// Candado del envío de correos: es por la cuenta de GMAIL, no por el SII, así
// que NO impide emitir. Antes sí lo hacía, y mandar los 92 recordatorios dejaba
// la facturación parada media hora sin necesidad.
let correoEnCurso = false;
// Para los recordatorios programados (utils/recordatoriosProgramados.js): no
// arrancan si ya hay un envío de correos en curso.
export const correoOcupado = () => correoEnCurso || estadoRecordatorio.activo || estadoRobot.activo;

// Progreso del reenvío masivo, consultable desde la pantalla.
//
// El reenvío abre el SII, busca cada folio y descarga su PDF: tarda minutos.
// Antes la pantalla refrescaba a ciegas a los 30 y 90 segundos y nunca avisaba
// cómo salió: si el proceso demoraba más, el usuario se quedaba mirando una
// tabla sin cambios sin saber si funcionó.
export const estadoReenvio = {
    activo: false, total: 0, actual: 0, enviados: 0, fallidos: 0,
    iniciado: null, terminado: null,
};

// ============================================================================
// DE QUÉ ORGANIZACIÓN ES CADA ROBOT · 03-10-2026
// ----------------------------------------------------------------------------
// El avance de los robots vive en memoria y es UNO para todo el servidor. Las
// rutas lo devolvían entero a cualquiera con el módulo de facturación: otra
// organización veía los RUT y razones sociales del lote ajeno, y su botón
// «Detener» le cortaba el lote a la otra a mitad de camino. Y como el candado
// del SII es por cuenta, dos organizaciones (cuentas distintas) podían lanzar
// un lote a la vez y los dos escribían el mismo `estadoRobot`.
//
// Se anota quién lanzó cada robot: solo esa organización ve su avance y puede
// detenerlo, y un lote no arranca mientras otro corre.
// ============================================================================
const orgDe = (req) => req.user?.organizacionId || null;
const duenoRobot = { lote33: undefined, lote34: undefined, manual33: undefined };
const loteCorriendo = { lote33: false, lote34: false };
const robotEsMio = (robot, req) => duenoRobot[robot] === undefined || duenoRobot[robot] === orgDe(req);

// Lo que ve quien no lanzó el robot: el mismo formato, en reposo. `ocupado`
// avisa que el robot está tomado sin decir por quién ni con qué.
const enReposo = (estado) => ({
    ...Object.fromEntries(Object.entries(estado).map(([k, v]) => [k,
        Array.isArray(v) ? [] : typeof v === 'number' ? 0 : typeof v === 'boolean' ? false
            : typeof v === 'string' ? '' : null])),
    ocupado: estado.activo === true,
});

// El otro camino que lanza el MISMO robot de lotes: «Facturar» en Cobro del Mes
// (cobros.controllers.js). Reserva el robot a nombre de la organización, o
// devuelve false si ya hay un lote corriendo.
export const reservarLote33 = (req) => {
    if (loteCorriendo.lote33 || estadoRobot.activo) return false;
    loteCorriendo.lote33 = true;
    duenoRobot.lote33 = orgDe(req);
    return true;
};
export const liberarLote33 = () => { loteCorriendo.lote33 = false; };

export const progresoLoteController = (req, res) =>
    res.json(robotEsMio('lote33', req) ? estadoRobot : enReposo(estadoRobot));
export const progresoLoteExentaController = (req, res) =>
    res.json(robotEsMio('lote34', req) ? estadoRobotExenta : enReposo(estadoRobotExenta));
export const progresoManualController = (req, res) =>
    res.json(robotEsMio('manual33', req) ? estadoFacturaManual : enReposo(estadoFacturaManual));

export const detenerLoteController = (req, res) => {
    if (!robotEsMio('lote33', req)) return res.status(409).json({ ok: false, message: 'No hay un lote de tu organización en curso.' });
    detenerRobot();
    return res.json({ ok: true, message: 'Orden de detención enviada (DTE 33).' });
};
// CANCELAR LA FACTURA INDIVIDUAL · 11-12-2026 (ver cancelacionManual en
// factura_manual.mjs). Solo antes de «Firmar y enviar»: desde ahí la factura
// puede existir en el SII y el robot tiene que terminar de guardarla.
let manualEnCurso = false;
export const cancelarManualController = (req, res) => {
    if (!manualEnCurso || !robotEsMio('manual33', req)) {
        return res.status(409).json({ ok: false, message: 'No hay una factura de tu organización emitiéndose.' });
    }
    if (estadoFacturaManual.enviado) {
        return res.status(409).json({ ok: false, message: 'Ya no se puede cancelar: el robot envió la factura al SII y está terminando de guardarla.' });
    }
    cancelacionManual.pedida = true;
    estadoFacturaManual.cancelando = true;
    return res.json({ ok: true, message: 'Cancelando: el robot se detiene antes de firmar.' });
};

export const detenerLoteExentaController = (req, res) => {
    if (!robotEsMio('lote34', req)) return res.status(409).json({ ok: false, message: 'No hay un lote de tu organización en curso.' });
    detenerRobotExenta();
    return res.json({ ok: true, message: 'Orden de detención enviada (DTE 34).' });
};

// ============================================================================
// LA EMPRESA A LA QUE SE FACTURA ES DE TU ORGANIZACIÓN · 03-10-2026
// ----------------------------------------------------------------------------
// Los robots guardan el documento y crean el cobro con el `empresa_id` que
// manda la pantalla, tal cual. Con el id de una empresa de otra organización
// la factura quedaba en el historial de ESA empresa y el cobro en su cartera.
// «EXTERNO» y «SIN_ID» son válidos: el robot busca o crea la empresa por RUT
// dentro de la organización de quien factura.
// ============================================================================
const SIN_EMPRESA = ['EXTERNO', 'SIN_ID'];

// MODO PRUEBA (23-10-2026): candado duro. Lo que deja una solicitud PRUEBA-…
// de la oficina virtual está marcado es_prueba y nunca se factura en el SII.
const esEmpresaDePrueba = async (empresaId) => {
    if (!ES_UUID.test(String(empresaId || ''))) return false;
    const { rows: [e] } = await pool.query('SELECT es_prueba FROM empresa WHERE id = $1', [empresaId]);
    return e?.es_prueba === true;
};
const empresaAjena = async (req, empresaId) => {
    if (empresaId === undefined || empresaId === null || empresaId === '' || SIN_EMPRESA.includes(empresaId)) return false;
    return !await empresaPermitida(req, empresaId);
};
// Para un lote: una sola consulta con todas las empresas distintas.
const empresasAjenasDelLote = async (req, facturas) => {
    const ids = [...new Set(facturas.map(f => f?.empresa_id)
        .filter(id => id !== undefined && id !== null && id !== '' && !SIN_EMPRESA.includes(id)))];
    if (!ids.length) return [];
    const malas = ids.filter(id => !ES_UUID.test(String(id)));
    const buenas = ids.filter(id => ES_UUID.test(String(id)));
    const { rows } = await pool.query(
        `SELECT id::text FROM empresa WHERE id = ANY($1::uuid[]) AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
        [buenas, orgDe(req)]);
    const propias = new Set(rows.map(r => r.id));
    return [...malas, ...buenas.filter(id => !propias.has(id))];
};

// El reenvío de correos y la descarga de PDF entran al SII con la cuenta del
// SISTEMA y buscan el folio en SUS emitidos. Desde otra organización eso era
// bajar —o hacer que se le mandara a cualquier correo— una factura ajena.
export const soloLaDuenaDeLaCuenta = async (req, res) => {
    if (await puedeUsarCuentaDelSistema(orgDe(req))) return true;
    res.status(403).json({ ok: false, error: 'Tu organización no puede usar la cuenta del SII del sistema para esto.' });
    return false;
};

/**
 * Resuelve las credenciales del que factura y toma el candado de ESA cuenta.
 * Devuelve null (y ya respondió 409) si la cuenta está ocupada.
 */
const tomarSiiPara = async (req, res, etiqueta) => {
    const credenciales = await credencialesDe(req);
    if (!credenciales) {
        res.status(400).json({ ok: false, error: 'No tienes una cuenta del SII para facturar. Carga tu RUT y clave del SII en Mi Perfil.' });
        return null;
    }
    const clave = claveDeCuenta(credenciales);

    const uso = cuentaOcupada(clave);
    if (uso) {
        res.status(409).json({ ok: false, error: `No se puede emitir ahora: ${motivoOcupada(uso)}. Espera a que termine.` });
        return null;
    }

    tomarCuenta(clave, etiqueta, req.user?.nombre || null);
    return { credenciales, clave };
};

// ============================================================================
// «EL CLIENTE YA PAGÓ» AL EMITIR · 22-10-2026
// ----------------------------------------------------------------------------
// Felipe: «aquí también puedo colocar que ya fue pagada… se hace al tiro y
// todos los demás pasos en automático». Pasa con la oficina virtual que se paga
// por adelantado: el cliente pagó antes de que exista la factura, y había que
// emitirla y después ir al Cobro del Mes a buscar el folio para marcarla.
//
// Hace lo mismo que marcar «Pagada» a mano (cobros.controllers.js ·
// cambiarEstadoCobro): estado PAGADA y fecha de pago. Además guarda el medio de
// pago y deja la línea en la bitácora con quién lo declaró. Ese es el visto
// bueno registrado de la regla del 06-10: una persona dice «este cliente pagó».
// Solo toca el cobro de ESTE folio, y solo si estaba pendiente.
// ============================================================================
export const MEDIOS_PAGO = ['transferencia', 'efectivo', 'cheque', 'tarjeta', 'otro'];

/**
 * Valida lo que manda la pantalla. Devuelve { medio, fecha } o lanza con el motivo.
 * Con el abono de la cartola (11-12-2026) agrega { movimientoId, aceptarDiferencia }.
 * Sin abono la respuesta queda igual que antes.
 */
export function leerPagoPrevio(p, hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' })) {
    if (!p) return null;
    const medio = String(p.medio || '').toLowerCase();
    if (!MEDIOS_PAGO.includes(medio)) throw new Error('Elige con qué pagó el cliente.');
    const fecha = String(p.fecha || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || Number.isNaN(new Date(`${fecha}T12:00:00Z`).getTime())) throw new Error('La fecha del pago no es válida.');
    if (fecha > hoy) throw new Error('La fecha del pago no puede ser futura.');
    if (p.movimientoId === undefined || p.movimientoId === null || p.movimientoId === '') return { medio, fecha };
    if (!ES_UUID.test(String(p.movimientoId))) throw new Error('Ese abono no es válido.');
    if (medio !== 'transferencia') throw new Error('Un abono de la cartola es una transferencia.');
    return { medio, fecha, movimientoId: String(p.movimientoId), aceptarDiferencia: p.aceptarDiferencia === true };
}

export async function marcarPagadaAlEmitir(req, { folio, organizacionId, pago }, cliente = pool) {
    const { rows } = await cliente.query(
        `UPDATE cobro_mensual c
            SET estado = 'PAGADA',
                fecha_pago = ($3::date::timestamp + interval '12 hours') AT TIME ZONE 'America/Santiago',
                medio_pago = $4,
                pago_registrado_por = $5::uuid, pago_registrado_nombre = $6, pago_nota = 'Marcada pagada al emitir',
                updated_at = NOW()
          WHERE TRIM(c.folio) = $1
            AND c.organizacion_id IS NOT DISTINCT FROM $2::uuid
            AND c.estado IN ('PENDIENTE_PAGO', 'POR_EMITIR')
            -- 11-12-2026: el folio 33 y el 34 son series distintas en el SII y
            -- pueden repetirse. Esto solo se llama tras emitir una 33.
            AND COALESCE(c.tipo_dte::text, '33') = '33'
          RETURNING c.id, c.folio, c.periodo, COALESCE(c.monto_facturado, c.monto_esperado) AS monto,
                    (SELECT razon_social FROM empresa e WHERE e.id = c.empresa_id) AS razon_social`,
        [String(folio).trim(), organizacionId || null, pago.fecha, pago.medio, req.user?.usuarioId || null, req.user?.nombre || null]);
    const c = rows[0];
    if (!c) return { pagada: false, motivo: `No se encontró el cobro pendiente de la factura N° ${folio}: márcala pagada en Cobranza.` };
    const monto = Number(c.monto || 0);
    await registrar(req, {
        modulo: 'cobros', accion: 'cambiar_estado', entidad: 'cobro', entidadId: c.id,
        descripcion: `Cobro PENDIENTE_PAGO → PAGADA al emitir · factura ${c.folio} de ${c.razon_social || '(empresa desconocida)'}`
            + `${monto ? ` · $${monto.toLocaleString('es-CL')}` : ''} · ${pago.medio}, pagado el ${pago.fecha.split('-').reverse().join('-')}`,
        detalle: { estado: 'PAGADA', estadoAnterior: 'PENDIENTE_PAGO', folio: c.folio, razonSocial: c.razon_social, monto, medio: pago.medio, fechaPago: pago.fecha, alEmitir: true },
    });
    return { pagada: true, cobroId: c.id };
}

// ============================================================================
// PAGADA Y CONCILIADA CON EL ABONO DE LA CARTOLA · 11-12-2026
// ----------------------------------------------------------------------------
// Con «El cliente ya pagó» + transferencia la pantalla puede mandar el abono de
// la cartola con que pagó (`pago.movimientoId`). Antes la factura quedaba
// PAGADA sin conciliar y el abono seguía suelto en «Pagos por aprobar»: había
// que ir a Bancos a ligarlo a mano. Ahora, apenas el SII devuelve el folio, se
// liga con `pagarCobro` (src/services/flow/pagosFlow.js), lo mismo que hace el
// Cobro del Mes: PAGADA con la fecha del abono, conciliacion_pago, movimiento
// CONCILIADO, pagador aprendido y asiento. Nada de conciliación nueva.
//
// La factura ya existe ante el SII: si el abono no se puede ligar (otro lo
// concilió mientras el robot emitía, el total del SII no calza, no está el
// cobro), se cae a lo de siempre (marcarPagadaAlEmitir) y se avisa. Dos
// excepciones (QA del 11-12-2026): un pago PARCIAL que no se pudo ligar queda
// pendiente (marcarla pagada borraba la deuda), y si el abono YA se ligó y
// falla algo después, nunca se cae a marcarla: se responde lo que quedó.
// ============================================================================
const pesosCl = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
const diaCl = (iso) => String(iso || '').slice(0, 10).split('-').reverse().join('-');

/** Lo que debe el cobro (con IVA, menos lo abonado) y su estado, leído de la base. */
async function saldoDelCobro(cobroId) {
    const { rows: [s] } = await pool.query(
        `SELECT cm.estado, cm.monto_esperado, cm.monto_facturado, cm.monto_anulado, cm.tipo_dte::text AS tipo_dte,
                COALESCE((SELECT SUM(x.monto) FROM cobro_abono x WHERE x.cobro_id = cm.id), 0) AS abonado
           FROM cobro_mensual cm WHERE cm.id = $1::uuid`, [cobroId]);
    if (!s) return null;
    return {
        estado: s.estado,
        ...saldoDeCobro({
            estado: s.estado, montoEsperado: Number(s.monto_esperado) || 0,
            montoFacturado: s.monto_facturado === null ? null : Number(s.monto_facturado),
            montoAnulado: Number(s.monto_anulado) || 0, tipoDte: s.tipo_dte, montoPagado: Number(s.abonado) || 0,
        }),
    };
}

/**
 * `pago.abono` es lo que devolvió revisarAbonoParaEmitir antes de abrir el SII
 * ({ abono, total, falta, sobra }): con eso se sabe si era un pago parcial.
 * @returns {{ pagada: boolean, conciliada: boolean, cobroId?: string, motivo?: string }}
 */
export async function pagarAlEmitir(req, { folio, organizacionId, pago }, deps = {}) {
    const marcar = deps.marcarPagadaAlEmitir || marcarPagadaAlEmitir;
    if (!pago?.movimientoId) return { ...(await marcar(req, { folio, organizacionId, pago })), conciliada: false };
    const f = String(folio).trim();
    const revisado = pago.abono || null;
    const montoAbono = revisado ? Math.round(Number(revisado.abono) || 0) : null;
    let porQue = null;
    let cobroId = null;
    let saldo = null;
    try {
        const { rows: [cm] } = await pool.query(
            `SELECT id FROM cobro_mensual
              WHERE TRIM(folio) = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid AND estado = 'PENDIENTE_PAGO'
                AND COALESCE(tipo_dte::text, '33') = '33'
              ORDER BY created_at DESC LIMIT 1`, [f, organizacionId || null]);
        if (!cm) {
            porQue = 'no se encontró su cobro pendiente';
        } else {
            cobroId = cm.id;
            saldo = await saldoDelCobro(cm.id);
            // La diferencia se confirmó contra el total de la pantalla. Si el
            // cobro que dejó el robot debe otra cosa, no se acepta a ciegas.
            const totalRevisado = revisado && Number.isFinite(Number(revisado.total)) ? Math.round(Number(revisado.total)) : null;
            if (pago.aceptarDiferencia === true && totalRevisado !== null && saldo && Math.abs(Math.round(saldo.falta) - totalRevisado) > 1) {
                porQue = `la factura quedó por ${pesosCl(saldo.falta)} y el abono se confirmó contra ${pesosCl(totalRevisado)}`;
            } else {
                const r = await (deps.pagarCobro || pf.pagarCobro)({
                    organizacionId, usuario: { id: req.user?.usuarioId || null, nombre: req.user?.nombre || null }, cobroId: cm.id,
                    medio: 'transferencia', pago: { origen: 'banco', id: pago.movimientoId }, aceptarDiferencia: pago.aceptarDiferencia === true,
                    nota: 'Marcada pagada al emitir', desde: 'Facturación, al emitir',
                });
                // YA ESTÁ LIGADO (aprobar confirmó): desde aquí nunca se cae a
                // marcarPagadaAlEmitir, o la respuesta contradiría la base.
                return await despuesDeLigar(req, { f, cobroId: cm.id, pago, r });
            }
        }
    } catch (e) {
        console.error(`❌ No se pudo conciliar el abono al emitir la factura ${f}:`, e.message);
        // El aviso sale en la barra, después de emitir: ahí no se pregunta nada.
        porQue = e?.diferencia
            ? 'el monto del abono no calza con lo que quedó debiendo la factura'
            : mensajeSeguro(e).replace(/\s*¿Confirmas\?\s*$/, '').replace(/\.$/, '');
    }
    // NO SE PUDO LIGAR. Si era un pago parcial (lo dijo la revisión, o el abono
    // no alcanza para lo que debe el cobro), marcarla PAGADA borraría la deuda:
    // queda pendiente y se avisa para registrar el abono a mano.
    const parcial = montoAbono !== null
        && (Number(revisado.falta) > 0 || (saldo && montoAbono < Math.round(saldo.falta) - 1));
    if (parcial) {
        return {
            pagada: false, conciliada: false, ...(cobroId ? { cobroId } : {}),
            motivo: `La factura N° ${f} se emitió, pero el abono de ${pesosCl(montoAbono)} no se pudo ligar (${porQue}): registra el pago parcial en Cobranza.`,
        };
    }
    // Lo de siempre: PAGADA sin conciliar, con el aviso de por qué.
    const m = await marcar(req, { folio, organizacionId, pago });
    if (!m.pagada) return { ...m, conciliada: false };
    return {
        pagada: true, conciliada: false, cobroId: m.cobroId,
        motivo: `La factura N° ${f} quedó pagada, pero el abono no se pudo conciliar (${porQue}). Revisa el abono en Cobranza › Marcar pagada.`,
    };
}

/** Con el abono ya ligado: bitácora y respuesta. Si algo falla, se lee lo que quedó. */
async function despuesDeLigar(req, { f, cobroId, pago, r }) {
    try {
        const a = (r.aplicado || []).find((x) => x.cobroId === cobroId) || r.aplicado?.[0] || {};
        const { rows: [mov] } = await pool.query(
            `SELECT descripcion, to_char(fecha, 'YYYY-MM-DD') AS fecha FROM movimientos_bancarios WHERE id = $1::uuid`, [pago.movimientoId]);
        const delAbono = `el abono «${mov?.descripcion || 'de la cartola'}» del ${diaCl(mov?.fecha)}`;
        if (a.pagada) {
            await registrar(req, {
                modulo: 'cobros', accion: 'cambiar_estado', entidad: 'cobro', entidadId: cobroId,
                descripcion: `Cobro PENDIENTE_PAGO → PAGADA al emitir · factura ${f} de ${r.empresa || '(empresa desconocida)'}`
                    + ` · ${pesosCl(a.monto)} · transferencia conciliada con ${delAbono}`,
                detalle: { estado: 'PAGADA', estadoAnterior: 'PENDIENTE_PAGO', folio: f, razonSocial: r.empresa, monto: a.monto, medio: 'transferencia',
                    fechaPago: mov?.fecha || null, movimientoId: pago.movimientoId, sobra: r.sobra || 0, alEmitir: true, conciliada: true },
            });
            return { pagada: true, conciliada: true, cobroId };
        }
        // Pago parcial confirmado en la pantalla: el abono queda ligado y la
        // factura sigue pendiente por lo que falta.
        const falta = (await saldoDelCobro(cobroId))?.falta || 0;
        await registrar(req, {
            modulo: 'cobros', accion: 'registrar_pago', entidad: 'cobro', entidadId: cobroId,
            descripcion: `Abonó la factura ${f} de ${r.empresa || '(empresa desconocida)'} al emitir · ${pesosCl(a.monto)} · transferencia conciliada con ${delAbono} · faltan ${pesosCl(falta)}`,
            detalle: { folio: f, monto: a.monto, falta, movimientoId: pago.movimientoId, alEmitir: true, conciliada: true, parcial: true },
        });
        return {
            pagada: false, conciliada: true, cobroId,
            motivo: `La factura N° ${f} se emitió y el abono de ${pesosCl(a.monto)} quedó ligado como pago parcial: faltan ${pesosCl(falta)}. Sigue pendiente en Cobranza.`,
        };
    } catch (e) {
        console.error(`❌ El abono quedó ligado a la factura ${f}, pero falló lo de después:`, e.message);
        let pagada = null;
        try { pagada = (await saldoDelCobro(cobroId))?.estado === 'PAGADA'; } catch { /* se asume lo que dijo aprobar */ }
        if (pagada === null) {
            try { pagada = Array.isArray(r?.aplicado) ? r.aplicado.some((x) => x.pagada) : true; } catch { pagada = true; }
        }
        return {
            pagada, conciliada: true, cobroId,
            motivo: `La factura N° ${f} quedó conciliada con el abono de la cartola; revisa el detalle en Cobranza.`,
        };
    }
}

// LOS ROBOTS DE LA EMISIÓN, REEMPLAZABLES · 11-12-2026
// Las pruebas del controlador cambian `factura33` por un espía: así nunca abren
// el SII real (qa/casos/factura-ya-pagada-abono.test.mjs).
export const robotsEmision = { factura33: (...a) => emitirFacturaPuppeteer(...a) };
// Lo mismo para la revisión del abono: las pruebas simulan una caída de la base.
export const pasosAbono = { revisar: (...a) => pf.revisarAbonoParaEmitir(...a) };

// Factura individual: cuántas veces se intenta antes de rendirse y cuánto se
// espera entre una y otra (el SII suele recuperarse en segundos).
const INTENTOS_EMISION = 3;
const ESPERA_REINTENTO_MS = 10_000;

/**
 * El mismo reintento de la factura 33, para la exenta y las notas (27-10-2026).
 * Reintenta solo si el robot NO alcanzó a enviar el documento al SII
 * (`error.enviadoAlSii`). Si se rinde, lanza el último error con `intentos` y
 * `fallos` (el motivo de cada intento) para que la pantalla los muestre.
 */
const conReintentos = async (etiqueta, emitir) => {
    const fallos = [];
    for (let intento = 1; intento <= INTENTOS_EMISION; intento++) {
        try {
            return await emitir();
        } catch (e) {
            fallos.push(`Intento ${intento}: ${mensajeSeguro(e)}`);
            if (e.enviadoAlSii || intento === INTENTOS_EMISION) {
                e.intentos = intento;
                e.fallos = fallos;
                throw e;
            }
            console.log(`🔁 ${etiqueta}: falló el intento ${intento}/${INTENTOS_EMISION} (${e.message}). Reintentando en ${ESPERA_REINTENTO_MS / 1000}s...`);
            await new Promise(r => setTimeout(r, ESPERA_REINTENTO_MS));
        }
    }
};

/** La respuesta de error de una emisión, con lo que la pantalla necesita para explicarla. */
const respuestaFalloEmision = (error) => ({
    ok: false,
    error: mensajeSeguro(error),
    intentos: error.intentos || 1,
    fallos: error.fallos || [],
    enviadoAlSii: !!error.enviadoAlSii,
});

export const emitirManualController = async (req, res) => {
    try {
        const datosFactura = req.body; 
        const empresaId = req.body.empresa_id; 

        if (!datosFactura.rutReceptor || !datosFactura.producto) {
            return res.status(400).json({ ok: false, error: "Faltan datos obligatorios para emitir la factura." });
        }
        if (!empresaId) {
            return res.status(400).json({ ok: false, error: "Falta el ID de la empresa emisora." });
        }
        if (await empresaAjena(req, empresaId)) {
            return res.status(403).json({ ok: false, error: 'Esa empresa no es de tu organización.' });
        }
        // «El cliente ya pagó»: se valida ANTES de abrir el robot, para que un
        // dato mal escrito no deje una factura emitida y el pago sin anotar.
        let pagoPrevio = null;
        try { pagoPrevio = leerPagoPrevio(req.body.pagoPrevio); }
        catch (e) { return res.status(400).json({ ok: false, error: e.message }); }

        // MODO PRUEBA (23-10-2026): a una empresa de prueba nunca se le emite
        // un documento real en el SII.
        if (await esEmpresaDePrueba(empresaId)) {
            return res.status(409).json({ ok: false, error: 'Es una empresa de prueba: no se le emite nada en el SII.' });
        }

        // EL PLAN / CONCEPTO (23-10-2026): se decide ANTES de abrir el SII. Si
        // la empresa ya tiene otro plan, la pantalla tiene que haber preguntado
        // si se suma, reemplaza o es solo esta factura (src/lib/planDeFactura.js).
        let decisionPlan;
        try {
            decisionPlan = await validarPlanAntesDeEmitir({
                organizacionId: orgDe(req), empresaId, planId: req.body.planId || null,
                accion: req.body.planAccion || null, concepto: req.body.producto?.nombre,
            });
        } catch (e) {
            if (e instanceof ErrorPlan) return res.status(e.status).json({ ok: false, error: e.message, ...e.extra });
            throw e;
        }

        // EL ABONO DE LA CARTOLA (11-12-2026): se revisa ANTES de abrir el SII.
        // Si ya está conciliado, es de la renta o de Flow, o el monto no calza
        // y no se confirmó, la factura NO se emite y la pantalla lo dice.
        // Después se reserva en memoria, sin await entre revisar y tomar, para
        // que otra emisión simultánea no use el mismo abono.
        let abonoTomado = null;
        if (pagoPrevio?.movimientoId) {
            const neto = Number(String(datosFactura.producto?.precio || '').replace(/[^0-9]/g, ''));
            try {
                // `pagoPrevio.abono` viaja a pagarAlEmitir: dice si era un pago parcial.
                pagoPrevio.abono = await pasosAbono.revisar({
                    organizacionId: orgDe(req), movimientoId: pagoPrevio.movimientoId,
                    total: montosDeCobro({ montoEsperado: neto, tipoDte: 33 }).bruto, aceptarDiferencia: pagoPrevio.aceptarDiferencia,
                });
            } catch (e) {
                if (e instanceof pf.ErrorPago || e instanceof ErrorTesoreria) {
                    return res.status(e.status || 400).json({ ok: false, error: `La factura NO se emitió: ${e.message}`, diferencia: e.diferencia || null });
                }
                // La base no respondió: no se sabe si el abono sirve, así que no se emite.
                console.error('❌ No se pudo revisar el abono antes de emitir:', e.message);
                return res.status(503).json({ ok: false, error: `La factura NO se emitió: no se pudo revisar el abono (${mensajeSeguro(e)}). Intenta de nuevo.` });
            }
            if (!tomarAbono(pagoPrevio.movimientoId)) {
                return res.status(409).json({ ok: false, error: 'La factura NO se emitió: ese abono ya se está usando en otra factura que se está emitiendo ahora.' });
            }
            abonoTomado = pagoPrevio.movimientoId;
        }

        let sii;
        try { sii = await tomarSiiPara(req, res, 'factura afecta (33)'); }
        catch (e) { if (abonoTomado) soltarAbono(abonoTomado); throw e; }
        if (!sii) { if (abonoTomado) soltarAbono(abonoTomado); return; }
        duenoRobot.manual33 = orgDe(req);
        manualEnCurso = true;
        cancelacionManual.pedida = false;
        Object.assign(estadoFacturaManual, { cancelando: false, enviado: false });

        console.log("🤖 Iniciando Robot para FACTURA AFECTA (33)...");
        try {
        // REINTENTO AUTOMÁTICO · 27-10-2026
        // «salió error SII, debe volver a intentar y ver qué pasa en automático,
        // indicar qué error salió y decir que se hará de nuevo» (Felipe).
        // Casi todos los fallos son el SII lento antes de firmar: ahí se vuelve a
        // intentar solo, con navegador limpio. Si el robot YA apretó «Firmar y
        // enviar» no se reintenta nunca: la factura puede existir y saldría
        // duplicada; se avisa para revisar antes de emitirla de nuevo.
        let result = null, ultimoError = null, intentosHechos = 0;
        const fallos = [];
        for (let intento = 1; intento <= INTENTOS_EMISION; intento++) {
            intentosHechos = intento;
            Object.assign(estadoFacturaManual, { intento, intentos: INTENTOS_EMISION, fallosPrevios: [...fallos] });
            try {
                // La organización del usuario viaja al robot: si crea un cliente externo,
                // la empresa nueva debe quedar en la misma organización o el CRM no la mostrará.
                result = await robotsEmision.factura33({ ...datosFactura, organizacion_id: req.user?.organizacionId || null }, sii.credenciales);
                ultimoError = null;
                break;
            } catch (e) {
                ultimoError = e;
                // Cancelada a pedido: no es un fallo y no se reintenta.
                if (e.cancelada) break;
                fallos.push(`Intento ${intento}${e.paso ? ` (${e.paso})` : ''}: ${mensajeSeguro(e)}`);
                // `sinReintento`: un dato que falta (el giro); otro intento no lo arregla.
                if (e.enviadoAlSii || e.sinReintento || intento === INTENTOS_EMISION) break;
                console.log(`🔁 Factura 33: falló el intento ${intento}/${INTENTOS_EMISION} (${e.message}). Reintentando en ${ESPERA_REINTENTO_MS / 1000}s...`);
                Object.assign(estadoFacturaManual, {
                    activo: true, numero: 0,
                    paso: `Falló el intento ${intento}: se reintenta solo en ${ESPERA_REINTENTO_MS / 1000} s`,
                    fallosPrevios: [...fallos],
                });
                // La espera se corta si cancelan mientras tanto.
                const hasta = Date.now() + ESPERA_REINTENTO_MS;
                while (Date.now() < hasta && !cancelacionManual.pedida) await new Promise(r => setTimeout(r, 300));
                if (cancelacionManual.pedida) {
                    ultimoError = Object.assign(new Error('Cancelaste la emisión antes de firmar: la factura NO se emitió.'), { cancelada: true });
                    break;
                }
            }
        }
        if (ultimoError?.cancelada) {
            await registrar(req, {
                modulo: 'facturacion', accion: 'emitir_factura', entidad: 'documento', entidadId: null,
                descripcion: `Factura afecta (33) a ${datosFactura.rutReceptor} · cancelada por el usuario antes de firmar`,
                resultado: 'error',
                detalle: { tipoDte: 33, rutReceptor: datosFactura.rutReceptor, empresaId, cancelada: true, fallos },
            }).catch(() => {});
            return res.status(409).json({ ok: false, cancelada: true, error: ultimoError.message, enviadoAlSii: false });
        }
        if (ultimoError) {
            await registrar(req, {
                modulo: 'facturacion', accion: 'emitir_factura', entidad: 'documento', entidadId: null,
                descripcion: `Factura afecta (33) a ${datosFactura.rutReceptor} · falló tras ${intentosHechos} intento(s)`,
                resultado: 'error',
                detalle: { tipoDte: 33, rutReceptor: datosFactura.rutReceptor, empresaId, fallos, enviadoAlSii: !!ultimoError.enviadoAlSii },
            }).catch(() => {});
            return res.status(502).json({
                ok: false,
                error: mensajeSeguro(ultimoError),
                paso: ultimoError.paso || null,
                intentos: intentosHechos,
                fallos,
                enviadoAlSii: !!ultimoError.enviadoAlSii,
            });
        }
        await registrar(req, {
            modulo: 'facturacion', accion: 'emitir_factura',
            entidad: 'documento', entidadId: result?.folio || result?.numeroDocumento || null,
            descripcion: `Factura afecta (33) a ${datosFactura.rutReceptor}`,
            resultado: result?.ok === false ? 'error' : 'ok',
            detalle: { tipoDte: 33, rutReceptor: datosFactura.rutReceptor, empresaId },
        });
        if (pagoPrevio && result?.ok !== false && result?.folio) {
            // La factura ya está emitida ante el SII: si esto falla, no se
            // deshace nada; se avisa para marcarla a mano.
            // Con abono de la cartola (11-12-2026) queda además conciliada.
            try {
                const p = await pagarAlEmitir(req, { folio: result.folio, organizacionId: orgDe(req), pago: pagoPrevio });
                result.pagada = p.pagada;
                result.conciliada = p.conciliada === true;
                if (p.motivo) result.avisoPago = p.motivo;
            } catch (e) {
                console.error('❌ No se pudo marcar pagada al emitir:', e.message);
                result.pagada = false;
                result.avisoPago = `La factura N° ${result.folio} se emitió, pero no quedó marcada como pagada: márcala en Cobranza.`;
            }
        }
        // El plan queda en la ficha. La factura ya existe: si esto falla, se
        // avisa para arreglarlo en la ficha y no se deshace nada.
        if (result?.ok !== false && result?.folio && req.body.planId) {
            try {
                const idEmpresa = ES_UUID.test(String(empresaId))
                    ? empresaId
                    : await empresaPorRut(orgDe(req), generateHash(`${datosFactura.rutReceptor}-${datosFactura.dvReceptor}`));
                if (!idEmpresa) throw new Error('no se encontró la empresa creada por el robot');
                const r = await aplicarPlanDeFactura({
                    organizacionId: orgDe(req), empresaId: idEmpresa, planId: req.body.planId, accion: decisionPlan.accion,
                    precio: String(datosFactura.producto?.precio || '').replace(/[^0-9]/g, ''),
                    periodoServicio: datosFactura.periodoServicio, folio: result.folio, usuario: req.user,
                });
                result.plan = r;
            } catch (e) {
                console.error('❌ No se pudo dejar el plan en la ficha:', e.message);
                result.avisoPlan = `La factura N° ${result.folio} se emitió, pero el plan no quedó en la ficha de la empresa (${e.message}). Asígnalo desde el CRM.`;
            }
        }
        return res.status(200).json(result);
        } finally {
            manualEnCurso = false;
            cancelacionManual.pedida = false;
            estadoFacturaManual.cancelando = false;
            soltarCuenta(sii.clave);
            if (abonoTomado) soltarAbono(abonoTomado);
        }

    } catch(error) {
        console.error("❌ Error en emitirManualController:", error);
        return res.status(500).json({ ok: false, error: mensajeSeguro(error) });
    }
};

// UN LOTE NO EMITE DOCUMENTOS EN $0 · 30-09-2026
// Ni el modal de facturas, ni este controlador, ni el robot revisaban el
// precio: una fila «pendiente» sin precio viajaba como "0" y el robot escribía
// $0 en el formulario del SII, un documento tributario real. Se rechaza el lote
// completo, nombrando las filas, ANTES de tomar la cuenta del SII.
const filasSinPrecio = (facturas) => facturas
    .filter(f => !(Number(String(f?.producto?.precio ?? '').replace(/[^0-9]/g, '')) > 0))
    .map(f => f?.datosCorreo?.razonSocial || f?.razonSocial || `${f?.rutReceptor || '?'}-${f?.dvReceptor || ''}`);

export const emitirMasivoController = async (req, res) => {
    try {
        const { facturas } = req.body; 
        if (!facturas || !Array.isArray(facturas) || facturas.length === 0) {
            return res.status(400).json({ ok: false, error: "Array de facturas inválido." });
        }
        const sinPrecio = filasSinPrecio(facturas);
        if (sinPrecio.length) {
            return res.status(400).json({
                ok: false,
                error: `${sinPrecio.length} fila(s) sin precio: ${sinPrecio.slice(0, 8).join(', ')}${sinPrecio.length > 8 ? '…' : ''}. `
                     + 'No se emitió nada: corrige el precio o quítalas del lote.',
            });
        }
        if (loteCorriendo.lote33 || estadoRobot.activo) {
            return res.status(409).json({ ok: false, error: 'Ya hay un lote de facturas afectas en curso. Espera a que termine.' });
        }
        const ajenas = await empresasAjenasDelLote(req, facturas);
        if (ajenas.length) {
            return res.status(403).json({ ok: false, error: `${ajenas.length} fila(s) apuntan a una empresa que no es de tu organización. No se emitió nada.` });
        }
        // Modo prueba (23-10-2026): ninguna fila puede ir a una empresa de prueba.
        for (const f of facturas) {
            if (await esEmpresaDePrueba(f?.empresa_id)) {
                return res.status(409).json({ ok: false, error: 'Una fila es de una empresa de prueba: no se le emite nada en el SII. No se emitió nada.' });
            }
        }

        // Se resuelve ANTES de responder: después de `res.json` ya no hay a quién
        // avisarle si la cuenta está ocupada o si no tiene credenciales.
        const sii = await tomarSiiPara(req, res, `lote de ${facturas.length} factura(s) afecta(s)`);
        if (!sii) return;
        duenoRobot.lote33 = orgDe(req);
        loteCorriendo.lote33 = true;

        console.log(`[INFO] Lote MASIVO AFECTO (33): ${facturas.length} registros. Iniciando...`);
        await registrar(req, {
            modulo: 'facturacion', accion: 'emitir_lote',
            descripcion: `Lote de ${facturas.length} factura(s) afecta(s)`,
            detalle: { tipoDte: 33, cantidad: facturas.length },
        });
        res.status(200).json({ ok: true, mensaje: "Lote recibido (33). Procesando en segundo plano." });

        emitirLotePuppeteer(facturas, sii.credenciales)
            .catch(error => {
                console.error(`\n❌ Error en proceso masivo (33):`, error);
                // 🔓 Si el motor reventó, liberamos para no bloquear las sincronizaciones del SII.
                estadoRobot.activo = false;
            })
            // El lote corre en segundo plano: la cuenta se suelta cuando TERMINA,
            // no cuando se le responde al navegador.
            .finally(() => { soltarCuenta(sii.clave); loteCorriendo.lote33 = false; });

    } catch (error) {
        loteCorriendo.lote33 = false;
        if (!res.headersSent) res.status(500).json({ ok: false, error: mensajeSeguro(error) });
    }
};

// ==========================================
// 📧 REENVÍO MANUAL DE UN CORREO (desde el registro)
// ==========================================
export const reenviarCorreoController = async (req, res) => {
    try {
        const { folio, datos } = req.body;
        if (!folio) {
            return res.status(400).json({ ok: false, error: "Falta el número de folio." });
        }
        if (!await soloLaDuenaDeLaCuenta(req, res)) return;
        // No reenviar mientras el facturador masivo está usando el SII (misma cuenta).
        if (estadoRobot.activo) {
            return res.status(409).json({ ok: false, error: "El facturador masivo está en ejecución. Espera a que termine para reenviar correos." });
        }
        if (correoEnCurso) {
            return res.status(409).json({ ok: false, error: "Ya hay un envío de correos en curso. Espera a que termine." });
        }

        correoEnCurso = true;
        console.log(`[INFO] Reenvío manual de correo solicitado para folio ${folio}`);
        // Respondemos de inmediato y procesamos en segundo plano (tarda ~1 min: login SII + PDF + envío).
        res.json({ ok: true, mensaje: `Reenvío del folio ${folio} iniciado. Refresca el registro en ~1 minuto para ver el resultado.` });

        await registrar(req, {
            modulo: 'correos', accion: 'reenviar_factura',
            entidad: 'correo', entidadId: folio,
            descripcion: `Reenvío del correo de la factura ${folio}`,
        });

        reenviarCorreoIndividual(folio, datos || {}, true)
            .catch(err => console.error(`❌ Error reenviando correo del folio ${folio}:`, err.message))
            .finally(() => { correoEnCurso = false; });

    } catch (error) {
        correoEnCurso = false;
        console.error("❌ Error en reenviarCorreoController:", error);
        if (!res.headersSent) res.status(500).json({ ok: false, error: mensajeSeguro(error) });
    }
};

// 📒 Leer el registro de correos desde la BASE DE DATOS
export const getCorreosLogController = async (req, res) => {
    // 🔒 Vista de administrador. Desde el 31-jul la tabla SÍ guarda
    // `organizacion_id`, así que la consulta ya no cruza firmas: cada
    // administrador ve solo los correos de la suya.
    if (req.user?.rol !== 'Administrador') {
        return res.json({ ok: true, correos: [] });
    }
    try {
        // Se adjunta el estado del COBRO de cada folio para poder separar en
        // pantalla a quien ya pagó de quien no. `correos_facturas` solo sabe si
        // el correo salió; quién debe está en `cobro_mensual`, y el folio es la
        // llave común entre las dos.
        const { rows } = await pool.query(
            `SELECT cf.folio, cf.rut, cf.razon_social AS "razonSocial", cf.correo,
                    cf.estado, cf.motivo, cf.datos,
                    -- La columna es «timestamp sin zona» y guarda la hora UTC.
                    -- Sin decirle que es UTC, el servidor la leía como hora de
                    -- Chile y la pantalla mostraba el envío de las 21:40 del
                    -- 29-09 como «30-09 00:40» (30-09-2026).
                    (cf.fecha AT TIME ZONE 'UTC')  AS fecha,
                    -- Para «Marcar pagada» desde esta pantalla (21-12-2026).
                    cm.id                           AS "cobroId",
                    cm.estado                       AS "estadoPago",
                    cm.monto_facturado              AS "montoCobro",
                    to_char(cm.periodo, 'YYYY-MM')  AS "periodoCobro",
                    -- Para decir si está EN PLAZO o VENCIDA, y cuánto debe con
                    -- IVA (la columna guarda neto; ver src/lib/montosCobro.js).
                    to_char(cm.fecha_vencimiento, 'YYYY-MM-DD') AS "fechaVencimiento",
                    cm.tipo_dte                     AS "tipoDte",
                    cm.monto_esperado               AS "montoEsperado",
                    cm.monto_anulado                AS "montoAnulado",
                    cm.pagado                       AS "montoPagado",
                    -- Para los filtros del panel (23-10-2026).
                    cm.medio_pago                   AS "medioPago",
                    cm.plan                         AS "plan",
                    cm.responsable                  AS "responsable",
                    -- El correo que tiene HOY la ficha de la empresa facturada
                    -- (30-11-2026): un fallo por «no tiene correo cargado» se
                    -- muestra resuelto apenas alguien lo carga en el CRM.
                    (SELECT NULLIF(TRIM(e.email_corporativo), '') FROM empresa e
                      WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid
                        AND e.id = CASE WHEN cf.datos->>'empresa_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                                        THEN (cf.datos->>'empresa_id')::uuid ELSE cm.empresa_id END
                      LIMIT 1)                      AS "correoFicha",
                    -- El monto de la FACTURA, del documento emitido (30-11-2026):
                    -- las «sin cobro» no tenían ningún monto en pantalla.
                    (SELECT d.monto_total::float8 FROM documentos_emitidos d JOIN empresa ed ON ed.id = d.empresa_id
                      WHERE d.folio::text = TRIM(cf.folio) AND d.tipo_dte IN (33, 34)
                        AND ed.organizacion_id IS NOT DISTINCT FROM $1::uuid
                      ORDER BY d.fecha_emision DESC LIMIT 1) AS "montoFactura"
               FROM correos_facturas cf
               LEFT JOIN LATERAL (
                    SELECT c.id, c.estado, c.monto_facturado, c.periodo, c.fecha_vencimiento, c.tipo_dte,
                           c.monto_esperado, c.monto_anulado, c.medio_pago, c.empresa_id,
                           COALESCE((SELECT SUM(a.monto) FROM cobro_abono a WHERE a.cobro_id = c.id), 0) AS pagado,
                           (SELECT COALESCE((SELECT string_agg(pl2.nombre, ' + ' ORDER BY ep.principal DESC, pl2.nombre)
                                               FROM empresa_plan ep JOIN plan pl2 ON pl2.id = ep.plan_id
                                              WHERE ep.empresa_id = em.id AND ep.fecha_termino IS NULL), pl.nombre)
                              FROM empresa em LEFT JOIN plan pl ON pl.id = em.plan_id WHERE em.id = c.empresa_id) AS plan,
                           (SELECT u.nombre FROM empresa em JOIN usuario u ON u.id = em.responsable_id WHERE em.id = c.empresa_id) AS responsable
                      FROM cobro_mensual c
                     WHERE TRIM(c.folio) = TRIM(cf.folio)
                       -- El folio solo no basta: cada firma tiene su serie.
                       AND c.organizacion_id IS NOT DISTINCT FROM $1::uuid
                     ORDER BY c.periodo DESC
                     LIMIT 1
               ) cm ON true
             WHERE cf.organizacion_id IS NOT DISTINCT FROM $1::uuid
               -- UN SOLO PERIODO A LA VEZ.
               --
               -- Sin este filtro la pantalla traía TODOS los correos jamás
               -- registrados y mezclaba meses: el 04-08-2026 mostraba 169 filas
               -- —81 pendientes y 12 pagados de julio, más 75 pagados de junio—
               -- y el contador "Ya pagaron" decía 87. Nadie podía cuadrar ese
               -- número contra la realidad de julio, que son 93 cobros.
               --
               -- Por defecto se muestra el periodo que se está cobrando: el
               -- último con deuda, el MISMO criterio que usa el recordatorio,
               -- para que la lista y el envío no puedan discrepar.
               AND (
                    cm.periodo = COALESCE(
                        $2::date,
                        (SELECT MAX(c2.periodo) FROM cobro_mensual c2
                          WHERE c2.estado = 'PENDIENTE_PAGO'
                            AND c2.organizacion_id IS NOT DISTINCT FROM $1::uuid)
                    )
                    -- Un correo sin cobro asociado no tiene periodo propio: se
                    -- ubica por el MES EN QUE SE EMITIÓ LA FACTURA (30-11-2026).
                    -- Antes iba por la fecha del envío, y reenviar el 30-11 las
                    -- facturas de agosto las hacía saltar a noviembre. Sin
                    -- documento emitido, por la fecha del envío como antes.
                    OR (cm.periodo IS NULL AND date_trunc('month', COALESCE(
                            (SELECT d.fecha_emision FROM documentos_emitidos d JOIN empresa ed ON ed.id = d.empresa_id
                              WHERE d.folio::text = TRIM(cf.folio) AND d.tipo_dte IN (33, 34)
                                AND ed.organizacion_id IS NOT DISTINCT FROM $1::uuid
                              ORDER BY d.fecha_emision DESC LIMIT 1),
                            cf.fecha))::date = COALESCE(
                        $2::date,
                        (SELECT MAX(c2.periodo) FROM cobro_mensual c2
                          WHERE c2.estado = 'PENDIENTE_PAGO'
                            AND c2.organizacion_id IS NOT DISTINCT FROM $1::uuid)
                    ))
               )
             ORDER BY cf.fecha DESC
             LIMIT 2000`,
            [req.user?.organizacionId || null, req.query.periodo || null]
        );

        // FACTURAS EMITIDAS A LAS QUE NUNCA SE LES MANDÓ CORREO.
        //
        // `correos_facturas` solo tiene fila si hubo un INTENTO de envío. Si el
        // robot emite la factura y falla antes de mandar el correo —o si se
        // emite a mano desde el SII—, no queda rastro y el cliente se queda sin
        // su factura sin que nadie lo note: no aparece en esta pantalla ni como
        // fallida. El 28-08-2026 pasó con los folios 1472 y 1474.
        //
        // Se agregan como `pendiente`, para que se vean y se puedan enviar.
        const { rows: sinCorreo } = await pool.query(
            `SELECT de.folio::text          AS folio,
                    de.rut_cliente          AS rut,
                    e.razon_social          AS "razonSocial",
                    e.email_corporativo     AS correo,
                    'pendiente'             AS estado,
                    'La factura se emitió pero nunca se envió el correo' AS motivo,
                    NULL::jsonb             AS datos,
                    de.monto_total::float8  AS "montoFactura",
                    de.fecha_emision        AS fecha,
                    cm.id                   AS "cobroId",
                    cm.estado               AS "estadoPago",
                    cm.monto_facturado      AS "montoCobro",
                    to_char(cm.periodo, 'YYYY-MM') AS "periodoCobro",
                    to_char(cm.fecha_vencimiento, 'YYYY-MM-DD') AS "fechaVencimiento",
                    cm.tipo_dte             AS "tipoDte",
                    cm.monto_esperado       AS "montoEsperado",
                    cm.monto_anulado        AS "montoAnulado",
                    cm.pagado               AS "montoPagado",
                    cm.medio_pago           AS "medioPago",
                    cm.plan                 AS "plan",
                    cm.responsable          AS "responsable"
               FROM documentos_emitidos de
               JOIN empresa e ON e.id = de.empresa_id
               LEFT JOIN LATERAL (
                    SELECT c.id, c.estado, c.monto_facturado, c.periodo, c.fecha_vencimiento, c.tipo_dte,
                           c.monto_esperado, c.monto_anulado, c.medio_pago,
                           COALESCE((SELECT SUM(a.monto) FROM cobro_abono a WHERE a.cobro_id = c.id), 0) AS pagado,
                           (SELECT COALESCE((SELECT string_agg(pl2.nombre, ' + ' ORDER BY ep.principal DESC, pl2.nombre)
                                               FROM empresa_plan ep JOIN plan pl2 ON pl2.id = ep.plan_id
                                              WHERE ep.empresa_id = em.id AND ep.fecha_termino IS NULL), pl.nombre)
                              FROM empresa em LEFT JOIN plan pl ON pl.id = em.plan_id WHERE em.id = c.empresa_id) AS plan,
                           (SELECT u.nombre FROM empresa em JOIN usuario u ON u.id = em.responsable_id WHERE em.id = c.empresa_id) AS responsable
                      FROM cobro_mensual c
                     WHERE TRIM(c.folio) = de.folio::text
                       AND c.organizacion_id IS NOT DISTINCT FROM $1::uuid
                     ORDER BY c.periodo DESC LIMIT 1
               ) cm ON true
              WHERE de.tipo_dte IN (33, 34)
                AND e.organizacion_id IS NOT DISTINCT FROM $1::uuid
                AND date_trunc('month', de.fecha_emision)::date = COALESCE(
                        $2::date,
                        (SELECT MAX(c2.periodo) FROM cobro_mensual c2
                          WHERE c2.estado = 'PENDIENTE_PAGO'
                            AND c2.organizacion_id IS NOT DISTINCT FROM $1::uuid))
                AND NOT EXISTS (
                    SELECT 1 FROM correos_facturas cf2 WHERE TRIM(cf2.folio) = de.folio::text
                       AND cf2.organizacion_id IS NOT DISTINCT FROM $1::uuid)
                -- ANULADA CON NOTA DE CRÉDITO · 30-11-2026: la 1487 y la 1488
                -- (Servicios M.R.A., de baja) salían como «se emitió pero nunca se
                -- envió el correo», con las NC 136 y 135 que las anulan desde el
                -- 06-10. Una factura anulada no se manda.
                AND NOT EXISTS (
                    SELECT 1 FROM documentos_emitidos nc
                     WHERE nc.tipo_dte = 61
                       AND nc.empresa_id = de.empresa_id
                       AND TRIM(nc.folio_ref::text) = de.folio::text
                       AND (nc.tipo_dte_ref IS NULL OR nc.tipo_dte_ref = de.tipo_dte)
                       AND (nc.cod_ref = 1 OR nc.monto_total >= de.monto_total))
              ORDER BY de.fecha_emision DESC
              LIMIT 200`,
            [req.user?.organizacionId || null, req.query.periodo || null]
        );

        // FALLÓ POR «SIN CORREO» Y LA FICHA YA LO TIENE (30-11-2026).
        // Felipe: «debería aparecer automáticamente ahí la información». La
        // fila del intento viejo se quedaba en «no tiene correo cargado» aunque
        // alguien ya hubiera cargado el correo en el CRM. Ahora se muestra el
        // correo de la ficha y se dice que solo falta reenviarla.
        for (const r of rows) {
            const sinCorreoAntes = r.estado === 'fallido' && /no tiene correo cargado|falta_correo|No_encontrado/i.test(String(r.motivo || ''));
            if (sinCorreoAntes && r.correoFicha && !String(r.correo || '').includes('@')) {
                r.correo = r.correoFicha;
                r.correoDesdeFicha = true;
                r.motivo = `Ya tiene correo en su ficha (${r.correoFicha}). Falta reenviarla.`;
            }
        }
        const correos = [...rows, ...sinCorreo]
            .sort((a, b) => new Date(b.fecha) - new Date(a.fecha));
        res.json({ ok: true, correos });
    } catch (e) {
        console.error("❌ Error leyendo correos_facturas:", e.message);
        res.json({ ok: true, correos: [], error: mensajeSeguro(e) });
    }
};

// 📧 Reenvío MASIVO de los correos seleccionados (en segundo plano)
export const reenviarCorreosMasivoController = async (req, res) => {
    try {
        const { items } = req.body; // [{ folio, datos }]
        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ ok: false, error: "No hay correos seleccionados." });
        }
        if (!await soloLaDuenaDeLaCuenta(req, res)) return;
        if (estadoRobot.activo) {
            return res.status(409).json({ ok: false, error: "El facturador masivo está en ejecución. Espera a que termine." });
        }
        if (correoEnCurso) {
            return res.status(409).json({ ok: false, error: "Ya hay un envío de correos en curso. Espera a que termine." });
        }

        correoEnCurso = true;
        // El reenvío abre el SII, busca cada folio y baja su PDF: puede tardar
        // minutos. La pantalla necesita poder preguntar si terminó, si no
        // refresca a ciegas y el usuario nunca sabe cómo salió.
        estadoReenvio.activo = true;
        estadoReenvio.total = items.length;
        estadoReenvio.actual = 0;
        estadoReenvio.enviados = 0;
        estadoReenvio.fallidos = 0;
        estadoReenvio.iniciado = new Date().toISOString();

        console.log(`[INFO] Reenvío MASIVO de ${items.length} correo(s) solicitado.`);
        // Respondemos de inmediato; el proceso corre en segundo plano (puede tardar minutos).
        res.json({ ok: true, mensaje: `Reenvío masivo iniciado para ${items.length} correo(s). Refresca el registro en unos minutos.` });

        reenviarCorreosMasivo(items, true)
            .then((r) => {
                estadoReenvio.enviados = r?.enviados ?? 0;
                estadoReenvio.fallidos = r?.fallidos ?? 0;
            })
            .catch(err => console.error("❌ Error en reenvío masivo de correos:", err))
            .finally(() => {
                correoEnCurso = false;
                estadoReenvio.activo = false;
                estadoReenvio.terminado = new Date().toISOString();
            });

    } catch (error) {
        correoEnCurso = false;
        console.error("❌ Error en reenviarCorreosMasivoController:", error);
        if (!res.headersSent) res.status(500).json({ ok: false, error: mensajeSeguro(error) });
    }
};

// Progreso del reenvío masivo, para que la pantalla sepa cuándo terminó.
export const progresoReenvioController = (req, res) => res.json({ ok: true, ...estadoReenvio });

// ==========================================
// 📢 RECORDATORIOS DE PAGO (módulo aparte)
// ==========================================

// 👀 Vista previa: a cuántas empresas y a qué correos se enviaría (sin enviar nada).
export const previewRecordatoriosController = async (req, res) => {
    try {
        // `periodo`: primer día del mes a cobrar. Sin él, el mes en curso.
        // `folios`: lista separada por comas para acotar a lo que el usuario marcó.
        // `tipo`: 'recordatorio' (por omisión) o 'suspension' (solo vencidas).
        const { periodo, folios } = req.query;
        const tipo = req.query.tipo === 'suspension' ? 'suspension' : 'recordatorio';
        const { destinatarios, excluidos } = await obtenerDestinatariosRecordatorio({
            periodo: periodo || null,
            folios: folios ? String(folios).split(',').filter(Boolean) : null,
            organizacionId: req.user?.organizacionId || null,
            tipo, forzar: req.query.forzar === '1',
        });
        res.json({
            ok: true,
            total: destinatarios.length,
            destinatarios,
            // Aviso de suspensión: el día de corte que dirá el correo. Siempre
            // «último plazo hoy» (10-12-2026).
            ...(tipo === 'suspension' ? { fechaSuspension: fechaSuspensionDe(req.query.fechaSuspension, hoyChile()) } : {}),
            periodo: destinatarios[0]?.periodo || null,
            // Bruto, como dice la fila y como le llega al cliente en el correo.
            deuda: destinatarios.reduce((a, d) => a + d.montoBruto, 0),
            // Para que la confirmación diga a quiénes se está dejando fuera y por qué.
            totalExcluidos: excluidos.length,
            excluidos,
        });
    } catch (error) {
        console.error("❌ Error en previewRecordatoriosController:", error.message);
        res.status(500).json({ ok: false, error: mensajeSeguro(error) });
    }
};

// 🚀 Dispara el envío de recordatorios en segundo plano (botón en Facturación).
export const enviarRecordatoriosController = async (req, res) => {
    try {
        // Mismos candados que el reenvío de correos (misma cuenta de Gmail / SII).
        if (estadoRobot.activo) {
            return res.status(409).json({ ok: false, error: "El facturador masivo está en ejecución. Espera a que termine." });
        }
        if (correoEnCurso || estadoRecordatorio.activo) {
            return res.status(409).json({ ok: false, error: "Ya hay un envío de correos en curso. Espera a que termine." });
        }

        const { periodo, fechaLimite, folios } = req.body || {};
        const tipo = req.body?.tipo === 'suspension' ? 'suspension' : 'recordatorio';
        // La suspensión nunca sale «a todos los pendientes»: siempre con lista.
        if (tipo === 'suspension' && !(Array.isArray(folios) && folios.length)) {
            return res.status(400).json({ ok: false, error: 'El aviso de suspensión necesita la lista de facturas.' });
        }

        correoEnCurso = true;
        // EL ESTADO SE LIMPIA ANTES DE RESPONDER (08-12-2026). La pantalla
        // pregunta el avance a los 3 s, y el envío recién reinicia el estado
        // después de armar la lista (consultas a la base). En ese hueco se leía
        // la tanda ANTERIOR, ya terminada: con 58 marcadas el aviso dijo
        // «Enviados: 1 · Fallidos: 0» (la tanda de 1 de las 13:17) y dejó de
        // seguir el avance mientras salían los 43 de verdad.
        Object.assign(estadoRecordatorio, {
            activo: true, total: 0, actual: 0, enviados: 0, fallidos: 0,
            ultimoCorreo: '', finalizado: false, error: null,
        });
        console.log(`[INFO] Envío de ${tipo === 'suspension' ? 'avisos de suspensión' : 'recordatorios de pago'} solicitado.`);
        res.json({ ok: true, mensaje: tipo === 'suspension'
            ? "Envío de avisos de suspensión iniciado. Sigue el progreso en pantalla."
            : "Envío de recordatorios iniciado. Sigue el progreso en pantalla." });

        enviarRecordatoriosPago({
            periodo: periodo || null,
            fechaLimite: fechaLimite || undefined,
            folios: Array.isArray(folios) && folios.length ? folios : null,
            tipo, forzar: req.body?.forzar === true,
            // Sin fecha válida (o pasada), recordatorio_pago usa hoy.
            fechaSuspension: tipo === 'suspension' ? (req.body?.fechaSuspension || null) : null,
            // Viaja el usuario porque el envío sigue corriendo DESPUÉS de
            // responder: para entonces ya no existe `req`.
            usuario: req.user || null,
        })
            .catch(err => {
                console.error("❌ Error en envío de recordatorios:", err);
                estadoRecordatorio.activo = false;
                estadoRecordatorio.finalizado = true;
                estadoRecordatorio.error = err.message;
            })
            .finally(() => { correoEnCurso = false; });

    } catch (error) {
        correoEnCurso = false;
        console.error("❌ Error en enviarRecordatoriosController:", error.message);
        if (!res.headersSent) res.status(500).json({ ok: false, error: mensajeSeguro(error) });
    }
};

// 📊 Progreso en vivo del envío de recordatorios.
export const getProgresoRecordatoriosController = async (req, res) => {
    // La memoria manda mientras el proceso vive en ESTE servidor.
    if (estadoRecordatorio.activo || estadoRecordatorio.total > 0) {
        return res.status(200).json(estadoRecordatorio);
    }

    // Si la memoria está vacía puede ser que nunca se haya enviado nada, o que
    // el servidor se reiniciara a media corrida. Se responde desde la base para
    // que la pantalla muestre dónde quedó en vez de verse quieta.
    const p = await ultimoProceso('recordatorio_pago', req.user?.organizacionId || null);
    if (!p) return res.status(200).json(estadoRecordatorio);

    return res.status(200).json({
        activo: p.estado === 'activo',
        total: p.total,
        actual: p.actual,
        enviados: p.exitos,
        fallidos: p.fallidos,
        ultimoCorreo: p.ultimo || '',
        finalizado: p.estado === 'finalizado',
        error: p.estado === 'abandonado'
            ? 'El envío se interrumpió (el servidor se reinició). Revisa la bitácora para ver a quiénes alcanzó a llegar.'
            : p.error,
        // Extra respecto de la memoria: de dónde salió y quién lo disparó.
        origen: 'base',
        iniciadoPor: p.usuario_nombre,
        iniciadoAt: p.iniciado_at,
    });
};

// ==========================================
// 🌟 CONTROLADORES DTE 34 (FACTURA EXENTA)
// ==========================================
export const emitirExentaManualController = async (req, res) => {
    try {
        const datosFactura = req.body; 
        const empresaId = req.body.empresa_id; 

        if (!datosFactura.rutReceptor || !datosFactura.producto) {
            return res.status(400).json({ ok: false, error: "Faltan datos obligatorios." });
        }
        if (!empresaId) {
            return res.status(400).json({ ok: false, error: "Falta el ID de la empresa emisora." });
        }
        if (await empresaAjena(req, empresaId)) {
            return res.status(403).json({ ok: false, error: 'Esa empresa no es de tu organización.' });
        }

        const sii = await tomarSiiPara(req, res, 'factura exenta (34)');
        if (!sii) return;

        console.log("🤖 Iniciando Robot para FACTURA EXENTA (34)...");
        try {
        const result = await conReintentos('Exenta 34',
            () => emitirExentaPuppeteer({ ...datosFactura, organizacion_id: req.user?.organizacionId || null }, sii.credenciales));
        await registrar(req, {
            modulo: 'facturacion', accion: 'emitir_exenta',
            entidad: 'documento', entidadId: result?.folio || null,
            descripcion: `Factura exenta (34) a ${datosFactura.rutReceptor}`,
            resultado: result?.ok === false ? 'error' : 'ok',
            detalle: { tipoDte: 34, rutReceptor: datosFactura.rutReceptor, empresaId },
        });
        return res.status(200).json(result);
        } finally {
            soltarCuenta(sii.clave);
        }

    } catch(error) {
        console.error("❌ Error en emitirExentaManualController:", error);
        return res.status(500).json(respuestaFalloEmision(error));
    }
};

export const emitirExentaMasivaController = async (req, res) => {
    try {
        const { facturas } = req.body; 
        if (!facturas || !Array.isArray(facturas) || facturas.length === 0) {
            return res.status(400).json({ ok: false, error: "Array de exentas inválido." });
        }
        const sinPrecio = filasSinPrecio(facturas);
        if (sinPrecio.length) {
            return res.status(400).json({
                ok: false,
                error: `${sinPrecio.length} fila(s) sin precio: ${sinPrecio.slice(0, 8).join(', ')}${sinPrecio.length > 8 ? '…' : ''}. `
                     + 'No se emitió nada: corrige el precio o quítalas del lote.',
            });
        }

        if (loteCorriendo.lote34 || estadoRobotExenta.activo) {
            return res.status(409).json({ ok: false, error: 'Ya hay un lote de facturas exentas en curso. Espera a que termine.' });
        }
        const ajenas = await empresasAjenasDelLote(req, facturas);
        if (ajenas.length) {
            return res.status(403).json({ ok: false, error: `${ajenas.length} fila(s) apuntan a una empresa que no es de tu organización. No se emitió nada.` });
        }
        // Modo prueba (23-10-2026): ninguna fila puede ir a una empresa de prueba.
        for (const f of facturas) {
            if (await esEmpresaDePrueba(f?.empresa_id)) {
                return res.status(409).json({ ok: false, error: 'Una fila es de una empresa de prueba: no se le emite nada en el SII. No se emitió nada.' });
            }
        }

        const sii = await tomarSiiPara(req, res, `lote de ${facturas.length} factura(s) exenta(s)`);
        if (!sii) return;
        duenoRobot.lote34 = orgDe(req);
        loteCorriendo.lote34 = true;

        console.log(`[INFO] Lote MASIVO EXENTO (34): ${facturas.length} registros. Iniciando...`);
        await registrar(req, {
            modulo: 'facturacion', accion: 'emitir_lote',
            descripcion: `Lote de ${facturas.length} factura(s) exenta(s)`,
            detalle: { tipoDte: 34, cantidad: facturas.length },
        });
        res.status(200).json({ ok: true, mensaje: "Lote recibido (34). Procesando en segundo plano." });

        emitirLoteExentaPuppeteer(facturas, sii.credenciales)
            .catch(error => {
                console.error(`\n❌ Error en proceso masivo (34):`, error);
                // Igual que el lote 33: si el motor revienta, no queda «activo» para siempre.
                estadoRobotExenta.activo = false;
            })
            .finally(() => { soltarCuenta(sii.clave); loteCorriendo.lote34 = false; });

    } catch (error) {
        loteCorriendo.lote34 = false;
        if (!res.headersSent) res.status(500).json({ ok: false, error: mensajeSeguro(error) });
    }
};

// =========================================================================
// 🔄 CONTROLADORES DTE 61 / 56 (NOTAS C/D) - VERSIÓN ROBUSTA
// =========================================================================
export const emitirNotaController = async (req, res) => {
    try {
        const datos = req.body;

        console.log(`\n==================================================`);
        console.log(`📥 PETICIÓN DIRECTA PARA EMITIR DTE ${datos.tipo_documento}`);
        console.log(`==================================================`);
        console.log(`👤 RUT Destino: ${datos.rutReceptor}-${datos.dvReceptor}`);
        console.log(`🔗 Afectando al Folio: ${datos?.referencia?.folio}`);

        // Validación Ultra Básica (Solo RUT y Folio)
        if (!datos.rutReceptor || !datos.referencia?.folio) {
            console.error("❌ Petición rechazada: Falta el RUT o el Folio.");
            return res.status(400).json({ 
                ok: false, 
                error: "Faltan datos. Se requiere al menos RUT del cliente y Folio a afectar."
            });
        }
        if (await empresaAjena(req, datos.empresa_id)) {
            return res.status(403).json({ ok: false, error: 'Esa empresa no es de tu organización.' });
        }

        // UNA FACTURA SE ANULA UNA SOLA VEZ · 30-09-2026
        // La 1472 se anuló dos veces (NC 127 el 08-09 y NC 128 el 16-09) y al
        // cliente se le acreditaron $59.500 de más. Nada lo impedía: el robot
        // emitía lo que se le pidiera. Se revisa ANTES de abrir el SII.
        if (Number(datos.tipo_documento) === 61 && String(datos.referencia?.codigo) === '1') {
            const tipoRef = Number(datos.referencia?.tipo_dte) || 33;
            // Solo las notas de ESTA organización: la serie de folios es de cada
            // firma, y la nota que anuló el 1472 de otra no dice nada del nuestro.
            const { rows: previas } = await pool.query(
                `SELECT d.folio, d.fecha_emision FROM documentos_emitidos d
                   LEFT JOIN empresa e ON e.id = d.empresa_id
                  WHERE d.tipo_dte = 61 AND d.cod_ref = 1
                    AND d.folio_ref = $1 AND d.tipo_dte_ref = $2
                    -- Una nota sin empresa no se sabe de quién es: cuenta (mejor
                    -- frenar de más que acreditar dos veces).
                    AND (d.empresa_id IS NULL OR e.organizacion_id IS NOT DISTINCT FROM $3::uuid)
                  ORDER BY d.fecha_emision LIMIT 1`,
                [String(datos.referencia.folio).replace(/\D/g, '') || null, tipoRef, orgDe(req)]);
            if (previas.length) {
                // La fecha del SII se guarda a medianoche UTC: formateada en hora
                // de Chile salía el día anterior. diaDe la toma tal cual.
                const f = (diaDe(previas[0].fecha_emision) || '').split('-').reverse().join('-');
                return res.status(409).json({
                    ok: false,
                    error: `El folio ${datos.referencia.folio} ya fue anulado con la nota de crédito `
                         + `${previas[0].folio} (${f}). Una segunda nota le acreditaría el monto dos veces al cliente.`,
                });
            }
        }

        // Llamamos al robot de Puppeteer directamente
        const sii = await tomarSiiPara(req, res, `nota ${datos.tipo_documento}`);
        if (!sii) return;

        console.log(`🚀 Iniciando motor Puppeteer en modo directo...`);
        try {
        const resultado = await conReintentos(`Nota ${datos.tipo_documento}`,
            () => emitirNotaCDPuppeteer({ ...datos, organizacion_id: orgDe(req) }, sii.credenciales));
        await registrar(req, {
            modulo: 'facturacion', accion: 'emitir_nota',
            entidad: 'documento', entidadId: resultado?.folio || null,
            descripcion: `Nota ${datos.tipo_documento} a ${datos.rutReceptor}-${datos.dvReceptor}, afecta folio ${datos?.referencia?.folio}`,
            resultado: resultado?.ok ? 'ok' : 'error',
            detalle: { tipoDte: datos.tipo_documento, folioAfectado: datos?.referencia?.folio },
        });

        if (resultado && resultado.ok) {
            // LA NOTA SE APLICA AL COBRO EN EL MOMENTO · 29-09-2026
            // Antes quedaba esperando el barrido de cada 30 minutos: se anulaba
            // la factura de PROHOME y al ir a facturar seguía saliendo como
            // morosa. El barrido se mantiene para las notas que llegan por
            // otro camino (sincronización con el SII).
            try { await sincronizarAnulaciones(req.user?.organizacionId || null); }
            catch (e) { console.error('⚠️ La nota se emitió pero no se aplicó al cobro todavía:', e.message); }
            return res.status(200).json(resultado);
        } else {
            throw new Error("Falla desconocida dentro del robot.");
        }
        } finally {
            soltarCuenta(sii.clave);
        }

    } catch (error) {
        console.error("❌ Error en emitirNotaController:", error.message);
        return res.status(500).json(respuestaFalloEmision(error));
    }
};

// ==========================================
// CONTROLADORES ORIGINALES (MANTENIDOS INTACTOS)
// ==========================================

export const emitirDTE = async (req, res) => {
  try {
    const { dteJson } = req.body;
    const empresaId = req.empresaId;
    
    console.log('--- Nueva Petición de Emisión DTE ---');
    console.log('Empresa ID:', empresaId);

    if (!empresaId) {
      return res.status(400).json({ ok: false, error: 'No se ha seleccionado una empresa activa.' });
    }

    if (!dteJson || !dteJson.Encabezado) {
       return res.status(400).json({ ok: false, error: 'Datos de DTE inválidos o incompletos' });
    }

    const receptor = dteJson.Encabezado.Receptor;

    console.log('Iniciando emisión en SII...');
    const resultSii = await siiBase.emitirDTE(dteJson);
    
    if (!resultSii || !resultSii.ok) {
       return res.status(500).json({ ok: false, error: resultSii?.error || 'Error desconocido' });
    }

    const numeroDocumento = resultSii.numeroDocumento || resultSii.folio;

    let clienteId = null;
    try {
        const rutReceptorCompleto = receptor.RUTRecep || '';
        const rutReceptor = rutReceptorCompleto.split('-')[0];
        
        const reqCliente = {
            empresaId: empresaId,
            body: {
                rut: rutReceptor,
                nombre: receptor.RznSocRecep || 'Sin Razón Social',
                email: receptor.Contacto || '',
                tipo_cliente: 'empresa'
            }
        };

        const resCliente = {
             status: (code) => ({
                 json: (data) => {
                     if (code === 201 || code === 200) clienteId = data.id || data.cliente?.id;
                 }
             })
        };
        
        await crear_cliente(reqCliente, resCliente);
    } catch(err) {
         console.warn('Advertencia: No se pudo registrar el cliente en el CRM.', err);
    }
    
     let downloadUrl = resultSii.downloadUrl;
     let fileName = resultSii.fileName;
     
     if(!downloadUrl && numeroDocumento && dteJson.Encabezado.IdDoc.TipoDTE) {
          try{
               const reqPDF = { body: { rutEmisor: dteJson.Encabezado.Emisor.RUTEmisor, tipoDocumento: dteJson.Encabezado.IdDoc.TipoDTE, folio: numeroDocumento } }
               const resPDF = { json: (data) => data, status: () => resPDF }
               const pdfResult = await siiBase.obtenerPDF(reqPDF, resPDF);
               if(pdfResult && pdfResult.ok){
                    downloadUrl = pdfResult.downloadUrl;
                    fileName = pdfResult.fileName;
               }
          }catch(err){}
     }

    try {
       const montoTotalStr = dteJson.Detalle?.PrcItem || dteJson.Encabezado?.Totales?.MntTotal || '0';
       const montoTotal = utils.parseSiiMonto(montoTotalStr);

       const documentoData = {
           empresa_id: empresaId,
           tipo_documento_id: 33, 
           numero_documento: numeroDocumento,
           // Hoy en Chile: toISOString() es UTC y desde las 20/21 h ya da mañana.
           fecha_emision: dteJson.Encabezado.IdDoc.FchEmis || new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' }),
           receptor_rut: receptor.RUTRecep || '',
           receptor_razon_social: receptor.RznSocRecep || 'Sin Razón Social',
           monto_neto: montoTotal, 
           monto_exento: 0,
           monto_iva: Math.round(montoTotal * 0.19),
           monto_total: Math.round(montoTotal * 1.19),
           archivo_xml: resultSii.xml || '',
           archivo_pdf: fileName || '',
           estado: 'Emitido'
       };

       // Antes esto llamaba a `API_DTE.guardarDocumentoEmitido`, que NO EXISTE:
       // reventaba con un TypeError que el catch de abajo se tragaba, así que
       // ningún documento emitido por esta ruta se guardaba. Ahora se inserta
       // con los nombres reales de la tabla `documentos_emitidos`.
       await pool.query(
           `INSERT INTO documentos_emitidos
               (id, empresa_id, rut_cliente, razon_social_cliente, tipo_dte, folio,
                monto_neto, monto_iva, monto_total, fecha_emision, url_pdf)
            VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
           [
               documentoData.empresa_id,
               documentoData.receptor_rut,
               documentoData.receptor_razon_social,
               33,
               documentoData.numero_documento,
               documentoData.monto_neto,
               documentoData.monto_iva,
               documentoData.monto_total,
               documentoData.fecha_emision,
               documentoData.archivo_pdf || null,
           ]
       );
    } catch (err) {
        console.error('Error Crítico: Fallo al guardar el documento:', err);
    }

    return res.status(200).json({
      ok: true, mensaje: 'DTE emitido', numeroDocumento, downloadUrl, fileName, siiData: resultSii
    });

  } catch (error) {
    return res.status(500).json({ ok: false, error: mensajeSeguro(error) });
  }
};

export const getDtesEmitidos = async (req, res) => {
    try {
        const result = await siiBase.getDtes(req.body);
        if (result.ok) res.json(result); else res.status(500).json(result);
    } catch (error) {
        res.status(500).json({ ok: false, error: mensajeSeguro(error) });
    }
};

export const testConnection = async (req, res) => {
    try { res.json(await siiBase.testConexion()); } 
    catch (error) { res.status(500).json({ ok: false, error: mensajeSeguro(error) }); }
}

export const loginDTE = async (req, res) => {
    try {
        const { rut, clave } = req.body;
        if (!rut || !clave) return res.status(400).json({ ok: false, error: "RUT y clave obligatorios." });
        const result = await siiBase.loginDTE(rut, clave);
        if (result.ok) return res.status(200).json(result); else return res.status(401).json(result);
    } catch (error) {
        return res.status(500).json({ ok: false, error: "Error interno en login." });
    }
};

export const checkSIIStatus = async (req, res) => {
    try { res.status(200).json(await siiBase.checkSIIStatus()); } 
    catch (error) { res.status(500).json({ ok: false, error: "No se pudo verificar el estado." }); }
};

export const getSessionData = async (req, res) => {
    try { res.status(200).json({ ok: true, data: await siiBase.getSessionData() }); } 
    catch (error) { res.status(500).json({ ok: false, error: "Error de sesión." }); }
};

export const verificarSesion = async (req, res) => {
    try { res.json(await siiBase.verificarSesion()); } 
    catch (error) { res.status(500).json({ ok: false, error: mensajeSeguro(error) }); }
};

export const cerrarSesion = async (req, res) => {
    try { res.json(await siiBase.cerrarSesion()); } 
    catch (error) { res.status(500).json({ ok: false, error: mensajeSeguro(error) }); }
};

export const obtenerPDF = async (req, res) => {
     try {
          const result = await siiBase.obtenerPDF(req.body);
          if (result.ok) res.json(result); else res.status(500).json(result);
     } catch (error) { res.status(500).json({ ok: false, error: mensajeSeguro(error) }); }
}

export const emitirBoletaHonorarios = async (req, res) => {
     try {
          const result = await siiBase.emitirBoletaHonorarios(req.body);
          if(result.ok) res.json(result); else res.status(500).json(result);
     } catch(error) { res.status(500).json({ ok: false, error: mensajeSeguro(error) }); }
}

// `getHistorialController` se quitó el 30-09-2026: usaba un cliente `supabase`
// que no se importaba (siempre 500), no tenía ruta y no revisaba el alcance de
// la empresa pedida. El historial real es GET /dte-consulta (dteConsulta).

export const obtenerProgresoMasivoController = (req, res) => {
    res.status(200).json(estadoRobot);
};


// ============================================================================
// FACTURAS EMITIDAS SIN COBRO QUE LAS PERSIGA
// ----------------------------------------------------------------------------
// Una factura que existe en el SII pero no en `cobro_mensual` es invisible para
// la cobranza: no vence el día 5, no sale en el recordatorio de pago y no
// cuenta en «por cobrar». Está facturada y nadie la persigue.
//
// El endpoint NO filtra por mes a propósito. La pantalla de Correo Masivo sí lo
// hace, y por eso el problema se veía repartido —10 en agosto, 1 en septiembre—
// sin que nadie viera las 24 juntas por $2.132.080 (auditoría del 03-09-2026).
//
// Desde el 04-09-2026 las facturas nuevas crean su cobro solas
// (src/utils/cobroDeFactura.js). Esto queda como control: si el número vuelve a
// subir, algún camino de facturación se saltó ese paso.
// ============================================================================
export const facturasSinCobro = async (req, res) => {
    try {
        const meses = Math.min(Math.max(parseInt(req.query.meses, 10) || 6, 1), 24);
        const { rows } = await pool.query(
            `SELECT d.folio,
                    d.fecha_emision::date                       AS "fechaEmision",
                    d.monto_total                               AS "montoTotal",
                    d.tipo_dte                                  AS "tipoDte",
                    COALESCE(e.razon_social, d.razon_social_cliente, '(sin vincular)') AS "razonSocial",
                    e.id                                        AS "empresaId",
                    (e.activo AND e.en_cartera IS NOT FALSE)    AS "empresaActiva",
                    e.email_corporativo                         AS "correo",
                    -- El día 5 del mes siguiente, la misma regla del ciclo.
                    (date_trunc('month', d.fecha_emision) + INTERVAL '1 month'
                                                          + INTERVAL '4 days')::date AS "vence",
                    -- Si ese mes YA tenía un cobro con otro folio, esta factura
                    -- es trabajo EXTRA: el dato cambia qué hacer con ella.
                    EXISTS (SELECT 1 FROM cobro_mensual c
                             WHERE c.empresa_id = d.empresa_id
                               AND c.periodo = date_trunc('month', d.fecha_emision)::date)
                                                                AS "esExtra"
               FROM documentos_emitidos d
               LEFT JOIN empresa e ON e.id = d.empresa_id
              WHERE d.tipo_dte IN (33, 34)
                AND d.fecha_emision >= (now() AT TIME ZONE 'America/Santiago')::date - ($1 || ' months')::interval
                -- SOLO LAS DE TU ORGANIZACIÓN · 03-10-2026
                -- Antes el listado (y su total en pesos) traía las facturas de
                -- todas las firmas, con razón social y correo del cliente ajeno.
                -- Y como el folio se cruzaba solo, el cobro de otra firma con el
                -- mismo número escondía una factura propia sin cobro.
                AND (d.empresa_id IS NULL OR e.organizacion_id IS NOT DISTINCT FROM $2::uuid)
                AND NOT EXISTS (SELECT 1 FROM cobro_mensual c
                                 WHERE TRIM(c.folio) = d.folio::text
                                   AND c.organizacion_id IS NOT DISTINCT FROM $2::uuid)
                -- Una anulada con nota de crédito no se persigue, con razón.
                -- Antes bastaba CUALQUIER nota con ese folio de referencia, aunque
                -- anulara una exenta o fuera de otra firma.
                AND NOT EXISTS (SELECT 1 FROM documentos_emitidos nc
                                  LEFT JOIN empresa ne ON ne.id = nc.empresa_id
                                 WHERE nc.tipo_dte = 61
                                   AND nc.folio_ref::text = d.folio::text
                                   AND (nc.tipo_dte_ref IS NULL OR nc.tipo_dte_ref = d.tipo_dte)
                                   AND (nc.empresa_id IS NULL OR ne.organizacion_id IS NOT DISTINCT FROM $2::uuid))
              ORDER BY d.fecha_emision DESC`,
            [String(meses), orgDe(req)]
        );

        const total = rows.reduce((a, r) => a + Number(r.montoTotal || 0), 0);
        return res.json({
            ok: true,
            total: rows.length,
            monto: total,
            vencidas: rows.filter(r => new Date(r.vence) < new Date()).length,
            deActivas: rows.filter(r => r.empresaActiva).length,
            facturas: rows,
        });
    } catch (error) {
        console.error('❌ Error listando facturas sin cobro:', error.message);
        return res.status(500).json({ ok: false, error: 'No se pudo cargar el listado.' });
    }
};
