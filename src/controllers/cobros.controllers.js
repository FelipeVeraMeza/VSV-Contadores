import { pool } from '../database/db.js';
import { decrypt, generateHash } from '../utils/crypto.js';
import { cleanRut } from '../lib/rut.js';
// Robot masivo del SII (el mismo de Emisión de DTE → Factura Electrónica).
import { emitirLotePuppeteer, estadoRobot } from '../components/facturacion/scripts/factura_masiva.mjs';
import { registrar } from '../utils/bitacora.js';
import { credencialesDelSistema, puedeUsarCuentaDelSistema } from '../utils/credencialesFacturacion.js';
import { claveDeCuenta, cuentaOcupada, tomarCuenta, soltarCuenta, motivoOcupada } from '../utils/candadoSii.js';
import { reservarLote33, liberarLote33, progresoLoteController } from './dte.controllers.js';
// Neto, IVA, total y saldo de un cobro. La MISMA regla que usa la pantalla:
// copiada acá, el mes sumaría una cosa y la fila mostraría otra.
import { montosDeCobro, saldoDeCobro } from '../lib/montosCobro.js';
import { mesDe } from '../lib/vencimiento.js';
import { esFechaValida, hoyChile, mesChile, diaDe } from '../lib/hoyChile.js';
import { SQL_PRECIO_PLAN, cobrosSinCrear, generarCobrosDelMes, sincronizarFicha } from '../services/cobrosPorPlan.js';
import { errorDePagoManual } from '../lib/pagoDeCobro.js';
import { avisarPagoAlCliente, avisarCorreccionPago } from '../utils/avisoPagoCliente.js';

// ============================================================================
// CICLO DE COBRO MENSUAL (honorarios del despacho a sus clientes)
//
//   · Fin de mes (26) → se emiten las facturas de las empresas con servicio activo.
//   · El pago vence el día 5 del mes siguiente.
//   · Estados: POR_EMITIR → PENDIENTE_PAGO → PAGADA | PENDIENTE_RECIBO
//     ("vencido" se DERIVA de PENDIENTE_PAGO + fecha_vencimiento pasada, no se almacena)
//
// Todo va filtrado por organizacion_id (aislamiento multi-tenant).
// ============================================================================

const DIA_AVISO_FACTURACION = 26; // desde este día se avisa que hay que facturar

// Precio mensual del cliente, en orden de prioridad:
//   1. empresa.precio_mensual → el NETO negociado de la planilla (ej. ROVIRA $220.000)
//   2. plan.precio_base       → el precio del plan, si no hay negociado
//   3. 0                      → plan FREE o sin plan
// Se usa como SQL escalar; las tablas se referencian como `e` (empresa) y `p` (plan).
const SQL_PRECIO_MENSUAL = `COALESCE(e.precio_mensual, p.precio_base, 0)`;
// MODO PRUEBA (23-10-2026): lo que deja una solicitud PRUEBA-… de la oficina
// virtual no se cobra, no se factura y no cuenta en los números del mes.
// Requiere la migración 2026-10-23_pagos_prueba_prospectos.sql.
const SIN_PRUEBA_CM = `cm.es_prueba IS NOT TRUE`;
const SIN_PRUEBA_E = `e.es_prueba IS NOT TRUE`;
// El día 1 del mes en curso, en hora de Chile.
const MES_EN_CURSO_SQL = `date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)::date`;

// EMPRESA FACTURABLE — el CRM manda.
// Reproduce en SQL, tal cual, lo que el CRM muestra como cliente ACTIVO en su
// control de clientes (clasificarCliente + exclusión de empresas creadas por
// clientes). Así el "Cobro del Mes" factura exactamente a los mismos clientes
// que el CRM marca como activos, ni uno más:
//   · en_cartera IS NOT FALSE  → sigue en la planilla de trabajo (no archivada)
//   · activo    IS NOT FALSE   → no está dada de baja en su ficha
//   · su creador NO es un usuario Cliente (esas empresas van a la pestaña
//     "usuarios" del CRM; no son clientes del despacho y no se facturan)
//   · NO tuvo servicios y todos inactivos (si tuvo y ninguno sigue activo → baja)
// La tabla empresa se referencia siempre como `e`. Vive en services/cobrosPorPlan.js
// (28-10-2026), que es quien genera los cobros por plan.

// periodo: 'YYYY-MM' → primer día del mes. Sin parámetro, el mes en curso.
// El periodo llega como «YYYY-MM» y se convierte en el día 1 de ese mes, que es
// la convención de la tabla: `periodo` representa un MES, no un día.
//
// SE VALIDA EL FORMATO · 15-09-2026. Antes se concatenaba lo que viniera: un
// «2026-09-01» en la URL se volvía «2026-09-01-01» y Postgres respondía
// «invalid input syntax for type date», que el controlador convertía en un 500.
// La pantalla completa de Cobro del Mes se caía por un parámetro mal escrito.
//
// Es el mismo criterio que ya se aplicó en la lista de tareas: un filtro sin
// sentido no debe tumbar la pantalla, simplemente no filtra — y se cae al mes
// en curso, que es lo que el usuario esperaba ver.
const periodoSql = (periodo) => {
    const p = String(periodo || '').trim();
    return /^\d{4}-(0[1-9]|1[0-2])$/.test(p) ? `${p}-01` : null;
};

// El mes a facturar: 'YYYY-MM' → 'YYYY-MM-01'; vacío → null (el mes en curso);
// un mes FUTURO → false (no se factura un servicio que no ha empezado).
export const periodoFacturable = (periodo) => {
    const p = periodoSql(periodo);
    if (!p) return null;
    // El mes en curso es el de Chile: en Railway (UTC) el último día del mes
    // desde las 21 h ya era «el mes siguiente» y dejaba facturarlo antes de tiempo.
    const actual = `${mesChile()}-01`;
    return p > actual ? false : p;
};

// Lista los cobros de un periodo, con datos de la empresa
export const listarCobros = async (req, res) => {
    try {
        const organizacionId = req.user?.organizacionId || null;
        const { periodo, estado, vencidos, folio } = req.query;

        const params = [];
        const where = [];

        if (organizacionId) { params.push(organizacionId); where.push(`cm.organizacion_id = $${params.length}`); }
        // Lo de una prueba de la oficina virtual no es cobranza (23-10-2026).
        where.push(SIN_PRUEBA_CM);

        // Búsqueda por folio (27-10-2026): quien busca «1576» no sabe de qué mes
        // es la factura, así que se busca en TODOS los períodos. Igualdad exacta:
        // un prefijo («15») traería medio libro de ventas. Acepta varios
        // separados por coma o espacio: «1576, 1580».
        const foliosBuscados = [...new Set(String(folio || '').split(/[^0-9]+/).filter(Boolean))].slice(0, 50);
        // Al pedir los vencidos NO se filtra por mes: la mora se arrastra de períodos
        // anteriores y acotarla al mes elegido la dejaba invisible.
        const soloVencidos = String(vencidos) === 'true';
        if (foliosBuscados.length) {
            params.push(foliosBuscados);
            where.push(`TRIM(cm.folio) = ANY($${params.length}::text[])`);
        } else if (soloVencidos) {
            where.push(`cm.estado = 'PENDIENTE_PAGO'`);
            where.push(`cm.fecha_vencimiento < (now() AT TIME ZONE 'America/Santiago')::date`);
        } else {
            const per = periodoSql(periodo);
            if (per) { params.push(per); where.push(`cm.periodo = $${params.length}::date`); }
            else where.push(`cm.periodo = date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)::date`);

            if (estado) { params.push(estado); where.push(`cm.estado = $${params.length}`); }
        }

        // `suspendida` viaja con cada cobro: una factura vencida hay que cobrarla
        // aunque el cliente ya no esté en cartera, y quien la cobra necesita saber
        // que se dio de baja —el trato es distinto y ya no hay servicio que cortar.
        const { rows } = await pool.query(
            `SELECT cm.id, cm.empresa_id, cm.periodo, cm.monto_esperado, cm.monto_facturado,
                    cm.monto_anulado,
                    cm.folio, cm.tipo_dte, cm.estado, cm.fecha_emision, cm.fecha_vencimiento, cm.fecha_pago,
                    -- Datos de facturación (11-09-2026). Van en la lista y no en
                    -- una consulta aparte: la pantalla los muestra por fila, y
                    -- pedirlos de a uno serían 100 viajes para pintar el mes.
                    cm.orden_compra, cm.forma_pago, cm.fecha_facturacion,
                    -- Periodo del SERVICIO facturado (24-09-2026). Distinto de
                    -- la columna periodo, que es el mes del ciclo de cobro: el
                    -- caso que lo motivó es facturar el 21 de septiembre un
                    -- servicio de agosto. Son dos columnas porque un servicio
                    -- puede cubrir varios meses (una regularización enero-marzo).
                    cm.servicio_desde, cm.servicio_hasta,
                    -- CÓMO SE PAGÓ (23-10-2026): medio, quién lo registró, la
                    -- nota y, si fue por Flow, la orden del pago ligado.
                    cm.medio_pago, cm.pagado_por_nombre, cm.pago_registrado_nombre, cm.pago_nota,
                    (SELECT pf.commerce_order FROM conciliacion_pago cp JOIN pago_flow pf ON pf.id = cp.pago_flow_id
                      WHERE cp.cobro_id = cm.id ORDER BY cp.created_at DESC LIMIT 1) AS flow_orden,
                    -- Pagos parciales (17-09-2026). Va como subconsulta y no como
                    -- JOIN + GROUP BY: la consulta ya agrupa por nada y agregar un
                    -- GROUP BY obligaría a listar las 30 columnas de arriba.
                    COALESCE((SELECT SUM(a.monto) FROM cobro_abono a
                               WHERE a.cobro_id = cm.id), 0) AS monto_pagado,
                    (SELECT COUNT(*) FROM cobro_abono a WHERE a.cobro_id = cm.id)::int AS n_abonos,
                    -- CÓMO QUEDÓ EL CORREO DE LA FACTURA (21-12-2026). Cobro del Mes
                    -- y Envío de facturas son ahora una sola pantalla: el pago y el
                    -- envío van en la misma fila. La fecha se guarda en UTC sin zona.
                    CASE WHEN cf.id IS NOT NULL THEN json_build_object(
                        'estado', cf.estado, 'motivo', cf.motivo, 'correo', cf.correo,
                        'fecha', (cf.fecha AT TIME ZONE 'UTC'), 'datos', cf.datos) END AS correo_envio,
                    -- El plan de ESTE cobro (28-10-2026); sin plan = puntual o anterior.
                    e.razon_social, COALESCE(pc.nombre, p.nombre) AS plan,
                    (cm.empresa_plan_id IS NULL) AS sin_plan,
                    e.rut_encrypted, e.email_corporativo, e.nombre_rep,
                    (e.activo IS FALSE OR e.en_cartera IS FALSE) AS suspendida,
                    -- DEUDA VENCIDA DEL CLIENTE (29-09-2026). Un cobro «por emitir»
                    -- de un cliente que debe no sale en el lote salvo que se
                    -- autorice a mano: la lista tiene que decirlo, o parece que
                    -- se va a facturar y no. Misma regla que aplica el botón.
                    (SELECT COALESCE(SUM(COALESCE(v.monto_facturado, v.monto_esperado)), 0)
                       FROM cobro_mensual v
                      WHERE v.empresa_id = cm.empresa_id AND v.id <> cm.id
                        AND v.estado = 'PENDIENTE_PAGO' AND v.fecha_vencimiento < (now() AT TIME ZONE 'America/Santiago')::date) AS mora_monto,
                    (SELECT MIN(v.periodo) FROM cobro_mensual v
                      WHERE v.empresa_id = cm.empresa_id AND v.id <> cm.id
                        AND v.estado = 'PENDIENTE_PAGO' AND v.fecha_vencimiento < (now() AT TIME ZONE 'America/Santiago')::date) AS mora_desde,
                    -- EL HISTORIAL DE PAGO DEL CLIENTE · 16-09-2026
                    --
                    -- Sirve para separar al moroso del pago que nadie registró.
                    -- Un cliente que pagó nueve meses seguidos sin fallar una sola
                    -- vez y de golpe aparece impago no es un moroso: es mucho más
                    -- probable que el pago esté hecho y sin cargar.
                    --
                    -- No es teoría. El 15-09 se midió: de 25 impagos de agosto, 18
                    -- eran de clientes con 6 a 9 meses pagados sin fallar, y era el
                    -- primer impago de cada uno. Dos de ellos se confirmaron
                    -- pagados ese mismo día, una hora después de mandarles el aviso
                    -- de servicio suspendido.
                    --
                    -- La tasa de cobro del estudio va entre 87% y 97% todos los
                    -- meses; agosto marcaba 70%. Eso no es que 25 clientes dejaran
                    -- de pagar el mismo mes.
                    --
                    -- Con estos dos números la pantalla puede decir por dónde
                    -- empezar a revisar, en vez de dejar 24 impagos sin orden.
                    (SELECT COUNT(*) FROM cobro_mensual h
                      WHERE h.empresa_id = cm.empresa_id
                        AND h.folio IS NOT NULL AND h.estado = 'PAGADA')::int AS pagos_previos,
                    (SELECT COUNT(*) FROM cobro_mensual h
                      WHERE h.empresa_id = cm.empresa_id
                        AND h.folio IS NOT NULL AND h.estado = 'PENDIENTE_PAGO')::int AS impagos_previos,
                    -- Personas ligadas a la empresa. Quien cobra se acuerda del
                    -- interlocutor, no siempre de la razón social, así que la
                    -- búsqueda tiene que alcanzarlas.
                    --
                    -- Son DOS orígenes distintos y hay que unir los dos:
                    --   · empresa_representante → los representantes legales
                    --     (es la tabla que está poblada de verdad).
                    --   · persona_empresa       → terceros del CRM ligados a la
                    --     empresa con un cargo (hoy vacía, pero es por donde
                    --     entran los contactos que no son representantes).
                    (SELECT json_agg(x ORDER BY x->>'orden')
                       FROM (
                            SELECT json_build_object(
                                     'nombre', er.nombre,
                                     'cargo',  'rep. legal',
                                     'correo', er.email,
                                     'orden',  CASE WHEN er.principal THEN '0' ELSE '1' END) AS x
                              FROM empresa_representante er
                             WHERE er.empresa_id = e.id AND er.nombre IS NOT NULL
                            UNION ALL
                            SELECT json_build_object(
                                     'nombre', trim(concat_ws(' ', ps.nombre, ps.apellidos)),
                                     'cargo',  pe.cargo,
                                     'correo', (SELECT pc.correo FROM persona_correo pc
                                                 WHERE pc.persona_id = ps.id
                                                 ORDER BY pc.principal DESC NULLS LAST LIMIT 1),
                                     'orden',  '2') AS x
                              FROM persona_empresa pe
                              JOIN persona ps ON ps.id = pe.persona_id
                             WHERE pe.empresa_id = e.id
                       ) t) AS personas
             FROM cobro_mensual cm
             JOIN empresa e ON e.id = cm.empresa_id
             LEFT JOIN plan p ON p.id = e.plan_id
             LEFT JOIN empresa_plan epc ON epc.id = cm.empresa_plan_id
             LEFT JOIN plan pc ON pc.id = epc.plan_id
             -- El folio es único en correos_facturas: no duplica filas.
             LEFT JOIN correos_facturas cf ON cf.folio = TRIM(cm.folio)
                   AND cf.organizacion_id IS NOT DISTINCT FROM cm.organizacion_id
             ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
             ORDER BY e.razon_social ASC`,
            params
        );

        // «Vencido» es lo mismo que en el filtro de vencidos (SQL): la fecha de
        // vencimiento ya pasó en Chile. Comparar el Date de la columna contra
        // `new Date()` lo daba por vencido EL MISMO DÍA del vencimiento.
        const hoy = hoyChile();
        const cobros = rows.map(r => {
            const vence = r.fecha_vencimiento ? diaDe(r.fecha_vencimiento) : null;
            const facturado = r.monto_facturado === null ? null : parseFloat(r.monto_facturado);
            const anulado = parseFloat(r.monto_anulado) || 0;
            return {
                id: r.id,
                empresaId: r.empresa_id,
                razonSocial: r.razon_social,
                // El RUT viaja cifrado en la base: se descifra acá porque el
                // buscador de la pantalla filtra por él y SQL no puede verlo.
                rut: (() => { try { return decrypt(r.rut_encrypted) || ''; } catch { return ''; } })(),
                correo: r.email_corporativo || '',
                correoEnvio: r.correo_envio || null,
                // Representante legal y demás personas asociadas, para que buscar
                // por el nombre de un contacto encuentre el cobro de su empresa.
                nombreRep: r.nombre_rep || '',
                personas: r.personas || [],
                plan: r.plan || 'Sin plan',
                // Factura puntual: no es de ningún plan contratado (28-10-2026)
                sinPlan: r.sin_plan === true,
                // Cliente dado de baja que aún debe: sigue en cobranza, ya no en cartera
                suspendida: r.suspendida === true,
                moraMonto: Math.round(parseFloat(r.mora_monto) || 0),
                moraDesde: r.mora_desde || null,
                // Historial de pago: con esto la pantalla distingue al moroso del
                // pago sin registrar. Ver el comentario largo en la consulta.
                pagosPrevios: r.pagos_previos || 0,
                impagosPrevios: r.impagos_previos || 0,
                periodo: r.periodo,
                montoEsperado: parseFloat(r.monto_esperado) || 0,
                montoFacturado: facturado,
                // Lo devuelto por notas de crédito y lo que queda realmente por cobrar
                montoAnulado: anulado,
                montoCobrable: facturado === null ? null : Math.max(0, facturado - anulado),
                folio: r.folio,
                tipoDte: r.tipo_dte,
                estado: r.estado,
                anulada: r.estado === 'ANULADA',
                fechaEmision: r.fecha_emision,
                fechaVencimiento: r.fecha_vencimiento,
                fechaPago: r.fecha_pago,
                medioPago: r.medio_pago || null,
                pagadoPor: r.pagado_por_nombre || null,
                pagoRegistradoPor: r.pago_registrado_nombre || null,
                pagoNota: r.pago_nota || null,
                flowOrden: r.flow_orden || null,
                // Datos de facturación. NULL significa «no se registró», y se
                // muestra como vacío: no se inventa un valor por omisión.
                ordenCompra: r.orden_compra || '',
                formaPago: r.forma_pago || null,
                fechaFacturacion: r.fecha_facturacion,
                // Qué mes de servicio cubre esta factura. NULL en los 1.085
                // cobros anteriores al 24-09-2026: no se rellenaron suponiendo
                // que el servicio es el mes del ciclo, porque muchas veces no lo
                // es y es justo lo que este campo viene a aclarar.
                servicioDesde: r.servicio_desde,
                servicioHasta: r.servicio_hasta,
                // PAGOS PARCIALES · 17-09-2026
                //
                // `montoPagado` es lo abonado EN PESOS RECIBIDOS (con IVA), que
                // es como transfiere el cliente. El saldo se arma con la misma
                // función que usa la pantalla para que las dos digan lo mismo.
                montoPagado: parseFloat(r.monto_pagado) || 0,
                nAbonos: r.n_abonos || 0,
                // Neto, IVA, total, pagado y lo que falta. Se manda ya calculado
                // porque el mismo número lo necesitan la fila, el buscador y el
                // mostrador del mes: calculado tres veces, se desincroniza.
                ...(() => {
                    const s = saldoDeCobro({
                        montoEsperado: parseFloat(r.monto_esperado) || 0,
                        montoFacturado: facturado,
                        montoAnulado: anulado,
                        tipoDte: r.tipo_dte,
                        estado: r.estado,
                        montoPagado: parseFloat(r.monto_pagado) || 0,
                    });
                    return { iva: s.iva, montoBruto: s.bruto, pagado: s.pagado, falta: s.falta };
                })(),
                // Derivado: pendiente de pago y ya pasó el vencimiento.
                // Una anulada nunca vence: no hay nada que cobrar.
                vencido: r.estado === 'PENDIENTE_PAGO' && !!vence && vence < hoy,
                // El monto emitido coincide con el esperado
                montoCoincide: r.monto_facturado !== null &&
                               parseFloat(r.monto_facturado) === parseFloat(r.monto_esperado)
            };
        });

        return res.json({ success: true, cobros, total: cobros.length });
    } catch (err) {
        console.error('❌ Error listando cobros:', err.message);
        return res.status(500).json({ success: false, message: 'Error al obtener los cobros.' });
    }
};

