// ============================================================================
// PORTAL DEL CLIENTE · primera versión (28-10-2026)
// ----------------------------------------------------------------------------
// Lo que ve un usuario con rol Cliente, y nada más (el candado general está en
// middleware/auth.js: al Cliente se le niega toda ruta fuera de /api/portal).
//
//   · Inicio      — compras y ventas del período, del libro de SU empresa.
//   · Mi empresa  — su ficha: plan contratado y sus facturas con Simple Pyme.
//   · Facturas    — sus últimas 20 facturas emitidas, y emitir una nueva.
//
// SUS EMPRESAS son las de `audita`: un representante legal puede tener varias.
// Cada endpoint que recibe una empresa pasa por `empresaDelPortal`, que exige
// que sea suya y que no sea la de la firma.
//
// EMITIR usa el mismo robot que la oficina (factura_manual.mjs) en «modo
// portal»: la emisora es la empresa del cliente, con las claves del SII del
// propio cliente (nunca las de la firma), y el documento se guarda en el libro
// de SU empresa. Ver `datos.portal` en el robot.
// ============================================================================
import { pool } from '../database/db.js';
import { decrypt } from '../utils/crypto.js';
import { empresaPermitida } from '../utils/scope.js';
import { cleanRut, validateRut } from '../lib/rut.js';
import { saldoDeCobro } from '../lib/montosCobro.js';
import { registrar } from '../utils/bitacora.js';
import { credencialesParaFacturar, describirCredenciales } from '../utils/credencialesFacturacion.js';
import { claveDeCuenta, cuentaOcupada, tomarCuenta, soltarCuenta, motivoOcupada } from '../utils/candadoSii.js';
import { emitirFacturaPuppeteer, estadoFacturaManual } from '../components/facturacion/scripts/factura_manual.mjs';

// Cuántas facturas muestra el historial del portal.
export const LIMITE_HISTORIAL = 20;

// Mismo criterio que el panel de inicio de la oficina (dashboard.controllers.js):
// la nota de crédito (61) resta, la de débito (56) suma.
const CON_SIGNO = (col) => `COALESCE(SUM(CASE WHEN d.tipo_dte = 61 THEN -d.${col} ELSE d.${col} END), 0)::float8`;
const TIPOS = `d.tipo_dte IN (33, 34, 39, 41, 46, 56, 61)`;
const RE_PERIODO = /^(\d{4})-(0[1-9]|1[0-2])$/;

const mesDeChileHoy = () => {
    const hoy = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Santiago' }));
    return `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
};

const mesAnterior = (periodo) => {
    const [a, m] = periodo.split('-').map(Number);
    return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`;
};

const rutLegible = (cifrado) => {
    try { return cifrado ? cleanRut(String(decrypt(cifrado) || '')) : ''; } catch { return ''; }
};

/**
 * La empresa, si es del cliente de la sesión. null = 404, nunca "sin filtro".
 * La principal (la firma) queda fuera aunque alguien la asigne por error.
 */
const empresaDelPortal = async (req, empresaId) => {
    if (!await empresaPermitida(req, empresaId)) return null;
    const { rows: [e] } = await pool.query(
        `SELECT id, razon_social, rut_encrypted, giro, regimen_tributario, email_corporativo,
                telefono_corporativo, nombre_rep, estado_f29, estado_f29_periodo, impuesto_pagar,
                es_principal, es_prueba
           FROM empresa WHERE id = $1`, [empresaId]);
    if (!e || e.es_principal === true) return null;
    return e;
};

const noEsTuya = (res) => res.status(404).json({ success: false, message: 'Esa empresa no está en tu cuenta.' });

