// ============================================================================
// REPORTERÍA CONTABLE · LIBROS AUXILIARES · 28-10-2026
// ----------------------------------------------------------------------------
// Ventas, compras, honorarios, clientes (por cobrar), proveedores (por pagar),
// remuneraciones, activo fijo, inventario y retiros; más el dashboard que los
// resume. El cálculo vive en src/lib/librosAuxiliares.js; acá solo se lee la
// base, se acota el alcance y se arma la respuesta.
//
// ALCANCE: igual que el resto de Contabilidad, SIEMPRE sobre una empresa. Sin
// empresa no hay auxiliar (el consolidado mezclaría libros que significan
// cosas distintas, ver documentos-libros-por-empresa). La empresa pasa por
// `empresaPermitida`: organización + recorte por usuario.
//
// CADA AUXILIAR TRAE SU CUADRE con la cuenta de control del Mayor. Hoy la
// mayoría de las empresas casi no tiene asientos, así que el cuadre va a dar
// diferencias grandes: es correcto, es justamente lo que el auxiliar tiene que
// mostrar («hay documentos que no se han contabilizado»).
// ============================================================================
import { pool } from '../database/db.js';
import { empresaPermitida } from '../utils/scope.js';
import { decrypt } from '../utils/crypto.js';
import { validateRut, cleanRut } from '../lib/rut.js';
import { hoyChile, esFechaValida } from '../lib/hoyChile.js';
import { ES_UUID } from '../middleware/uuid.middleware.js';
import {
    partidasAbiertas, resumenLibro, calcularRetencion, depreciacionActivo, kardex,
    columnasLiquidacion, cuadre, normRut, dia, TRAMOS_ANTIGUEDAD, NOMBRE_DTE,
    lineasHonorario, lineasPagoHonorario, lineasRetiro,
} from '../lib/librosAuxiliares.js';
import { crearAsientoAuxiliar, borrarAsientoAuxiliar } from '../utils/asientosAuxiliares.js';
import { cuentaDinero } from '../utils/caja.js';

// Cuentas de control (plan de cuentas base).
export const CUENTAS_CONTROL = {
    clientes:        { codigos: ['1104'], naturaleza: 'deudor',   nombre: '1104 Deudores por ventas' },
    proveedores:     { codigos: ['2116'], naturaleza: 'acreedor', nombre: '2116 Cuentas proveedores' },
    honorarios:      { codigos: ['2105-04'], naturaleza: 'acreedor', nombre: '2105-04 Honorarios por pagar' },
    retencion:       { codigos: ['2108-04'], naturaleza: 'acreedor', nombre: '2108-04 Retención profesionales' },
    remuneraciones:  { codigos: ['2105-02'], naturaleza: 'acreedor', nombre: '2105-02 Remuneraciones por pagar' },
    activoFijo:      { codigos: ['1202', '1203', '1204', '1205', '1206', '1209'], naturaleza: 'deudor', nombre: '12xx Activo fijo (costo)' },
    depreciacion:    { codigos: ['1207'], naturaleza: 'acreedor', nombre: '1207 Depreciación acumulada' },
    inventario:      { codigos: ['1109'], naturaleza: 'deudor',   nombre: '1109 Existencias' },
    retiros:         { codigos: ['1111'], naturaleza: 'deudor',   nombre: '1111 Retiros de socios' },
};

const CUENTAS_ACTIVO_FIJO = ['1202-01', '1204-01', '1205-01', '1209-01', '1209-02'];

// El último tramo termina en Infinity, que JSON convierte en null sin avisar.
const TRAMOS_JSON = TRAMOS_ANTIGUEDAD.map((t) => ({ ...t, hasta: Number.isFinite(t.hasta) ? t.hasta : null }));
const MEDIOS = ['efectivo', 'transferencia', 'cheque', 'tarjeta', 'otro'];

// ─────────────────────────────────────────────────────────── contexto

class ErrorHttp extends Error {
    constructor(status, mensaje) { super(mensaje); this.status = status; }
}

/** Empresa (validada) + fechas. Lanza ErrorHttp si algo no cuadra. */
const contexto = async (req) => {
    const empresaId = req.query.empresaId || req.body?.empresaId;
    if (!empresaId || !ES_UUID.test(String(empresaId))) throw new ErrorHttp(400, 'Elige una empresa: los libros auxiliares son de una empresa a la vez.');
    const permitida = await empresaPermitida(req, empresaId);
    if (!permitida) throw new ErrorHttp(403, 'No tienes acceso a esa empresa.');
    const { rows: [e] } = await pool.query('SELECT id, razon_social, es_principal FROM empresa WHERE id = $1', [empresaId]);

    const hasta = req.query.hasta || hoyChile();
    const desde = req.query.desde || `${hasta.slice(0, 4)}-01-01`;
    if (!esFechaValida(hasta) || !esFechaValida(desde)) throw new ErrorHttp(400, 'Las fechas deben ser AAAA-MM-DD.');
    if (desde > hasta) throw new ErrorHttp(400, '«Desde» no puede ser posterior a «Hasta».');
    return {
        empId: e.id, razonSocial: e.razon_social, esFirma: e.es_principal === true,
        org: req.user?.organizacionId || null, desde, hasta, corte: hasta,
    };
};

const responderError = (res, err, donde) => {
    // ErrorHttp, o el 409 de borrarAsientoAuxiliar con un asiento ya aprobado.
    if (err?.status) return res.status(err.status).json({ ok: false, error: err.message });
    if (err?.code === '23505') return res.status(409).json({ ok: false, error: 'Ya existe un registro con esos datos (documento o código repetido).' });
    if (err?.code === '23514' || err?.code === '22P02' || err?.code === '22007') return res.status(400).json({ ok: false, error: 'Hay datos que no son válidos.' });
    console.error(`❌ Reportería · ${donde}:`, err?.message);
    return res.status(500).json({ ok: false, error: 'No se pudo armar el reporte.' });
};

const conContexto = (donde, fn) => async (req, res) => {
    try { return await fn(req, res, await contexto(req)); }
    catch (err) { return responderError(res, err, donde); }
};

const usuarioDe = (req) => req.user?.nombre || req.user?.usuarioId || null;

// ─────────────────────────────────────────────────────────── el Mayor

/**
 * Saldo de las cuentas de control en el Mayor, a la fecha de corte (o en una
 * ventana desde–hasta). También por RUT asociado, para el auxiliar por cliente.
 */