// Resumen (KPIs) del periodo + si toca avisar que hay que facturar
export const resumenCobros = async (req, res) => {
    try {
        const organizacionId = req.user?.organizacionId || null;
        const { periodo } = req.query;
        const per = periodoSql(periodo);

        // El id de la organización va SIEMPRE como parámetro fijo (puede ser null),
        // porque la subconsulta de mora lo necesita aunque el WHERE de arriba lo
        // omita. Armarlo solo cuando existe dejaba a `facturables` apuntando a un
        // $1 inexistente en el caso sin organización.
        const params = [organizacionId];
        const where = [];
        if (organizacionId) where.push(`organizacion_id = $1`);
        where.push(`es_prueba IS NOT TRUE`);   // modo prueba (23-10-2026)
        if (per) { params.push(per); where.push(`periodo = $${params.length}::date`); }
        else where.push(`periodo = date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)::date`);

        // `facturables` = lo que realmente saldría en la emisión masiva: por emitir,
        // con monto, y del cliente que no arrastra deuda vencida. El botón mostraba
        // `por_emitir` a secas y prometía más facturas de las que iba a emitir.
        const { rows } = await pool.query(
            `SELECT
                -- El total acompaña al monto del mes, así que cuenta lo mismo
                -- que él: sin las anuladas. Decir "92 empresas" junto a un monto
                -- que solo cubre 91 no cuadra con nada.
                -- Tampoco los de $0: son clientes que ese mes NO se facturan
                -- (lo decidió la oficina). Contarlos daba «109 empresas» y
                -- «Por emitir 5 · $0» con el mes ya entero emitido (30-09-2026).
                COUNT(*) FILTER (WHERE estado <> 'ANULADA' AND monto_esperado > 0) AS total,
                COUNT(*) FILTER (WHERE estado = 'POR_EMITIR' AND monto_esperado > 0) AS por_emitir,
                COUNT(*) FILTER (WHERE estado = 'POR_EMITIR' AND NOT (monto_esperado > 0)) AS en_cero,
                COUNT(*) FILTER (WHERE estado = 'POR_EMITIR' AND monto_esperado > 0
                                   AND empresa_id NOT IN (
                                       SELECT v.empresa_id FROM cobro_mensual v
                                        WHERE v.estado = 'PENDIENTE_PAGO'
                                          AND v.fecha_vencimiento < (now() AT TIME ZONE 'America/Santiago')::date
                                          AND ($1::uuid IS NULL OR v.organizacion_id = $1)
                                   ))                                      AS facturables,
                -- LOS QUE NO SE VAN A FACTURAR POR ARRASTRAR DEUDA · 15-09-2026
                -- Es el complemento de "facturables", y hace falta contarlo aparte
                -- porque la pantalla mostraba «Por emitir 94» junto a «Facturar 73»
                -- sin decir en ninguna parte dónde estaban los otros 21. Con el
                -- monto al lado se ve lo que de verdad está en juego: en septiembre
                -- eran $860.504 que no se iban a facturar.
                COUNT(*) FILTER (WHERE estado = 'POR_EMITIR' AND monto_esperado > 0
                                   AND empresa_id IN (
                                       SELECT v.empresa_id FROM cobro_mensual v
                                        WHERE v.estado = 'PENDIENTE_PAGO'
                                          AND v.fecha_vencimiento < (now() AT TIME ZONE 'America/Santiago')::date
                                          AND ($1::uuid IS NULL OR v.organizacion_id = $1)
                                   ))                                      AS bloqueados_mora,
                COALESCE(SUM(monto_esperado) FILTER (WHERE estado = 'POR_EMITIR' AND monto_esperado > 0
                                   AND empresa_id IN (
                                       SELECT v.empresa_id FROM cobro_mensual v
                                        WHERE v.estado = 'PENDIENTE_PAGO'
                                          AND v.fecha_vencimiento < (now() AT TIME ZONE 'America/Santiago')::date
                                          AND ($1::uuid IS NULL OR v.organizacion_id = $1)
                                   )), 0)                                  AS monto_bloqueado_mora,
                COUNT(*) FILTER (WHERE estado = 'PENDIENTE_PAGO')          AS pendiente_pago,
                COUNT(*) FILTER (WHERE estado = 'PAGADA')                  AS pagada,
                -- Pagó y nunca se le hizo la factura (22-12-2026).
                COUNT(*) FILTER (WHERE estado = 'PAGADA' AND COALESCE(TRIM(folio), '') = '') AS pagadas_sin_factura,
                COUNT(*) FILTER (WHERE estado = 'PENDIENTE_RECIBO')        AS pendiente_recibo,
                COUNT(*) FILTER (WHERE estado = 'PENDIENTE_PAGO'
                                   AND fecha_vencimiento < (now() AT TIME ZONE 'America/Santiago')::date)   AS vencidos,
                COUNT(*) FILTER (WHERE estado = 'ANULADA')                 AS anuladas,
                -- Las ANULADAS no suman: su factura se dio de baja con nota de
                -- crédito y no hay nada que cobrar. Incluirlas hacía que el
                -- "Total del mes" mostrara plata que ya no existe —YOVANKA
                -- MATULIC, $60.500 anulados el 28-08-2026, seguía sumando—.
                COALESCE(SUM(monto_esperado) FILTER (WHERE estado <> 'ANULADA'), 0) AS monto_esperado,
                COALESCE(SUM(monto_esperado) FILTER (WHERE estado = 'POR_EMITIR'), 0) AS monto_por_emitir,
                -- «Pendiente de pago» era la única tarjeta sin monto: mostraba un
                -- número suelto junto a tres cifras que sí decían cuánta plata
                -- había detrás. Un 3 sin monto no se puede comparar con nada.
                COALESCE(SUM(monto_esperado) FILTER (WHERE estado = 'PENDIENTE_PAGO'), 0) AS monto_pendiente,
                COALESCE(SUM(monto_anulado), 0)                            AS monto_anulado,
                -- Lo realmente facturado del período: emitido menos lo devuelto por notas
                COALESCE(SUM(COALESCE(monto_facturado,0) - COALESCE(monto_anulado,0))
                         FILTER (WHERE estado <> 'ANULADA'), 0)            AS monto_neto
             FROM cobro_mensual
             ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`,
            params
        );
        const r = rows[0];

        // Los vencidos NO se acotan al período elegido: una factura vencida lo está
        // sin importar de qué mes sea. Acotado al mes, el indicador daba 0 hasta el
        // día 5 del mes siguiente —cuando vencen las del mes— y escondía la mora real
        // arrastrada de meses anteriores.
        const { rows: [glob] } = await pool.query(
            `SELECT COUNT(*) AS n, COALESCE(SUM(monto_esperado), 0) AS monto,
                    MIN(fecha_vencimiento) AS mas_antiguo
             FROM cobro_mensual
             WHERE estado = 'PENDIENTE_PAGO' AND fecha_vencimiento < (now() AT TIME ZONE 'America/Santiago')::date
               AND ($1::uuid IS NULL OR organizacion_id = $1)`,
            [organizacionId]
        );
        // Lo vencido en pesos de verdad —con IVA y descontando abonos—, que es
        // lo que hay que pedirle al cliente. La suma de netos de arriba queda
        // por compatibilidad, pero la pantalla ya no la muestra: al lado de
        // «faltan $11.900» por fila, un total neto no cuadraba con nada.
        const { rows: filasVencidas } = await pool.query(
            `SELECT cm.estado, cm.tipo_dte, cm.monto_esperado, cm.monto_facturado, cm.monto_anulado,
                    COALESCE((SELECT SUM(a.monto) FROM cobro_abono a WHERE a.cobro_id = cm.id), 0) AS monto_pagado
               FROM cobro_mensual cm
              WHERE cm.estado = 'PENDIENTE_PAGO' AND cm.fecha_vencimiento < (now() AT TIME ZONE 'America/Santiago')::date
                AND ($1::uuid IS NULL OR cm.organizacion_id = $1)`,
            [organizacionId]
        );
        const faltaVencida = filasVencidas.reduce((a, f) => a + saldoDeCobro({
            montoEsperado: parseFloat(f.monto_esperado) || 0,
            montoFacturado: f.monto_facturado === null ? null : parseFloat(f.monto_facturado),
            montoAnulado: parseFloat(f.monto_anulado) || 0,
            tipoDte: f.tipo_dte, estado: f.estado,
            montoPagado: parseFloat(f.monto_pagado) || 0,
        }).falta, 0);

        // COBROS QUE NO VE NADIE · 15-09-2026
        //
        // Un cobro con `organizacion_id` en NULL queda fuera del filtro de su
        // dueño y de todos los demás: no aparece en esta pantalla, no suma al
        // «Total del mes» y nadie lo persigue. El 15-09 eran 4 por $642.600 y la
        // pantalla declaraba $4.5M de septiembre cuando eran $5.2M.
        //
        // La causa ya está tapada (el cobro hereda la organización de su empresa,
        // ver src/utils/cobroDeFactura.js). Esto es el detector: si vuelven a
        // aparecer, se ven acá en vez de descubrirse por casualidad.
        //
        // Va en su propia consulta porque la de arriba filtra por organización,
        // que es justamente lo que estos no tienen.
        const { rows: [huerf] } = await pool.query(
            `SELECT COUNT(*) AS n, COALESCE(SUM(monto_esperado), 0) AS monto
               FROM cobro_mensual
              WHERE organizacion_id IS NULL
                AND ($1::date IS NULL OR periodo = $1::date)`,
            [per || null]
        );

        // ════════════════════════════════════════════════════════════════════
        // EL MOSTRADOR DE LA COBRANZA · 17-09-2026
        // ────────────────────────────────────────────────────────────────────
        // «Un mostrador que diga de lo facturado cuánto ya se pagó y cuánto
        //  falta por pagar», más «monto de IVA y total IVA incluido».
        //
        // SE SUMA EN JAVASCRIPT Y NO EN SQL, A PROPÓSITO. El IVA depende del
        // tipo de documento (una exenta no lleva) y esa regla ya vive en
        // src/lib/montosCobro.js, que es la que usa la pantalla. Escribir el
        // mismo CASE en SQL crearía una segunda verdad: el día que alguien
        // agregue un tipo exento, el mes y la fila mostrarían cifras distintas
        // y no habría forma de saber cuál está bien.
        //
        // Son ~100 filas por mes: el costo de traerlas es irrelevante al lado
        // de que las dos cifras no puedan discrepar nunca.
        const { rows: filasDelMes } = await pool.query(
            `SELECT cm.estado, cm.tipo_dte, cm.monto_esperado, cm.monto_facturado, cm.monto_anulado,
                    COALESCE((SELECT SUM(a.monto) FROM cobro_abono a WHERE a.cobro_id = cm.id), 0) AS monto_pagado
               FROM cobro_mensual cm
              ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`,
            params
        );

        // La forma de pago predeterminada de la organización. Viaja con el
        // resumen porque la pantalla la necesita para premarcarla en el panel
        // «Datos»: el endpoint para GUARDARLA existía desde el 11-09, pero nada
        // la leía ni la ofrecía, así que la mitad del pedido —«debe poder
        // marcarse ahí qué opción quiere uno como predeterminada»— no se podía
        // usar desde ninguna pantalla.
        const { rows: [org] } = organizacionId
            ? await pool.query('SELECT forma_pago_default FROM organizacion WHERE id = $1', [organizacionId])
            : { rows: [null] };

        const cobranza = filasDelMes.reduce((acc, f) => {
            const s = saldoDeCobro({
                montoEsperado: parseFloat(f.monto_esperado) || 0,
                montoFacturado: f.monto_facturado === null ? null : parseFloat(f.monto_facturado),
                montoAnulado: parseFloat(f.monto_anulado) || 0,
                tipoDte: f.tipo_dte, estado: f.estado,
                montoPagado: parseFloat(f.monto_pagado) || 0,
            });
            // Las anuladas quedan fuera de todo: su factura se dio de baja y no
            // hay nada que cobrar ni IVA que enterar.
            if (f.estado === 'ANULADA') return acc;
            acc.neto  += s.neto;
            acc.iva   += s.iva;
            acc.bruto += s.bruto;
            // Lo pagado y lo que falta solo cuentan sobre lo YA EMITIDO: lo que
            // está por emitir todavía no se le puede cobrar a nadie, y meterlo
            // en «falta por pagar» convertiría el mes entero en deuda el día 1.
            if (f.estado !== 'POR_EMITIR') {
                acc.emitidoBruto += s.bruto;
                acc.pagado += s.pagado;
                acc.falta  += s.falta;
                // Abonos de verdad cargados, distinto de «se marcó pagada».
                acc.abonado += Math.min(s.abonado, s.bruto);
                if (s.abonado > 0 && !s.cubierto) acc.conPagoParcial += 1;
            }
            return acc;
        }, { neto: 0, iva: 0, bruto: 0, emitidoBruto: 0, pagado: 0, falta: 0, abonado: 0, conPagoParcial: 0 });

        // Día y mes de Chile, no del servidor (UTC en Railway).
        const diaDelMes = Number(hoyChile().slice(8, 10));
        const porEmitir = parseInt(r.por_emitir) || 0;
        // LOS QUE FALTA CREAR · 22-12-2026. Solo del mes en curso: el resumen
        // contaba lo ya creado, y con el mes sin preparar decía «todo facturado»
        // y el aviso del día 26 no salía. Si la cuenta falla, el resumen igual sirve.
        const esMesEnCurso = !per || per.slice(0, 7) === mesChile();
        const falta = esMesEnCurso
            ? await cobrosSinCrear(pool, { organizacionId, mes: MES_EN_CURSO_SQL })
                .catch((e) => { console.error('⚠️  Cobros sin crear:', e.message); return null; })
            : null;
        const sinCrear = falta?.n || 0;
        // Cuántos días faltan para la fecha de facturación (0 = ya toca)
        const diasParaFacturar = diaDelMes >= DIA_AVISO_FACTURACION ? 0 : DIA_AVISO_FACTURACION - diaDelMes;

        return res.json({
            success: true,
            periodo: per || `${mesChile()}-01`,
            total: parseInt(r.total) || 0,
            porEmitir,
            sinCrear, montoSinCrear: falta?.monto || 0, sinCrearConFactura: falta?.conFactura || 0,
            pagadasSinFactura: parseInt(r.pagadas_sin_factura) || 0,
            // Los que de verdad se emitirían (sin los $0 ni los que están en mora)
            facturables: parseInt(r.facturables) || 0,
            // Y los que NO, por arrastrar deuda: la diferencia entre «Por emitir»
            // y el botón «Facturar N», que antes no se explicaba en ninguna parte.
            bloqueadosMora: parseInt(r.bloqueados_mora) || 0,
            montoBloqueadoMora: parseFloat(r.monto_bloqueado_mora) || 0,
            // Cobros sin organización: invisibles para todos, no suman al total.
            huerfanos: parseInt(huerf.n) || 0,
            montoHuerfano: parseFloat(huerf.monto) || 0,
            pendientePago: parseInt(r.pendiente_pago) || 0,
            pagada: parseInt(r.pagada) || 0,
            pendienteRecibo: parseInt(r.pendiente_recibo) || 0,
            // vencidos = TODA la mora, de cualquier período (ver comentario arriba).
            // vencidosDelPeriodo queda por si se necesita el dato acotado al mes.
            vencidos: parseInt(glob.n) || 0,
            montoVencido: parseFloat(glob.monto) || 0,
            faltaVencida: Math.round(faltaVencida),
            enCero: parseInt(r.en_cero) || 0,
            vencidoMasAntiguo: glob.mas_antiguo || null,
            vencidosDelPeriodo: parseInt(r.vencidos) || 0,
            // Facturas dadas de baja con nota de crédito: no son mora, no se cobran.
            anuladas: parseInt(r.anuladas) || 0,
            montoAnulado: parseFloat(r.monto_anulado) || 0,
            // Ingreso real del período = lo emitido menos lo anulado
            montoNeto: parseFloat(r.monto_neto) || 0,
            montoEsperado: parseFloat(r.monto_esperado) || 0,
            montoPorEmitir: parseFloat(r.monto_por_emitir) || 0,
            montoPendiente: parseFloat(r.monto_pendiente) || 0,
            // EL MOSTRADOR DE LA COBRANZA (17-09-2026): neto, IVA y total del
            // mes, y de lo ya emitido cuánto se pagó y cuánto falta. Todo en
            // pesos de verdad —con IVA— porque es lo que transfiere el cliente.
            cobranza: {
                neto: Math.round(cobranza.neto),
                iva: Math.round(cobranza.iva),
                bruto: Math.round(cobranza.bruto),
                emitidoBruto: Math.round(cobranza.emitidoBruto),
                pagado: Math.round(cobranza.pagado),
                falta: Math.round(cobranza.falta),
                abonado: Math.round(cobranza.abonado),
                conPagoParcial: cobranza.conPagoParcial,
            },
            formaPagoDefault: org?.forma_pago_default || null,
            // Aviso: desde el día 26 y mientras queden facturas por emitir
            avisoFacturacion: diaDelMes >= DIA_AVISO_FACTURACION && (porEmitir + sinCrear) > 0,
            diaFacturacion: DIA_AVISO_FACTURACION,  // día del mes en que toca facturar
            diasParaFacturar                        // cuenta regresiva
        });
    } catch (err) {
        console.error('❌ Error en resumen de cobros:', err.message);
        return res.status(500).json({ success: false, message: 'Error al obtener el resumen.' });
    }
};