// ── GET /api/portal/empresas ────────────────────────────────────────────────
export const misEmpresas = async (req, res) => {
    try {
        const { rows } = await pool.query(
            `SELECT e.id, e.razon_social, e.rut_encrypted, e.giro
               FROM empresa e
               JOIN audita a ON a.empresa_id = e.id AND a.usuario_id = $1
              WHERE e.organizacion_id IS NOT DISTINCT FROM $2::uuid
                AND e.es_principal IS NOT TRUE
              ORDER BY e.razon_social`,
            [req.user.usuarioId, req.user.organizacionId || null]);
        return res.json({
            success: true,
            empresas: rows.map(e => ({ id: e.id, razonSocial: e.razon_social, rut: rutLegible(e.rut_encrypted), giro: e.giro })),
        });
    } catch (error) {
        console.error('❌ Portal · mis empresas:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudieron cargar tus empresas.' });
    }
};

// ── GET /api/portal/empresas/:id/resumen?periodo=YYYY-MM ────────────────────
// El panel de inicio: ventas y compras del período contra el mes anterior, los
// últimos seis meses, quiénes le compran y a quién le compra.
export const resumen = async (req, res) => {
    const empresa = await empresaDelPortal(req, req.params.id).catch(() => null);
    if (!empresa) return noEsTuya(res);

    const periodo = RE_PERIODO.test(String(req.query.periodo || '')) ? req.query.periodo : mesDeChileHoy();
    const anterior = mesAnterior(periodo);
    const MES = (n) => `date_trunc('month', d.fecha_emision) = to_date($${n}, 'YYYY-MM')`;

    try {
        const totales = (tabla) => pool.query(
            `SELECT to_char(date_trunc('month', d.fecha_emision), 'YYYY-MM') AS mes,
                    ${CON_SIGNO('monto_neto')} AS neto, ${CON_SIGNO('monto_iva')} AS iva,
                    ${CON_SIGNO('monto_total')} AS total,
                    COUNT(*) FILTER (WHERE d.tipo_dte <> 61)::int AS documentos
               FROM ${tabla} d
              WHERE d.empresa_id = $1 AND ${TIPOS}
                AND d.fecha_emision >= (to_date($2, 'YYYY-MM') - interval '5 months')
                AND d.fecha_emision <  (to_date($2, 'YYYY-MM') + interval '1 month')
              GROUP BY 1`, [empresa.id, periodo]);

        const principales = (tabla, rut, nombre) => pool.query(
            `SELECT d.${rut} AS rut, MAX(d.${nombre}) AS nombre, ${CON_SIGNO('monto_neto')} AS neto,
                    COUNT(*)::int AS documentos
               FROM ${tabla} d
              WHERE d.empresa_id = $1 AND ${TIPOS} AND ${MES(2)}
              GROUP BY d.${rut} ORDER BY neto DESC LIMIT 5`, [empresa.id, periodo]);

        const [ventas, compras, clientes, proveedores, carga] = await Promise.all([
            totales('documentos_emitidos_empresa'),
            totales('documentos_recibidos_empresa'),
            principales('documentos_emitidos_empresa', 'rut_cliente', 'razon_social_cliente'),
            principales('documentos_recibidos_empresa', 'rut_proveedor', 'razon_social_proveedor'),
            pool.query(
                `SELECT GREATEST(
                    (SELECT MAX(created_at) FROM documentos_emitidos_empresa WHERE empresa_id = $1),
                    (SELECT MAX(created_at) FROM documentos_recibidos_empresa WHERE empresa_id = $1)) AS ultima`,
                [empresa.id]),
        ]);

        const vacio = { neto: 0, iva: 0, total: 0, documentos: 0 };
        const porMes = (r) => Object.fromEntries(r.rows.map(x => [x.mes, {
            neto: Math.round(x.neto), iva: Math.round(x.iva), total: Math.round(x.total), documentos: x.documentos,
        }]));
        const v = porMes(ventas), c = porMes(compras);

        // Los seis meses terminados en el período, en orden.
        const meses = [];
        for (let i = 0, p = periodo; i < 6; i++, p = mesAnterior(p)) meses.unshift(p);

        const ventasMes = v[periodo] || vacio, comprasMes = c[periodo] || vacio;
        return res.json({
            success: true,
            periodo, anterior,
            ventas: { mes: ventasMes, anterior: v[anterior] || vacio },
            compras: { mes: comprasMes, anterior: c[anterior] || vacio },
            // Débito menos crédito. Es una estimación: el F29 suma PPM, remanente
            // y retenciones que no están en los libros.
            ivaEstimado: ventasMes.iva - comprasMes.iva,
            serie: meses.map(m => ({ mes: m, ventas: (v[m] || vacio).neto, compras: (c[m] || vacio).neto })),
            principalesClientes: clientes.rows.map(r => ({ rut: r.rut, nombre: r.nombre, neto: Math.round(r.neto), documentos: r.documentos })),
            principalesProveedores: proveedores.rows.map(r => ({ rut: r.rut, nombre: r.nombre, neto: Math.round(r.neto), documentos: r.documentos })),
            f29: { estado: empresa.estado_f29 || null, periodo: empresa.estado_f29_periodo || null },
            datosAl: carga.rows[0]?.ultima || null,
        });
    } catch (error) {
        console.error('❌ Portal · resumen:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo armar el resumen.' });
    }
};