const saldoMayor = async (ctx, clave, { desde = null, hasta = ctx.corte } = {}) => {
    const def = CUENTAS_CONTROL[clave];
    const patrones = def.codigos.map((c) => `${c}%`);
    const { rows } = await pool.query(
        `SELECT cd.rut_asociado, SUM(cd.debe)::float8 AS debe, SUM(cd.haber)::float8 AS haber
           FROM comprobantes c
           JOIN comprobantes_detalle cd ON cd.comprobante_id = c.id
          WHERE c.empresa_id = $1
            AND cd.cuenta_codigo LIKE ANY($2::text[])
            AND c.fecha::date <= $3::date
            AND ($4::date IS NULL OR c.fecha::date >= $4::date)
          GROUP BY cd.rut_asociado`,
        [ctx.empId, patrones, hasta, desde]
    );
    const signo = def.naturaleza === 'deudor' ? 1 : -1;
    const porRut = {};
    let total = 0;
    for (const r of rows) {
        const s = signo * ((Number(r.debe) || 0) - (Number(r.haber) || 0));
        total += s;
        const k = normRut(r.rut_asociado);
        porRut[k] = (porRut[k] || 0) + s;
    }
    return { cuenta: def.nombre, saldo: Math.round(total), porRut };
};

// ─────────────────────────────────────────────────────────── documentos SII

const mapDoc = (r) => ({
    id: r.id, tipoDte: Number(r.tipo_dte), folio: r.folio, rut: r.rut, nombre: r.nombre,
    fecha: dia(r.fecha_emision), neto: Number(r.monto_neto) || 0,
    iva: r.monto_iva === null ? null : Number(r.monto_iva), total: Number(r.monto_total) || 0,
    folioRef: r.folio_ref || null, tipoDteRef: r.tipo_dte_ref || null,
});

// La firma lleva su libro en las tablas base (empresa_id = el cliente facturado,
// o NULL); las demás en las _empresa. Ver dteConsulta.controllers.js.
const documentosVentas = async (ctx) => {
    const { rows } = ctx.esFirma
        ? await pool.query(
            `SELECT d.id, d.tipo_dte, d.folio, d.rut_cliente AS rut,
                    COALESCE(d.razon_social_cliente, e.razon_social) AS nombre,
                    d.fecha_emision, d.monto_neto, d.monto_iva, d.monto_total, d.folio_ref, d.tipo_dte_ref
               FROM documentos_emitidos d
               LEFT JOIN empresa e ON e.id = d.empresa_id
              WHERE d.empresa_id IS NULL OR e.organizacion_id IS NOT DISTINCT FROM $1::uuid`, [ctx.org])
        : await pool.query(
            `SELECT d.id, d.tipo_dte, d.folio, d.rut_cliente AS rut, d.razon_social_cliente AS nombre,
                    d.fecha_emision, d.monto_neto, d.monto_iva, d.monto_total, NULL AS folio_ref, NULL AS tipo_dte_ref
               FROM documentos_emitidos_empresa d
              WHERE d.empresa_id = $1`, [ctx.empId]);
    return rows.map(mapDoc);
};

const documentosCompras = async (ctx) => {
    const { rows } = ctx.esFirma
        ? await pool.query(
            `SELECT d.id, d.tipo_dte, d.folio, d.rut_proveedor AS rut, d.razon_social_proveedor AS nombre,
                    d.fecha_emision, d.monto_neto, d.monto_iva, d.monto_total, d.folio_ref, d.tipo_dte_ref
               FROM documentos_recibidos d
               LEFT JOIN empresa e ON e.id = d.empresa_id
              WHERE d.empresa_id IS NULL OR e.organizacion_id IS NOT DISTINCT FROM $1::uuid`, [ctx.org])
        : await pool.query(
            `SELECT d.id, d.tipo_dte, d.folio, d.rut_proveedor AS rut, d.razon_social_proveedor AS nombre,
                    d.fecha_emision, d.monto_neto, d.monto_iva, d.monto_total, NULL AS folio_ref, NULL AS tipo_dte_ref
               FROM documentos_recibidos_empresa d
              WHERE d.empresa_id = $1`, [ctx.empId]);
    return rows.map(mapDoc);
};

// Cobros y pagos registrados en Recaudaciones / Pagos (movimientos_caja).
const pagosCaja = async (ctx, tipo) => {
    const { rows } = await pool.query(
        `SELECT rut, nombre, folio_asociado, monto, fecha
           FROM movimientos_caja
          WHERE empresa_id = $1::text AND tipo = $2
            AND organizacion_id IS NOT DISTINCT FROM $3::uuid`,
        [ctx.empId, tipo, ctx.org]);
    return rows.map((r) => ({ rut: r.rut, nombre: r.nombre, folio: r.folio_asociado, monto: Number(r.monto) || 0, fecha: dia(r.fecha), origen: 'caja' }));
};

// La firma cobra por el Cobro del Mes: una cuota PAGADA salda su factura
// (cobro_mensual guarda el neto, no lo pagado, por eso `liquida`), y los abonos
// de una PENDIENTE_PAGO son pagos parciales. Sin esto el auxiliar de la firma
// daría por impagas las 1.016 facturas cobradas.
const pagosCobroDelMes = async (ctx) => {
    if (!ctx.esFirma) return [];
    const { rows: pagadas } = await pool.query(
        `SELECT folio, tipo_dte, COALESCE(fecha_pago, fecha_emision) AS fecha
           FROM cobro_mensual
          WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND estado = 'PAGADA'
            AND COALESCE(TRIM(folio), '') <> '' AND NOT COALESCE(es_prueba, false)`, [ctx.org]);
    const { rows: abonos } = await pool.query(
        `SELECT cm.folio, cm.tipo_dte, a.monto, a.fecha
           FROM cobro_abono a JOIN cobro_mensual cm ON cm.id = a.cobro_id
          WHERE cm.organizacion_id IS NOT DISTINCT FROM $1::uuid
            AND COALESCE(TRIM(cm.folio), '') <> '' AND NOT COALESCE(cm.es_prueba, false)`, [ctx.org]);
    return [
        ...abonos.map((r) => ({ folio: r.folio, tipoDte: Number(r.tipo_dte) || 33, monto: Number(r.monto) || 0, fecha: dia(r.fecha), origen: 'abono' })),
        ...pagadas.map((r) => ({ folio: r.folio, tipoDte: Number(r.tipo_dte) || 33, liquida: true, fecha: dia(r.fecha), origen: 'cobro del mes' })),
    ];
};

// ─────────────────────────────────────────────────────────── builders (reusados por el dashboard)

const construirCuentas = async (ctx, lado) => {
    const esCobrar = lado === 'cobrar';
    const [documentos, caja, cobroMes, mayor] = await Promise.all([
        esCobrar ? documentosVentas(ctx) : documentosCompras(ctx),
        pagosCaja(ctx, esCobrar ? 'recaudacion' : 'pago'),
        esCobrar ? pagosCobroDelMes(ctx) : Promise.resolve([]),
        saldoMayor(ctx, esCobrar ? 'clientes' : 'proveedores'),
    ]);
    const r = partidasAbiertas({ documentos, pagos: [...caja, ...cobroMes], corte: ctx.corte });
    for (const f of r.porRut) f.saldoMayor = Math.round(mayor.porRut[f.rut] || 0);

    // La firma gestiona su cobranza en el Cobro del Mes. Una factura abierta que
    // ni siquiera tiene fila ahí no la está cobrando nadie: puede ser deuda real
    // o un cobro que se registró por fuera. Se marca, no se esconde (el
    // 28-10-2026 eran 165 facturas, $5,4 M solo de diciembre 2025).
    let sinSeguimiento = 0;
    if (esCobrar && ctx.esFirma) {
        const { rows } = await pool.query(
            `SELECT DISTINCT COALESCE(NULLIF(tipo_dte, ''), '33') || '|' || regexp_replace(folio, '[^0-9]', '', 'g') AS k
               FROM cobro_mensual WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND COALESCE(TRIM(folio), '') <> ''`, [ctx.org]);
        const seguidos = new Set(rows.map((x) => x.k));
        for (const p of r.partidas) {
            p.sinSeguimiento = p.saldo > 1 && !seguidos.has(`${p.tipoDte}|${p.folio}`);
            if (p.sinSeguimiento) sinSeguimiento += 1;
        }
    }
    return { ...r, sinSeguimiento, cuadre: { cuenta: mayor.cuenta, ...cuadre(mayor.saldo, r.totales.saldo) } };
};