// Genera los cobros POR_EMITIR del periodo en curso y los reconcilia con el CRM.
// Es idempotente y actúa como "sincronizar con el CRM":
//   1. Da de alta un cobro POR_EMITIR por cada PLAN VIGENTE al que le toque este
//      mes (28-10-2026: antes era uno por cliente, y una factura extra en el mes
//      dejaba al cliente sin su mensualidad — AMIL e Inversiones AYE en octubre).
//   2. Da de baja los cobros AÚN NO EMITIDOS cuyo plan se cerró o cuyo cliente ya
//      no es facturable. Nunca se tocan las facturas ya emitidas o pagadas.
// La regla vive en services/cobrosPorPlan.js.
export const generarCobros = async (req, res) => {
    const client = await pool.connect();
    try {
        const organizacionId = req.user?.organizacionId || null;
        await client.query('BEGIN');

        const { generados, removidos } = await generarCobrosDelMes(client, { organizacionId, mes: MES_EN_CURSO_SQL });
        const ins = { rowCount: generados };
        const del = { rowCount: removidos };

        await client.query('COMMIT');

        // Generar el ciclo del mes crea ~100 cobros de una vez y define a quién
        // se le va a facturar. Sin registro, un mes con cobros de más o de
        // menos no se puede rastrear hasta quién apretó el botón ni cuándo.
        await registrar(req, {
            modulo: 'cobros', accion: 'generar_ciclo',
            entidad: 'periodo', entidadId: null,
            descripcion: `Ciclo del mes generado: ${ins.rowCount} cobro(s) creado(s)`
                       + (del.rowCount ? `, ${del.rowCount} depurado(s) por baja del plan o del cliente` : ''),
            detalle: { generados: ins.rowCount, removidos: del.rowCount },
        });

        return res.json({
            success: true,
            generados: ins.rowCount,
            removidos: del.rowCount,
            message: `${ins.rowCount} cobros generados` +
                     (del.rowCount ? `, ${del.rowCount} depurados (plan dado de baja o cliente inactivo)` : '') + '.'
        });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('❌ Error generando cobros:', err.message);
        return res.status(500).json({ success: false, message: 'Error al generar los cobros.' });
    } finally {
        client.release();
    }
};

// Recalcula el monto esperado de los cobros aún no emitidos, según plan × tramo.
// Útil cuando se corrigen planes o precios.
export const recalcularMontos = async (req, res) => {
    try {
        const organizacionId = req.user?.organizacionId || null;
        const { periodo } = req.body || {};
        const per = periodo ? `${periodo}-01` : null;

        // Cada cobro toma el precio de SU plan (28-10-2026). Los cobros sin plan
        // (anteriores a la regla) siguen con el honorario de la ficha.
        const { rowCount } = await pool.query(
            `UPDATE cobro_mensual cm
             SET monto_esperado = CASE WHEN cm.empresa_plan_id IS NOT NULL THEN sub.precio_plan ELSE sub.precio_ficha END,
                 updated_at = NOW()
             FROM (
                SELECT e.id AS empresa_id, ${SQL_PRECIO_MENSUAL} AS precio_ficha,
                       (SELECT ${SQL_PRECIO_PLAN} FROM empresa_plan ep JOIN plan p ON p.id = ep.plan_id
                         WHERE ep.id = c.empresa_plan_id) AS precio_plan,
                       c.id AS cobro_id
                FROM cobro_mensual c JOIN empresa e ON e.id = c.empresa_id LEFT JOIN plan p ON p.id = e.plan_id
             ) sub
             WHERE cm.id = sub.cobro_id
               AND cm.estado = 'POR_EMITIR'
               AND cm.periodo = COALESCE($1::date, date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)::date)
               AND ($2::uuid IS NULL OR cm.organizacion_id = $2)`,
            [per, organizacionId]
        );
        // Las empresas dadas de baja no se facturan
        await pool.query(
            `DELETE FROM cobro_mensual cm USING empresa e
             WHERE cm.empresa_id = e.id AND e.activo = FALSE
               AND cm.estado = 'POR_EMITIR'
               AND cm.periodo = COALESCE($1::date, date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)::date)`,
            [per]
        );
        // Recalcular reescribe el monto de todos los cobros sin emitir del mes.
        // Es una acción masiva sobre dinero: tiene que quedar quién la hizo.
        if (rowCount) {
            await registrar(req, {
                modulo: 'cobros', accion: 'recalcular_montos',
                entidad: 'periodo', entidadId: null,
                descripcion: `${rowCount} monto(s) recalculado(s) desde el plan y el tramo`,
                detalle: { actualizados: rowCount, periodo: per },
            });
        }
        return res.json({ success: true, actualizados: rowCount, message: `${rowCount} montos recalculados.` });
    } catch (err) {
        console.error('❌ Error recalculando montos:', err.message);
        return res.status(500).json({ success: false, message: 'Error al recalcular los montos.' });
    }
};

// Corrige a mano el monto esperado de un cobro (casos negociados / excepciones)
export const editarMontoCobro = async (req, res) => {
    try {
        const { id } = req.params;
        const { montoEsperado } = req.body;
        const organizacionId = req.user?.organizacionId || null;

        const monto = Number(montoEsperado);
        if (!Number.isFinite(monto) || monto < 0) {
            return res.status(400).json({ success: false, message: 'Monto no válido.' });
        }

        // El monto ANTERIOR se captura en el mismo UPDATE con una subconsulta:
        // sin él la bitácora diría «cambió el monto a $50.000» sin decir desde
        // cuánto, que es justo el dato que se necesita cuando un cliente
        // reclama que le cobraron de más.
        const { rows } = await pool.query(
            `UPDATE cobro_mensual c
             SET monto_esperado = $2, updated_at = NOW()
             FROM (SELECT id, monto_esperado AS antes FROM cobro_mensual WHERE id = $1) v
             WHERE c.id = v.id AND ($3::uuid IS NULL OR c.organizacion_id = $3)
             RETURNING c.id, c.empresa_id, c.periodo, v.antes`,
            [id, monto, organizacionId]
        );
        if (!rows.length) return res.status(404).json({ success: false, message: 'Cobro no encontrado.' });

        const previo = Number(rows[0].antes || 0);
        const { rows: [empresa] } = await pool.query(
            'SELECT razon_social FROM empresa WHERE id = $1', [rows[0].empresa_id]);
        await registrar(req, {
            modulo: 'cobros', accion: 'editar_monto',
            entidad: 'cobro', entidadId: id,
            descripcion: `Monto de ${empresa?.razon_social || 'un cobro'} cambiado de `
                       + `$${previo.toLocaleString('es-CL')} a $${monto.toLocaleString('es-CL')}`,
            detalle: { antes: previo, despues: monto, diferencia: monto - previo,
                       empresaId: rows[0].empresa_id, periodo: rows[0].periodo },
        });

        return res.json({ success: true, message: 'Monto actualizado.' });
    } catch (err) {
        console.error('❌ Error editando monto:', err.message);
        return res.status(500).json({ success: false, message: 'Error al actualizar el monto.' });
    }
};

// ============================================================================
// DATOS DE FACTURACIÓN DE UN COBRO · orden de compra, crédito/débito y fecha
// ----------------------------------------------------------------------------
// Tres pedidos del módulo FACTURADOR (11-09-2026). Los tres son datos que el
// negocio ya usaba y que no tenían dónde guardarse.
//
// LO QUE ESTO NO HACE: no los manda al SII. Son campos del formulario del SII y
// para que salgan impresos en el documento hay que escribirlos en su página,
// cosa del robot. Acá quedan registrados y visibles, que es lo que permite
// contestar «¿qué orden de compra tenía esta factura?» sin adivinar.
//
// LA REGLA DEL DÍA 9, y por qué vive acá y no en un CHECK de la base:
//
//     «Si se factura con fecha del mes anterior, esta no debe poder ponerse si
//      uno se encuentra en el 9no día del mes»
//
// Depende de qué día es HOY. Un CHECK con (now() AT TIME ZONE 'America/Santiago')::date se reevalúa también al
// LEER, así que una fila perfectamente válida al guardarla se volvería inválida
// al mes siguiente y reventaría consultas que no tienen nada que ver con esto.
// Acá además se puede explicar el motivo a quien lo intenta, que un CHECK no
// hace.
// ============================================================================
const FORMAS_PAGO = ['credito', 'debito'];

// Devuelve el problema, o null si la fecha se puede usar.
//
// El tope es el día 9 INCLUSIVE: «no debe poder ponerse si uno se encuentra en
// el 9no día» — estando en el día 9 ya no se puede. Hasta el 8 sí.
// `hoy` es 'AAAA-MM-DD' de Chile: con la hora del servidor (UTC) el día 8 a las
// 21 h ya contaba como día 9 y bloqueaba la fecha del mes anterior antes de tiempo.
const revisarFechaFacturacion = (fecha, hoyArg = hoyChile()) => {
    if (!fecha) return null;                       // vaciarla siempre se puede
    const hoy = typeof hoyArg === 'string' ? hoyArg
        : hoyArg.toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
    if (!esFechaValida(String(fecha).slice(0, 10))) return 'La fecha de facturación no es válida.';

    const mesDe = (t) => Number(t.slice(0, 4)) * 12 + Number(t.slice(5, 7)) - 1;
    const mesesAtras = mesDe(hoy) - mesDe(String(fecha).slice(0, 10));

    if (mesesAtras < 0) {
        return 'La fecha de facturación no puede ser de un mes futuro.';
    }
    if (mesesAtras >= 2) {
        return 'La fecha de facturación no puede ser de más de un mes atrás.';
    }
    if (mesesAtras === 1 && Number(hoy.slice(8, 10)) >= 9) {
        return 'Ya es día 9 o más: no se puede facturar con fecha del mes anterior. '
             + 'Usa una fecha de este mes.';
    }
    return null;
};

export const editarDatosFacturacion = async (req, res) => {
    try {
        const { id } = req.params;
        const { ordenCompra, formaPago, fechaFacturacion,
                servicioDesde, servicioHasta } = req.body;
        const organizacionId = req.user?.organizacionId || null;

        // Cada campo es opcional por separado: `undefined` significa «no lo
        // toques», y `null`/'' significa «bórralo». Sin esa distinción, guardar
        // solo la orden de compra borraría la forma de pago que ya estaba.
        const tocaOC    = ordenCompra !== undefined;
        const tocaForma = formaPago !== undefined;
        const tocaFecha = fechaFacturacion !== undefined;
        const tocaDesde = servicioDesde !== undefined;
        const tocaHasta = servicioHasta !== undefined;
        if (!tocaOC && !tocaForma && !tocaFecha && !tocaDesde && !tocaHasta) {
            return res.status(400).json({ success: false, message: 'No se envió ningún dato para cambiar.' });
        }

        const oc = tocaOC ? (String(ordenCompra || '').trim() || null) : undefined;
        if (oc && oc.length > 40) {
            return res.status(400).json({ success: false, message: 'La orden de compra no puede pasar de 40 caracteres.' });
        }

        const forma = tocaForma ? (formaPago || null) : undefined;
        if (forma && !FORMAS_PAGO.includes(forma)) {
            return res.status(400).json({ success: false, message: 'La forma de pago debe ser «credito» o «debito».' });
        }

        const fecha = tocaFecha ? (fechaFacturacion || null) : undefined;
        const problemaFecha = tocaFecha ? revisarFechaFacturacion(fecha) : null;
        if (problemaFecha) return res.status(400).json({ success: false, message: problemaFecha });

        // PERIODO DEL SERVICIO · 24-09-2026
        //
        // OJO: NO pasa por revisarFechaFacturacion. Esa regla prohíbe facturar
        // con fecha de más de un mes atrás, y acá el mes atrás es el punto: el
        // caso que motivó todo esto es facturar el 21 de septiembre un servicio
        // de agosto. Aplicarle la misma validación prohibiría exactamente lo
        // que se vino a resolver.
        //
        // Se normaliza al día 1 porque lo que se cobra es un MES, no un día, y
        // así dos cobros del mismo mes comparan iguales.
        const alDia1 = (v) => {
            if (!v) return null;
            const s = String(v).slice(0, 10);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return undefined; // marca de inválida
            return `${s.slice(0, 7)}-01`;
        };
        const desde = tocaDesde ? alDia1(servicioDesde) : undefined;
        const hasta = tocaHasta ? alDia1(servicioHasta) : undefined;
        if (desde === undefined && tocaDesde) {
            return res.status(400).json({ success: false, message: 'El mes de inicio del servicio no es una fecha válida.' });
        }
        if (hasta === undefined && tocaHasta) {
            return res.status(400).json({ success: false, message: 'El mes de término del servicio no es una fecha válida.' });
        }
        // Se comprueba acá además del CHECK de la base para poder dar un mensaje
        // que se entienda: el error de Postgres habla de una restricción.
        if (desde && hasta && hasta < desde) {
            return res.status(400).json({
                success: false,
                message: 'El servicio no puede terminar antes de empezar.',
            });
        }

        // Los ::boolean/::varchar/::date NO son decoración: sin ellos Postgres
        // no puede deducir el tipo de un parámetro que solo aparece dentro de un
        // CASE y rechaza la consulta entera con «could not determine data type».
        // Es el mismo problema que tumbó la creación de tareas el 01-09-2026.
        const { rows } = await pool.query(
            `UPDATE cobro_mensual c
                SET orden_compra      = CASE WHEN $3::boolean  THEN $4::varchar  ELSE c.orden_compra END,
                    forma_pago        = CASE WHEN $5::boolean  THEN $6::varchar  ELSE c.forma_pago END,
                    fecha_facturacion = CASE WHEN $7::boolean  THEN $8::date     ELSE c.fecha_facturacion END,
                    servicio_desde    = CASE WHEN $9::boolean  THEN $10::date    ELSE c.servicio_desde END,
                    servicio_hasta    = CASE WHEN $11::boolean THEN $12::date    ELSE c.servicio_hasta END,
                    updated_at = NOW()
              WHERE c.id = $1 AND ($2::uuid IS NULL OR c.organizacion_id = $2)
              RETURNING c.id, c.empresa_id, c.periodo,
                        c.orden_compra, c.forma_pago, c.fecha_facturacion,
                        c.servicio_desde, c.servicio_hasta`,
            [id, organizacionId,
             tocaOC, oc ?? null, tocaForma, forma ?? null, tocaFecha, fecha ?? null,
             tocaDesde, desde ?? null, tocaHasta, hasta ?? null]
        );
        if (!rows.length) return res.status(404).json({ success: false, message: 'Cobro no encontrado.' });

        const { rows: [empresa] } = await pool.query(
            'SELECT razon_social FROM empresa WHERE id = $1', [rows[0].empresa_id]);
        // El mes en palabras: en la bitácora se lee «agosto 2026» mucho mejor
        // que «2026-08-01», que es lo que se guarda.
        const mesLargo = (iso) => iso
            ? new Date(`${iso}T12:00:00`).toLocaleDateString('es-CL', { month: 'long', year: 'numeric' })
            : '(sin)';

        const cambios = [
            tocaOC    ? `orden de compra: ${oc || '(sin)'}` : null,
            tocaForma ? `forma de pago: ${forma || '(sin)'}` : null,
            tocaFecha ? `fecha de facturación: ${fecha || '(sin)'}` : null,
            // Cambiar qué mes dice la factura es algo que alguien va a querer
            // rastrear después, sobre todo si el cliente reclama.
            (tocaDesde || tocaHasta)
                ? `periodo de servicio: ${mesLargo(desde ?? rows[0].servicio_desde)}`
                  + (hasta && hasta !== desde ? ` a ${mesLargo(hasta)}` : '')
                : null,
        ].filter(Boolean);

        await registrar(req, {
            modulo: 'cobros', accion: 'editar_datos_facturacion',
            entidad: 'cobro', entidadId: id,
            descripcion: `Datos de facturación de ${empresa?.razon_social || 'un cobro'} · ${cambios.join(' · ')}`,
            detalle: { empresaId: rows[0].empresa_id, periodo: rows[0].periodo, cambios },
        });

        return res.json({ success: true, message: 'Datos de facturación actualizados.', cobro: rows[0] });
    } catch (err) {
        console.error('❌ Error editando datos de facturación:', err.message);
        return res.status(500).json({ success: false, message: 'Error al actualizar los datos de facturación.' });
    }
};

// La forma de pago que viene marcada al emitir. Es de la ORGANIZACIÓN y no de
// cada persona: lo que se factura es de la oficina, y si cada uno tuviera la
// suya, dos personas emitiendo el mismo lote producirían facturas distintas.
export const guardarFormaPagoDefault = async (req, res) => {
    try {
        const { formaPago } = req.body;
        const organizacionId = req.user?.organizacionId || null;
        if (!organizacionId) {
            return res.status(400).json({ success: false, message: 'Tu usuario no tiene organización.' });
        }
        const valor = formaPago || null;
        if (valor && !FORMAS_PAGO.includes(valor)) {
            return res.status(400).json({ success: false, message: 'La forma de pago debe ser «credito» o «debito».' });
        }

        const { rows } = await pool.query(
            `UPDATE organizacion SET forma_pago_default = $2 WHERE id = $1
             RETURNING id, forma_pago_default`, [organizacionId, valor]);
        if (!rows.length) return res.status(404).json({ success: false, message: 'Organización no encontrada.' });

        await registrar(req, {
            modulo: 'cobros', accion: 'forma_pago_default',
            entidad: 'organizacion', entidadId: organizacionId,
            descripcion: `Forma de pago predeterminada: ${valor || '(ninguna)'}`,
        });
        return res.json({ success: true, formaPagoDefault: rows[0].forma_pago_default });
    } catch (err) {
        console.error('❌ Error guardando la forma de pago predeterminada:', err.message);
        return res.status(500).json({ success: false, message: 'Error al guardar la preferencia.' });
    }
};

// Exportada para las pruebas: la regla del día 9 se comprueba con fechas fijas,
// sin depender de qué día se corra la suite.
export { revisarFechaFacturacion };