// ── GET /api/portal/empresas/:id/ficha ──────────────────────────────────────
// El «CRM» del cliente: sus datos, su plan y su cuenta con Simple Pyme. Nada de
// lo interno de la oficina (notas, bitácora, responsable, alertas).
export const ficha = async (req, res) => {
    const empresa = await empresaDelPortal(req, req.params.id).catch(() => null);
    if (!empresa) return noEsTuya(res);

    try {
        const [planes, cobros] = await Promise.all([
            pool.query(
                `SELECT p.nombre, p.periodicidad, ep.precio_pactado, ep.fecha_inicio
                   FROM empresa_plan ep JOIN plan p ON p.id = ep.plan_id
                  WHERE ep.empresa_id = $1 AND (ep.fecha_termino IS NULL OR ep.fecha_termino >= CURRENT_DATE)
                  ORDER BY ep.principal DESC NULLS LAST, ep.created_at`, [empresa.id]),
            pool.query(
                `SELECT cm.periodo, cm.folio, cm.tipo_dte, cm.estado, cm.fecha_emision, cm.fecha_vencimiento,
                        cm.fecha_pago, cm.monto_esperado, cm.monto_facturado, cm.monto_anulado,
                        COALESCE((SELECT SUM(a.monto) FROM cobro_abono a WHERE a.cobro_id = cm.id), 0) AS monto_pagado
                   FROM cobro_mensual cm
                  WHERE cm.empresa_id = $1 AND cm.es_prueba IS NOT TRUE
                    AND cm.estado IN ('PENDIENTE_PAGO', 'PAGADA', 'PENDIENTE_RECIBO')
                  ORDER BY cm.fecha_emision DESC NULLS LAST, cm.periodo DESC
                  LIMIT 12`, [empresa.id]),
        ]);

        const facturas = cobros.rows.map(c => {
            const s = saldoDeCobro({
                montoEsperado: c.monto_esperado, montoFacturado: c.monto_facturado,
                montoAnulado: c.monto_anulado, tipoDte: c.tipo_dte, estado: c.estado, montoPagado: c.monto_pagado,
            });
            return {
                periodo: c.periodo, folio: c.folio, estado: c.estado,
                fechaEmision: c.fecha_emision, fechaVencimiento: c.fecha_vencimiento, fechaPago: c.fecha_pago,
                total: s.bruto, pagado: s.pagado, falta: s.falta,
            };
        });

        return res.json({
            success: true,
            empresa: {
                id: empresa.id, razonSocial: empresa.razon_social, rut: rutLegible(empresa.rut_encrypted),
                giro: empresa.giro, regimen: empresa.regimen_tributario,
                email: empresa.email_corporativo, telefono: empresa.telefono_corporativo,
                representante: empresa.nombre_rep,
            },
            planes: planes.rows.map(p => ({ nombre: p.nombre, periodicidad: p.periodicidad, precio: Number(p.precio_pactado) || null, desde: p.fecha_inicio })),
            facturas,
            deuda: facturas.reduce((t, f) => t + (f.estado === 'PENDIENTE_PAGO' ? f.falta : 0), 0),
        });
    } catch (error) {
        console.error('❌ Portal · ficha:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo cargar la ficha.' });
    }
};