const construirHonorarios = async (ctx) => {
    const { rows } = await pool.query(
        `SELECT h.*, c.numero_comprobante AS numero_asiento, cp.numero_comprobante AS numero_asiento_pago
           FROM honorario_recibido h
           LEFT JOIN comprobantes c ON c.id = h.comprobante_id
           LEFT JOIN comprobantes cp ON cp.id = h.comprobante_pago_id
          WHERE h.empresa_id = $1 ORDER BY h.fecha DESC, h.folio DESC`, [ctx.empId]);
    const boletas = rows.map((r) => ({
        id: r.id, fecha: dia(r.fecha), folio: r.folio, tipo: r.tipo, rut: r.rut_prestador, nombre: r.nombre_prestador,
        descripcion: r.descripcion, bruto: Number(r.monto_bruto), tasa: Number(r.tasa_retencion),
        retencion: Number(r.monto_retencion), liquido: Number(r.monto_liquido),
        fechaPago: dia(r.fecha_pago), medioPago: r.medio_pago, anulada: r.anulada, creadoPor: r.creado_por,
        numeroAsiento: r.numero_asiento, numeroAsientoPago: r.numero_asiento_pago,
    }));
    const vigentes = boletas.filter((b) => !b.anulada);
    const delPeriodo = vigentes.filter((b) => b.fecha >= ctx.desde && b.fecha <= ctx.hasta);
    const pendienteAlCorte = (b) => b.fecha <= ctx.corte && (!b.fechaPago || b.fechaPago > ctx.corte);

    const porRut = new Map();
    for (const b of delPeriodo) {
        const k = normRut(b.rut);
        if (!porRut.has(k)) porRut.set(k, { rut: b.rut, nombre: b.nombre, boletas: 0, bruto: 0, retencion: 0, liquido: 0, porPagar: 0 });
        const f = porRut.get(k);
        f.boletas += 1; f.bruto += b.bruto; f.retencion += b.retencion; f.liquido += b.liquido;
    }
    for (const b of vigentes.filter(pendienteAlCorte)) {
        const k = normRut(b.rut);
        if (porRut.has(k)) porRut.get(k).porPagar += b.liquido;
    }
    const porMes = new Map();
    for (const b of delPeriodo) {
        const m = b.fecha.slice(0, 7);
        if (!porMes.has(m)) porMes.set(m, { mes: m, boletas: 0, bruto: 0, retencion: 0, liquido: 0 });
        const f = porMes.get(m);
        f.boletas += 1; f.bruto += b.bruto; f.retencion += b.retencion; f.liquido += b.liquido;
    }
    const totales = delPeriodo.reduce((t, b) => ({
        boletas: t.boletas + 1, bruto: t.bruto + b.bruto, retencion: t.retencion + b.retencion, liquido: t.liquido + b.liquido,
    }), { boletas: 0, bruto: 0, retencion: 0, liquido: 0 });
    const porPagar = vigentes.filter(pendienteAlCorte).reduce((s, b) => s + b.liquido, 0);
    const mayor = await saldoMayor(ctx, 'honorarios');
    return {
        boletas, porRut: [...porRut.values()].sort((a, b) => b.bruto - a.bruto),
        porMes: [...porMes.values()].sort((a, b) => a.mes.localeCompare(b.mes)),
        totales: { ...totales, porPagar },
        cuadre: { cuenta: mayor.cuenta, ...cuadre(mayor.saldo, porPagar) },
    };
};

const construirActivos = async (ctx) => {
    const { rows } = await pool.query(
        `SELECT a.*, pc.descripcion AS cuenta_nombre
           FROM activo_fijo a
           LEFT JOIN plan_cuentas pc ON pc.codigo = a.cuenta_codigo AND pc.empresa_id IS NULL
          WHERE a.empresa_id = $1 ORDER BY a.cuenta_codigo, a.fecha_adquisicion`, [ctx.empId]);
    const activos = rows.map((r) => {
        const base = {
            id: r.id, codigo: r.codigo, descripcion: r.descripcion, cuentaCodigo: r.cuenta_codigo,
            cuentaNombre: r.cuenta_nombre || r.cuenta_codigo, fechaAdquisicion: dia(r.fecha_adquisicion),
            valorAdquisicion: Number(r.valor_adquisicion), vidaUtilAnios: Number(r.vida_util_anios),
            metodo: r.metodo, valorResidual: Number(r.valor_residual), rutProveedor: r.rut_proveedor,
            folioFactura: r.folio_factura, fechaBaja: dia(r.fecha_baja), motivoBaja: r.motivo_baja,
        };
        return { ...base, ...depreciacionActivo(base, ctx.corte) };
    }).filter((a) => a.fechaAdquisicion <= ctx.corte);
    const vigentes = activos.filter((a) => a.vigente);
    const porCuenta = new Map();
    for (const a of vigentes) {
        if (!porCuenta.has(a.cuentaCodigo)) porCuenta.set(a.cuentaCodigo, { cuenta: a.cuentaCodigo, nombre: a.cuentaNombre, bienes: 0, costo: 0, depEjercicio: 0, depAcumulada: 0, valorLibro: 0 });
        const f = porCuenta.get(a.cuentaCodigo);
        f.bienes += 1; f.costo += a.valorAdquisicion; f.depEjercicio += a.depEjercicio; f.depAcumulada += a.depAcumulada; f.valorLibro += a.valorLibro;
    }
    const totales = vigentes.reduce((t, a) => ({
        bienes: t.bienes + 1, costo: t.costo + a.valorAdquisicion, depEjercicio: t.depEjercicio + a.depEjercicio,
        depAcumulada: t.depAcumulada + a.depAcumulada, valorLibro: t.valorLibro + a.valorLibro,
    }), { bienes: 0, costo: 0, depEjercicio: 0, depAcumulada: 0, valorLibro: 0 });
    const [mCosto, mDep] = await Promise.all([saldoMayor(ctx, 'activoFijo'), saldoMayor(ctx, 'depreciacion')]);
    return {
        activos, porCuenta: [...porCuenta.values()], totales,
        cuadre: { cuenta: mCosto.cuenta, ...cuadre(mCosto.saldo, totales.costo) },
        cuadreDepreciacion: { cuenta: mDep.cuenta, ...cuadre(mDep.saldo, totales.depAcumulada) },
    };
};