// ============================================================================
// PAGO PARCIAL · los abonos de un cobro  (17-09-2026)
// ----------------------------------------------------------------------------
// «Agregar un monto de pago parcial que se pueda ingresar manual, agregar un
//  mostrador de información que diga de lo facturado cuánto ya se pagó y cuánto
//  falta por pagar» — COBRO DEL MES (MEJORAS).
//
// EL ABONO VA EN PESOS RECIBIDOS, O SEA CON IVA. `cobro_mensual` guarda neto,
// pero el cliente transfiere el total. Comparar el abono contra el neto daría
// por pagada con $50.000 una factura por la que el cliente debe $59.500.
// La regla del bruto vive en src/lib/montosCobro.js y es la misma que usa la
// pantalla; acá no se recalcula a mano.
//
// EL ESTADO SE MUEVE SOLO, PERO SOLO CUANDO HAY ABONOS:
//   · si los abonos cubren el total → el cobro pasa a PAGADA;
//   · si se borra un abono y deja de cubrirlo → vuelve a PENDIENTE_PAGO.
// Un cobro marcado PAGADA A MANO, sin abonos, NO se toca: los 883 cobros ya
// cerrados no tienen abonos cargados y reabrirlos sería inventarles una deuda.
// ============================================================================

// Trae el cobro con lo abonado. Filtra por organización: a un abono se llega por
// su cobro, así que el aislamiento se comprueba acá, en un solo lugar.
export const cobroConAbonos = async (cobroId, organizacionId) => {
    const { rows } = await pool.query(
        `SELECT cm.id, cm.empresa_id, cm.estado, cm.periodo, cm.folio, cm.tipo_dte,
                cm.monto_esperado, cm.monto_facturado, cm.monto_anulado,
                COALESCE((SELECT SUM(a.monto) FROM cobro_abono a WHERE a.cobro_id = cm.id), 0) AS monto_pagado,
                e.razon_social
           FROM cobro_mensual cm
           LEFT JOIN empresa e ON e.id = cm.empresa_id
          WHERE cm.id = $1 AND ($2::uuid IS NULL OR cm.organizacion_id = $2)`,
        [cobroId, organizacionId]);
    if (!rows.length) return null;
    const r = rows[0];
    return {
        ...r,
        montoEsperado: parseFloat(r.monto_esperado) || 0,
        montoFacturado: r.monto_facturado === null ? null : parseFloat(r.monto_facturado),
        montoAnulado: parseFloat(r.monto_anulado) || 0,
        montoPagado: parseFloat(r.monto_pagado) || 0,
        tipoDte: r.tipo_dte,
    };
};

// Deja el estado que corresponde a lo abonado y lo devuelve.
export const ajustarEstadoPorAbonos = async (cobroId) => {
    const { rows } = await pool.query(
        `SELECT cm.id, cm.estado, cm.tipo_dte, cm.monto_esperado, cm.monto_facturado, cm.monto_anulado,
                COALESCE(SUM(a.monto), 0) AS abonado, COUNT(a.id)::int AS n_abonos
           FROM cobro_mensual cm
           LEFT JOIN cobro_abono a ON a.cobro_id = cm.id
          WHERE cm.id = $1
          GROUP BY cm.id`, [cobroId]);
    if (!rows.length) return null;
    const r = rows[0];
    // Una anulada no se cierra ni se reabre por abonos: su factura ya no existe.
    if (r.estado === 'ANULADA') return r.estado;

    const { bruto } = montosDeCobro({
        montoEsperado: parseFloat(r.monto_esperado) || 0,
        montoFacturado: r.monto_facturado === null ? null : parseFloat(r.monto_facturado),
        montoAnulado: parseFloat(r.monto_anulado) || 0,
        tipoDte: r.tipo_dte,
    });
    const abonado = parseFloat(r.abonado) || 0;
    if (!r.n_abonos) return r.estado;   // sin abonos no hay nada que deducir

    if (abonado >= bruto && bruto > 0 && r.estado !== 'PAGADA') {
        // La fecha de pago es la del ÚLTIMO abono, no la de hoy: es cuando el
        // cliente terminó de pagar, y es lo que se mira al conciliar con el banco.
        await pool.query(
            `UPDATE cobro_mensual
                SET estado = 'PAGADA',
                    fecha_pago = COALESCE((SELECT MAX(fecha) FROM cobro_abono WHERE cobro_id = $1), (now() AT TIME ZONE 'America/Santiago')::date),
                    updated_at = NOW()
              WHERE id = $1`, [cobroId]);
        return 'PAGADA';
    }
    if (abonado < bruto && r.estado === 'PAGADA') {
        // Se borró un abono y el cobro dejó de estar cubierto: vuelve a deber.
        await pool.query(
            `UPDATE cobro_mensual
                SET estado = 'PENDIENTE_PAGO', fecha_pago = NULL, updated_at = NOW()
              WHERE id = $1`, [cobroId]);
        return 'PENDIENTE_PAGO';
    }
    return r.estado;
};

// Los pagos parciales de un cobro, del más nuevo al más viejo.
export const listarAbonos = async (req, res) => {
    try {
        const cobro = await cobroConAbonos(req.params.id, req.user?.organizacionId || null);
        if (!cobro) return res.status(404).json({ success: false, message: 'Cobro no encontrado.' });

        const { rows } = await pool.query(
            `SELECT id, monto, fecha, medio_pago, nota, registrado_nombre, created_at
               FROM cobro_abono WHERE cobro_id = $1 ORDER BY fecha DESC, created_at DESC`,
            [cobro.id]);

        return res.json({
            success: true,
            abonos: rows.map(a => ({
                id: a.id, monto: parseFloat(a.monto) || 0, fecha: a.fecha,
                medioPago: a.medio_pago || '', nota: a.nota || '',
                registradoPor: a.registrado_nombre || '', creadoEl: a.created_at,
            })),
            saldo: saldoDeCobro(cobro),
        });
    } catch (err) {
        console.error('❌ Error listando pagos parciales:', err.message);
        return res.status(500).json({ success: false, message: 'Error al obtener los pagos parciales.' });
    }
};

export const registrarAbono = async (req, res) => {
    try {
        const { id } = req.params;
        const { monto, fecha, medioPago, nota } = req.body;
        const organizacionId = req.user?.organizacionId || null;

        const cobro = await cobroConAbonos(id, organizacionId);
        if (!cobro) return res.status(404).json({ success: false, message: 'Cobro no encontrado.' });

        // El monto llega como texto desde la pantalla ("59.500"), donde el punto
        // es separador de MILES y no decimal: Number("59.500") daría 59,5. Es el
        // mismo error que en el CRM hizo que un plan de $190.000 entrara como $190.
        //
        // PERO EL SIGNO SE MIRA ANTES DE LIMPIAR. Quitar todo lo que no es
        // dígito convertía «-5000» en 5000: un monto negativo entraba como un
        // pago de $5.000 que nadie hizo. Lo encontró la suite pago-parcial el
        // 17-09-2026, antes de que llegara a producción.
        const texto = String(monto ?? '').trim();
        const limpio = /-/.test(texto) ? 0 : Math.round(Number(texto.replace(/[^0-9]/g, '')) || 0);
        if (limpio <= 0) {
            return res.status(400).json({ success: false, message: 'El monto del pago tiene que ser mayor que cero.' });
        }

        if (cobro.estado === 'ANULADA') {
            return res.status(400).json({
                success: false,
                message: 'Este cobro está anulado por nota de crédito: no hay nada que pagar.' });
        }

        const { bruto } = montosDeCobro(cobro);
        const yaAbonado = cobro.montoPagado;
        // NO SE ACEPTA COBRAR DE MÁS. Un abono que pasa el total casi siempre es
        // un dígito de más al escribir; dejarlo pasar deja el mes cuadrando con
        // plata que nadie recibió, y eso se descubre en la conciliación bancaria
        // semanas después, cuando ya nadie se acuerda.
        //
        // SALDO A FAVOR (27-10-2026): cuando el cliente SÍ pagó de más, quien
        // registra lo confirma (`excedenteASaldoFavor`) y la diferencia queda
        // como saldo a favor del cliente, para aplicarla a otra factura.
        let excedente = 0;
        let montoAbono = limpio;
        if (bruto > 0 && yaAbonado + limpio > bruto) {
            const falta = Math.max(0, bruto - yaAbonado);
            if (req.body?.excedenteASaldoFavor === true && falta > 0) {
                excedente = yaAbonado + limpio - bruto;
                montoAbono = falta;
            } else {
                return res.status(400).json({
                    success: false,
                    excede: falta > 0 ? { falta, sobra: yaAbonado + limpio - bruto } : null,
                    message: falta === 0
                        ? 'Este cobro ya está pagado por completo.'
                        : `El pago se pasa del total: faltan $${falta.toLocaleString('es-CL')} de $${bruto.toLocaleString('es-CL')} con IVA.`,
                });
            }
        }

        // La fecha puede ser anterior —el pago se carga después— pero no futura:
        // un pago que todavía no ocurrió no es un pago.
        const fechaTexto = String(fecha || '').slice(0, 10);
        if (fechaTexto && !esFechaValida(fechaTexto)) {
            return res.status(400).json({ success: false, message: 'La fecha del pago no es válida.' });
        }
        const fechaPago = fechaTexto || null;
        if (fechaPago && fechaPago > hoyChile()) {
            return res.status(400).json({ success: false, message: 'La fecha del pago no puede ser futura.' });
        }

        const { rows } = await pool.query(
            `INSERT INTO cobro_abono (cobro_id, monto, fecha, medio_pago, nota, registrado_por, registrado_nombre)
             VALUES ($1, $2, COALESCE($3::date, (now() AT TIME ZONE 'America/Santiago')::date), $4, $5, $6, $7)
             RETURNING id, monto, fecha`,
            [cobro.id, montoAbono, fechaPago, (medioPago || '').slice(0, 30) || null,
             (nota || '').slice(0, 500) || null, req.user?.usuarioId || null, req.user?.nombre || null]);
        if (excedente > 0) {
            await pool.query(
                `INSERT INTO saldo_favor (organizacion_id, empresa_id, monto, origen_cobro_id, nota, usuario_nombre)
                 VALUES ($1, $2, $3, $4, $5, $6)`,
                [organizacionId, cobro.empresa_id, excedente, cobro.id,
                 `Pagó de más en la factura ${cobro.folio || '(sin folio)'}`, req.user?.nombre || null]);
        }

        const estadoFinal = await ajustarEstadoPorAbonos(cobro.id);
        const saldo = saldoDeCobro({ ...(await cobroConAbonos(cobro.id, organizacionId)), estado: estadoFinal });

        await registrar(req, {
            modulo: 'cobros', accion: 'pago_parcial',
            entidad: 'cobro', entidadId: cobro.id,
            descripcion:
                `Pago parcial de $${limpio.toLocaleString('es-CL')}` +
                ` · factura ${cobro.folio || '(sin folio)'} de ${cobro.razon_social || '(empresa desconocida)'}` +
                ` · quedan $${saldo.falta.toLocaleString('es-CL')} de $${saldo.bruto.toLocaleString('es-CL')}`,
            detalle: {
                abonoId: rows[0].id, monto: limpio, medioPago: medioPago || null,
                bruto: saldo.bruto, pagado: saldo.pagado, falta: saldo.falta,
                estado: estadoFinal, folio: cobro.folio, periodo: cobro.periodo,
            },
        });

        // «Avisar al cliente» (10-11-2026): el correo de pago registrado. El
        // abono ya está guardado; si el aviso falla, se informa y nada más.
        const aviso = req.body?.avisarCliente === true
            ? await avisarPagoAlCliente({
                usuario: { usuarioId: req.user?.usuarioId || null, nombre: req.user?.nombre || null, organizacionId },
                cobroId: cobro.id, monto: montoAbono, fecha: fechaPago || hoyChile(), medio: medioPago || null,
            })
            : null;

        return res.json({
            success: true,
            aviso,
            message: (saldo.falta === 0
                ? 'Pago registrado. El cobro queda pagado por completo.'
                : `Pago registrado. Quedan $${saldo.falta.toLocaleString('es-CL')} por cobrar.`)
                + (excedente > 0 ? ` Quedan $${excedente.toLocaleString('es-CL')} como saldo a favor del cliente.` : ''),
            excedente,
            abono: { id: rows[0].id, monto: limpio, fecha: rows[0].fecha },
            saldo, estado: estadoFinal,
        });
    } catch (err) {
        console.error('❌ Error registrando el pago parcial:', err.message);
        return res.status(500).json({ success: false, message: 'Error al registrar el pago parcial.' });
    }
};

// Borrar un pago mal cargado. Sin esto, un dígito de más se arregla en la base a
// mano — y el saldo del mes queda dependiendo de que alguien se acuerde.
export const eliminarAbono = async (req, res) => {
    try {
        const { id, abonoId } = req.params;
        const organizacionId = req.user?.organizacionId || null;

        const cobro = await cobroConAbonos(id, organizacionId);
        if (!cobro) return res.status(404).json({ success: false, message: 'Cobro no encontrado.' });

        const { rows } = await pool.query(
            `DELETE FROM cobro_abono WHERE id = $1 AND cobro_id = $2 RETURNING monto`,
            [abonoId, cobro.id]);
        if (!rows.length) return res.status(404).json({ success: false, message: 'Pago no encontrado.' });

        const estadoFinal = await ajustarEstadoPorAbonos(cobro.id);
        const saldo = saldoDeCobro({ ...(await cobroConAbonos(cobro.id, organizacionId)), estado: estadoFinal });

        await registrar(req, {
            modulo: 'cobros', accion: 'pago_parcial_borrado',
            entidad: 'cobro', entidadId: cobro.id,
            descripcion:
                `Se borró un pago parcial de $${(parseFloat(rows[0].monto) || 0).toLocaleString('es-CL')}` +
                ` · factura ${cobro.folio || '(sin folio)'} de ${cobro.razon_social || '(empresa desconocida)'}` +
                ` · quedan $${saldo.falta.toLocaleString('es-CL')} por cobrar`,
            detalle: { abonoId, monto: parseFloat(rows[0].monto) || 0, saldo, estado: estadoFinal },
        });

        // Mismo caso que revertir: si se le avisó el pago, se le corrige (10-11-2026).
        const correccion = await avisarCorreccionPago({
            usuario: { usuarioId: req.user?.usuarioId || null, nombre: req.user?.nombre || null, organizacionId }, cobroId: cobro.id });
        return res.json({ success: true, message: 'Pago borrado.', saldo, estado: estadoFinal, correccion });
    } catch (err) {
        console.error('❌ Error borrando el pago parcial:', err.message);
        return res.status(500).json({ success: false, message: 'Error al borrar el pago parcial.' });
    }
};

// Registra la emisión de la factura: guarda folio + monto y pasa a PENDIENTE_PAGO
export const emitirCobro = async (req, res) => {
    try {
        const { id } = req.params;
        const { folio, montoFacturado, tipoDte } = req.body || {};
        const organizacionId = req.user?.organizacionId || null;

        // Un monto que no es número («abc») llegaba a Postgres y respondía 500; uno
        // negativo quedaba guardado como lo facturado.
        if (montoFacturado !== undefined && montoFacturado !== null && montoFacturado !== ''
            && !(Number.isFinite(Number(montoFacturado)) && Number(montoFacturado) >= 0)) {
            return res.status(400).json({ success: false, message: 'El monto facturado no es válido.' });
        }
        if (folio !== undefined && folio !== null && folio !== '' && !/^\d{1,10}$/.test(String(folio).trim())) {
            return res.status(400).json({ success: false, message: 'El folio debe ser un número.' });
        }

        const { rows } = await pool.query(
            `UPDATE cobro_mensual
             SET folio = COALESCE($2, folio),
                 monto_facturado = COALESCE($3, monto_facturado),
                 tipo_dte = COALESCE($4, tipo_dte),
                 estado = 'PENDIENTE_PAGO',
                 fecha_emision = NOW(),
                 updated_at = NOW()
             WHERE id = $1
               AND ($5::uuid IS NULL OR organizacion_id = $5)
             RETURNING id, empresa_id, periodo, monto_esperado, monto_facturado`,
            [id, folio || null, montoFacturado ?? null, tipoDte || null, organizacionId]
        );
        if (!rows.length) return res.status(404).json({ success: false, message: 'Cobro no encontrado.' });

        const r = rows[0];
        const coincide = r.monto_facturado !== null &&
                         parseFloat(r.monto_facturado) === parseFloat(r.monto_esperado);

        // ────────────────────────────────────────────────────────────────────
        // QUIÉN EMITIÓ ESTA FACTURA
        // ────────────────────────────────────────────────────────────────────
        // Emitir es la acción más grave del módulo: genera un documento
        // tributario real ante el SII y no se puede deshacer, solo anular con
        // nota de crédito.
        //
        // Hasta el 03-09-2026 NO se registraba. Se detectó buscando quién había
        // emitido dos facturas a empresas dadas de baja (folios 1478 y 1482) y
        // no había forma de saberlo: la bitácora anotaba los cambios de estado
        // pero no la emisión.
        //
        // Se guarda el desajuste de monto en el detalle: una factura emitida
        // por un monto distinto al esperado es lo primero que se busca cuando
        // un cliente reclama.
        const { rows: [empresa] } = await pool.query(
            'SELECT razon_social FROM empresa WHERE id = $1', [r.empresa_id]);
        await registrar(req, {
            modulo: 'cobros', accion: 'emitir_factura',
            entidad: 'cobro', entidadId: id,
            descripcion: `Factura ${folio ? `N°${folio}` : '(sin folio)'} emitida a `
                       + `${empresa?.razon_social || 'empresa desconocida'} por `
                       + `$${Number(r.monto_facturado || 0).toLocaleString('es-CL')}`
                       + (coincide ? '' : ' ⚠️ monto distinto al esperado'),
            detalle: {
                folio: folio || null,
                tipoDte: tipoDte || null,
                empresaId: r.empresa_id,
                periodo: r.periodo,
                montoEsperado: r.monto_esperado,
                montoFacturado: r.monto_facturado,
                montoCoincide: coincide,
            },
        });

        return res.json({
            success: true,
            montoCoincide: coincide,
            message: coincide
                ? 'Factura emitida. El monto coincide con el esperado.'
                : 'Factura emitida. ⚠️ El monto NO coincide con el esperado.'
        });
    } catch (err) {
        console.error('❌ Error emitiendo cobro:', err.message);
        return res.status(500).json({ success: false, message: 'Error al registrar la emisión.' });
    }
};