// ── GET /api/portal/empresas/:id/facturas ───────────────────────────────────
export const historial = async (req, res) => {
    const empresa = await empresaDelPortal(req, req.params.id).catch(() => null);
    if (!empresa) return noEsTuya(res);

    try {
        const { rows } = await pool.query(
            `SELECT tipo_dte, folio, fecha_emision, rut_cliente, razon_social_cliente,
                    monto_neto, monto_iva, monto_total
               FROM documentos_emitidos_empresa
              WHERE empresa_id = $1
              ORDER BY fecha_emision DESC NULLS LAST, folio DESC
              LIMIT ${LIMITE_HISTORIAL}`, [empresa.id]);
        return res.json({
            success: true,
            limite: LIMITE_HISTORIAL,
            facturas: rows.map(r => ({
                tipoDte: r.tipo_dte, folio: Number(r.folio), fechaEmision: r.fecha_emision,
                rutReceptor: r.rut_cliente, receptor: r.razon_social_cliente,
                neto: Math.round(Number(r.monto_neto) || 0), iva: Math.round(Number(r.monto_iva) || 0),
                total: Math.round(Number(r.monto_total) || 0),
            })),
        });
    } catch (error) {
        console.error('❌ Portal · historial:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo cargar el historial.' });
    }
};

// ── POST /api/portal/empresas/:id/facturas ──────────────────────────────────
// Emite una factura afecta (33) a nombre de la empresa del cliente.
//
// Quién está emitiendo en el portal ahora mismo. El robot manual lleva un solo
// estado de progreso (`estadoFacturaManual`) para todo el servidor, así que se
// emite de a una: si alguien —la oficina u otro cliente— ya está emitiendo con
// él, se responde «ocupado» en vez de mezclar las dos.
let emisionPortal = null;   // { usuarioId, empresaId }

const INTENTOS = 2;
const ESPERA_REINTENTO_MS = 8000;
const PRECIO_MAXIMO = 999_999_999;

