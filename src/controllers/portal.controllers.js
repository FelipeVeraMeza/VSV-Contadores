// ============================================================================
// LO PROPIO DE UNA CUENTA DE CLIENTE (28-10-2026)
// ----------------------------------------------------------------------------
// El cliente usa la misma página que la oficina con menos pestañas. Lo que esa
// página no tenía para él vive acá:
//
//   · resumen — el Dashboard: compras y ventas del período de SU empresa.
//   · ficha   — CRM › Mis empresas: su ficha en solo lectura (plan y su cuenta
//               con Simple Pyme), sin nada interno de la oficina.
//   · emitir  — Facturación › Emitir DTE a nombre de su empresa.
//   · receptores — a quién le factura (nombre y última factura), sin el SII.
//   · pedidos — «Pedir un cambio» en su ficha: entra como ticket a la oficina.
//
// El candado general está en middleware/auth.js (RUTAS_DEL_CLIENTE).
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
import { hoyChile } from '../lib/hoyChile.js';
import { nombreBanco, ordenarCartola } from '../lib/cartola.js';
import { registrar } from '../utils/bitacora.js';
import { notificarA } from '../utils/notificaciones.js';
import { responsableDeEmpresa } from '../utils/responsablePorDefecto.js';
import { credencialesParaFacturar, describirCredenciales } from '../utils/credencialesFacturacion.js';
import { claveDeCuenta, cuentaOcupada, tomarCuenta, soltarCuenta, motivoOcupada } from '../utils/candadoSii.js';
import { emitirFacturaPuppeteer, estadoFacturaManual } from '../components/facturacion/scripts/factura_manual.mjs';