// Cambia el estado del cobro (marcar pagada, pendiente de recibo, revertir a pendiente de pago)
// POR_EMITIR permite reabrir un cobro anulado para volver a facturarlo (pasa cuando
// una factura se anula por error de monto y hay que reemitirla).
const ESTADOS_MANUALES = ['PENDIENTE_PAGO', 'PAGADA', 'PENDIENTE_RECIBO', 'ANULADA', 'POR_EMITIR'];

export const cambiarEstadoCobro = async (req, res) => {
    try {
        const { id } = req.params;
        const { estado } = req.body;
        const organizacionId = req.user?.organizacionId || null;
        // REVERTIR CON MOTIVO (27-10-2026): deshacer un «pagada» es tocar plata
        // registrada. Se pide por qué, queda en la bitácora y en el seguimiento
        // del cliente, y se borra el cómo-se-pagó, que ya no es cierto.
        const motivo = String(req.body?.motivo || '').trim().slice(0, 500);

        if (!ESTADOS_MANUALES.includes(estado)) {
            return res.status(400).json({ success: false, message: 'Estado no válido.' });
        }
        // «PAGADA» ya no se pone a secas (23-10-2026): hay que decir cómo se
        // pagó y, si fue por Flow, cuál pago. Eso lo hace POST
        // /conciliacion/cobros/:id/pagar (botón «Marcar pagada»).
        if (estado === 'PAGADA') {
            return res.status(400).json({ success: false, message: 'Para marcarla pagada usa «Marcar pagada»: hay que indicar cómo se pagó.' });
        }

        // Se devuelve DE QUIÉN y POR CUÁNTO era el cobro, no solo su id: hace
        // falta para la bitácora (ver abajo).
        const { rows: [previo] } = await pool.query(
            `SELECT estado FROM cobro_mensual WHERE id = $1 AND ($2::uuid IS NULL OR organizacion_id = $2)`,
            [id, organizacionId]);
        const revierte = previo?.estado === 'PAGADA' && estado !== 'PAGADA';
        if (revierte && motivo.length < 5) {
            return res.status(400).json({ success: false, message: 'Para revertir un pago escribe el motivo (por ejemplo: «se marcó por error, el pago era de otra empresa»).' });
        }

        const { rows } = await pool.query(
            `UPDATE cobro_mensual c
             SET estado = $2::text,
                 fecha_pago = CASE WHEN $2::text IN ('PAGADA','PENDIENTE_RECIBO') THEN COALESCE(fecha_pago, NOW()) ELSE NULL END,
                 medio_pago = CASE WHEN $4 THEN NULL ELSE medio_pago END,
                 pago_nota = CASE WHEN $4 THEN NULL ELSE pago_nota END,
                 pagado_por_nombre = CASE WHEN $4 THEN NULL ELSE pagado_por_nombre END,
                 pago_registrado_por = CASE WHEN $4 THEN NULL ELSE pago_registrado_por END,
                 pago_registrado_nombre = CASE WHEN $4 THEN NULL ELSE pago_registrado_nombre END,
                 updated_at = NOW()
             FROM (SELECT id, estado AS antes, medio_pago AS medio_antes FROM cobro_mensual WHERE id = $1) v
             WHERE c.id = v.id
               AND ($3::uuid IS NULL OR c.organizacion_id = $3)
             RETURNING c.id, c.folio, c.periodo, c.monto_facturado, c.monto_esperado, c.empresa_id,
                       v.antes, v.medio_antes,
                       (SELECT razon_social FROM empresa e WHERE e.id = c.empresa_id) AS razon_social`,
            [id, estado, organizacionId, revierte]
        );
        if (rows.length && revierte) {
            await pool.query(
                `INSERT INTO cobro_gestion (organizacion_id, empresa_id, cobro_id, tipo, texto, usuario_id, usuario_nombre)
                 VALUES ($1, $2, $3, 'reversion', $4, $5, $6)`,
                [organizacionId, rows[0].empresa_id, id,
                 `Pago revertido${rows[0].medio_antes ? ` (era ${rows[0].medio_antes})` : ''}: ${motivo}`,
                 req.user?.usuarioId || null, req.user?.nombre || null]).catch((e) => console.warn('⚠️ No se anotó la reversión en el seguimiento:', e.message));
        }

        if (rows.length) {
            // LA BITÁCORA TIENE QUE DECIR QUÉ COBRO, NO SOLO QUE HUBO UNO.
            //
            // Antes decía «Cobro marcado como PAGADA» y nada más. El 15-09-2026
            // hubo que averiguar quién había marcado qué —tres clientes que
            // decían estar pagados y uno que no aparecía— y con esa línea no se
            // podía: hubo que cruzar `entidad_id` contra la base a mano.
            //
            // Es plata: la regla de auditoría es que toda acción sobre dinero
            // deje rastro de quién la hizo Y sobre qué. El otro camino para
            // marcar pagado (contactos.controllers.js) ya lo hacía bien; este
            // era el que quedaba corto.
            //
            // También se anota el estado ANTERIOR, que es lo que permite ver un
            // ida y vuelta —marcar pagada y desmarcar— que hoy es invisible.
            const c = rows[0];
            const monto = Number(c.monto_facturado ?? c.monto_esperado ?? 0);
            await registrar(req, {
                modulo: 'cobros', accion: 'cambiar_estado',
                entidad: 'cobro', entidadId: id,
                descripcion:
                    `Cobro ${c.antes} → ${estado}` +
                    ` · factura ${c.folio || '(sin folio)'}` +
                    ` de ${c.razon_social || '(empresa desconocida)'}` +
                    (monto ? ` · $${monto.toLocaleString('es-CL')}` : '') +
                    (revierte ? ` · motivo: ${motivo}` : ''),
                detalle: {
                    estado, estadoAnterior: c.antes, folio: c.folio,
                    razonSocial: c.razon_social, monto,
                    periodo: c.periodo,
                    ...(revierte ? { motivo, medioAnterior: c.medio_antes } : {}),
                },
            });
        }
        if (!rows.length) return res.status(404).json({ success: false, message: 'Cobro no encontrado.' });
        // CORRECCIÓN AL CLIENTE (10-11-2026): si se le dijo «su pago quedó
        // registrado» y ahora se revierte, se le escribe. El motivo de la
        // reversión es interno y no va en el correo. null = no había que corregir.
        const correccion = revierte
            ? await avisarCorreccionPago({ usuario: { usuarioId: req.user?.usuarioId || null, nombre: req.user?.nombre || null, organizacionId }, cobroId: id })
            : null;
        return res.json({ success: true, message: 'Estado actualizado.', correccion });
    } catch (err) {
        console.error('❌ Error cambiando estado del cobro:', err.message);
        return res.status(500).json({ success: false, message: 'Error al actualizar el estado.' });
    }
};

// ============================================================================
// REGISTRAR EL PAGO DE UN CLIENTE DESDE EL CRM
// ----------------------------------------------------------------------------
// En el CRM se trabaja por cliente, no por cobro: quien atiende no sabe (ni
// tiene por qué saber) qué folio corresponde a qué mes. Este endpoint traduce
// «este cliente pagó» a lo que hay que tocar de verdad, que son sus cobros
// pendientes.
//
// Devuelve SIEMPRE qué se marcó y por cuánto, para que la pantalla pueda
// confirmarlo antes y dejar constancia después. Registrar un pago que no
// ocurrió es tan grave como no registrar uno que sí.
// ============================================================================
export const registrarPagoCliente = async (req, res) => {
    try {
        const { empresaId } = req.params;
        const organizacionId = req.user?.organizacionId || null;
        // `soloVencidos`: por defecto se salda TODO lo pendiente. Con esta bandera
        // se saldan solo los meses ya vencidos y se deja lo que aún está en plazo.
        const soloVencidos = req.query.soloVencidos === '1' || req.body?.soloVencidos === true;

        const filtroVencidos = soloVencidos ? `AND cm.fecha_vencimiento < (now() AT TIME ZONE 'America/Santiago')::date` : '';

        // CÓMO SE PAGÓ · 23-10-2026. También el pago en bloque del CRM dice el
        // medio. Flow no se acepta acá: un pago de Flow se liga uno a uno desde
        // «Marcar pagada» (Cobro del Mes), que lo saca de la bandeja de Bancos.
        const medio = String(req.body?.medioPago || '').trim();
        const error = errorDePagoManual({ medio, nota: req.body?.nota }, hoyChile());
        if (error) return res.status(400).json({ success: false, message: error });
        const nota = String(req.body?.nota || '').trim().slice(0, 500) || 'Pago registrado en bloque desde el CRM';

        const { rows } = await pool.query(
            `UPDATE cobro_mensual cm
                SET estado = 'PAGADA',
                    fecha_pago = COALESCE(cm.fecha_pago, NOW()),
                    medio_pago = $3, pago_nota = $4,
                    pago_registrado_por = $5::uuid, pago_registrado_nombre = $6,
                    updated_at = NOW()
              FROM empresa e
              WHERE cm.empresa_id = e.id
                AND e.id = $1
                AND cm.estado = 'PENDIENTE_PAGO'
                AND ($2::uuid IS NULL OR cm.organizacion_id = $2)
                ${filtroVencidos}
              RETURNING cm.id, cm.folio, to_char(cm.periodo,'YYYY-MM') AS periodo,
                        COALESCE(cm.monto_facturado, cm.monto_esperado) AS monto`,
            [empresaId, organizacionId, medio, nota, req.user?.usuarioId || null, req.user?.nombre || null]
        );

        const total = rows.reduce((s, r) => s + Number(r.monto || 0), 0);

        if (rows.length) {
            await registrar(req, {
                modulo: 'cobros', accion: 'registrar_pago',
                entidad: 'empresa', entidadId: empresaId,
                descripcion: `Pago registrado: ${rows.length} cobro(s) por $${total.toLocaleString('es-CL')}`,
                detalle: { periodos: rows.map(r => r.periodo), folios: rows.map(r => r.folio), total, medio },
            });
        }

        return res.json({
            success: true,
            marcados: rows.length,
            total,
            periodos: rows.map(r => r.periodo),
            message: rows.length
                ? `${rows.length} cobro(s) marcados como pagados por $${total.toLocaleString('es-CL')}.`
                : 'Este cliente no tenía cobros pendientes.',
        });
    } catch (err) {
        console.error('❌ Error registrando el pago del cliente:', err.message);
        return res.status(500).json({ success: false, message: 'No se pudo registrar el pago.' });
    }
};

// ============================================================================
// FACTURACIÓN MASIVA — emite en lote las facturas de honorarios de los cobros
// POR_EMITIR del mes, reutilizando el robot del SII (factura afecta 33).
// Flujo: previsualizar (revisar/editar/quitar/incluir) → facturar la lista final.
// El robot inicia sesión solo y corre en segundo plano; el progreso se sigue con
// GET /cobros/progreso y al terminar se vinculan los folios con /cobros/vincular-folios.
// ============================================================================

// Arma el objeto que espera el robot a partir de un cliente + monto.
// `reemitir` viaja hasta el robot para saltarse su candado anti-duplicados
// cuando la segunda factura del mes es intencional (ver factura_masiva.mjs).
// Se exporta para poder probar la glosa con datos reales. Leer el código
// confirma que la línea está escrita; solo llamándola se sabe que una factura
// de septiembre por un servicio de agosto dice «agosto». No la usa nadie más.
export const construirFacturaRobot = (
    { cobroId, empresaId, rut, razonSocial, plan, monto, correo, reemitir,
      servicioDesde, servicioHasta, periodo, mesPago },
    mesNombre
) => {
    const rutLimpio = cleanRut(String(rut || ''));
    const [rutFull, dv] = rutLimpio.includes('-') ? rutLimpio.split('-') : [rutLimpio, ''];
    if (!rutFull) return null;                       // sin RUT no se puede facturar
    const precio = Math.round(Number(monto) || 0);
    if (precio <= 0) return null;                    // no se emiten facturas en $0

    // QUÉ MES DICE LA FACTURA · 24-09-2026
    //
    // Antes la glosa era `Servicios contables ${mesNombre}`, y mesNombre se
    // calculaba UNA vez con new Date() para todo el lote: era el mes de HOY. Una
    // factura emitida el 21 de septiembre por el servicio de agosto le decía al
    // cliente «Servicios contables septiembre de 2026», justo lo contrario de lo
    // que se quería. Y si la corrida cruzaba la medianoche de fin de mes, el
    // lote entero salía con el mes equivocado.
    //
    // Orden de preferencia:
    //   1. el periodo de servicio del cobro, que es el dato exacto
    //   2. el periodo del cobro, para los 1.085 anteriores al 24-09-2026 que lo
    //      tienen en NULL
    //   3. el mes de hoy, que es lo que había: nunca queda sin glosa
    const enPalabras = (v) => {
        const p = String(v || '').slice(0, 7);
        if (!/^\d{4}-\d{2}$/.test(p)) return '';
        // El día 2 y no el 1: '2026-03-01' leído como fecha cae en febrero en
        // GMT-3, y la factura diría el mes anterior.
        return new Date(`${p}-02T12:00:00Z`).toLocaleDateString('es-CL', { month: 'long', year: 'numeric' });
    };
    const desde = enPalabras(servicioDesde) || enPalabras(periodo) || mesNombre;
    const hasta = enPalabras(servicioHasta);
    // Un servicio de varios meses —una regularización de enero a marzo— no cabe
    // en un solo mes, y es la razón de que servicio_desde y servicio_hasta sean
    // dos columnas. Con desde y hasta iguales sale un mes solo, el caso normal.
    const glosaPeriodo = hasta && hasta !== desde ? `${desde} a ${hasta}` : desde;
    return {
        empresa_id: empresaId || 'EXTERNO',          // receptor = el cliente que se factura
        // El cobro que esta factura paga: el robot le escribe el folio a ESE
        // cobro en vez de crear otro (ver asegurarCobroDeFactura).
        cobroId: cobroId || null,
        reemitir: Boolean(reemitir),
        // El mes en que se paga: vence el día 5 de ese mes (06-10-2026). Sin él,
        // el cobro conserva el vencimiento del ciclo (ver cobroDeFactura.js).
        mesPago: mesDe(mesPago),
        tipo_documento: '33',
        rutReceptor: rutFull,
        dvReceptor: dv,
        ciudadEmisor: 'Santiago',
        telefonoEmisor: '56978278733',
        ciudadReceptor: 'Santiago',
        contactoReceptor: correo || '',
        producto: {
            nombre: plan || 'Servicios Contables',
            cantidad: '1', unidad: '1',
            precio: String(precio),
            descripcion: `Servicios contables ${glosaPeriodo}`,
        },
        datosCorreo: { razonSocial: razonSocial || '', planContable: plan || '', neto: String(precio) },
    };
};

// Trae los cobros POR_EMITIR del mes con datos del cliente (RUT desencriptado).
//
// Junto a cada cobro viaja la MORA del cliente: cuántas facturas suyas están
// vencidas sin pagar y por cuánto. No se factura a ciegas a quien ya debe —
// emitirle otra factura al que lleva meses sin pagar agranda la deuda y ensucia
// la cobranza. La decisión final es del usuario (la pantalla las desmarca pero
// las deja visibles), así que acá solo se informa, no se excluye.
// FACTURA EL MES ELEGIDO, NO SIEMPRE EL ACTUAL · 29-09-2026
// Antes esto miraba solo el mes en curso: en octubre, lo que quedó por emitir de
// septiembre no aparecía en ninguna revisión y se olvidaba. Y la pantalla
// dejaba elegir septiembre pero al apretar «Facturar» traía octubre.
// `periodo` = 'YYYY-MM-01' (null = el mes en curso).
const cobrosDelMesParaFacturar = async (organizacionId, periodo = null) => {
    const { rows } = await pool.query(
        `SELECT cm.id AS cobro_id, cm.monto_esperado, cm.periodo,
                -- El mes que de verdad cubre el servicio (24-09-2026). Viaja
                -- hasta el robot porque es lo que va a leer el cliente en la
                -- glosa de su factura, y no tiene por qué ser el mes en que se
                -- emite: el caso que lo motivó es facturar en septiembre un
                -- servicio de agosto.
                cm.servicio_desde, cm.servicio_hasta,
                -- El detalle del honorario que va en el correo (29-09-2026)
                cm.nota_precio,
                e.id AS empresa_id, e.razon_social, e.rut_encrypted, e.email_corporativo,
                -- El plan de ESTE cobro (28-10-2026): un cliente con GO y
                -- oficina virtual tiene dos cobros, y cada factura dice el suyo.
                COALESCE(pc.nombre, p.nombre) AS plan,
                COALESCE(mora.n, 0)     AS mora_n,
                COALESCE(mora.monto, 0) AS mora_monto,
                mora.mas_antiguo        AS mora_mas_antiguo,
                -- Factura que este cliente YA tiene por ESE mes (29-09-2026: se
                -- mira el cobro del período, no la fecha de emisión, para que
                -- funcione igual al facturar un mes pasado). La pantalla la
                -- muestra y no la marca por defecto.
                -- Desde el 28-10-2026 solo cuenta una factura DEL MISMO PLAN:
                -- la oficina virtual de A&R (1617) o una factura puntual no
                -- convierten su mensualidad en «ya facturada».
                (SELECT TRIM(c2.folio) FROM cobro_mensual c2
                  WHERE c2.empresa_id = e.id AND c2.periodo = cm.periodo
                    AND (cm.empresa_plan_id IS NULL OR c2.empresa_plan_id = cm.empresa_plan_id)
                    AND COALESCE(TRIM(c2.folio), '') <> '' AND c2.estado <> 'ANULADA'
                  ORDER BY c2.fecha_emision DESC NULLS LAST LIMIT 1) AS folio_del_mes
         FROM cobro_mensual cm
         JOIN empresa e ON e.id = cm.empresa_id
         LEFT JOIN plan p ON p.id = e.plan_id
         LEFT JOIN empresa_plan epc ON epc.id = cm.empresa_plan_id
         LEFT JOIN plan pc ON pc.id = epc.plan_id
         LEFT JOIN (
            -- Deuda vencida del cliente, de CUALQUIER período anterior.
            SELECT v.empresa_id,
                   COUNT(*)                                                   AS n,
                   SUM(COALESCE(v.monto_facturado, v.monto_esperado))         AS monto,
                   MIN(v.fecha_vencimiento)                                   AS mas_antiguo
            FROM cobro_mensual v
            WHERE v.estado = 'PENDIENTE_PAGO'
              AND v.fecha_vencimiento < (now() AT TIME ZONE 'America/Santiago')::date
              AND ($1::uuid IS NULL OR v.organizacion_id = $1)
            GROUP BY v.empresa_id
         ) mora ON mora.empresa_id = cm.empresa_id
         WHERE cm.periodo = COALESCE($2::date, date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)::date)
           AND cm.estado = 'POR_EMITIR'
           AND ($1::uuid IS NULL OR cm.organizacion_id = $1)
         ORDER BY e.razon_social`,
        [organizacionId, periodo]
    );
    return rows.map(r => {
        let rut = '';
        try { rut = cleanRut(decrypt(r.rut_encrypted) || ''); } catch { /* rut inválido */ }
        return {
            cobroId: r.cobro_id,
            empresaId: r.empresa_id,
            razonSocial: r.razon_social,
            rut,
            plan: r.plan || 'Sin plan',
            monto: Math.round(parseFloat(r.monto_esperado) || 0),
            correo: r.email_corporativo || '',
            // Mora arrastrada: 0 = al día
            moraCobros: parseInt(r.mora_n) || 0,
            moraMonto: Math.round(parseFloat(r.mora_monto) || 0),
            moraDesde: r.mora_mas_antiguo || null,
            // Folio que este cliente ya tiene este mes (null = ninguno)
            folioDelMes: r.folio_del_mes ? String(r.folio_del_mes) : null,
            // Qué mes cubre el servicio. Va a la glosa de la factura y se
            // muestra en la previsualización: la emisión en el SII es
            // irreversible, así que el mes que va a leer el cliente tiene que
            // poder revisarse ANTES, no descubrirse después.
            servicioDesde: r.servicio_desde || null,
            servicioHasta: r.servicio_hasta || null,
            periodo: r.periodo || null,
            // Por qué sube, baja o se mantiene: se muestra en la revisión y va
            // en el correo de la factura.
            notaPrecio: r.nota_precio || null,
        };
    });
};