const construirInventario = async (ctx) => {
    const [{ rows: productos }, { rows: movs }] = await Promise.all([
        pool.query(`SELECT * FROM inventario_producto WHERE empresa_id = $1 ORDER BY codigo`, [ctx.empId]),
        pool.query(
            `SELECT m.* FROM inventario_movimiento m JOIN inventario_producto p ON p.id = m.producto_id
              WHERE p.empresa_id = $1`, [ctx.empId]),
    ]);
    const porProducto = new Map();
    for (const m of movs) {
        if (!porProducto.has(m.producto_id)) porProducto.set(m.producto_id, []);
        porProducto.get(m.producto_id).push({
            id: m.id, fecha: dia(m.fecha), tipo: m.tipo, cantidad: Number(m.cantidad),
            costoUnitario: m.costo_unitario === null ? null : Number(m.costo_unitario),
            documento: m.documento, glosa: m.glosa, createdAt: m.created_at?.toISOString?.() || m.created_at,
        });
    }
    const items = productos.map((p) => {
        const k = kardex(porProducto.get(p.id) || [], ctx.corte);
        const enPeriodo = k.filas.filter((f) => f.fecha >= ctx.desde);
        return {
            id: p.id, codigo: p.codigo, descripcion: p.descripcion, unidad: p.unidad, cuentaCodigo: p.cuenta_codigo, activo: p.activo,
            cantidad: k.cantidad, valor: k.valor, costoPromedio: k.costoPromedio, stockNegativo: k.stockNegativo,
            entradasPeriodo: enPeriodo.reduce((s, f) => s + f.entrada, 0),
            salidasPeriodo: enPeriodo.reduce((s, f) => s + f.salida, 0),
            costoVentaPeriodo: enPeriodo.filter((f) => f.salida).reduce((s, f) => s - f.valorMovimiento, 0),
            kardex: k.filas,
        };
    });
    const totales = items.reduce((t, i) => ({
        productos: t.productos + 1, valor: t.valor + i.valor, costoVentaPeriodo: t.costoVentaPeriodo + i.costoVentaPeriodo,
        conStockNegativo: t.conStockNegativo + (i.stockNegativo ? 1 : 0),
    }), { productos: 0, valor: 0, costoVentaPeriodo: 0, conStockNegativo: 0 });
    const mayor = await saldoMayor(ctx, 'inventario');
    return { productos: items, totales, cuadre: { cuenta: mayor.cuenta, ...cuadre(mayor.saldo, totales.valor) } };
};

const construirRetiros = async (ctx) => {
    const inicioEjercicio = `${ctx.corte.slice(0, 4)}-01-01`;
    const { rows } = await pool.query(
        `SELECT r.*, c.numero_comprobante AS numero_asiento
           FROM retiro_socio r LEFT JOIN comprobantes c ON c.id = r.comprobante_id
          WHERE r.empresa_id = $1 AND r.fecha <= $2 ORDER BY r.fecha DESC`, [ctx.empId, ctx.corte]);
    const retiros = rows.map((r) => ({
        id: r.id, fecha: dia(r.fecha), rut: r.rut_socio, nombre: r.nombre_socio, tipo: r.tipo,
        monto: Number(r.monto), medioPago: r.medio_pago, glosa: r.glosa, creadoPor: r.creado_por, numeroAsiento: r.numero_asiento,
    }));
    const delPeriodo = retiros.filter((r) => r.fecha >= ctx.desde);
    const delEjercicio = retiros.filter((r) => r.fecha >= inicioEjercicio);
    const porSocio = new Map();
    for (const r of retiros) {
        const k = normRut(r.rut);
        if (!porSocio.has(k)) porSocio.set(k, { rut: r.rut, nombre: r.nombre, periodo: 0, ejercicio: 0, retiro: 0, reinversion: 0, historico: 0 });
        const f = porSocio.get(k);
        f.historico += r.monto;
        if (r.fecha >= ctx.desde) f.periodo += r.monto;
        if (r.fecha >= inicioEjercicio) { f.ejercicio += r.monto; f[r.tipo] += r.monto; }
    }
    const suma = (l) => l.reduce((s, r) => s + r.monto, 0);
    // Los retiros se cuadran por EJERCICIO: la cuenta 1111 se cierra contra el
    // capital (o las utilidades) al final de cada año.
    const mayor = await saldoMayor(ctx, 'retiros', { desde: inicioEjercicio });
    return {
        retiros: delPeriodo, porSocio: [...porSocio.values()].sort((a, b) => b.ejercicio - a.ejercicio),
        totales: { periodo: suma(delPeriodo), ejercicio: suma(delEjercicio), cantidad: delPeriodo.length },
        cuadre: { cuenta: `${mayor.cuenta} · ejercicio ${ctx.corte.slice(0, 4)}`, ...cuadre(mayor.saldo, suma(delEjercicio)) },
    };
};

const construirRemuneraciones = async (ctx) => {
    const { rows } = await pool.query(
        `SELECT l.id, l.periodo, l.estado, l.dias_trabajados, l.total_imponible, l.total_no_imponible,
                l.total_haberes, l.total_descuentos, l.liquido_pagar, l.aportes_patronales,
                t.nombres, t.apellido_paterno, t.apellido_materno, t.rut_encrypted, t.cargo,
                COALESCE((SELECT json_agg(json_build_object('codigo', d.codigo, 'naturaleza', d.naturaleza, 'monto', d.monto))
                            FROM rem_liquidacion_detalle d WHERE d.liquidacion_id = l.id), '[]') AS detalle
           FROM rem_liquidacion l
           JOIN rem_trabajador t ON t.id = l.trabajador_id
          WHERE l.empresa_id = $1 AND l.organizacion_id IS NOT DISTINCT FROM $2::uuid
            AND l.periodo BETWEEN date_trunc('month', $3::date) AND $4::date
          ORDER BY l.periodo, t.apellido_paterno, t.nombres`,
        [ctx.empId, ctx.org, ctx.desde, ctx.hasta]);
    // El libro de remuneraciones lleva solo liquidaciones cerradas (aprobada o
    // pagada). Un borrador todavía puede cambiar: se informa cuántos hay.
    const cerradas = rows.filter((r) => ['aprobada', 'pagada'].includes(r.estado));
    const lineas = cerradas.map((r) => {
        let rut = null;
        try { rut = r.rut_encrypted ? decrypt(r.rut_encrypted) : null; } catch { rut = null; }
        return {
            id: r.id, periodo: dia(r.periodo).slice(0, 7), estado: r.estado,
            trabajador: [r.nombres, r.apellido_paterno, r.apellido_materno].filter(Boolean).join(' '),
            rut, cargo: r.cargo, dias: Number(r.dias_trabajados) || 0,
            imponible: Number(r.total_imponible) || 0, noImponible: Number(r.total_no_imponible) || 0,
            haberes: Number(r.total_haberes) || 0, ...columnasLiquidacion(r.detalle),
            descuentos: Number(r.total_descuentos) || 0, liquido: Number(r.liquido_pagar) || 0,
            aportes: Number(r.aportes_patronales) || 0,
        };
    });
    const CAMPOS = ['imponible', 'noImponible', 'haberes', 'afp', 'salud', 'cesantia', 'impuestoUnico', 'otrosDescuentos', 'descuentos', 'liquido', 'aportes'];
    const sumar = (l) => Object.fromEntries(CAMPOS.map((c) => [c, l.reduce((s, x) => s + x[c], 0)]));
    const porMes = [...new Set(lineas.map((l) => l.periodo))].map((p) => {
        const l = lineas.filter((x) => x.periodo === p);
        return { periodo: p, trabajadores: l.length, ...sumar(l) };
    });
    const totales = { liquidaciones: lineas.length, ...sumar(lineas), costoEmpresa: 0 };
    totales.costoEmpresa = totales.haberes + totales.aportes;
    // Cuadre por MOVIMIENTO del período: lo abonado a 2105-02 tiene que ser el
    // líquido de las liquidaciones del período (la centralización de nómina).
    const mayor = await saldoMayor(ctx, 'remuneraciones', { desde: ctx.desde });
    return {
        lineas, porMes, totales, borradores: rows.length - cerradas.length,
        cuadre: { cuenta: `${mayor.cuenta} · movimiento del período`, ...cuadre(mayor.saldo, totales.liquido) },
    };
};