export const emitirFactura = async (req, res) => {
    const empresa = await empresaDelPortal(req, req.params.id).catch(() => null);
    if (!empresa) return noEsTuya(res);
    if (empresa.es_prueba === true) {
        return res.status(409).json({ success: false, message: 'Es una empresa de prueba: no se le emite nada en el SII.' });
    }

    // ── Lo que llega del formulario ──
    const rutReceptor = cleanRut(String(req.body?.rutReceptor || ''));
    const detalle = String(req.body?.detalle || '').trim();
    const descripcion = String(req.body?.descripcion || '').trim();
    const neto = Number(String(req.body?.montoNeto ?? '').replace(/[^0-9]/g, ''));

    if (!validateRut(rutReceptor)) return res.status(400).json({ success: false, message: 'El RUT del cliente no es válido.' });
    if (!detalle || detalle.length > 80) return res.status(400).json({ success: false, message: 'Escribe qué estás facturando (máximo 80 caracteres).' });
    if (descripcion.length > 1000) return res.status(400).json({ success: false, message: 'La descripción es demasiado larga.' });
    if (!(neto > 0) || neto > PRECIO_MAXIMO) return res.status(400).json({ success: false, message: 'El monto neto tiene que ser mayor a $0.' });

    const rutEmisor = rutLegible(empresa.rut_encrypted);
    if (!validateRut(rutEmisor)) return res.status(409).json({ success: false, message: 'Tu empresa no tiene un RUT válido registrado. Avísale a Simple Pyme.' });
    if (rutEmisor === rutReceptor) return res.status(400).json({ success: false, message: 'No puedes facturarte a tu propia empresa.' });

    // ── Sus claves, nunca las de la firma ──
    const resuelto = await credencialesParaFacturar(req.user.usuarioId, req.user.nombre, req.user.organizacionId || null, { soloPropias: true });
    console.log(`[PORTAL] ${describirCredenciales(resuelto, req.user.nombre)}`);
    if (!resuelto.credenciales) {
        return res.status(400).json({
            success: false, motivo: 'sin_credenciales',
            message: 'Para facturar necesitas cargar tu RUT, tu clave del SII y la clave de tu certificado digital en «Mi perfil».',
        });
    }

    // ── De a una ──
    if (emisionPortal || estadoFacturaManual.activo) {
        return res.status(409).json({ success: false, message: 'El emisor está ocupado con otra factura. Inténtalo en un par de minutos.' });
    }
    const clave = claveDeCuenta(resuelto.credenciales);
    const uso = cuentaOcupada(clave);
    if (uso) return res.status(409).json({ success: false, message: `No se puede emitir ahora: ${motivoOcupada(uso)}.` });

    tomarCuenta(clave, 'factura afecta (33) · portal', req.user.nombre || null);
    emisionPortal = { usuarioId: req.user.usuarioId, empresaId: empresa.id };

    const [cuerpo, dv] = rutReceptor.split('-');
    const datos = {
        rutReceptor: cuerpo, dvReceptor: dv,
        producto: { nombre: detalle, cantidad: 1, precio: String(neto), descripcion: descripcion || detalle },
        ciudadEmisor: resuelto.credenciales.DTE_CIUDAD || 'Santiago',
        telefonoEmisor: String(empresa.telefono_corporativo || '').replace(/\D/g, '') || null,
        organizacion_id: req.user.organizacionId || null,
        portal: { empresaId: empresa.id, rutEmisor },
    };

    const evento = {
        modulo: 'portal', accion: 'emitir_factura', entidad: 'documento',
        detalle: { tipoDte: 33, empresaId: empresa.id, rutEmisor, rutReceptor, neto },
    };

    try {
        let resultado = null, ultimoError = null;
        const fallos = [];
        for (let intento = 1; intento <= INTENTOS; intento++) {
            try {
                resultado = await emitirFacturaPuppeteer(datos, resuelto.credenciales);
                ultimoError = null;
                break;
            } catch (e) {
                ultimoError = e;
                fallos.push(e.message);
                // Si el robot ya apretó «Firmar y enviar», la factura puede
                // existir: reintentar la duplicaría.
                if (e.enviadoAlSii || intento === INTENTOS) break;
                await new Promise(r => setTimeout(r, ESPERA_REINTENTO_MS));
            }
        }

        if (ultimoError) {
            await registrar(req, { ...evento, resultado: 'error', descripcion: `Portal · factura 33 de ${empresa.razon_social} a ${rutReceptor} · falló`, detalle: { ...evento.detalle, fallos, enviadoAlSii: !!ultimoError.enviadoAlSii } }).catch(() => {});
            return res.status(502).json({
                success: false,
                enviadoAlSii: !!ultimoError.enviadoAlSii,
                message: ultimoError.enviadoAlSii
                    ? 'El SII recibió la factura pero no alcanzamos a leer el folio. Revisa en el SII antes de volver a emitirla, para no duplicarla.'
                    : `No se pudo emitir: ${String(ultimoError.message || 'error del SII').slice(0, 300)}`,
            });
        }

        await registrar(req, { ...evento, entidadId: String(resultado.folio), descripcion: `Portal · factura 33 N° ${resultado.folio} de ${empresa.razon_social} a ${rutReceptor}` }).catch(() => {});
        return res.json({
            success: true,
            folio: resultado.folio,
            receptor: resultado.razonSocialReceptor,
            neto: resultado.montoNeto, iva: resultado.montoIva, total: resultado.montoTotal,
            aviso: resultado.avisoGuardado || null,
        });
    } finally {
        soltarCuenta(clave);
        emisionPortal = null;
    }
};

// ── GET /api/portal/progreso ────────────────────────────────────────────────
// En qué paso va la factura que ESTE cliente está emitiendo. A otro le
// responde «nada en curso»: el paso de una factura ajena no es suyo.
export const progreso = (req, res) => {
    if (!emisionPortal || emisionPortal.usuarioId !== req.user.usuarioId) {
        return res.json({ activo: false });
    }
    const { activo, paso, numero, total } = estadoFacturaManual;
    return res.json({ activo: !!activo, paso, numero, total });
};