// PREVISUALIZACIÓN: devuelve lo que se facturaría para revisarlo antes de emitir.
//   facturar → listos (monto > 0, RUT válido y cliente al día)
//   omitidas → hay que decidirlos a mano (sin RUT o con deuda vencida)
//   enCero   → cuántos cobros están en $0: ese mes no se les factura (decisión
//              tomada en Cobro del Mes). No viajan como filas: en la revisión
//              salían como «Monto inválido» y confundían (Felipe, 28-10-2026).
//
// Los morosos NO se descartan: viajan en `omitidas` con su motivo y su deuda para
// que la pantalla los muestre desmarcados. Excluir en silencio a un cliente que
// solo debe $10.000 sería peor que emitirle la factura.
export const previsualizarFacturacion = async (req, res) => {
    try {
        const organizacionId = req.user?.organizacionId || null;
        // Las notas de crédito recientes se aplican ANTES de decidir quién está
        // en mora: una factura recién anulada no puede seguir bloqueando al
        // cliente (PROHOME, 29-09-2026). Es idempotente y barata.
        await sincronizarAnulaciones(organizacionId).catch(e =>
            console.error('⚠️ No se pudieron aplicar las notas de crédito:', e.message));
        const periodo = periodoFacturable(req.query.periodo);
        if (periodo === false) {
            return res.status(400).json({ success: false, message: 'No se puede facturar un mes que todavía no empieza.' });
        }
        const items = await cobrosDelMesParaFacturar(organizacionId, periodo);
        const facturar = [], omitidas = [];
        let enCero = 0;
        for (const it of items) {
            if (it.monto <= 0)      enCero++;
            else if (!it.rut)       omitidas.push({ ...it, motivo: 'Sin RUT' });
            else if (it.moraCobros > 0) {
                omitidas.push({
                    ...it,
                    motivo: `Debe ${it.moraCobros} factura(s) por $${it.moraMonto.toLocaleString('es-CL')}`,
                });
            }
            else facturar.push(it);
        }
        const conMora = omitidas.filter(o => o.moraCobros > 0);
        return res.json({
            success: true, facturar, omitidas, enCero,
            // Resumen de la mora, para el aviso de la pantalla
            morosos: conMora.length,
            montoMoroso: conMora.reduce((s, o) => s + o.moraMonto, 0),
        });
    } catch (err) {
        console.error('❌ Error previsualizando facturación:', err.message);
        return res.status(500).json({ success: false, message: 'Error al previsualizar la facturación.' });
    }
};

export const facturarCobrosMasivo = async (req, res) => {
    let claveSii = null;
    let reservado = false;
    try {
        if (estadoRobot.activo) {
            return res.status(409).json({ success: false, message: 'El facturador masivo ya está en ejecución. Espera a que termine.' });
        }
        const organizacionId = req.user?.organizacionId || null;
        // LA CUENTA DEL SII DEL SISTEMA, SOLO PARA SU ORGANIZACIÓN · 03-10-2026
        // El robot se lanzaba sin credenciales y tomaba las del `.env`: el
        // administrador de CUALQUIER organización emitía el lote con el RUT de la
        // firma dueña. Es la misma regla que Facturación (dte.controllers.js).
        if (!await puedeUsarCuentaDelSistema(organizacionId)) {
            return res.status(403).json({ success: false, message: 'Tu organización no puede facturar con la cuenta del SII del sistema.' });
        }
        const mesNombre = new Date().toLocaleDateString('es-CL', { month: 'long', year: 'numeric', timeZone: 'America/Santiago' });

        // Lista revisada desde el frontend (preview editable); si no viene, se arma
        // sola desde la BD (compatibilidad).
        const periodo = periodoFacturable(req.body?.periodo);
        if (periodo === false) {
            return res.status(400).json({ success: false, message: 'No se puede facturar un mes que todavía no empieza.' });
        }
        const revisadas = Array.isArray(req.body?.facturas) ? req.body.facturas : null;
        const origenBruto = revisadas || await cobrosDelMesParaFacturar(organizacionId, periodo);

        // REGLA: al cliente con facturas vencidas sin pagar no se le emite otra.
        //
        // Se comprueba acá, contra la BD, y no solo en la pantalla: el body lo arma
        // el navegador y puede venir con un cobro cuyo cliente cayó en mora después
        // de abrir la previsualización (o de un cliente que ya la tenía, si alguien
        // llama al endpoint directamente). La emisión en el SII es irreversible, así
        // que el filtro tiene que estar del lado que ejecuta.
        // Con las notas de crédito ya aplicadas, por la misma razón que en la
        // previsualización.
        await sincronizarAnulaciones(organizacionId).catch(e =>
            console.error('⚠️ No se pudieron aplicar las notas de crédito:', e.message));
        const { rows: enMora } = await pool.query(
            `SELECT DISTINCT cm.empresa_id
               FROM cobro_mensual cm
              WHERE cm.estado = 'PENDIENTE_PAGO'
                AND cm.fecha_vencimiento < (now() AT TIME ZONE 'America/Santiago')::date
                AND ($1::uuid IS NULL OR cm.organizacion_id = $1)`,
            [organizacionId]
        );
        const morosos = new Set(enMora.map(r => r.empresa_id));
        const bloqueadas = [];
        // FACTURAR IGUAL, UNO A UNO · 29-09-2026
        // Decisión de Felipe: el deudor sigue fuera por defecto, pero se le puede
        // facturar si alguien lo marca en la revisión («Facturar igual»). Solo
        // cuenta la marca explícita en ESE cliente; queda en la bitácora con el
        // nombre de quien lanzó el lote.
        const autorizadasConDeuda = [];
        const origen = origenBruto.filter(it => {
            if (it.empresaId && morosos.has(it.empresaId)) {
                if (it.facturarConDeuda === true) {
                    autorizadasConDeuda.push(it.razonSocial || it.rut || 'sin nombre');
                    return true;
                }
                bloqueadas.push(it.razonSocial || it.rut || 'sin nombre');
                return false;
            }
            return true;
        });

        const facturas = [];
        let omitidas = 0;
        const desviadas = [];   // montos que se apartaron de lo pactado
        for (const it of origen) {
            // El mes de pago se elige para todo el lote en la revisión; una fila
            // puede traer el suyo.
            const factura = construirFacturaRobot({ ...it, mesPago: it.mesPago || req.body?.mesPago }, mesNombre);
            if (!factura) { omitidas++; continue; }
            // Si el usuario ajustó el monto en la revisión, lo persistimos al cobro
            // para que quede consistente con lo que se emite. Antes de pisarlo,
            // dejamos constancia de cuánto se apartó del precio que había: es el
            // único registro de que la factura no salió por el valor pactado.
            if (it.cobroId) {
                try {
                    // El precio pactado se lee ANTES de pisarlo: dentro del propio
                    // UPDATE ya vendría con el valor nuevo y la comparación siempre
                    // daría cero diferencia.
                    const { rows: [previo] } = await pool.query(
                        `SELECT monto_esperado, nota_precio FROM cobro_mensual
                          WHERE id = $1 AND ($2::uuid IS NULL OR organizacion_id = $2)`,
                        [it.cobroId, organizacionId]
                    );
                    const antes = Number(previo?.monto_esperado) || 0;
                    const ahora = Math.round(Number(it.monto) || 0);
                    // EL DETALLE DEL HONORARIO VA AL CORREO SOLO SI CALZA · 29-09-2026
                    // Se lee de la base (no de lo que mande el navegador) y se
                    // descarta si el monto se editó en la revisión: un correo que
                    // dice «su honorario sube a $100.000» junto a una factura por
                    // otro monto es peor que no decir nada.
                    factura.datosCorreo.motivoPrecio =
                        previo?.nota_precio && antes === ahora ? previo.nota_precio : '';
                    if (antes > 0 && Math.abs((ahora - antes) / antes) >= 0.20) {
                        desviadas.push({ razonSocial: it.razonSocial, pactado: antes, emitido: ahora });
                    }
                    await pool.query(
                        `UPDATE cobro_mensual SET monto_esperado = $2, updated_at = NOW()
                         WHERE id = $1 AND estado = 'POR_EMITIR' AND ($3::uuid IS NULL OR organizacion_id = $3)`,
                        [it.cobroId, ahora, organizacionId]
                    );
                } catch { /* no bloquea la emisión */ }
            }
            facturas.push(factura);
        }

        // Queda en el log del servidor: si mañana aparece una factura por diez veces
        // lo pactado, hay dónde mirar qué pasó y cuándo.
        if (desviadas.length) {
            console.warn(`⚠️ [COBROS] ${desviadas.length} factura(s) con monto fuera de lo pactado:`,
                desviadas.map(d => `${d.razonSocial}: ${d.pactado} → ${d.emitido}`).join(' | '));
        }

        if (facturas.length === 0) {
            return res.status(400).json({
                success: false,
                message: `No hay facturas válidas para emitir (${omitidas} omitida(s) por monto $0 o RUT inválido`
                       + (bloqueadas.length ? `, ${bloqueadas.length} con deuda vencida` : '') + ').',
                bloqueadas,
            });
        }

        // Cobros que quedaron fuera: la pantalla manda la lista que tenía cargada,
        // así que si se creó un cobro después de abrirla, no viaja en el body y no
        // se factura. Se avisa en la respuesta en vez de dejarlo pasar en silencio.
        // Los morosos NO cuentan acá: quedaron fuera porque así se decidió, no por
        // un descuido de la pantalla. Mezclarlos convertiría la alerta en ruido de
        // ocho nombres todos los meses y taparía el caso real que sí importa.
        const enviados = new Set(origen.map(it => it.cobroId).filter(Boolean));
        const { rows: pendientesBD } = await pool.query(
            `SELECT cm.id, cm.empresa_id, e.razon_social
             FROM cobro_mensual cm JOIN empresa e ON e.id = cm.empresa_id
             WHERE cm.periodo = COALESCE($2::date, date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)::date)
               AND cm.estado = 'POR_EMITIR'
               AND ($1::uuid IS NULL OR cm.organizacion_id = $1)`,
            [organizacionId, periodo]
        );
        const noIncluidas = pendientesBD
            .filter(c => !enviados.has(c.id) && !morosos.has(c.empresa_id))
            .map(c => c.razon_social);

        // EL CANDADO DE LA CUENTA Y DEL ROBOT · 03-10-2026
        // Este camino no tomaba el candado de la cuenta del SII: una factura
        // manual con la misma cuenta a la vez abría dos sesiones y el SII botaba
        // las dos a mitad de camino. Y el robot quedaba sin dueño: su avance (RUT
        // y razón social de cada cliente) lo veía cualquier organización.
        claveSii = claveDeCuenta(credencialesDelSistema());
        const usoSii = cuentaOcupada(claveSii);
        if (usoSii) {
            claveSii = null;
            return res.status(409).json({ success: false, message: `No se puede facturar ahora: ${motivoOcupada(usoSii)}. Espera a que termine.` });
        }
        if (!reservarLote33(req)) {
            claveSii = null;
            return res.status(409).json({ success: false, message: 'El facturador masivo ya está en ejecución. Espera a que termine.' });
        }
        reservado = true;
        tomarCuenta(claveSii, `lote de cobros (${facturas.length})`, req.user?.nombre || null);

        // ────────────────────────────────────────────────────────────────────
        // QUIÉN LANZÓ LA FACTURACIÓN MASIVA
        // ────────────────────────────────────────────────────────────────────
        // Un solo clic emite decenas de documentos tributarios irreversibles.
        // Se registra ANTES de disparar el robot: si el proceso se cae a mitad,
        // igual queda constancia de quién lo lanzó y con qué alcance.
        //
        // Van también las bloqueadas y las desviadas: son las decisiones que el
        // sistema tomó por su cuenta, y hay que poder explicarlas después.
        await registrar(req, {
            modulo: 'cobros', accion: 'facturacion_masiva',
            entidad: 'periodo', entidadId: null,
            descripcion: `Facturación masiva de ${mesNombre}: ${facturas.length} factura(s)`
                       + (autorizadasConDeuda.length ? `, ${autorizadasConDeuda.length} con deuda vencida autorizada(s) a mano` : '')
                       + (bloqueadas.length ? `, ${bloqueadas.length} bloqueada(s) por deuda vencida` : '')
                       + (omitidas ? `, ${omitidas} omitida(s)` : ''),
            detalle: {
                total: facturas.length,
                omitidas,
                bloqueadas,
                autorizadasConDeuda,
                desviadas,
                noIncluidas,
            },
        });

        // Respondemos de inmediato y disparamos el robot en segundo plano.
        res.json({
            success: true,
            total: facturas.length,
            omitidas,
            noIncluidas,
            bloqueadas,
            desviadas,
            message: `Emisión iniciada para ${facturas.length} factura(s).`
                + (omitidas ? ` ${omitidas} omitida(s).` : '')
                + (bloqueadas.length ? ` ${bloqueadas.length} no se facturan por deuda vencida.` : '')
                + (noIncluidas.length ? ` ⚠️ ${noIncluidas.length} cobro(s) creados después de abrir la pantalla quedaron fuera: ${noIncluidas.join(', ')}. Refresca y vuelve a facturar para incluirlos.` : '')
        });

        // La vinculación de folios la hace el BACKEND al terminar, no el navegador.
        // Antes dependía de que la pestaña siguiera abierta sondeando el progreso:
        // si el usuario la cerraba —o si el robot se colgaba y nunca "terminaba"—
        // las facturas quedaban emitidas en el SII pero marcadas POR_EMITIR, listas
        // para volver a emitirse. El frontend la sigue llamando como respaldo.
        // CÓMO TERMINÓ EL LOTE, NO SOLO QUE SE LANZÓ · 15-09-2026
        //
        // El registro de arriba se escribe ANTES de disparar el robot, y está
        // bien: si el proceso se cae, igual queda quién lo lanzó. Pero era el
        // único. Si el robot emitía 60 de 73 y moría, la bitácora decía «73
        // factura(s)» y nadie se enteraba de las 13 que faltaron; lo único que
        // quedaba del cierre era un console.log, que no sobrevive al reinicio
        // del servidor.
        //
        // Ahora el cierre también se anota, con lo que de verdad ocurrió: cuántos
        // cobros quedaron vinculados a su folio. Ese número comparado con el del
        // lanzamiento es lo que dice si el lote salió completo.
        const cerrarLote = async (ok, err) => {
            let vinculados = null;
            try {
                // Esto solo liga lo que el robot NO alcanzó a ligar. El robot liga
                // cada factura al emitirla, así que aquí casi siempre da 0.
                const rezagados = await vincularFoliosDeOrganizacion(organizacionId);
                console.log(`🔗 [COBROS] ${rezagados} cobro(s) vinculados a su folio tras el lote.`);
            } catch (e) {
                console.error('⚠️ [COBROS] No se pudieron vincular los folios:', e.message);
            }
            // CUÁNTOS DEL LOTE QUEDARON CON FOLIO · 30-09-2026
            // Se contaba lo ligado DESPUÉS del lote (casi siempre 0), y la bitácora
            // decía «se lanzaron 101, 0 quedaron con folio · FALTAN 101» con las
            // 101 emitidas. Se pregunta a los cobros del lote si tienen folio.
            try {
                const ids = facturas.map(f => f.cobroId).filter(Boolean);
                if (ids.length === facturas.length) {
                    const { rows: [n] } = await pool.query(
                        `SELECT COUNT(*)::int AS n FROM cobro_mensual
                          WHERE id = ANY($1::uuid[]) AND COALESCE(TRIM(folio), '') <> ''`, [ids]);
                    vinculados = n.n;
                }
            } catch (e) {
                console.error('⚠️ [COBROS] No se pudo contar los emitidos del lote:', e.message);
            }
            try {
                await registrar(req, {
                    modulo: 'cobros', accion: 'facturacion_masiva_fin',
                    entidad: 'periodo', entidadId: null,
                    descripcion: ok
                        ? `Lote de ${mesNombre} terminado: se lanzaron ${facturas.length}`
                          + (vinculados !== null ? `, ${vinculados} quedaron con folio` : '')
                          + (vinculados !== null && vinculados < facturas.length
                              ? ` · FALTAN ${facturas.length - vinculados}` : '')
                        : `Lote de ${mesNombre} FALLÓ tras lanzar ${facturas.length}`
                          + (vinculados !== null ? ` · ${vinculados} alcanzaron a quedar con folio` : '')
                          + `: ${err?.message || 'error desconocido'}`,
                    resultado: ok ? 'ok' : 'error',
                    detalle: {
                        lanzadas: facturas.length,
                        vinculadas: vinculados,
                        faltantes: vinculados === null ? null : facturas.length - vinculados,
                        error: ok ? null : String(err?.message || err || ''),
                    },
                });
            } catch (e) {
                // El registro nunca puede tumbar el cierre del lote.
                console.error('⚠️ [COBROS] No se pudo registrar el fin del lote:', e.message);
            }
        };

        const clave = claveSii;
        claveSii = null;      // desde acá lo suelta el robot al terminar, no el catch
        reservado = false;
        emitirLotePuppeteer(facturas, credencialesDelSistema())
            .then(() => cerrarLote(true))
            .catch(async err => {
                console.error('❌ Error en facturación masiva de cobros:', err);
                estadoRobot.activo = false;
                // Aunque el lote falle a medias, lo ya emitido debe quedar vinculado.
                await cerrarLote(false, err);
            })
            .finally(() => { soltarCuenta(clave); liberarLote33(); });
    } catch (err) {
        if (claveSii) soltarCuenta(claveSii);
        if (reservado) liberarLote33();
        console.error('❌ Error en facturarCobrosMasivo:', err.message);
        if (!res.headersSent) res.status(500).json({ success: false, message: 'Error al iniciar la facturación masiva.' });
    }
};