// ─────────────────────────────────────────────────────────── GET: libros

export const libroDocumentos = conContexto('libro', async (req, res, ctx) => {
    const libro = req.params.libro;
    if (!['ventas', 'compras'].includes(libro)) return res.status(404).json({ ok: false, error: 'Libro desconocido.' });
    const documentos = libro === 'ventas' ? await documentosVentas(ctx) : await documentosCompras(ctx);
    const r = resumenLibro(documentos, ctx);
    const detalle = documentos
        .filter((d) => d.fecha >= ctx.desde && d.fecha <= ctx.hasta)
        .sort((a, b) => b.fecha.localeCompare(a.fecha))
        .map((d) => ({ ...d, tipoNombre: NOMBRE_DTE[d.tipoDte] || `DTE ${d.tipoDte}` }));
    return res.json({ ok: true, libro, empresa: ctx.razonSocial, desde: ctx.desde, hasta: ctx.hasta, ...r, documentos: detalle });
});

export const cuentasPorCobrarPagar = conContexto('cuentas', async (req, res, ctx) => {
    const lado = req.params.lado;
    if (!['cobrar', 'pagar'].includes(lado)) return res.status(404).json({ ok: false, error: 'Usa cobrar o pagar.' });
    const r = await construirCuentas(ctx, lado);
    const todas = req.query.todas === '1';
    return res.json({
        ok: true, lado, empresa: ctx.razonSocial, corte: ctx.corte, tramosDef: TRAMOS_JSON,
        porRut: r.porRut.filter((f) => todas || Math.abs(f.saldo) > 1 || Math.abs(f.saldoMayor) > 1),
        partidas: r.partidas.filter((p) => todas || Math.abs(p.saldo) > 1)
            .map((p) => ({ ...p, tipoNombre: NOMBRE_DTE[p.tipoDte] || `DTE ${p.tipoDte}` }))
            .sort((a, b) => b.dias - a.dias),
        anticipos: r.anticipos, tramos: r.tramos, totales: r.totales, cuadre: r.cuadre,
        sinSeguimiento: r.sinSeguimiento, esFirma: ctx.esFirma,
    });
});

export const libroHonorarios   = conContexto('honorarios', async (_req, res, ctx) => res.json({ ok: true, empresa: ctx.razonSocial, desde: ctx.desde, hasta: ctx.hasta, ...(await construirHonorarios(ctx)) }));
export const libroActivos      = conContexto('activos', async (_req, res, ctx) => res.json({ ok: true, empresa: ctx.razonSocial, corte: ctx.corte, ...(await construirActivos(ctx)) }));
export const libroInventario   = conContexto('inventario', async (_req, res, ctx) => res.json({ ok: true, empresa: ctx.razonSocial, desde: ctx.desde, corte: ctx.corte, ...(await construirInventario(ctx)) }));
export const libroRetiros      = conContexto('retiros', async (_req, res, ctx) => res.json({ ok: true, empresa: ctx.razonSocial, desde: ctx.desde, corte: ctx.corte, ...(await construirRetiros(ctx)) }));
export const libroRemuneraciones = conContexto('remuneraciones', async (_req, res, ctx) => res.json({ ok: true, empresa: ctx.razonSocial, desde: ctx.desde, hasta: ctx.hasta, ...(await construirRemuneraciones(ctx)) }));

// ─────────────────────────────────────────────────────────── GET: dashboard

export const dashboard = conContexto('dashboard', async (_req, res, ctx) => {
    const [ventasDocs, comprasDocs, cobrar, pagar, hon, act, inv, ret, rem] = await Promise.all([
        documentosVentas(ctx), documentosCompras(ctx), construirCuentas(ctx, 'cobrar'), construirCuentas(ctx, 'pagar'),
        construirHonorarios(ctx), construirActivos(ctx), construirInventario(ctx), construirRetiros(ctx), construirRemuneraciones(ctx),
    ]);
    const ventas = resumenLibro(ventasDocs, ctx);
    const compras = resumenLibro(comprasDocs, ctx);
    const netoDe = (t) => (t ? t.afecto + t.exento : 0);
    const meses = [...new Set([...ventas.porMes, ...compras.porMes].map((m) => m.mes))].sort();
    const porMes = meses.map((mes) => ({
        mes,
        ventas: netoDe(ventas.porMes.find((m) => m.mes === mes)),
        compras: netoDe(compras.porMes.find((m) => m.mes === mes)),
    }));
    const vencidoMas = (r, dias) => Object.entries(r.tramos).filter(([k]) => Number(k.split(/[-+]/)[0]) >= dias).reduce((s, [, v]) => s + v, 0);
    const cuadres = [
        { libro: 'Clientes', ...cobrar.cuadre }, { libro: 'Proveedores', ...pagar.cuadre },
        { libro: 'Honorarios', ...hon.cuadre }, { libro: 'Remuneraciones', ...rem.cuadre },
        { libro: 'Activo fijo', ...act.cuadre }, { libro: 'Depreciación', ...act.cuadreDepreciacion },
        { libro: 'Inventario', ...inv.cuadre }, { libro: 'Retiros', ...ret.cuadre },
    ];
    return res.json({
        ok: true, empresa: ctx.razonSocial, desde: ctx.desde, hasta: ctx.hasta,
        kpis: {
            ventasNetas: netoDe(ventas.totales), comprasNetas: netoDe(compras.totales),
            margenBruto: netoDe(ventas.totales) - netoDe(compras.totales),
            ivaDebito: ventas.totales.iva, ivaCredito: compras.totales.iva,
            documentosVenta: ventas.totales.documentos, documentosCompra: compras.totales.documentos,
            porCobrar: cobrar.totales.saldo, porCobrarMas90: vencidoMas(cobrar, 91), clientesConDeuda: cobrar.porRut.filter((f) => f.saldo > 1).length,
            porPagar: pagar.totales.saldo, porPagarMas90: vencidoMas(pagar, 91), proveedoresConDeuda: pagar.porRut.filter((f) => f.saldo > 1).length,
            honorariosBruto: hon.totales.bruto, retencionHonorarios: hon.totales.retencion, honorariosPorPagar: hon.totales.porPagar,
            remuneracionesCosto: rem.totales.costoEmpresa, remuneracionesLiquido: rem.totales.liquido,
            activoFijoNeto: act.totales.valorLibro, depreciacionEjercicio: act.totales.depEjercicio,
            inventarioValor: inv.totales.valor, retirosPeriodo: ret.totales.periodo,
        },
        porMes,
        tramosCobrar: cobrar.tramos, tramosPagar: pagar.tramos, tramosDef: TRAMOS_JSON,
        topClientes: ventas.porRut.slice(0, 5).map((f) => ({ rut: f.rut, nombre: f.nombre, total: f.afecto + f.exento })),
        topProveedores: compras.porRut.slice(0, 5).map((f) => ({ rut: f.rut, nombre: f.nombre, total: f.afecto + f.exento })),
        topDeudores: cobrar.porRut.filter((f) => f.saldo > 1).slice(0, 5).map((f) => ({ rut: f.rut, nombre: f.nombre, saldo: f.saldo, maxDias: f.maxDias })),
        cuadres,
    });
});