// Mismo criterio que el panel de inicio de la oficina (dashboard.controllers.js):
// la nota de crédito (61) resta, la de débito (56) suma.
const CON_SIGNO = (col) => `COALESCE(SUM(CASE WHEN d.tipo_dte = 61 THEN -d.${col} ELSE d.${col} END), 0)::float8`;
// El 48 (comprobante de pago electrónico: lo que entra por la máquina de
// tarjetas) faltaba, y en un restaurante es casi toda la venta: MR. PASTA
// mostraba $1,7 M en septiembre cuando su F29 declara $18,3 M (28-10-2026).
const TIPOS = `d.tipo_dte IN (33, 34, 39, 41, 46, 48, 56, 61)`;
// Las boletas y los comprobantes llegan como UN total por mes, fechado el
// último día o el primero del siguiente (ver «Boletas = total del mes»). Se
// cuentan por su período tributario, igual que el F29; con la fecha de emisión
// caían en el mes vecino.
const MES_DOC = `COALESCE(d.periodo_tributario, date_trunc('month', d.fecha_emision)::date)`;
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
export const empresaDelPortal = async (req, empresaId) => {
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

// Las facturas de Simple Pyme a la empresa y lo que falta pagar. Lo usan la
// ficha (la tabla completa) y el Dashboard (solo el saldo y el vencimiento).
const cuentaConSimplePyme = async (empresaId) => {
    const { rows } = await pool.query(
        `SELECT cm.periodo, cm.folio, cm.tipo_dte, cm.estado, cm.fecha_emision, cm.fecha_vencimiento,
                cm.fecha_pago, cm.monto_esperado, cm.monto_facturado, cm.monto_anulado,
                COALESCE((SELECT SUM(a.monto) FROM cobro_abono a WHERE a.cobro_id = cm.id), 0) AS monto_pagado
           FROM cobro_mensual cm
          WHERE cm.empresa_id = $1 AND cm.es_prueba IS NOT TRUE
            AND cm.estado IN ('PENDIENTE_PAGO', 'PAGADA', 'PENDIENTE_RECIBO')
          ORDER BY cm.fecha_emision DESC NULLS LAST, cm.periodo DESC
          LIMIT 12`, [empresaId]);

    const facturas = rows.map(c => {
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
    const impagas = facturas.filter(f => f.estado === 'PENDIENTE_PAGO' && f.falta > 0);
    // El vencimiento que importa es el más cercano de lo que se debe.
    const proximo = impagas.map(f => f.fechaVencimiento).filter(Boolean).sort()[0] || null;
    return {
        facturas,
        deuda: impagas.reduce((t, f) => t + f.falta, 0),
        facturasImpagas: impagas.length,
        proximoVencimiento: proximo,
    };
};

const fechaISO = (f) => (f ? new Date(f).toISOString().slice(0, 10) : null);
const n = (v) => Math.round(Number(v) || 0);

// ── GET /api/portal/empresas/:id/resumen?periodo=YYYY-MM ────────────────────
// El panel de inicio, en tres bloques que se leen de izquierda a derecha:
//
//   · el F29 del período — la declaración que prepara la oficina
//     (f29_declaracion), con su desglose; si todavía no existe, lo que dicen
//     los libros, rotulado como estimación;
//   · ventas y compras — seis meses, el desglose del mes y los principales;
//   · el acumulado del año — enero hasta el período, más lo pagado en F29.
//
// Y debajo, más detalle para mirar (28-10-2026): cómo vende (por tipo de
// documento), el IVA de doce meses, sus próximos vencimientos, sus principales
// clientes y proveedores del año y cómo ha pagado a Simple Pyme. Todo en esta
// misma respuesta: una sola ida al servidor por pantalla.
//
// Remuneraciones solo viaja si la empresa tiene trabajadores registrados: un
// bloque lleno de ceros diría que no tiene, cuando lo que pasa es que esa parte
// no la lleva Simple Pyme.
// TU BANCO · 05-12-2026. Solo lectura y solo de su empresa: ni la clave guardada
// ni las notas internas de la oficina salen de acá.
export const banco = async (req, res) => {
    const empresa = await empresaDelPortal(req, req.params.id).catch(() => null);
    if (!empresa) return noEsTuya(res);
    try {
        const { rows: cuentas } = await pool.query('SELECT id, banco, alias, numero_cuenta FROM cuenta_bancaria WHERE empresa_id = $1 AND activo ORDER BY created_at', [empresa.id]);
        const { rows } = cuentas.length ? await pool.query(
            `SELECT id, cuenta_id, to_char(fecha, 'YYYY-MM-DD') AS fecha, descripcion, abono::float8 AS abono, cargo::float8 AS cargo, saldo::float8 AS saldo, estado
               FROM movimientos_bancarios WHERE empresa_id = $1 AND fecha > current_date - 120`, [empresa.id]) : { rows: [] };
        res.json({
            success: true,
            cuentas: cuentas.map((c) => {
                const u = ordenarCartola(rows.filter((m) => m.cuenta_id === c.id)).at(-1);
                return { nombre: c.alias || `${nombreBanco(c.banco)} ${c.numero_cuenta || ''}`.trim(), saldo: u?.saldo ?? 0, al: u?.fecha || null };
            }).filter((c) => c.al),
            movimientos: ordenarCartola(rows).reverse().slice(0, 40)
                .map((m) => ({ id: m.id, fecha: m.fecha, descripcion: m.descripcion, monto: m.abono - m.cargo, conciliado: m.estado === 'CONCILIADO' })),
        });
    } catch (e) {
        console.error('❌ [PORTAL] banco:', e.message);
        res.status(500).json({ success: false, message: 'No se pudo cargar tu banco.' });
    }
};

export const resumen = async (req, res) => {
    const empresa = await empresaDelPortal(req, req.params.id).catch(() => null);
    if (!empresa) return noEsTuya(res);

    const periodo = RE_PERIODO.test(String(req.query.periodo || '')) ? req.query.periodo : mesDeChileHoy();
    const anterior = mesAnterior(periodo);
    const anio = periodo.slice(0, 4);

    try {
        // Doce meses terminados en el período: alcanza para la serie de seis,
        // para el mes anterior y para el acumulado del año.
        const totales = (tabla) => pool.query(
            `SELECT to_char(${MES_DOC}, 'YYYY-MM') AS mes,
                    COALESCE(SUM(CASE WHEN d.tipo_dte NOT IN (34, 41, 61) THEN d.monto_neto END), 0)::float8 AS afecto,
                    COALESCE(SUM(CASE WHEN d.tipo_dte IN (34, 41) THEN d.monto_total END), 0)::float8 AS exento,
                    COALESCE(SUM(CASE WHEN d.tipo_dte = 61 THEN d.monto_neto END), 0)::float8 AS notas,
                    ${CON_SIGNO('monto_neto')} AS neto, ${CON_SIGNO('monto_iva')} AS iva,
                    ${CON_SIGNO('monto_total')} AS total,
                    COUNT(*) FILTER (WHERE d.tipo_dte <> 61)::int AS documentos,
                    COUNT(*) FILTER (WHERE d.tipo_dte = 61)::int AS documentos_nc
               FROM ${tabla} d
              WHERE d.empresa_id = $1 AND ${TIPOS}
                AND ${MES_DOC} >= (to_date($2, 'YYYY-MM') - interval '11 months')
                AND ${MES_DOC} <  (to_date($2, 'YYYY-MM') + interval '1 month')
              GROUP BY 1`, [empresa.id, periodo]);

        // Entre `desde` y el período. Sin las filas sin RUT: son el total del
        // mes de boletas y comprobantes de tarjeta, no un cliente —MR. PASTA
        // tenía de «principal cliente» a «Comprobantes de pago electrónico del
        // mes»—. Esas ventas se ven en «Cómo vendes».
        const principales = (tabla, rut, nombre, desde = periodo) => pool.query(
            `SELECT d.${rut} AS rut, MAX(d.${nombre}) AS nombre, ${CON_SIGNO('monto_neto')} AS neto,
                    COUNT(*)::int AS documentos
               FROM ${tabla} d
              WHERE d.empresa_id = $1 AND ${TIPOS} AND NULLIF(d.${rut}, '') IS NOT NULL
                AND ${MES_DOC} BETWEEN to_date($3, 'YYYY-MM') AND to_date($2, 'YYYY-MM')
              GROUP BY d.${rut} ORDER BY neto DESC LIMIT 5`, [empresa.id, periodo, desde]);

        // Para los vencimientos: el F29 y Previred que tocan desde HOY (no
        // desde el mes que se está mirando, que puede ser uno pasado).
        const mesHoy = mesDeChileHoy();

        const [ventas, compras, clientes, proveedores, carga, f29s, fichaTributaria, cuenta, emitidas, trabajadores, previred,
               composicion, clientesAnio, proveedoresAnio, f29Proximos] = await Promise.all([
            totales('documentos_emitidos_empresa'),
            totales('documentos_recibidos_empresa'),
            principales('documentos_emitidos_empresa', 'rut_cliente', 'razon_social_cliente'),
            principales('documentos_recibidos_empresa', 'rut_proveedor', 'razon_social_proveedor'),
            pool.query(
                `SELECT GREATEST(
                    (SELECT MAX(created_at) FROM documentos_emitidos_empresa WHERE empresa_id = $1),
                    (SELECT MAX(created_at) FROM documentos_recibidos_empresa WHERE empresa_id = $1)) AS ultima`,
                [empresa.id]),
            // Las declaraciones vigentes de los últimos doce meses: el detalle
            // del período y la tira del historial salen de la misma consulta.
            pool.query(
                `SELECT to_char(periodo, 'YYYY-MM') AS mes, estado, vencimiento, fecha_pago, sin_movimiento,
                        ventas_netas, ventas_exentas, debito_fiscal, compras_netas, compras_exentas,
                        credito_compras, remanente_anterior, credito_fiscal, iva_determinado,
                        remanente_siguiente, iva_pagar, tasa_ppm, ppm, retencion_honorarios,
                        impuesto_unico, total_pagar, declarado_at, fuera_de_plazo
                   FROM f29_declaracion
                  WHERE empresa_id = $1 AND vigente
                    AND periodo >= (to_date($2, 'YYYY-MM') - interval '11 months')
                    AND periodo <= to_date($2, 'YYYY-MM')
                  ORDER BY periodo`, [empresa.id, periodo]),
            pool.query(`SELECT dia_vencimiento_f29, declara_f29, declara_previred, dia_vencimiento_previred FROM empresa_ficha_tributaria WHERE empresa_id = $1`, [empresa.id]),
            cuentaConSimplePyme(empresa.id),
            pool.query(
                `SELECT COUNT(*)::int AS n FROM bitacora_sistema
                  WHERE modulo = 'portal' AND accion = 'emitir_factura' AND resultado = 'ok'
                    AND detalle->>'empresaId' = $1::text`, [empresa.id]),
            pool.query(
                `SELECT COUNT(*)::int AS n FROM rem_trabajador
                  WHERE empresa_id = $1 AND (fecha_termino IS NULL OR fecha_termino >= CURRENT_DATE)`, [empresa.id]),
            pool.query(
                `SELECT to_char(periodo, 'YYYY-MM') AS mes, estado, trabajadores, total_pagar, vencimiento, fecha_pago
                   FROM previred_planilla WHERE empresa_id = $1
                  ORDER BY periodo DESC LIMIT 1`, [empresa.id]),
            // Cómo vende: el mes por tipo de documento. Exentas por su total
            // (no tienen neto), notas de crédito aparte para restarlas.
            pool.query(
                `SELECT CASE WHEN d.tipo_dte = 33 THEN 'facturas' WHEN d.tipo_dte = 34 THEN 'exentas'
                             WHEN d.tipo_dte IN (39, 41) THEN 'boletas' WHEN d.tipo_dte = 48 THEN 'tarjeta'
                             WHEN d.tipo_dte = 56 THEN 'notas_debito' WHEN d.tipo_dte = 61 THEN 'notas_credito'
                             ELSE 'otros' END AS grupo,
                        COALESCE(SUM(CASE WHEN d.tipo_dte IN (34, 41) THEN d.monto_total ELSE d.monto_neto END), 0)::float8 AS monto,
                        COUNT(*)::int AS documentos
                   FROM documentos_emitidos_empresa d
                  WHERE d.empresa_id = $1 AND ${TIPOS} AND ${MES_DOC} = to_date($2, 'YYYY-MM')
                  GROUP BY 1`, [empresa.id, periodo]),
            principales('documentos_emitidos_empresa', 'rut_cliente', 'razon_social_cliente', `${anio}-01`),
            principales('documentos_recibidos_empresa', 'rut_proveedor', 'razon_social_proveedor', `${anio}-01`),
            pool.query(
                `SELECT to_char(periodo, 'YYYY-MM') AS mes, estado FROM f29_declaracion
                  WHERE empresa_id = $1 AND vigente AND periodo IN (to_date($2, 'YYYY-MM') - interval '1 month', to_date($2, 'YYYY-MM'))`,
                [empresa.id, mesHoy]),
        ]);

        const vacio = { neto: 0, afecto: 0, exento: 0, notas: 0, iva: 0, total: 0, documentos: 0, notasCredito: 0 };
        const porMes = (r) => Object.fromEntries(r.rows.map(x => [x.mes, {
            neto: n(x.neto), afecto: n(x.afecto), exento: n(x.exento), notas: n(x.notas),
            iva: n(x.iva), total: n(x.total), documentos: x.documentos, notasCredito: x.documentos_nc,
        }]));
        const v = porMes(ventas), c = porMes(compras);

        // Los meses terminados en el período, en orden.
        const ultimos = (k) => { const m = []; for (let i = 0, p = periodo; i < k; i++, p = mesAnterior(p)) m.unshift(p); return m; };
        const meses6 = ultimos(6), meses12 = ultimos(12);
        const delAnio = meses12.filter(m => m.startsWith(anio));

        const sumar = (libro, campo) => delAnio.reduce((t, m) => t + ((libro[m] || vacio)[campo] || 0), 0);
        let acumulado = 0;
        const declaraciones = Object.fromEntries(f29s.rows.map(d => [d.mes, d]));

        // ── El F29 del período ──
        const d = declaraciones[periodo];
        const ventasMes = v[periodo] || vacio, comprasMes = c[periodo] || vacio;
        // Vence el 20 del mes siguiente (el 12 para quien no factura
        // electrónicamente); la ficha tributaria puede decir otro día.
        const dia = Number(fichaTributaria.rows[0]?.dia_vencimiento_f29) || 20;
        const [a, m] = periodo.split('-').map(Number);
        const venceEstimado = `${m === 12 ? a + 1 : a}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
        const estadoEmpresa = empresa.estado_f29_periodo && fechaISO(empresa.estado_f29_periodo).slice(0, 7) === periodo
            ? String(empresa.estado_f29 || '').toLowerCase().replace(' ', '_') : null;

        const f29 = d ? {
            fuente: 'declaracion',
            estado: d.estado, vencimiento: fechaISO(d.vencimiento) || venceEstimado,
            fechaPago: fechaISO(d.fecha_pago), declaradoAt: d.declarado_at, sinMovimiento: !!d.sin_movimiento,
            fueraDePlazo: !!d.fuera_de_plazo,
            ventasNetas: n(d.ventas_netas), ventasExentas: n(d.ventas_exentas), debito: n(d.debito_fiscal),
            comprasNetas: n(d.compras_netas), comprasExentas: n(d.compras_exentas), creditoCompras: n(d.credito_compras),
            remanenteAnterior: n(d.remanente_anterior), creditoFiscal: n(d.credito_fiscal),
            ivaDeterminado: n(d.iva_determinado), remanenteSiguiente: n(d.remanente_siguiente),
            ivaPagar: n(d.iva_pagar), tasaPpm: Number(d.tasa_ppm) || 0, ppm: n(d.ppm),
            retencionHonorarios: n(d.retencion_honorarios), impuestoUnico: n(d.impuesto_unico),
            totalPagar: n(d.total_pagar),
        } : {
            // Sin declaración todavía: lo que dicen los libros. Sin remanente,
            // PPM ni retenciones, que no están en los libros.
            fuente: 'libros',
            estado: estadoEmpresa || 'pendiente', vencimiento: venceEstimado,
            ventasNetas: ventasMes.afecto - ventasMes.notas, ventasExentas: ventasMes.exento, debito: ventasMes.iva,
            comprasNetas: comprasMes.afecto - comprasMes.notas, comprasExentas: comprasMes.exento, creditoCompras: comprasMes.iva,
            ivaDeterminado: ventasMes.iva - comprasMes.iva,
        };

        // ── Próximos vencimientos, desde hoy ──
        const hoy = hoyChile();
        const conDia = (mes, d) => `${mes}-${String(d).padStart(2, '0')}`;
        const mesSiguiente = (p) => { const [y, mm] = p.split('-').map(Number); return mm === 12 ? `${y + 1}-01` : `${y}-${String(mm + 1).padStart(2, '0')}`; };
        // El que toca: el del mes pasado si todavía no vence, si no el de este mes.
        const proximoMensual = (diaDelMes) => {
            const anteriorHoy = mesAnterior(mesHoy);
            const vence = conDia(mesHoy, diaDelMes);
            return vence >= hoy ? { periodo: anteriorHoy, vence } : { periodo: mesHoy, vence: conDia(mesSiguiente(mesHoy), diaDelMes) };
        };
        const estadosProximos = Object.fromEntries(f29Proximos.rows.map(x => [x.mes, x.estado]));
        const vencimientos = [];
        if (fichaTributaria.rows[0]?.declara_f29 !== false) {
            const p = proximoMensual(dia);
            vencimientos.push({ tipo: 'f29', fecha: p.vence, titulo: 'Declaración de IVA (F29)', detalle: `Período ${p.periodo}`, estado: estadosProximos[p.periodo] || null });
        }
        if (fichaTributaria.rows[0]?.declara_previred) {
            const p = proximoMensual(Number(fichaTributaria.rows[0].dia_vencimiento_previred) || 13);
            vencimientos.push({ tipo: 'previred', fecha: p.vence, titulo: 'Cotizaciones (Previred)', detalle: `Remuneraciones de ${p.periodo}` });
        }
        cuenta.facturas
            .filter(f => f.estado === 'PENDIENTE_PAGO' && f.falta > 0)
            .forEach(f => vencimientos.push({
                tipo: 'simple_pyme', fecha: fechaISO(f.fechaVencimiento) || hoy, monto: f.falta,
                titulo: 'Factura de Simple Pyme', detalle: f.folio ? `N° ${f.folio}` : 'Servicio contable',
            }));
        // La renta anual se declara en abril por el año anterior.
        const [yHoy] = mesHoy.split('-').map(Number);
        const anioRenta = hoy <= `${yHoy}-04-30` ? yHoy : yHoy + 1;
        vencimientos.push({ tipo: 'renta', fecha: `${anioRenta}-04-30`, titulo: 'Declaración anual de renta (F22)', detalle: `Por lo que vendiste y compraste en ${anioRenta - 1}` });
        vencimientos.sort((x, y) => x.fecha.localeCompare(y.fecha));

        // ── Cómo ha pagado a Simple Pyme: la más antigua primero ──
        const pagos = [...cuenta.facturas].reverse().map(f => {
            const venc = fechaISO(f.fechaVencimiento), pago = fechaISO(f.fechaPago);
            let estado;
            if (f.estado === 'PAGADA' || f.falta === 0) estado = !venc || !pago || pago <= venc ? 'a_tiempo' : 'con_atraso';
            else estado = venc && venc < hoy ? 'vencida' : 'por_pagar';
            return { periodo: fechaISO(f.periodo)?.slice(0, 7) || null, folio: f.folio, total: f.total, vencimiento: venc, pago, estado };
        });

        const grupos = Object.fromEntries(composicion.rows.map(r => [r.grupo, { monto: n(r.monto), documentos: r.documentos }]));

        return res.json({
            success: true,
            periodo, anterior,
            ventas: { mes: ventasMes, anterior: v[anterior] || vacio },
            compras: { mes: comprasMes, anterior: c[anterior] || vacio },
            // Débito menos crédito. Es una estimación: el F29 suma PPM, remanente
            // y retenciones que no están en los libros.
            ivaEstimado: ventasMes.iva - comprasMes.iva,
            serie: meses6.map(mm => ({ mes: mm, ventas: (v[mm] || vacio).neto, compras: (c[mm] || vacio).neto })),
            principalesClientes: clientes.rows.map(r => ({ rut: r.rut, nombre: r.nombre, neto: n(r.neto), documentos: r.documentos })),
            principalesProveedores: proveedores.rows.map(r => ({ rut: r.rut, nombre: r.nombre, neto: n(r.neto), documentos: r.documentos })),
            f29,
            historialF29: meses12.map(mm => {
                const x = declaraciones[mm];
                return x ? { mes: mm, estado: x.estado, totalPagar: n(x.total_pagar), fechaPago: fechaISO(x.fecha_pago) } : { mes: mm, estado: null, totalPagar: 0 };
            }),
            anual: {
                anio, desde: delAnio[0] || periodo, hasta: periodo,
                ventas: { afecto: sumar(v, 'afecto'), exento: sumar(v, 'exento'), notas: sumar(v, 'notas'), neto: sumar(v, 'neto') },
                compras: { afecto: sumar(c, 'afecto'), exento: sumar(c, 'exento'), notas: sumar(c, 'notas'), neto: sumar(c, 'neto') },
                // Lo declarado en el año, mes a mes. Solo lo cerrado: un F29 a
                // medio preparar todavía puede cambiar.
                f29Pagado: delAnio.reduce((t, mm) => t + (declaraciones[mm]?.estado === 'declarado' ? n(declaraciones[mm].total_pagar) : 0), 0),
                ppm: delAnio.reduce((t, mm) => t + (declaraciones[mm]?.estado === 'declarado' ? n(declaraciones[mm].ppm) : 0), 0),
                retenciones: delAnio.reduce((t, mm) => t + (declaraciones[mm]?.estado === 'declarado' ? n(declaraciones[mm].retencion_honorarios) : 0), 0),
                // Ventas menos compras, acumulado. Es una referencia, no la renta:
                // faltan sueldos, honorarios, arriendos y todo lo que no es factura.
                serie: delAnio.map(mm => {
                    const dif = (v[mm] || vacio).neto - (c[mm] || vacio).neto;
                    acumulado += dif;
                    return { mes: mm, diferencia: dif, acumulado };
                }),
            },
            cuenta: { deuda: cuenta.deuda, facturasImpagas: cuenta.facturasImpagas, proximoVencimiento: fechaISO(cuenta.proximoVencimiento) },
            emitidasPorElCliente: emitidas.rows[0]?.n || 0,
            remuneraciones: (trabajadores.rows[0]?.n || previred.rows.length) ? {
                trabajadores: trabajadores.rows[0]?.n || 0,
                previred: previred.rows[0] ? {
                    mes: previred.rows[0].mes, estado: previred.rows[0].estado, trabajadores: previred.rows[0].trabajadores,
                    totalPagar: n(previred.rows[0].total_pagar), vencimiento: fechaISO(previred.rows[0].vencimiento),
                    fechaPago: fechaISO(previred.rows[0].fecha_pago),
                } : null,
            } : null,
            // Más detalle (28-10-2026)
            composicionVentas: ['facturas', 'exentas', 'boletas', 'tarjeta', 'notas_debito', 'otros', 'notas_credito']
                .filter(g => grupos[g]?.monto)
                .map(g => ({ grupo: g, monto: g === 'notas_credito' ? -grupos[g].monto : grupos[g].monto, documentos: grupos[g].documentos })),
            ivaSerie: meses12.map(mm => {
                const deb = (v[mm] || vacio).iva, cred = (c[mm] || vacio).iva;
                return { mes: mm, debito: deb, credito: cred, neto: deb - cred, declarado: declaraciones[mm] ? n(declaraciones[mm].total_pagar) : null };
            }),
            vencimientos: vencimientos.slice(0, 6),
            principalesAnio: {
                clientes: clientesAnio.rows.map(r => ({ rut: r.rut, nombre: r.nombre, neto: n(r.neto), documentos: r.documentos })),
                proveedores: proveedoresAnio.rows.map(r => ({ rut: r.rut, nombre: r.nombre, neto: n(r.neto), documentos: r.documentos })),
            },
            pagosSimplePyme: pagos,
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
        const [planes, { facturas, deuda, proximoVencimiento }] = await Promise.all([
            pool.query(
                `SELECT p.nombre, p.periodicidad, ep.precio_pactado, ep.fecha_inicio
                   FROM empresa_plan ep JOIN plan p ON p.id = ep.plan_id
                  WHERE ep.empresa_id = $1 AND (ep.fecha_termino IS NULL OR ep.fecha_termino >= CURRENT_DATE)
                  ORDER BY ep.principal DESC NULLS LAST, ep.created_at`, [empresa.id]),
            cuentaConSimplePyme(empresa.id),
        ]);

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
            deuda,
            proximoVencimiento: fechaISO(proximoVencimiento),
        });
    } catch (error) {
        console.error('❌ Portal · ficha:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo cargar la ficha.' });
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

    // `detalle` y `descripcion` van en la bitácora para «Repetir la última
    // factura»: el libro guarda montos y receptor, no qué se facturó.
    const evento = {
        modulo: 'portal', accion: 'emitir_factura', entidad: 'documento',
        detalle: { tipoDte: 33, empresaId: empresa.id, rutEmisor, rutReceptor, neto, detalle, descripcion },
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

// ── GET /api/portal/empresas/:id/receptores[?rut=] ──────────────────────────
// A quién le factura. Sin RUT: sus clientes más recientes, para elegirlos con
// un clic. Con RUT: el nombre de ese cliente y la última factura que le hizo,
// para que la revisión diga A QUIÉN y no solo un número que se puede tipear mal.
//
// Solo mira los libros de SU empresa —nunca la cartera de la firma ni la de
// otras organizaciones— y no consulta al SII: si el RUT no aparece, se dice
// «cliente nuevo» y el SII pone el nombre al emitir.
const SIN_PUNTOS = (col) => `upper(regexp_replace(${col}, '[^0-9kK]', '', 'g'))`;

export const receptores = async (req, res) => {
    const empresa = await empresaDelPortal(req, req.params.id).catch(() => null);
    if (!empresa) return noEsTuya(res);

    try {
        if (!req.query.rut) {
            const { rows } = await pool.query(
                `SELECT ${SIN_PUNTOS('d.rut_cliente')} AS rut, MAX(d.razon_social_cliente) AS nombre,
                        MAX(d.fecha_emision) AS ultima, COUNT(*)::int AS facturas
                   FROM documentos_emitidos_empresa d
                  WHERE d.empresa_id = $1 AND d.tipo_dte IN (33, 34, 56)
                    AND ${SIN_PUNTOS('d.rut_cliente')} ~ '^[0-9]{6,9}[0-9K]$'
                  GROUP BY 1 ORDER BY ultima DESC LIMIT 6`, [empresa.id]);
            return res.json({ success: true, frecuentes: rows.map(r => ({ rut: cleanRut(r.rut), nombre: r.nombre, facturas: r.facturas, ultima: fechaISO(r.ultima) })) });
        }

        const rut = cleanRut(String(req.query.rut));
        if (!validateRut(rut)) return res.status(400).json({ success: false, message: 'El RUT no es válido.' });
        const plano = rut.replace(/[^0-9K]/g, '');

        const [venta, compra, bitacora] = await Promise.all([
            pool.query(
                `SELECT d.razon_social_cliente AS nombre, d.fecha_emision, d.monto_neto
                   FROM documentos_emitidos_empresa d
                  WHERE d.empresa_id = $1 AND d.tipo_dte IN (33, 34, 56) AND ${SIN_PUNTOS('d.rut_cliente')} = $2
                  ORDER BY d.fecha_emision DESC, d.created_at DESC LIMIT 1`, [empresa.id, plano]),
            pool.query(
                `SELECT d.razon_social_proveedor AS nombre FROM documentos_recibidos_empresa d
                  WHERE d.empresa_id = $1 AND ${SIN_PUNTOS('d.rut_proveedor')} = $2
                  ORDER BY d.fecha_emision DESC LIMIT 1`, [empresa.id, plano]),
            // Qué se facturó la última vez: solo lo sabe la bitácora, y solo de
            // lo emitido desde acá.
            pool.query(
                `SELECT detalle->>'detalle' AS detalle, detalle->>'descripcion' AS descripcion,
                        (detalle->>'neto')::bigint AS neto, created_at
                   FROM bitacora_sistema
                  WHERE modulo = 'portal' AND accion = 'emitir_factura' AND resultado = 'ok'
                    AND detalle->>'empresaId' = $1::text AND detalle->>'rutReceptor' = $2
                  ORDER BY created_at DESC LIMIT 1`, [empresa.id, rut]),
        ]);

        const v = venta.rows[0], b = bitacora.rows[0];
        return res.json({
            success: true,
            rut,
            nombre: v?.nombre || compra.rows[0]?.nombre || null,
            // De dónde salió el nombre: «ventas» = ya le facturó; «compras» = es
            // un proveedor suyo (puede pasar: un arriendo que se cobra de vuelta).
            fuente: v ? 'ventas' : compra.rows[0] ? 'compras' : null,
            ultima: v ? {
                fecha: fechaISO(v.fecha_emision), neto: n(v.monto_neto),
                detalle: b?.detalle || null, descripcion: b?.descripcion || null,
            } : null,
        });
    } catch (error) {
        console.error('❌ Portal · receptores:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo buscar el cliente.' });
    }
};

// ── POST /api/portal/empresas/:id/pedidos ───────────────────────────────────
// «Pedir un cambio»: el cliente no edita su ficha, la pide. El pedido entra
// como un TICKET al módulo de Tickets, a nombre del responsable de la empresa
// —o del administrador más antiguo de la organización, si no tiene— y con
// aviso en la campana. Así no depende de que alguien lea un correo.
const LARGO_PEDIDO = { min: 5, max: 1000 };

export const pedirCambio = async (req, res) => {
    const empresa = await empresaDelPortal(req, req.params.id).catch(() => null);
    if (!empresa) return noEsTuya(res);

    const mensaje = String(req.body?.mensaje || '').replace(/\s+\n/g, '\n').trim();
    if (mensaje.length < LARGO_PEDIDO.min) return res.status(400).json({ success: false, message: 'Cuéntanos qué hay que cambiar.' });
    if (mensaje.length > LARGO_PEDIDO.max) return res.status(400).json({ success: false, message: `Máximo ${LARGO_PEDIDO.max} caracteres.` });

    try {
        // Responsable de la empresa → responsable por defecto → admin más antiguo (10-11-2026).
        const destino = await responsableDeEmpresa(empresa.id, req.user.organizacionId || null);

        const titulo = `Pedido de ${empresa.razon_social}: ${mensaje.split('\n')[0].slice(0, 80)}`;
        const { rows: [tarea] } = await pool.query(
            `INSERT INTO tarea (organizacion_id, empresa_id, titulo, descripcion, tipo, prioridad, estado,
                                responsable_id, origen, creado_por, visibilidad)
             VALUES ($1, $2, $3, $4, 'ticket', 'media', 'pendiente', $5, 'cliente', $6, 'proyecto')
             RETURNING id, created_at`,
            [req.user.organizacionId || null, empresa.id, titulo.slice(0, 250),
             `${mensaje}\n\n— Enviado por ${req.user.nombre || 'el cliente'} desde su cuenta en la plataforma.`,
             destino?.id || null, req.user.usuarioId]);

        await notificarA([destino?.id], {
            actor: req.user, tipo: 'tarea_asignada',
            titulo: `${empresa.razon_social} pidió un cambio`,
            descripcion: mensaje.slice(0, 140),
            prioridad: 'media', entidad: 'tarea', entidadId: tarea.id,
        }).catch(() => {});
        await registrar(req, {
            modulo: 'portal', accion: 'pedir_cambio', entidad: 'tarea', entidadId: tarea.id,
            descripcion: `Portal · pedido de cambio de ${empresa.razon_social}`,
            detalle: { empresaId: empresa.id, largo: mensaje.length },
        }).catch(() => {});

        return res.status(201).json({ success: true, pedido: { id: tarea.id, creado: tarea.created_at } });
    } catch (error) {
        console.error('❌ Portal · pedir cambio:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo enviar el pedido. Inténtalo de nuevo.' });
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