// Progreso en vivo del robot masivo (para la barra en Cobro del Mes): solo para
// la organización que lo lanzó (ver dte.controllers.js, progresoLoteController).
// (Se llama al momento y no se asigna: dte.controllers importa de este archivo
// y este de aquel; al cargar, uno de los dos todavía no existe.)
export const progresoFacturacion = (req, res) => progresoLoteController(req, res);

// Vincula los folios recién emitidos con sus cobros POR_EMITIR, pasándolos a
// PENDIENTE_PAGO.
//
// Un folio solo sirve para UN cobro. Antes se tomaba cualquier documento emitido
// dentro del mes, sin mirar si ese folio ya estaba asignado a otro período: si una
// factura de junio se emitía en julio (pasa cuando el cliente se atrasa), ese folio
// se volvía a enganchar al cobro de julio y el cliente quedaba marcado como
// facturado sin estarlo. Por eso se excluyen los folios ya usados por otro cobro.
export const vincularFoliosDeOrganizacion = async (organizacionId) => {
    const { rowCount } = await pool.query(
        `UPDATE cobro_mensual cm
         SET folio = de.folio,
             monto_facturado = de.monto_neto,
             tipo_dte = '33',
             estado = 'PENDIENTE_PAGO',
             fecha_emision = de.fecha_emision,
             updated_at = NOW()
         FROM (
            SELECT DISTINCT ON (de.empresa_id) de.empresa_id, de.folio, de.monto_neto, de.fecha_emision
            FROM documentos_emitidos de
            WHERE de.tipo_dte = 33
              AND de.fecha_emision >= date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)
              AND NOT EXISTS (
                    -- documentos_emitidos.folio es bigint y cobro_mensual.folio es
                    -- varchar: hay que castear o Postgres no compara.
                    SELECT 1 FROM cobro_mensual usado
                    WHERE usado.folio = de.folio::text AND usado.empresa_id = de.empresa_id
              )
              -- El folio tiene que ser POSTERIOR a la reapertura del cobro. Sin
              -- esto, a un cobro reabierto para refacturar se le enganchaba de
              -- vuelta su factura antigua del mismo mes: quedaba en
              -- PENDIENTE_PAGO con el folio viejo, aparentando estar facturado
              -- cuando el robot ni siquiera lo había procesado.
              AND de.fecha_emision >= (
                    SELECT c.updated_at FROM cobro_mensual c
                     WHERE c.empresa_id = de.empresa_id
                       AND c.periodo = date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)::date
                       AND c.estado = 'POR_EMITIR'
                     LIMIT 1
              )
            ORDER BY de.empresa_id, de.fecha_emision DESC
         ) de
         WHERE cm.empresa_id = de.empresa_id
           AND cm.periodo = date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)::date
           AND cm.estado = 'POR_EMITIR'
           AND ($1::uuid IS NULL OR cm.organizacion_id = $1)
           -- UN SOLO COBRO POR EMITIR · 28-10-2026. Con el cobro por plan, un
           -- cliente puede tener dos (GO + oficina virtual) y no hay forma de
           -- saber a cuál corresponde el folio: los dos recibirían el mismo. El
           -- robot ya escribe el folio en su cobro (cobroId); esto queda como
           -- respaldo solo para el caso que no es ambiguo.
           AND (SELECT COUNT(*) FROM cobro_mensual x
                 WHERE x.empresa_id = cm.empresa_id AND x.periodo = cm.periodo AND x.estado = 'POR_EMITIR') = 1`,
        [organizacionId]
    );
    return rowCount;
};

export const vincularFolios = async (req, res) => {
    try {
        const vinculados = await vincularFoliosDeOrganizacion(req.user?.organizacionId || null);
        const anulados = await sincronizarAnulaciones(req.user?.organizacionId || null);
        return res.json({
            success: true, vinculados, anulados,
            message: `${vinculados} cobro(s) pasaron a Pendiente de pago.`
                + (anulados ? ` ${anulados} quedaron anulados por nota de crédito.` : '')
        });
    } catch (err) {
        console.error('❌ Error vinculando folios:', err.message);
        return res.status(500).json({ success: false, message: 'Error al vincular los folios emitidos.' });
    }
};

// Descuenta del ciclo de cobro las notas de crédito emitidas.
//
// Una nota de crédito (DTE 61) anula o rebaja una factura. Sin esto, un cobro cuya
// factura se anuló seguía figurando como cobrado y los ingresos salían inflados.
// La nota apunta a su factura por folio_ref + tipo_dte_ref (nunca por folio solo:
// los folios de nota son una serie aparte que arranca en 1 y choca con los de factura).
//
//   anulada del todo  → estado ANULADA, no se le puede cobrar nada al cliente
//   rebajada en parte → sigue cobrable, pero por monto_facturado - monto_anulado
//
// Es idempotente: recalcula siempre desde los documentos, así que se puede correr
// las veces que sea. Y va en los dos sentidos — si un cobro se repunta a otro folio
// que no está anulado, hay que devolverle el estado, no dejarlo ANULADA para siempre.
export const sincronizarAnulaciones = async (organizacionId = null) => {
    // 1. Revertir: quedó marcado como anulado pero ya no hay nota que lo respalde.
    const { rowCount: revertidos } = await pool.query(
        `UPDATE cobro_mensual cm
            SET monto_anulado = 0,
                estado = CASE
                    WHEN cm.fecha_pago IS NOT NULL THEN 'PAGADA'
                    WHEN cm.folio IS NOT NULL      THEN 'PENDIENTE_PAGO'
                    ELSE 'POR_EMITIR'
                END,
                updated_at = NOW()
          WHERE (cm.estado = 'ANULADA' OR cm.monto_anulado > 0)
            AND ($1::uuid IS NULL OR cm.organizacion_id = $1)
            AND NOT EXISTS (
                SELECT 1 FROM documentos_emitidos nc
                 WHERE nc.tipo_dte = 61 AND nc.folio_ref IS NOT NULL
                   AND nc.empresa_id = cm.empresa_id
                   AND nc.folio_ref::text = cm.folio
                   AND (cm.tipo_dte IS NULL OR nc.tipo_dte_ref::text = cm.tipo_dte))`,
        [organizacionId]
    );

    // 2. Aplicar: descontar las notas vigentes.
    const { rowCount } = await pool.query(
        `WITH creditos AS (
             SELECT nc.empresa_id,
                    nc.folio_ref,
                    nc.tipo_dte_ref,
                    SUM(nc.monto_neto) AS anulado
               FROM documentos_emitidos nc
              WHERE nc.tipo_dte = 61 AND nc.folio_ref IS NOT NULL
                AND nc.tipo_dte_ref IN (33, 34)
              GROUP BY nc.empresa_id, nc.folio_ref, nc.tipo_dte_ref
         ),
         -- Lo anulado nunca pasa de lo facturado. Dos notas sobre la misma
         -- factura (la 1472, anulada por la NC 127 y la 128) dejaban
         -- monto_anulado al doble y el saldo por cobrar salía NEGATIVO.
         topes AS (
             SELECT cm.id,
                    CASE WHEN cm.monto_facturado IS NULL THEN c.anulado
                         ELSE LEAST(c.anulado, cm.monto_facturado) END AS anulado
               FROM cobro_mensual cm
               JOIN creditos c
                 ON cm.empresa_id = c.empresa_id
                AND cm.folio = c.folio_ref::text
                -- Factura (33) y exenta (34) son series de folios distintas:
                -- el folio solo no identifica el documento.
                AND (cm.tipo_dte IS NULL OR cm.tipo_dte = c.tipo_dte_ref::text)
         )
         UPDATE cobro_mensual cm
            SET monto_anulado = c.anulado,
                estado = CASE
                    -- Anulación total: el cobro deja de existir comercialmente.
                    WHEN c.anulado >= COALESCE(cm.monto_facturado, 0) - 1 THEN 'ANULADA'
                    -- Anulación parcial sobre una que ya se había pagado: se respeta.
                    WHEN cm.estado = 'PAGADA' THEN 'PAGADA'
                    ELSE 'PENDIENTE_PAGO'
                END,
                -- LA FECHA DE PAGO NO SE BORRA NUNCA.
                --
                -- Antes se ponía en NULL al anular del todo, con el argumento de
                -- que «si la factura se dio de baja, ese pago no corresponde a
                -- nada». Suena razonable y es peligroso: hay facturas PAGADAS
                -- con nota de crédito posterior —el 09-09-2026, PROHOME SPA,
                -- pagada el 06-08 y con nota del 31-08— y ahí la fecha de pago
                -- es la constancia de que el cliente PAGÓ DE VERDAD.
                --
                -- Borrarla destruye el único registro de ese pago sin dejar
                -- rastro, y la tabla de cobros no guarda historial: no se puede
                -- recuperar. Si hubo devolución, eso se registra aparte; el
                -- hecho de que pagó no se borra retroactivamente.
                --
                -- El estado sí pasa a ANULADA, que es lo que se pedía: la
                -- factura deja de ser cobrable. Pero conserva su historia.
                fecha_pago = cm.fecha_pago,
                updated_at = NOW()
           FROM topes c
          WHERE cm.id = c.id
            AND ($1::uuid IS NULL OR cm.organizacion_id = $1)
            -- Solo las filas que de verdad cambian, para que correr esto muchas
            -- veces no toque updated_at de media base.
            -- Ya no se mira fecha_pago: desde que dejó de borrarse, una fila
            -- ANULADA con fecha de pago es lo correcto y no algo que arreglar
            -- (si se mirara, el barrido la reescribiría en cada pasada).
            AND (cm.monto_anulado IS DISTINCT FROM c.anulado
                 OR (c.anulado >= COALESCE(cm.monto_facturado, 0) - 1
                     AND cm.estado <> 'ANULADA'))`,
        [organizacionId]
    );
    return rowCount + revertidos;
};

export const sincronizarNotasCredito = async (req, res) => {
    try {
        const anulados = await sincronizarAnulaciones(req.user?.organizacionId || null);
        return res.json({
            success: true, anulados,
            message: anulados
                ? `${anulados} cobro(s) actualizados por notas de crédito.`
                : 'No hay notas de crédito nuevas que descontar.'
        });
    } catch (err) {
        console.error('❌ Error sincronizando notas de crédito:', err.message);
        return res.status(500).json({ success: false, message: 'Error al descontar las notas de crédito.' });
    }
};

// ============================================================================
// CONCILIAR EL MES CONTRA LA PLANILLA DE COBRANZA
// ----------------------------------------------------------------------------
// La planilla mensual lista a los que DEBEN. Todo el resto del periodo, por
// definición, ya pagó. Antes eso se traducía a mano: buscar 39 empresas de a
// una en una lista de 169 y marcar el resto.
//
// DOS REGLAS QUE NO SE NEGOCIAN:
//
//   1. `simular: true` (el modo por defecto) NO escribe nada. Devuelve
//      exactamente lo que cambiaría. Marcar pagado a quien no pagó lo saca de
//      la cobranza y nadie vuelve a cobrarle: eso tiene que verse antes.
//
//   2. El cruce es por RUT, nunca por nombre. "ANITA MARIA VEAS VILLAGRA
//      ASESORIAS E.I.R.L" no se escribe igual en la planilla que en la base, y
//      un nombre mal pareado marca pagada a la empresa equivocada.
// ============================================================================
export const conciliarCobranza = async (req, res) => {
    try {
        const organizacionId = req.user?.organizacionId || null;
        const { rutsQueDeben = [], periodo, simular = true } = req.body;

        if (!Array.isArray(rutsQueDeben) || rutsQueDeben.length === 0) {
            return res.status(400).json({
                success: false,
                message: 'No llegó ningún RUT. Si la planilla viniera vacía se marcaría '
                       + 'todo el mes como pagado, así que se prefiere no hacer nada.',
            });
        }

        // ¿Sobre qué mes se concilia?
        //
        // NO es el mes en curso. La cobranza va siempre un mes atrás: la planilla
        // "agosto cobranza" lista lo que se está cobrando en agosto, que son las
        // facturas de JULIO. Al 06-08-2026 agosto todavía no tenía ni un cobro
        // generado, así que apuntar al mes actual conciliaba sobre cero: cero
        // marcados, cero deudores, y la sensación de que funcionó.
        //
        // Por eso, si no se indica un periodo, se toma el más reciente que
        // TENGA cobros pendientes. Es el que se está cobrando de verdad.
        let mes = /^\d{4}-\d{2}$/.test(periodo || '') ? `${periodo}-01` : null;
        if (!mes) {
            const { rows: [ultimo] } = await pool.query(
                `SELECT to_char(MAX(periodo), 'YYYY-MM-DD') AS p
                   FROM cobro_mensual
                  WHERE estado IN ('PENDIENTE_PAGO','PENDIENTE_RECIBO')
                    AND ($1::uuid IS NULL OR organizacion_id = $1)`,
                [organizacionId]
            );
            mes = ultimo?.p || null;
        }
        if (!mes) {
            return res.json({
                success: true, simulado: true,
                seMarcarianPagados: 0, montoQueSeDaPorPagado: 0,
                seguirianDebiendo: 0, deudaQueQueda: 0, empresas: [],
                message: 'No hay ningún cobro pendiente en ningún periodo. No hay nada que conciliar.',
            });
        }

        // Los hash de RUT de quienes deben. Se comparan contra empresa.rut_hash,
        // que es como el sistema identifica a una empresa sin descifrar nada.
        //
        // El hash se calcula SIEMPRE sobre el formato de `cleanRut` —cuerpo-DV,
        // con guion—, que es el que se usó al guardar. Normalizar de otra forma
        // (por ejemplo quitando el guion) da un hash distinto, no calza ninguna
        // empresa, y el resultado es que TODOS quedarían fuera de la planilla y
        // se marcarían como pagados. Eso ya pasó: con el guion quitado la
        // simulación daba 81 marcados y 0 deudores.
        const rutsLimpios = [...new Set(
            rutsQueDeben.map(r => cleanRut(String(r || ''))).filter(r => r.length > 2)
        )];
        const hashes = rutsLimpios.map(generateHash);

        // Si la planilla trae RUT pero NINGUNO calza con la base, algo está mal:
        // el archivo equivocado, otra columna, otro formato. Seguir marcaría el
        // periodo completo como pagado.
        const { rows: [calce] } = await pool.query(
            `SELECT COUNT(*)::int n FROM empresa WHERE rut_hash = ANY($1)`, [hashes]);
        if (calce.n === 0) {
            return res.status(400).json({
                success: false,
                message: `Ninguno de los ${rutsLimpios.length} RUT de la planilla existe en el sistema. `
                       + `Revisa que sea el archivo correcto y que la columna del RUT sea la que corresponde. `
                       + `No se marcó nada.`,
            });
        }

        // Qué se marcaría como pagado: pendientes del periodo que NO están en la
        // planilla y pertenecen a la organización de quien pide.
        const seleccion = `
              FROM cobro_mensual cm
              JOIN empresa e ON e.id = cm.empresa_id
             WHERE cm.estado IN ('PENDIENTE_PAGO','PENDIENTE_RECIBO')
               AND ($1::uuid IS NULL OR cm.organizacion_id = $1)
               AND cm.periodo = $2::date
               AND NOT (e.rut_hash = ANY($3))`;

        const { rows: afectados } = await pool.query(
            `SELECT cm.id, cm.folio, e.razon_social,
                    COALESCE(cm.monto_facturado, cm.monto_esperado) AS monto
             ${seleccion}
             ORDER BY e.razon_social`,
            [organizacionId, mes, hashes]
        );

        // Y cuántos de la planilla sí quedan como deudores (para cuadrar).
        const { rows: [quedan] } = await pool.query(
            `SELECT COUNT(*)::int n,
                    COALESCE(SUM(COALESCE(cm.monto_facturado, cm.monto_esperado)),0)::float total
               FROM cobro_mensual cm
               JOIN empresa e ON e.id = cm.empresa_id
              WHERE cm.estado IN ('PENDIENTE_PAGO','PENDIENTE_RECIBO')
                AND ($1::uuid IS NULL OR cm.organizacion_id = $1)
                AND cm.periodo = $2::date
                AND e.rut_hash = ANY($3)`,
            [organizacionId, mes, hashes]
        );

        const total = afectados.reduce((s, r) => s + Number(r.monto || 0), 0);

        if (simular) {
            return res.json({
                success: true, simulado: true,
                periodo: String(mes).slice(0, 7),
                seMarcarianPagados: afectados.length,
                montoQueSeDaPorPagado: total,
                seguirianDebiendo: quedan.n,
                deudaQueQueda: quedan.total,
                empresas: afectados.map(r => ({
                    folio: r.folio, razonSocial: r.razon_social, monto: Number(r.monto || 0),
                })),
                message: `Simulación: se marcarían ${afectados.length} cobros como pagados `
                       + `por $${total.toLocaleString('es-CL')}. No se cambió nada.`,
            });
        }

        // ---- De verdad ----
        const ids = afectados.map(r => r.id);
        if (!ids.length) {
            return res.json({ success: true, marcados: 0, message: 'No había nada pendiente que marcar.' });
        }
        const { rows: hechos } = await pool.query(
            `UPDATE cobro_mensual
                SET estado = 'PAGADA',
                    fecha_pago = COALESCE(fecha_pago, NOW()),
                    updated_at = NOW()
              WHERE id = ANY($1)
              RETURNING id, folio`,
            [ids]
        );

        await registrar(req, {
            modulo: 'cobros', accion: 'conciliar_cobranza',
            entidad: 'periodo', entidadId: null,
            descripcion: `Conciliación con planilla: ${hechos.length} cobros marcados como pagados `
                       + `por $${total.toLocaleString('es-CL')}. Siguen debiendo ${quedan.n}.`,
            detalle: {
                folios: hechos.map(h => h.folio),
                rutsQueDeben: rutsQueDeben.length,
                total,
            },
        });

        return res.json({
            success: true, marcados: hechos.length, monto: total,
            periodo: String(mes).slice(0, 7),
            seguirianDebiendo: quedan.n,
            message: `${hechos.length} cobros marcados como pagados. Quedan ${quedan.n} deudores.`,
        });
    } catch (error) {
        console.error('❌ Error conciliando cobranza:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo conciliar la cobranza.' });
    }
};