// ─────────────────────────────────────────────────────────── escritura

const texto = (v, max = 255) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const entero = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.round(n) : NaN; };
const fechaOk = (v) => typeof v === 'string' && esFechaValida(v);
const pedirRut = (v, etiqueta) => {
    const r = cleanRut(String(v || ''));
    if (!validateRut(r)) throw new ErrorHttp(400, `El RUT del ${etiqueta} no es válido.`);
    return r;
};

/** Fila de una tabla de auxiliares que es de esta empresa, o 404. */
const delAlcance = async (tabla, id, ctx) => {
    if (!ES_UUID.test(String(id))) throw new ErrorHttp(404, 'No existe.');
    const { rows: [f] } = await pool.query(`SELECT * FROM ${tabla} WHERE id = $1 AND empresa_id = $2`, [id, ctx.empId]);
    if (!f) throw new ErrorHttp(404, 'No existe en esta empresa.');
    return f;
};

/** Corre fn(client) en una transacción: el registro y su asiento van juntos o no van. */
const enTransaccion = async (fn) => {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const r = await fn(client);
        await client.query('COMMIT');
        return r;
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
};

const firmaDe = (req) => ({ nombre: req.user?.nombre, usuarioId: req.user?.usuarioId });

const asientoDevengo = (client, req, ctx, h) => crearAsientoAuxiliar(client, {
    empId: ctx.empId, fecha: h.fecha, tipo: 'TRASPASO', rut: h.rut,
    glosa: `Honorarios ${h.tipo} N° ${h.folio} — ${h.nombre}`,
    lineas: lineasHonorario({ bruto: Number(h.bruto), retencion: Number(h.retencion), liquido: Number(h.liquido) }),
    usuario: firmaDe(req),
});

const asientoPago = (client, req, ctx, h, fecha, medio) => crearAsientoAuxiliar(client, {
    empId: ctx.empId, fecha, tipo: 'EGRESO', rut: h.rut,
    glosa: `Pago honorarios ${h.tipo} N° ${h.folio} — ${h.nombre}`,
    lineas: lineasPagoHonorario({ liquido: Number(h.liquido), ctaDinero: cuentaDinero(medio) }),
    usuario: firmaDe(req),
});

const medioDe = (m) => (MEDIOS.includes(m) ? m : 'transferencia');

