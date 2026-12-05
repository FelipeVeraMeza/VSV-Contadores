// ============================================================================
// GASTOS MENORES · la bandeja del contador · 10-11-2026
// ----------------------------------------------------------------------------
// «Los gastos se deben contabilizar automático (obvio que se debe autorizar por
//  el contador y ahí contabilizar) una vez el cliente suba la planilla» (Víctor).
//
// El cliente sube la planilla desde su Inicio (portalAgenda.controllers.js) y
// queda como ENVÍO pendiente, con la cuenta propuesta de cada gasto según su
// concepto (src/lib/gastosMenores.js · CONCEPTOS). Acá, en Contabilidad →
// Gastos menores, el contador:
//   · ve el envío con sus gastos, las fotos de las boletas y la cuenta propuesta;
//   · puede cambiar la cuenta de cualquier gasto;
//   · elige con qué se pagó (Caja, Fondos a rendir o el socio);
//   · AUTORIZA → se generan los asientos, uno por mes, cuadrados, en el libro
//     de la empresa del cliente (clase 'auxiliar', como honorarios y retiros).
//     Después siguen el circuito de aprobación de siempre (Centralización).
//   · o RECHAZA con un motivo → al cliente le llega un correo para corregir.
//
// Todo en una transacción: o quedan los asientos y el envío contabilizado, o
// nada. Un envío ya contabilizado o rechazado no se vuelve a tocar.
// ============================================================================
import { pool } from '../database/db.js';
import { registrar } from '../utils/bitacora.js';
import { empresaPermitida } from '../utils/scope.js';
import { crearAsientoAuxiliar } from '../utils/asientosAuxiliares.js';
import { asientosDeGastos, CONCEPTOS, CONTRAPARTIDAS, CUENTAS_DE_GASTO, CUENTA_SIN_RESPALDO } from '../lib/gastosMenores.js';
import { enviarCorreo } from '../utils/mailer.js';
import { perfilDe, armarRemitente, armarHtml, cuotaDelDia } from './correos.controllers.js';
import { correoDeRespuesta } from '../utils/responsablePorDefecto.js';
import { correoDelCliente } from '../utils/avisoReunionCliente.js';
import { escaparValor } from '../utils/htmlCorreo.js';