// ============================================================================
// CAMBIAR EL PLAN DESDE EL COBRO DEL MES · 28-09-2026
// ----------------------------------------------------------------------------
// El precio de cada plan depende del tramo de facturación del cliente (la
// matriz `plan_precio_tramo`, la misma de la lámina «Valores Contabilidad»).
// Cambiar el plan desde el CRM no movía el precio de casi nadie: el cobro sale
// de `empresa.precio_mensual`, y ese número quedaba fijo.
//
// Acá el plan y el precio se mueven juntos, CONSERVANDO EL TRAMO: un cliente
// GO a $40.000 está en el tramo 2, y si pasa a EXECUTIVE queda en el tramo 2 de
// EXECUTIVE ($70.000), no en el primero. El tramo se deduce del precio que
// paga hoy porque las ventas de los clientes todavía no están cargadas (el
// 28-09-2026 había datos de 3 de 103). Cuando lo estén, este es el lugar donde
// el tramo tiene que salir de la facturación real.
// ============================================================================

/**
 * Precio del plan nuevo en el mismo tramo en que está el cliente.
 * Pura: se prueba sin base.
 * @returns {{ precio: number, tramo: number|null, inferido: boolean }}
 *   inferido=false → el precio actual no calza con ningún tramo del plan viejo
 *   (precio negociado): se usa el tramo más bajo y la pantalla lo advierte.
 */
export const precioPorTramo = ({ tramosViejo = [], tramosNuevo = [], montoActual = 0, precioBaseNuevo = 0 }) => {
    const monto = Math.round(Number(montoActual) || 0);
    const calce = tramosViejo.find(t => Math.round(Number(t.precio)) === monto);
    const ordenados = [...tramosNuevo].sort((a, b) => a.orden - b.orden);
    if (calce) {
        const mismo = ordenados.find(t => t.orden === calce.orden);
        if (mismo) return { precio: Math.round(Number(mismo.precio)), tramo: mismo.orden, inferido: true };
    }
    if (ordenados.length) {
        return { precio: Math.round(Number(ordenados[0].precio)), tramo: ordenados[0].orden, inferido: false };
    }
    return { precio: Math.round(Number(precioBaseNuevo) || 0), tramo: null, inferido: false };
};

const tramosDePlanes = async (cliente, organizacionId) => {
    const { rows } = await cliente.query(
        `SELECT p.id, p.nombre, p.precio_base,
                COALESCE(json_agg(json_build_object(
                    'orden', t.tramo_orden, 'min', t.tramo_min, 'max', t.tramo_max,
                    'precio', t.precio_neto, 'rrhh', t.rrhh_gratis)
                    ORDER BY t.tramo_orden) FILTER (WHERE t.id IS NOT NULL), '[]') AS tramos
           FROM plan p
           LEFT JOIN plan_precio_tramo t ON t.plan_id = p.id AND t.activo
          WHERE p.organizacion_id IS NOT DISTINCT FROM $1::uuid
          GROUP BY p.id
          ORDER BY p.precio_base NULLS FIRST, p.nombre`,
        [organizacionId]);
    return rows.map(r => ({
        id: r.id, nombre: r.nombre, precioBase: Number(r.precio_base) || 0,
        tramos: (r.tramos || []).map(t => ({
            orden: Number(t.orden), min: Number(t.min), max: Number(t.max),
            precio: Number(t.precio), rrhh: Number(t.rrhh) || 0,
        })),
    }));
};

// GET /cobros/planes-tramos
export const listarPlanesConTramos = async (req, res) => {
    try {
        const planes = await tramosDePlanes(pool, req.user?.organizacionId || null);
        return res.json({ success: true, planes });
    } catch (err) {
        console.error('❌ Error listando planes:', err.message);
        return res.status(500).json({ success: false, message: 'Error al obtener los planes.' });
    }
};

// PUT /cobros/:id/plan  { planId }
export const cambiarPlanDesdeCobro = async (req, res) => {
    const organizacionId = req.user?.organizacionId || null;
    const { planId } = req.body || {};
    if (!planId) return res.status(400).json({ success: false, message: 'Falta el plan.' });
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        // Solo un cobro AÚN NO EMITIDO: una factura emitida es un documento real.
        // El plan que se cambia es el DE ESTE COBRO (28-10-2026): en un cliente con
        // GO y oficina virtual, cambiar la fila de la oficina no toca su GO.
        const { rows: [cobro] } = await client.query(
            `SELECT cm.id, cm.empresa_id, cm.monto_esperado, cm.empresa_plan_id,
                    COALESCE(epc.plan_id, e.plan_id) AS plan_id, e.razon_social,
                    COALESCE(pc.nombre, p.nombre) AS plan_nombre
               FROM cobro_mensual cm
               JOIN empresa e ON e.id = cm.empresa_id
               LEFT JOIN plan p ON p.id = e.plan_id
               LEFT JOIN empresa_plan epc ON epc.id = cm.empresa_plan_id
               LEFT JOIN plan pc ON pc.id = epc.plan_id
              WHERE cm.id = $1 AND cm.estado = 'POR_EMITIR'
                AND ($2::uuid IS NULL OR cm.organizacion_id = $2)
              FOR UPDATE OF cm`,
            [req.params.id, organizacionId]);
        if (!cobro) {
            await client.query('ROLLBACK');
            return res.status(404).json({ success: false, message: 'El cobro no existe o ya fue emitido.' });
        }
        const planes = await tramosDePlanes(client, organizacionId);
        const nuevo = planes.find(p => p.id === planId);
        if (!nuevo) {
            await client.query('ROLLBACK');
            return res.status(404).json({ success: false, message: 'El plan indicado no existe.' });
        }
        if (cobro.plan_id === planId) {
            await client.query('ROLLBACK');
            return res.status(400).json({ success: false, message: 'El cliente ya tiene ese plan.' });
        }
        const viejo = planes.find(p => p.id === cobro.plan_id);
        const { precio, tramo, inferido } = precioPorTramo({
            tramosViejo: viejo?.tramos || [], tramosNuevo: nuevo.tramos,
            montoActual: cobro.monto_esperado, precioBaseNuevo: nuevo.precioBase,
        });

        // El plan contratado de este cobro (o el principal, si el cobro es
        // anterior a la regla por plan) pasa al plan nuevo con su precio.
        const { rows: [ya] } = await client.query(
            `SELECT 1 FROM empresa_plan WHERE empresa_id = $1 AND plan_id = $2 AND fecha_termino IS NULL`,
            [cobro.empresa_id, planId]);
        if (ya) {
            await client.query('ROLLBACK');
            return res.status(400).json({ success: false, message: `${cobro.razon_social} ya tiene contratado ${nuevo.nombre}. Da de baja este plan desde la ficha si ya no corresponde.` });
        }
        const { rows: [ep] } = await client.query(
            `UPDATE empresa_plan SET plan_id = $2, precio_pactado = $3, updated_at = NOW()
              WHERE id = COALESCE($4::uuid, (SELECT id FROM empresa_plan WHERE empresa_id = $1 AND principal AND fecha_termino IS NULL))
                AND fecha_termino IS NULL
             RETURNING id, principal`,
            [cobro.empresa_id, planId, precio, cobro.empresa_plan_id]);
        await client.query(
            `UPDATE cobro_mensual SET monto_esperado = $2, empresa_plan_id = COALESCE(empresa_plan_id, $3), updated_at = NOW() WHERE id = $1`,
            [cobro.id, precio, ep?.id || null]);
        if (ep) {
            await sincronizarFicha(client, cobro.empresa_id);
            if (ep.principal) await client.query(`UPDATE empresa SET fecha_cambio_plan = NOW() WHERE id = $1`, [cobro.empresa_id]);
        } else {
            // Sin planes registrados: como antes, la ficha manda.
            await client.query(
                `UPDATE empresa SET plan_id = $2, precio_mensual = $3, honorario_neto = $3,
                        fecha_cambio_plan = NOW(), updated_at = NOW()
                  WHERE id = $1`,
                [cobro.empresa_id, planId, precio]);
        }
        const motivo = `Cambio desde Cobranza · ${tramo ? `tramo ${tramo}` : 'sin tramo'}`
                     + (inferido ? '' : ' (el precio anterior no calzaba con ningún tramo: se usó el primero)');
        await client.query(
            `INSERT INTO empresa_plan_historial
                (empresa_id, plan_anterior_id, plan_nuevo_id, plan_anterior_nombre, plan_nuevo_nombre, usuario_id, usuario_nombre, motivo)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [cobro.empresa_id, cobro.plan_id, planId, cobro.plan_nombre, nuevo.nombre,
             req.user?.usuarioId || null, req.user?.nombre || null, motivo]);
        await client.query('COMMIT');

        try {
            await registrar(req, {
                modulo: 'cobros', accion: 'cambiar_plan',
                entidad: 'empresa', entidadId: cobro.empresa_id,
                descripcion: `${cobro.razon_social}: ${cobro.plan_nombre || 'sin plan'} → ${nuevo.nombre} · `
                           + `$${Number(cobro.monto_esperado).toLocaleString('es-CL')} → $${precio.toLocaleString('es-CL')}`,
                detalle: { cobroId: cobro.id, planAnterior: cobro.plan_id, planNuevo: planId,
                           montoAnterior: Number(cobro.monto_esperado), montoNuevo: precio, tramo, inferido },
            });
        } catch { /* el registro nunca deshace un cambio ya confirmado */ }

        return res.json({ success: true, plan: nuevo.nombre, planId, monto: precio, tramo, inferido });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('❌ Error cambiando el plan:', err.message);
        return res.status(500).json({ success: false, message: 'Error al cambiar el plan.' });
    } finally {
        client.release();
    }
};

// ============================================================================
// HISTÓRICO PARA EL DASHBOARD DE FACTURACIÓN · 29-09-2026
// ----------------------------------------------------------------------------
// Los últimos meses del ciclo de cobro, en NETO: cuánto se facturó (menos lo
// anulado por nota de crédito), cuánto está pagado y cuánto sigue pendiente.
// Sale de cobro_mensual, la misma fuente del Cobro del Mes, para que el
// dashboard y la lista nunca digan cifras distintas.
// ============================================================================
export const historicoCobros = async (req, res) => {
    try {
        const organizacionId = req.user?.organizacionId || null;
        const meses = Math.min(Math.max(parseInt(req.query.meses, 10) || 6, 1), 24);
        const { rows } = await pool.query(
            `SELECT to_char(g.periodo, 'YYYY-MM') AS periodo,
                    COALESCE(SUM(GREATEST(COALESCE(cm.monto_facturado, 0) - COALESCE(cm.monto_anulado, 0), 0))
                             FILTER (WHERE cm.estado NOT IN ('POR_EMITIR', 'ANULADA')), 0) AS facturado,
                    COALESCE(SUM(COALESCE(cm.monto_facturado, cm.monto_esperado))
                             FILTER (WHERE cm.estado = 'PAGADA'), 0) AS pagado,
                    COALESCE(SUM(COALESCE(cm.monto_facturado, cm.monto_esperado))
                             FILTER (WHERE cm.estado = 'PENDIENTE_PAGO'), 0) AS pendiente,
                    COUNT(cm.id) FILTER (WHERE cm.estado NOT IN ('POR_EMITIR', 'ANULADA')) AS facturas
               FROM generate_series(date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date) - ($1::int - 1) * INTERVAL '1 month',
                                    date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date), INTERVAL '1 month') AS g(periodo)
               LEFT JOIN cobro_mensual cm
                      ON date_trunc('month', cm.periodo) = g.periodo
                     AND ($2::uuid IS NULL OR cm.organizacion_id = $2)
              GROUP BY g.periodo
              ORDER BY g.periodo`,
            [meses, organizacionId]);
        return res.json({
            success: true,
            meses: rows.map(r => ({
                periodo: r.periodo,
                facturado: Math.round(Number(r.facturado) || 0),
                pagado: Math.round(Number(r.pagado) || 0),
                pendiente: Math.round(Number(r.pendiente) || 0),
                facturas: Number(r.facturas) || 0,
            })),
        });
    } catch (err) {
        console.error('❌ Error en histórico de cobros:', err.message);
        return res.status(500).json({ success: false, message: 'Error al obtener el histórico.' });
    }
};

// ============================================================================
// CONTROL DEL MES PARA EL RESUMEN · 29-09-2026
// ----------------------------------------------------------------------------
// Dos cosas que no se veían en ninguna parte sin ir a buscarlas:
//
//  · Los CORREOS de las facturas del mes: cuántas le llegaron al cliente,
//    cuántas fallaron y cuántas se emitieron sin que saliera correo. Una
//    factura sin correo es una factura que el cliente no sabe que tiene.
//  · Lo que quedó POR EMITIR en meses anteriores. El Cobro del Mes muestra un
//    mes a la vez: un cobro de enero sin emitir no aparece en ninguna vista
//    del mes en curso y se pierde. El 29-09-2026 eran 6 por $301.508.
// ============================================================================
export const controlDelMes = async (req, res) => {
    try {
        const organizacionId = req.user?.organizacionId || null;
        const periodo = periodoSql(req.query.periodo);
        const { rows: [correos] } = await pool.query(
            `WITH emitidas AS (
                 SELECT cm.id, TRIM(cm.folio) AS folio
                   FROM cobro_mensual cm
                  WHERE cm.periodo = COALESCE($2::date, date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)::date)
                    AND ($1::uuid IS NULL OR cm.organizacion_id = $1)
                    AND COALESCE(TRIM(cm.folio), '') <> ''
                    AND cm.estado <> 'ANULADA'
             )
             SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (WHERE ult.estado = 'enviado')::int AS enviados,
                    COUNT(*) FILTER (WHERE ult.estado IS NOT NULL AND ult.estado <> 'enviado')::int AS fallidos,
                    COUNT(*) FILTER (WHERE ult.estado IS NULL)::int AS sin_enviar
               FROM emitidas em
               LEFT JOIN LATERAL (
                    SELECT cf.estado FROM correos_facturas cf
                     WHERE TRIM(cf.folio) = em.folio
                       AND cf.organizacion_id IS NOT DISTINCT FROM $1::uuid
                     ORDER BY cf.fecha DESC LIMIT 1
               ) ult ON true`,
            [organizacionId, periodo]);
        const { rows: anteriores } = await pool.query(
            `SELECT to_char(periodo, 'YYYY-MM') AS periodo, COUNT(*)::int AS n,
                    COALESCE(SUM(monto_esperado), 0)::bigint AS monto
               FROM cobro_mensual
              WHERE estado = 'POR_EMITIR' AND monto_esperado > 0
                AND periodo < date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)::date
                AND ($1::uuid IS NULL OR organizacion_id = $1)
              GROUP BY 1 ORDER BY 1`,
            [organizacionId]);
        return res.json({
            success: true,
            correos: {
                total: correos.total, enviados: correos.enviados,
                fallidos: correos.fallidos, sinEnviar: correos.sin_enviar,
            },
            porEmitirAnteriores: anteriores.map(a => ({ periodo: a.periodo, n: a.n, monto: Number(a.monto) })),
        });
    } catch (err) {
        console.error('❌ Error en el control del mes:', err.message);
        return res.status(500).json({ success: false, message: 'Error al obtener el control del mes.' });
    }
};

// ============================================================================
// EXCEL DE REVISIÓN ANTES DE FACTURAR · 23-10-2026
// Ver src/lib/revisionExcel.js y src/services/revisionCobros.js.
// ============================================================================
const archivoDe = (req) => {
    const b64 = String(req.body?.archivo || '').replace(/^data:[^,]*,/, '');
    if (!b64) throw Object.assign(new Error('Falta el archivo.'), { status: 400 });
    const buf = Buffer.from(b64, 'base64');
    if (buf.length > 8 * 1024 * 1024) throw Object.assign(new Error('El archivo pesa más de 8 MB.'), { status: 400 });
    return buf;
};

export const descargarRevisionExcel = async (req, res) => {
    try {
        const { cobrosParaRevision, armarExcel } = await import('../services/revisionCobros.js');
        const periodo = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(req.query.periodo || '')) ? req.query.periodo : mesChile();
        const filas = await cobrosParaRevision(req.user?.organizacionId || null, { periodo, soloPorEmitir: req.query.todos !== '1' });
        const buf = armarExcel(filas, { periodo });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="revision-cobro-${periodo}.xlsx"`);
        return res.send(buf);
    } catch (err) {
        console.error('❌ Error armando el Excel de revisión:', err.message);
        return res.status(500).json({ success: false, message: 'No se pudo armar el Excel.' });
    }
};

export const previsualizarRevisionExcel = async (req, res) => {
    try {
        const { previsualizar } = await import('../services/revisionCobros.js');
        const { cambios, rechazos, sinCambios, filas } = await previsualizar(req.user?.organizacionId || null, archivoDe(req));
        return res.json({ success: true, cambios, rechazos, sinCambios, filas });
    } catch (err) {
        if (err.status || /columna|hojas|Excel/.test(err.message)) return res.status(err.status || 400).json({ success: false, message: err.message });
        console.error('❌ Error leyendo el Excel de revisión:', err.message);
        return res.status(400).json({ success: false, message: 'No se pudo leer el archivo. ¿Es el Excel que descargaste de Cobranza?' });
    }
};

export const aplicarRevisionExcel = async (req, res) => {
    try {
        const { aplicarRevision } = await import('../services/revisionCobros.js');
        const r = await aplicarRevision(req.user?.organizacionId || null, archivoDe(req));
        for (const x of r.aplicados) {
            await registrar(req, {
                modulo: 'cobros', accion: 'revision_excel', entidad: 'cobro', entidadId: x.id,
                descripcion: `Revisión por Excel · ${x.empresa}: ${x.campo} ${x.campo === 'monto'
                    ? `$${Number(x.antes).toLocaleString('es-CL')} → $${Number(x.despues).toLocaleString('es-CL')}`
                    : `«${String(x.antes).slice(0, 60)}» → «${String(x.despues).slice(0, 60)}»`}`,
                detalle: x,
            }).catch(() => {});
        }
        return res.json({ success: true, aplicados: r.aplicados.length, rechazos: r.rechazos });
    } catch (err) {
        if (err.status || /ya no está por emitir|columna|hojas/.test(err.message)) return res.status(err.status || 409).json({ success: false, message: err.message });
        console.error('❌ Error aplicando el Excel de revisión:', err.message);
        return res.status(500).json({ success: false, message: 'No se aplicaron los cambios.' });
    }
};