// Honorarios ------------------------------------------------------------------
export const crearHonorario = conContexto('crear honorario', async (req, res, ctx) => {
    const b = req.body || {};
    if (!fechaOk(b.fecha)) throw new ErrorHttp(400, 'La fecha de la boleta no es válida.');
    const folio = entero(b.folio);
    if (!(folio > 0)) throw new ErrorHttp(400, 'El folio debe ser un número mayor que cero.');
    const bruto = entero(b.montoBruto);
    if (!(bruto > 0)) throw new ErrorHttp(400, 'El monto bruto debe ser mayor que cero.');
    const tipo = b.tipo === 'BTE' ? 'BTE' : 'BHE';
    const rut = pedirRut(b.rutPrestador, 'prestador');
    const nombre = texto(b.nombrePrestador);
    if (!nombre) throw new ErrorHttp(400, 'Falta el nombre del prestador.');
    if (b.fechaPago && (!fechaOk(b.fechaPago) || b.fechaPago < b.fecha)) throw new ErrorHttp(400, 'La fecha de pago no puede ser anterior a la boleta.');

    const { rows: [p] } = await pool.query('SELECT tasa_retencion_honorarios FROM parametro_tributario_anual WHERE anio = $1', [Number(b.fecha.slice(0, 4))]);
    if (!p) throw new ErrorHttp(400, `No está cargada la tasa de retención de ${b.fecha.slice(0, 4)}.`);
    const tasa = Number(p.tasa_retencion_honorarios);
    const m = calcularRetencion(bruto, tasa);

    const medio = b.fechaPago ? medioDe(b.medioPago) : null;
    const nombreMayus = nombre.toUpperCase();

    const r = await enTransaccion(async (client) => {
        const { rows: [h] } = await client.query(
            `INSERT INTO honorario_recibido (organizacion_id, empresa_id, fecha, folio, tipo, rut_prestador, nombre_prestador,
                    descripcion, monto_bruto, tasa_retencion, monto_retencion, monto_liquido, fecha_pago, medio_pago, creado_por)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
            [ctx.org, ctx.empId, b.fecha, folio, tipo, rut, nombreMayus, texto(b.descripcion, 1000) || null,
             m.bruto, tasa, m.retencion, m.liquido, b.fechaPago || null, medio, usuarioDe(req)]);
        const datos = { tipo, folio, rut, nombre: nombreMayus, fecha: b.fecha, ...m };
        const devengo = await asientoDevengo(client, req, ctx, datos);
        const pago = b.fechaPago ? await asientoPago(client, req, ctx, datos, b.fechaPago, medio) : null;
        await client.query('UPDATE honorario_recibido SET comprobante_id = $1, comprobante_pago_id = $2 WHERE id = $3',
            [devengo.id, pago?.id || null, h.id]);
        return { id: h.id, numeroAsiento: devengo.numero, numeroAsientoPago: pago?.numero || null };
    });
    return res.status(201).json({ ok: true, ...r, ...m, tasa });
});

// Las boletas que trae del SII «Extraer del SII» llegan sin asiento (14-12-2026).
// Esto les crea el mismo asiento de devengo que el alta manual, una por una y
// cada una en su transacción: si una falla, las demás quedan contabilizadas.
// `ids` acota a ciertas boletas; sin `ids`, todas las pendientes de desde–hasta.
export const contabilizarHonorarios = conContexto('contabilizar honorarios', async (req, res, ctx) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((x) => ES_UUID.test(String(x))) : null;
    if (ids && !ids.length) throw new ErrorHttp(400, 'No hay boletas que contabilizar.');
    const desde = req.body?.desde || ctx.desde;
    const hasta = req.body?.hasta || ctx.hasta;
    if (!esFechaValida(desde) || !esFechaValida(hasta)) throw new ErrorHttp(400, 'Las fechas deben ser AAAA-MM-DD.');
    const { rows } = await pool.query(
        `SELECT id, tipo, folio, rut_prestador, nombre_prestador, fecha, monto_bruto, monto_retencion, monto_liquido
           FROM honorario_recibido
          WHERE empresa_id = $1 AND comprobante_id IS NULL AND NOT anulada
            AND ($2::uuid[] IS NULL OR id = ANY($2::uuid[]))
            AND ($2::uuid[] IS NOT NULL OR fecha BETWEEN $3::date AND $4::date)
          ORDER BY fecha, folio
          LIMIT 1000`,
        [ctx.empId, ids, desde, hasta]);
    let hechas = 0;
    const fallidas = [];
    for (const f of rows) {
        const h = {
            tipo: f.tipo, folio: f.folio, rut: f.rut_prestador, nombre: f.nombre_prestador, fecha: dia(f.fecha),
            bruto: f.monto_bruto, retencion: f.monto_retencion, liquido: f.monto_liquido,
        };
        try {
            await enTransaccion(async (client) => {
                const a = await asientoDevengo(client, req, ctx, h);
                // Solo si sigue pendiente: dos clics seguidos no le crean dos asientos.
                const { rowCount } = await client.query(
                    'UPDATE honorario_recibido SET comprobante_id = $1 WHERE id = $2 AND comprobante_id IS NULL', [a.id, f.id]);
                if (!rowCount) throw new Error('Otra persona ya la contabilizó.');
            });
            hechas += 1;
        } catch (e) {
            fallidas.push({ folio: f.folio, nombre: f.nombre_prestador, error: e.message });
        }
    }
    return res.json({ ok: true, hechas, fallidas });
});

export const editarHonorario = conContexto('editar honorario', async (req, res, ctx) => {
    const fila = await delAlcance('honorario_recibido', req.params.id, ctx);
    const h = {
        tipo: fila.tipo, folio: fila.folio, rut: fila.rut_prestador, nombre: fila.nombre_prestador, fecha: dia(fila.fecha),
        bruto: fila.monto_bruto, retencion: fila.monto_retencion, liquido: fila.monto_liquido,
    };
    const b = req.body || {};
    await enTransaccion(async (client) => {
        let pagada = !!fila.fecha_pago;
        if (b.fechaPago !== undefined) {
            if (b.fechaPago !== null && (!fechaOk(b.fechaPago) || b.fechaPago < h.fecha)) throw new ErrorHttp(400, 'La fecha de pago no es válida.');
            if (b.fechaPago !== null && fila.anulada) throw new ErrorHttp(409, 'Una boleta anulada no se puede pagar. Restitúyela primero.');
            // Cambiar la fecha o el medio cambia el asiento: se rehace, no se parcha.
            await borrarAsientoAuxiliar(client, fila.comprobante_pago_id);
            const medio = b.fechaPago ? medioDe(b.medioPago) : null;
            const pago = b.fechaPago ? await asientoPago(client, req, ctx, h, b.fechaPago, medio) : null;
            await client.query('UPDATE honorario_recibido SET fecha_pago = $1, medio_pago = $2, comprobante_pago_id = $3 WHERE id = $4',
                [b.fechaPago, medio, pago?.id || null, fila.id]);
            pagada = !!b.fechaPago;
        }
        // Anular en vez de borrar: la boleta ya pudo entrar a un F29 (código 151).
        if (b.anulada !== undefined && (b.anulada === true) !== fila.anulada) {
            if (b.anulada === true) {
                if (pagada) throw new ErrorHttp(409, 'La boleta ya está pagada: quita primero el pago y después anúlala.');
                await borrarAsientoAuxiliar(client, fila.comprobante_id);
                await client.query('UPDATE honorario_recibido SET anulada = true, comprobante_id = NULL WHERE id = $1', [fila.id]);
            } else {
                const devengo = await asientoDevengo(client, req, ctx, h);
                await client.query('UPDATE honorario_recibido SET anulada = false, comprobante_id = $1 WHERE id = $2', [devengo.id, fila.id]);
            }
        }
    });
    return res.json({ ok: true });
});

// Activo fijo -----------------------------------------------------------------
export const crearActivo = conContexto('crear activo', async (req, res, ctx) => {
    const b = req.body || {};
    const codigo = texto(b.codigo, 30).toUpperCase();
    const descripcion = texto(b.descripcion);
    if (!codigo || !descripcion) throw new ErrorHttp(400, 'Faltan el código y la descripción del bien.');
    if (!CUENTAS_ACTIVO_FIJO.includes(b.cuentaCodigo)) throw new ErrorHttp(400, 'La cuenta debe ser de activo fijo (1202-01, 1204-01, 1205-01, 1209-01 o 1209-02).');
    if (!fechaOk(b.fechaAdquisicion)) throw new ErrorHttp(400, 'La fecha de adquisición no es válida.');
    const valor = entero(b.valorAdquisicion);
    if (!(valor > 0)) throw new ErrorHttp(400, 'El valor de adquisición debe ser mayor que cero.');
    const metodo = ['normal', 'acelerada', 'sin'].includes(b.metodo) ? b.metodo : 'normal';
    const vida = Number(b.vidaUtilAnios);
    if (metodo !== 'sin' && !(vida > 0 && vida <= 100)) throw new ErrorHttp(400, 'La vida útil debe estar entre 1 y 100 años.');
    const residual = b.valorResidual === undefined || b.valorResidual === '' ? 1 : entero(b.valorResidual);
    if (!(residual >= 0 && residual < valor)) throw new ErrorHttp(400, 'El valor residual debe ser menor que el valor de adquisición.');
    const rutProv = b.rutProveedor ? pedirRut(b.rutProveedor, 'proveedor') : null;
    const { rows: [a] } = await pool.query(
        `INSERT INTO activo_fijo (organizacion_id, empresa_id, codigo, descripcion, cuenta_codigo, fecha_adquisicion,
                valor_adquisicion, vida_util_anios, metodo, valor_residual, rut_proveedor, folio_factura, creado_por)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
        [ctx.org, ctx.empId, codigo, descripcion.toUpperCase(), b.cuentaCodigo, b.fechaAdquisicion, valor,
         metodo === 'sin' ? 1 : vida, metodo, residual, rutProv, entero(b.folioFactura) > 0 ? entero(b.folioFactura) : null, usuarioDe(req)]);
    return res.status(201).json({ ok: true, id: a.id });
});

export const darDeBajaActivo = conContexto('baja activo', async (req, res, ctx) => {
    const a = await delAlcance('activo_fijo', req.params.id, ctx);
    const b = req.body || {};
    if (b.fechaBaja === null) {
        await pool.query('UPDATE activo_fijo SET fecha_baja = NULL, motivo_baja = NULL WHERE id = $1', [a.id]);
        return res.json({ ok: true });
    }
    if (!fechaOk(b.fechaBaja) || b.fechaBaja < dia(a.fecha_adquisicion)) throw new ErrorHttp(400, 'La fecha de baja no es válida.');
    const motivo = texto(b.motivoBaja);
    if (!motivo) throw new ErrorHttp(400, 'Indica el motivo de la baja (venta, siniestro, obsolescencia…).');
    await pool.query('UPDATE activo_fijo SET fecha_baja = $1, motivo_baja = $2 WHERE id = $3', [b.fechaBaja, motivo, a.id]);
    return res.json({ ok: true });
});

export const eliminarActivo = conContexto('eliminar activo', async (req, res, ctx) => {
    const a = await delAlcance('activo_fijo', req.params.id, ctx);
    await pool.query('DELETE FROM activo_fijo WHERE id = $1', [a.id]);
    return res.json({ ok: true });
});

// Inventario ------------------------------------------------------------------
export const crearProducto = conContexto('crear producto', async (req, res, ctx) => {
    const b = req.body || {};
    const codigo = texto(b.codigo, 40).toUpperCase();
    const descripcion = texto(b.descripcion);
    if (!codigo || !descripcion) throw new ErrorHttp(400, 'Faltan el código y la descripción del producto.');
    const unidad = texto(b.unidad, 20).toUpperCase() || 'UN';
    const { rows: [p] } = await pool.query(
        `INSERT INTO inventario_producto (organizacion_id, empresa_id, codigo, descripcion, unidad)
         VALUES ($1,$2,$3,$4,$5) RETURNING id`, [ctx.org, ctx.empId, codigo, descripcion.toUpperCase(), unidad]);
    return res.status(201).json({ ok: true, id: p.id });
});

export const crearMovimientoInventario = conContexto('movimiento inventario', async (req, res, ctx) => {
    const p = await delAlcance('inventario_producto', req.params.id, ctx);
    const b = req.body || {};
    if (!['entrada', 'salida', 'ajuste'].includes(b.tipo)) throw new ErrorHttp(400, 'El tipo debe ser entrada, salida o ajuste.');
    if (!fechaOk(b.fecha)) throw new ErrorHttp(400, 'La fecha no es válida.');
    const cantidad = Number(b.cantidad);
    if (!Number.isFinite(cantidad) || cantidad === 0 || (b.tipo !== 'ajuste' && cantidad < 0)) throw new ErrorHttp(400, 'La cantidad debe ser mayor que cero (en un ajuste puede ser negativa).');
    let costo = null;
    if (b.tipo === 'entrada') {
        costo = Number(b.costoUnitario);
        if (!Number.isFinite(costo) || costo < 0) throw new ErrorHttp(400, 'Una entrada necesita su costo unitario (neto, sin IVA).');
    }
    const { rows: [m] } = await pool.query(
        `INSERT INTO inventario_movimiento (producto_id, fecha, tipo, cantidad, costo_unitario, documento, glosa, creado_por)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [p.id, b.fecha, b.tipo, cantidad, costo, texto(b.documento, 60) || null, texto(b.glosa, 500) || null, usuarioDe(req)]);
    return res.status(201).json({ ok: true, id: m.id });
});

export const eliminarMovimientoInventario = conContexto('eliminar movimiento', async (req, res, ctx) => {
    if (!ES_UUID.test(String(req.params.id))) throw new ErrorHttp(404, 'No existe.');
    const { rowCount } = await pool.query(
        `DELETE FROM inventario_movimiento m USING inventario_producto p
          WHERE m.id = $1 AND p.id = m.producto_id AND p.empresa_id = $2`, [req.params.id, ctx.empId]);
    if (!rowCount) throw new ErrorHttp(404, 'No existe en esta empresa.');
    return res.json({ ok: true });
});

// Retiros ---------------------------------------------------------------------
export const crearRetiro = conContexto('crear retiro', async (req, res, ctx) => {
    const b = req.body || {};
    if (!fechaOk(b.fecha)) throw new ErrorHttp(400, 'La fecha no es válida.');
    const monto = entero(b.monto);
    if (!(monto > 0)) throw new ErrorHttp(400, 'El monto debe ser mayor que cero.');
    const rut = pedirRut(b.rutSocio, 'socio');
    const nombre = texto(b.nombreSocio);
    if (!nombre) throw new ErrorHttp(400, 'Falta el nombre del socio.');
    const tipo = b.tipo === 'reinversion' ? 'reinversion' : 'retiro';
    const medio = MEDIOS.includes(b.medioPago) ? b.medioPago : 'transferencia';
    const nombreMayus = nombre.toUpperCase();
    const r = await enTransaccion(async (client) => {
        const { rows: [fila] } = await client.query(
            `INSERT INTO retiro_socio (organizacion_id, empresa_id, fecha, rut_socio, nombre_socio, tipo, monto, medio_pago, glosa, creado_por)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
            [ctx.org, ctx.empId, b.fecha, rut, nombreMayus, tipo, monto, medio, texto(b.glosa, 500) || null, usuarioDe(req)]);
        const asiento = await crearAsientoAuxiliar(client, {
            empId: ctx.empId, fecha: b.fecha, tipo: 'EGRESO', rut,
            glosa: `${tipo === 'reinversion' ? 'Retiro para reinversión' : 'Retiro de socio'} — ${nombreMayus}`,
            lineas: lineasRetiro({ monto, tipo, ctaDinero: cuentaDinero(medio) }),
            usuario: firmaDe(req),
        });
        await client.query('UPDATE retiro_socio SET comprobante_id = $1 WHERE id = $2', [asiento.id, fila.id]);
        return { id: fila.id, numeroAsiento: asiento.numero };
    });
    return res.status(201).json({ ok: true, ...r });
});

export const eliminarRetiro = conContexto('eliminar retiro', async (req, res, ctx) => {
    const r = await delAlcance('retiro_socio', req.params.id, ctx);
    await enTransaccion(async (client) => {
        await borrarAsientoAuxiliar(client, r.comprobante_id);
        await client.query('DELETE FROM retiro_socio WHERE id = $1', [r.id]);
    });
    return res.json({ ok: true });
});

// Para las pruebas: el cálculo sin HTTP.
export const _interno = { construirCuentas, construirHonorarios, construirActivos, construirInventario, construirRetiros, construirRemuneraciones };