const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clp = (v) => `$${Math.round(Number(v) || 0).toLocaleString('es-CL')}`;
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const nombreMes = (m) => `${MESES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

class ErrorHttp extends Error { constructor(status, mensaje) { super(mensaje); this.status = status; } }
const responder = (res, e, contexto) => {
    if (e instanceof ErrorHttp) return res.status(e.status).json({ success: false, message: e.message });
    console.error(`❌ Gastos menores · ${contexto}:`, e.message);
    return res.status(500).json({ success: false, message: 'No se pudo completar la operación.' });
};

// Las tablas las crea la migración 2026-11-10_gastos_menores.sql. Sin ellas,
// la bandeja lo dice en vez de reventar.
let tablasListas = false;
export const hayTablasGastos = async (q = pool) => {
    if (tablasListas) return true;
    const { rows: [r] } = await q.query(`SELECT to_regclass('public.gasto_menor_envio') IS NOT NULL AS ok`);
    tablasListas = r?.ok === true;
    return tablasListas;
};
const exigirTablas = async () => {
    if (!await hayTablasGastos()) throw new ErrorHttp(503, 'Falta aplicar la migración de gastos menores (2026-11-10_gastos_menores.sql).');
};

/** El envío, si es de una empresa que este usuario puede tocar. */
const envioPermitido = async (req, id, q = pool, { bloquear = false } = {}) => {
    if (!ES_UUID.test(String(id || ''))) throw new ErrorHttp(400, 'Envío inválido.');
    const { rows: [e] } = await q.query(
        `SELECT * FROM gasto_menor_envio WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid ${bloquear ? 'FOR UPDATE' : ''}`,
        [id, req.user?.organizacionId || null]);
    if (!e || !await empresaPermitida(req, e.empresa_id)) throw new ErrorHttp(404, 'No existe ese envío.');
    return e;
};

// GET /api/gastos-menores?empresaId=…&estado=pendiente|todos
export const listarEnvios = async (req, res) => {
    try {
        await exigirTablas();
        const empresaId = String(req.query.empresaId || '');
        if (!ES_UUID.test(empresaId) || !await empresaPermitida(req, empresaId)) throw new ErrorHttp(404, 'Elige una empresa.');
        const soloPendientes = req.query.estado !== 'todos';
        const { rows: envios } = await pool.query(
            `SELECT e.*, (SELECT razon_social FROM empresa WHERE id = e.empresa_id) AS razon_social
               FROM gasto_menor_envio e
              WHERE e.empresa_id = $1 AND e.organizacion_id IS NOT DISTINCT FROM $2::uuid ${soloPendientes ? "AND e.estado = 'pendiente'" : ''}
              ORDER BY (e.estado = 'pendiente') DESC, e.created_at DESC LIMIT 50`,
            [empresaId, req.user?.organizacionId || null]);
        const ids = envios.map((e) => e.id);
        const [gastos, adjuntos, cuentas] = await Promise.all([
            pool.query(`SELECT * FROM gasto_menor WHERE envio_id = ANY($1::uuid[]) ORDER BY fecha, fila`, [ids]),
            pool.query(`SELECT a.id, a.tarea_id, a.nombre, a.mime, a.tamano FROM tarea_adjunto a
                         WHERE a.tarea_id = ANY($1::uuid[]) ORDER BY a.created_at`, [envios.map((e) => e.tarea_id).filter(Boolean)]),
            pool.query(`SELECT codigo, descripcion FROM plan_cuentas
                         WHERE (empresa_id = $1 OR empresa_id IS NULL) AND tipo_cuenta = 'SUBCUENTA' AND codigo LIKE '4%'
                         ORDER BY codigo`, [empresaId]),
        ]);
        return res.json({
            success: true,
            envios: envios.map((e) => ({
                id: e.id, estado: e.estado, archivo: e.archivo, cantidad: e.cantidad, total: Number(e.total),
                enviadoPor: e.enviado_nombre, enviadoAt: e.created_at, tareaId: e.tarea_id,
                revisadoPor: e.revisado_nombre, revisadoAt: e.revisado_at, motivoRechazo: e.motivo_rechazo,
                contrapartida: e.contrapartida, comprobantes: e.comprobante_ids || [],
                gastos: gastos.rows.filter((g) => g.envio_id === e.id).map((g) => ({
                    id: g.id, fila: g.fila, fecha: g.fecha, proveedor: g.proveedor, rut: g.rut_proveedor, concepto: g.concepto,
                    detalle: g.detalle, monto: Number(g.monto), documento: g.documento, respaldo: g.respaldo,
                    cuentaPropuesta: g.cuenta_propuesta, cuentaFinal: g.cuenta_final,
                })),
                adjuntos: adjuntos.rows.filter((a) => a.tarea_id === e.tarea_id).map((a) => ({ id: a.id, nombre: a.nombre, mime: a.mime, tamano: a.tamano })),
            })),
            // Primero las de los conceptos, después el resto de las cuentas de gasto del plan.
            cuentas: [
                ...CUENTAS_DE_GASTO.map((c) => cuentas.rows.find((r) => r.codigo === c)).filter(Boolean),
                ...cuentas.rows.filter((r) => !CUENTAS_DE_GASTO.includes(r.codigo)),
            ].map((r) => ({ codigo: r.codigo, nombre: r.descripcion })),
            contrapartidas: CONTRAPARTIDAS, conceptos: CONCEPTOS, cuentaSinRespaldo: CUENTA_SIN_RESPALDO,
        });
    } catch (e) { return responder(res, e, 'listar'); }
};

// POST /api/gastos-menores/:id/contabilizar   { contrapartida, cuentas: { [gastoId]: '4201-26' } }
export const contabilizarEnvio = async (req, res) => {
    let c;
    try {
        await exigirTablas();
        const contrapartida = String(req.body?.contrapartida || '');
        if (!CONTRAPARTIDAS.some((x) => x.cuenta === contrapartida)) throw new ErrorHttp(400, 'Elige con qué se pagaron los gastos.');
        const cambios = req.body?.cuentas && typeof req.body.cuentas === 'object' ? req.body.cuentas : {};

        c = await pool.connect();
        await c.query('BEGIN');
        const envio = await envioPermitido(req, req.params.id, c, { bloquear: true });
        if (envio.estado !== 'pendiente') throw new ErrorHttp(409, `Ese envío ya está ${envio.estado}.`);
        const { rows: gastos } = await c.query(`SELECT * FROM gasto_menor WHERE envio_id = $1 ORDER BY fecha, fila`, [envio.id]);
        if (!gastos.length) throw new ErrorHttp(409, 'El envío no tiene gastos.');

        const finales = gastos.map((g) => ({ ...g, cuenta: String(cambios[g.id] || g.cuenta_propuesta) }));
        // Toda cuenta tiene que existir en el plan de ESTA empresa (o el base) y ser imputable.
        const codigos = [...new Set([...finales.map((g) => g.cuenta), contrapartida])];
        const { rows: existen } = await c.query(
            `SELECT codigo FROM plan_cuentas WHERE codigo = ANY($1::text[]) AND (empresa_id = $2 OR empresa_id IS NULL) AND tipo_cuenta = 'SUBCUENTA'`,
            [codigos, envio.empresa_id]);
        const faltan = codigos.filter((k) => !existen.some((r) => r.codigo === k));
        if (faltan.length) throw new ErrorHttp(400, `Estas cuentas no existen en el plan o no son imputables: ${faltan.join(', ')}.`);
        const noDeGasto = finales.filter((g) => !g.cuenta.startsWith('4')).map((g) => g.cuenta);
        if (noDeGasto.length) throw new ErrorHttp(400, `Un gasto va a una cuenta de gasto (4…): ${[...new Set(noDeGasto)].join(', ')}.`);

        for (const g of finales) await c.query(`UPDATE gasto_menor SET cuenta_final = $2 WHERE id = $1`, [g.id, g.cuenta]);

        const asientos = asientosDeGastos(finales.map((g) => ({ fecha: g.fecha instanceof Date ? g.fecha.toISOString().slice(0, 10) : String(g.fecha).slice(0, 10),
            monto: Number(g.monto), cuenta: g.cuenta, rut: g.rut_proveedor })), contrapartida);
        const usuario = { nombre: req.user?.nombre || null, usuarioId: req.user?.usuarioId || null };
        const creados = [];
        for (const a of asientos) {
            // Sin «#» en la glosa: Recaudaciones/Pagos toman «#folio» como contabilizado.
            const comp = await crearAsientoAuxiliar(c, {
                empId: envio.empresa_id, fecha: a.fecha, tipo: 'EGRESO',
                glosa: `Gastos menores de ${nombreMes(a.mes)} — ${a.cantidad} gasto${a.cantidad === 1 ? '' : 's'} sin factura (planilla del cliente)`,
                rut: null, lineas: a.lineas, usuario,
            });
            creados.push({ ...comp, mes: a.mes, total: a.total });
        }
        await c.query(
            `UPDATE gasto_menor_envio SET estado = 'contabilizado', contrapartida = $2, comprobante_ids = $3::uuid[],
                    revisado_por = $4, revisado_nombre = $5, revisado_at = now() WHERE id = $1`,
            [envio.id, contrapartida, creados.map((x) => x.id), usuario.usuarioId, usuario.nombre]);
        if (envio.tarea_id) {
            await c.query(`UPDATE tarea SET estado = 'completada', completed_at = now(), updated_at = now() WHERE id = $1 AND estado <> 'completada'`, [envio.tarea_id]);
            await c.query(
                `INSERT INTO tarea_comentario (tarea_id, usuario_id, usuario_nombre, texto) VALUES ($1, $2, $3, $4)`,
                [envio.tarea_id, usuario.usuarioId, usuario.nombre,
                 `Contabilizado: ${creados.map((x) => `comprobante N° ${x.numero} (${nombreMes(x.mes)}, ${clp(x.total)})`).join(' · ')}.`]);
        }
        await c.query('COMMIT');
        c.release(); c = null;

        await registrar(req, {
            modulo: 'contabilidad', accion: 'contabilizar_gastos_menores', entidad: 'gasto_menor_envio', entidadId: envio.id,
            descripcion: `Autorizó y contabilizó ${gastos.length} gastos menores por ${clp(envio.total)} · comprobantes ${creados.map((x) => `N° ${x.numero}`).join(', ')}`,
            detalle: { empresaId: envio.empresa_id, contrapartida, comprobantes: creados },
        }).catch(() => {});
        return res.json({ success: true, comprobantes: creados.map((x) => ({ id: x.id, numero: x.numero, mes: x.mes, total: x.total })) });
    } catch (e) {
        if (c) { await c.query('ROLLBACK').catch(() => {}); c.release(); }
        return responder(res, e, 'contabilizar');
    }
};

/** El correo de rechazo. Puro: lo prueba la suite. */
export const correoRechazoGastos = ({ razonSocial, archivo, enviadoAt, motivo }) => ({
    asunto: `Tu planilla de gastos menores necesita una corrección – ${razonSocial}`,
    cuerpo: `
<p>Estimados <strong>${escaparValor(razonSocial)}</strong>:</p>
<p>Revisamos la planilla de gastos menores${archivo ? ` «${escaparValor(archivo)}»` : ''}${enviadoAt ? ` que nos enviaron el ${escaparValor(new Date(enviadoAt).toLocaleDateString('es-CL', { timeZone: 'America/Santiago' }))}` : ''} y antes de registrarla necesitamos que corrijan lo siguiente:</p>
<blockquote style="margin:8px 0 16px;padding:8px 12px;border-left:3px solid #d97706;background:#fffbeb;color:#78350f">${escaparValor(motivo).replace(/\n/g, '<br>')}</blockquote>
<p>Cuando la tengan lista, vuelvan a enviarla desde su cuenta: <strong>Inicio → Gastos menores → Enviar planilla</strong>. Si tienen dudas, respondan este correo.</p>
<p>Saludos cordiales,<br>Equipo Simple Pyme</p>`,
});

// POST /api/gastos-menores/:id/rechazar   { motivo }
export const rechazarEnvio = async (req, res) => {
    try {
        await exigirTablas();
        const motivo = String(req.body?.motivo || '').trim().slice(0, 1000);
        if (motivo.length < 5) throw new ErrorHttp(400, 'Escribe qué tiene que corregir el cliente (lo va a leer él).');
        const envio = await envioPermitido(req, req.params.id);
        if (envio.estado !== 'pendiente') throw new ErrorHttp(409, `Ese envío ya está ${envio.estado}.`);
        const { rowCount } = await pool.query(
            `UPDATE gasto_menor_envio SET estado = 'rechazado', motivo_rechazo = $2, revisado_por = $3, revisado_nombre = $4, revisado_at = now()
              WHERE id = $1 AND estado = 'pendiente'`, [envio.id, motivo, req.user?.usuarioId || null, req.user?.nombre || null]);
        if (!rowCount) throw new ErrorHttp(409, 'Ese envío cambió mientras lo revisabas.');
        if (envio.tarea_id) {
            await pool.query(`INSERT INTO tarea_comentario (tarea_id, usuario_id, usuario_nombre, texto) VALUES ($1, $2, $3, $4)`,
                [envio.tarea_id, req.user?.usuarioId || null, req.user?.nombre || null, `Rechazado, se le pidió al cliente que corrija: ${motivo}`]).catch(() => {});
            await pool.query(`UPDATE tarea SET estado = 'cancelada', updated_at = now() WHERE id = $1 AND estado IN ('pendiente','en_proceso','en_revision')`, [envio.tarea_id]).catch(() => {});
        }
        const aviso = await avisarRechazo({ req, envio, motivo });
        await registrar(req, {
            modulo: 'contabilidad', accion: 'rechazar_gastos_menores', entidad: 'gasto_menor_envio', entidadId: envio.id,
            descripcion: `Rechazó la planilla de gastos menores (${envio.cantidad} gastos por ${clp(envio.total)}): ${motivo.slice(0, 120)}`,
            detalle: { empresaId: envio.empresa_id, aviso },
        }).catch(() => {});
        return res.json({ success: true, aviso });
    } catch (e) { return responder(res, e, 'rechazar'); }
};

async function avisarRechazo({ req, envio, motivo, enviar = enviarCorreo }) {
    try {
        const para = await correoDelCliente(envio.enviado_por, envio.empresa_id);
        if (!para) return { enviado: false, motivo: 'el cliente no tiene correo registrado' };
        const org = req.user?.organizacionId || null;
        if ((await cuotaDelDia(org)).quedan < 1) return { enviado: false, motivo: 'se acabó la cuota de correos de hoy' };
        const { rows: [e] } = await pool.query('SELECT razon_social FROM empresa WHERE id = $1', [envio.empresa_id]);
        const { asunto, cuerpo } = correoRechazoGastos({ razonSocial: e?.razon_social || '', archivo: envio.archivo, enviadoAt: envio.created_at, motivo });
        const perfil = await perfilDe(req.user?.usuarioId);
        const replyTo = await correoDeRespuesta(perfil, org);
        await enviar({ to: para, subject: asunto, html: armarHtml(cuerpo, '', null, null), from: armarRemitente(perfil), ...(replyTo ? { replyTo } : {}),
            registro: { tipo: 'automatico', organizacionId: org, empresaId: envio.empresa_id, razonSocial: e?.razon_social || null, guardarCuerpo: true } });
        return { enviado: true, para };
    } catch (err) {
        console.error('⚠️ Gastos menores · aviso de rechazo:', err.message);
        return { enviado: false, motivo: 'el proveedor de correo no lo aceptó' };
    }
}
