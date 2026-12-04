import { pool } from '../database/db.js';
import { decrypt, encrypt, generateHash } from '../utils/crypto.js';
import { cleanRut } from '../lib/rut.js';
import { registrar } from '../utils/bitacora.js';
import { ES_UUID } from '../middleware/uuid.middleware.js';
import { empresaPermitida } from '../utils/scope.js';
import { esFechaValida } from '../lib/hoyChile.js';
import { sumaAlMes } from '../lib/periodicidades.js';
import {
    agregarPlan, cambiarPlanPrincipal, cambiarPrecioPlan, cerrarPlanesDeEmpresa, darDeBajaPlan,
    reabrirPlanPrincipal, sincronizarFicha,
} from '../services/cobrosPorPlan.js';
import { completarDesdeSiiEnFondo } from './siiDatos.controllers.js';
// El F29 cambiado desde la ficha también mueve la declaración del mes (20-10-2026).
import { seguirCambioDelCrm } from './iva.controllers.js';
import { periodoQueToca } from '../lib/declaraciones.js';
import { tieneDomicilioRep, leerDomicilioRep } from '../utils/domicilioRep.js';

// RUT chileno con dígito verificador (módulo 11)
const validarRutDV = (rut) => {
    const limpio = cleanRut(rut); // "BODY-DV"
    if (!/^\d+-[\dkK]$/.test(limpio)) return false;
    const [body, dv] = limpio.split('-');
    let suma = 0, mul = 2;
    for (let i = body.length - 1; i >= 0; i--) {
        suma += parseInt(body[i], 10) * mul;
        mul = mul < 7 ? mul + 1 : 2;
    }
    const resto = 11 - (suma % 11);
    const esperado = resto === 11 ? '0' : resto === 10 ? 'K' : String(resto);
    return dv.toUpperCase() === esperado;
};

/**
 * Desencripta datos de forma segura. 
 * Si falla o es nulo, devuelve el valor original o null.
 */
const decryptData = (encryptedValue) => {
    if (!encryptedValue || encryptedValue === 'SIN_DATO') return null;
    try {
        const decrypted = decrypt(encryptedValue);
        return decrypted || encryptedValue;
    } catch (error) {
        return encryptedValue;
    }
};

// ============================================================================
// ⚠️ CANDADO DE ORGANIZACIÓN
// ----------------------------------------------------------------------------
// Un `empresaId` que llega por la URL no prueba NADA: prueba que quien pide sabe
// escribir un identificador, no que la empresa sea suya.
//
// Hasta el 04-08-2026 las operaciones de escritura no lo comprobaban. El listado
// sí filtraba por organización —o sea que Victor no veía los clientes de la otra
// firma— pero si conseguía un id, podía **editarlos, cambiarles el plan y hasta
// borrarlos con todo su historial**. Se detectó recorriendo el módulo como
// usuario: Victor modificó y eliminó un cliente ajeno en la prueba.
//
// Verlo y poder tocarlo son permisos distintos. Este candado va en TODA
// operación que reciba un empresaId desde afuera.
// ============================================================================
//
// Y NO SOLO LA ORGANIZACIÓN · 02-10-2026
// Este candado miraba únicamente la organización. Pero dentro de una misma
// firma hay quien solo ve las empresas que le asignaron —el rol Cliente y quien
// entra «desde cero» (`ve_solo_empresas_asignadas`)—, y para ellos la lista ya
// venía recortada… mientras que editar, cambiar el plan, borrar notas o dar de
// baja un servicio seguía abierto a cualquier empresa de la firma con solo
// conocer su id. Ahora se usa el portero común (`empresaPermitida`, en
// utils/scope.js), que aplica los dos recortes en un solo lugar.
const cortaPorOrganizacion = async (req, res, empresaId = req.params?.empresaId) => {
    const permitido = await empresaPermitida(req, empresaId);
    if (!permitido) {
        res.status(404).json({ success: false, message: 'Cliente no encontrado.' });
        return true;
    }
    return false;
};

// ============================================================================
// ESTADO DE PAGO DE UN CLIENTE · una sola fuente: el ciclo de cobro
// ----------------------------------------------------------------------------
// El orden importa: primero lo que anula al resto (dado de baja), después lo que
// explica por qué no hay cobro (servicio suspendido), y solo al final la deuda.
// Un cliente suspendido no "debe": es que ya no se le factura.
//
// La regla "sin factura el mes pasado = suspendido" tiene DOS excepciones. Sin
// ellas marcaba en rojo a clientes perfectamente vivos: el 07-09-2026 las 6
// empresas que el CRM daba por suspendidas eran 6 falsos positivos, y no había
// forma de sacarlas de ahí porque el estado no es editable (se deduce, ver más
// abajo). Es lo que reportó Matías: "se modificó el plan pero sigue saliendo
// como servicio suspendido" — el plan nunca entró en esta cuenta.
//
//   · CLIENTE NUEVO — si la empresa se dio de alta este mes o el pasado, no tuvo
//     un mes que facturar. No suspendió el servicio: todavía no empezó.
//   · YA SE LE FACTURÓ ESTE MES — si el cobro del mes en curso llegó a emitirse,
//     el servicio está vivo, diga lo que diga el historial.
// ============================================================================

// Un cobro cuenta como factura emitida solo si pasó de POR_EMITIR y no quedó
// anulada. POR_EMITIR no vale como señal de vida: `generarCobros` lo crea todos
// los meses para TODOS los facturables, incluido un cliente que ya se fue.
// ANULADA tampoco: su factura se dio de baja con una nota de crédito.
export const facturaEmitida = (estado) => !!estado && !['POR_EMITIR', 'ANULADA'].includes(estado);

// ¿Se dio de alta demasiado tarde como para haber tenido factura el mes pasado?
// Se compara contra el primer día del mes pasado, que es el período que mira la
// regla de suspensión.
export const esClienteNuevo = (c) => {
    const alta = c?.created_at ? new Date(c.created_at) : null;
    if (!alta || Number.isNaN(alta.getTime())) return false;
    const hoy = new Date();
    return alta >= new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1);
};

export const estadoDePago = (c) => {
    if (c.activo === false) return 'DE BAJA';
    // Regla del negocio: si el mes pasado no se le emitió factura, dejó el
    // servicio. Salvo que recién llegue, o que ya se le esté facturando ahora.
    if (!c.cobro_mes_pasado && !esClienteNuevo(c) && !facturaEmitida(c.cobro_actual))
        return 'SERVICIO SUSPENDIDO';
    if (Number(c.deuda_vencida) > 0 || c.tiene_cobro_vencido === true) return 'NO PAGADO';
    return 'AL DIA';
};

// Lo que falta cobrar (con IVA, menos abonos) de los cobros PENDIENTE_PAGO de
// la empresa `e`, filtrados por `extra`. Espejo en SQL de saldoDeCobro: si se
// cambia la regla allá, cambiarla acá (la prueba crm-cobranza-con-iva lo vigila).
const SQL_FALTA_COBRO = (alias, extra) => `
              (SELECT COALESCE(SUM(GREATEST(0,
                        ROUND(CASE WHEN cm.monto_facturado IS NULL THEN cm.monto_esperado
                                   ELSE GREATEST(0, cm.monto_facturado - COALESCE(cm.monto_anulado, 0)) END
                              * CASE WHEN cm.tipo_dte::text IN ('34', '41') THEN 1 ELSE 1.19 END)
                        - COALESCE((SELECT SUM(a.monto) FROM cobro_abono a WHERE a.cobro_id = cm.id), 0))), 0)
                 FROM cobro_mensual cm
                WHERE cm.empresa_id = e.id AND cm.estado = 'PENDIENTE_PAGO' ${extra}) AS falta_${alias}`;

// Lo que de la fila del CRM NO viaja a una cuenta Cliente (ver getClientesCRM).
const SOLO_DE_LA_OFICINA = [
    'rut_encrypted', 'notas', 'importante', 'responsableId', 'responsableNombre', 'score',
    'precioSugerido', 'tieneClaveWeb', 'tieneClaveSII', 'tieneClavePrevired',
    'pagadores', 'ultimoPagador', 'contactosNombres', 'ultimaModificacion', 'planHistorial',
];
const paraElCliente = (fila) => {
    const limpia = { ...fila };
    for (const campo of SOLO_DE_LA_OFICINA) delete limpia[campo];
    return limpia;
};

export const getClientesCRM = async (req, res) => {
    try {
        // Multi-tenant por organización:
        // - Todos: solo ven empresas de SU organización (aislamiento entre dueños)
        // - Cliente: además, solo las que tiene asignadas en audita
        // - Administrador: ve todas las de su organización + quién las creó
        const esCliente = req.user?.rol === 'Cliente';
        const esAdmin = req.user?.rol === 'Administrador';
        const organizacionId = req.user?.organizacionId || null;

        const empresaParams = [];
        const whereClauses = [];

        // Filtro de organización — SIEMPRE (ningún dueño ve datos de otro).
        //
        // Antes iba dentro de un `if (organizacionId)`: una cuenta SIN
        // organización se saltaba el filtro y recibía las empresas de todas
        // las firmas. Con IS NOT DISTINCT FROM, «sin organización» ve solo lo
        // que tampoco tiene organización, igual que en el resto del sistema.
        empresaParams.push(organizacionId);
        whereClauses.push(`e.organizacion_id IS NOT DISTINCT FROM $${empresaParams.length}::uuid`);

        // Por defecto, solo la cartera vigente (las empresas del Excel de trabajo).
        //
        // Las que quedaron fuera de la planilla siguen en la base pero NO aparecían
        // en ninguna pestaña: el 04-08-2026 eran 81 empresas a las que no había
        // forma de llegar desde el CRM. Si un ex cliente volvía, su ficha era
        // inalcanzable y había que crearlo de nuevo, duplicándolo.
        //
        // Con `?enCartera=fuera` se ven justamente esas, y con `todas` se ve todo.
        //
        // CAMBIO DEL 04-09-2026 · «fuera de cartera no va, eso es activo».
        // Estar fuera de la planilla de trabajo dejó de esconder la ficha: si la
        // empresa está ACTIVA se ve, esté o no en cartera. Lo que decide si
        // aparece es el estado del cliente, que es como se piensa en la oficina
        // —activo o de baja— y no un detalle de cómo se arma la planilla.
        //
        // Medido al hacer el cambio: de 92 empresas fuera de cartera, 89 ya
        // estaban de baja (siguen saliendo en «De baja») y solo 3 estaban
        // activas — esas 3 eran invisibles y ahora se ven donde corresponde.
        //
        // El parámetro se mantiene para quien necesite mirar expresamente un
        // conjunto u otro; lo que cambió es lo que se hace SIN parámetro.
        const cartera = req.query.enCartera;
        if (cartera === 'fuera') whereClauses.push('e.en_cartera = FALSE');
        else if (cartera === 'vigente') whereClauses.push('e.en_cartera IS NOT FALSE');
        // Sin parámetro (y con 'todas'): no se filtra por cartera.

        // Solo las empresas asignadas, en dos casos:
        //
        //   · rol Cliente — siempre, por definición: es un cliente externo.
        //   · cualquiera con `ve_solo_empresas_asignadas` — para que alguien entre
        //     al equipo empezando desde cero. Antes eso se lograba metiéndolo en
        //     otra organización, y el efecto secundario era que no se le podían
        //     asignar tareas ni compartir proyectos con él.
        //
        // El filtro de organización sigue por encima: esto acota DENTRO de la
        // organización, no la reemplaza.
        let auditaJoin = '';
        const soloAsignadas = esCliente || req.user?.veSoloEmpresasAsignadas === true;
        if (soloAsignadas && req.user?.usuarioId) {
            empresaParams.push(req.user.usuarioId);
            auditaJoin = ` JOIN audita a ON a.empresa_id = e.id AND a.usuario_id = $${empresaParams.length} `;
        }
        // Un cliente nunca ve la empresa de la firma, aunque se la asignen por
        // error (mismo corte que empresaPermitida en utils/scope.js).
        if (esCliente) whereClauses.push('e.es_principal IS NOT TRUE');

        // Para el administrador: subconsulta con el creador (primer usuario en audita)
        // y su rol, para poder distinguir empresas creadas por clientes.
        const creadorSelect = esAdmin
            ? `, (SELECT u.nombre FROM audita a JOIN usuario u ON a.usuario_id = u.id
                  WHERE a.empresa_id = e.id ORDER BY a.fecha_asignacion ASC LIMIT 1) as usuario_creador,
               (SELECT u.rol FROM audita a JOIN usuario u ON a.usuario_id = u.id
                  WHERE a.empresa_id = e.id ORDER BY a.fecha_asignacion ASC LIMIT 1) as usuario_creador_rol`
            : '';

        // Ciclo de cobro: estado del mes pasado (¿se le facturó?) y del mes en curso.
        // Regla de negocio: si el mes pasado NO se emitió factura → el cliente suspendió el servicio.
        //
        // UN MES PUEDE TENER VARIOS COBROS · 07-10-2026
        // Era `LIMIT 1` sin orden: con una factura anulada y su reemplazo en el
        // mismo mes (SYMMES: 1483 anulada con NC, 1602 pagada) salía cualquiera, y
        // la lista decía «Septiembre: vencida» junto a «Sin deuda». Ahora manda el
        // que importa: el impago primero, después el pagado, la anulada al final.
        // El estado y el vencimiento salen del MISMO cobro (mismo orden).
        const cobroSelect = `
            , (SELECT cm.estado FROM cobro_mensual cm
               WHERE cm.empresa_id = e.id
                 AND cm.periodo = date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date - INTERVAL '1 month')::date
               ORDER BY CASE cm.estado WHEN 'PENDIENTE_PAGO' THEN 0 WHEN 'PENDIENTE_RECIBO' THEN 1
                                       WHEN 'PAGADA' THEN 2 WHEN 'POR_EMITIR' THEN 3 ELSE 4 END,
                        cm.fecha_vencimiento NULLS LAST
               LIMIT 1) AS cobro_mes_pasado,
              (SELECT cm.estado FROM cobro_mensual cm
               WHERE cm.empresa_id = e.id
                 AND cm.periodo = date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)::date
               ORDER BY CASE cm.estado WHEN 'PENDIENTE_PAGO' THEN 0 WHEN 'PENDIENTE_RECIBO' THEN 1
                                       WHEN 'PAGADA' THEN 2 WHEN 'POR_EMITIR' THEN 3 ELSE 4 END,
                        cm.fecha_vencimiento NULLS LAST
               LIMIT 1) AS cobro_actual,
              (SELECT cm.monto_esperado FROM cobro_mensual cm
               WHERE cm.empresa_id = e.id
                 AND cm.periodo = date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)::date
               ORDER BY CASE cm.estado WHEN 'PENDIENTE_PAGO' THEN 0 WHEN 'PENDIENTE_RECIBO' THEN 1
                                       WHEN 'PAGADA' THEN 2 WHEN 'POR_EMITIR' THEN 3 ELSE 4 END,
                        cm.fecha_vencimiento NULLS LAST
               LIMIT 1) AS monto_esperado,
              (SELECT cm.fecha_vencimiento FROM cobro_mensual cm
               WHERE cm.empresa_id = e.id
                 AND cm.periodo = date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date - INTERVAL '1 month')::date
               ORDER BY CASE cm.estado WHEN 'PENDIENTE_PAGO' THEN 0 WHEN 'PENDIENTE_RECIBO' THEN 1
                                       WHEN 'PAGADA' THEN 2 WHEN 'POR_EMITIR' THEN 3 ELSE 4 END,
                        cm.fecha_vencimiento NULLS LAST
               LIMIT 1) AS vencimiento_mes_pasado,
              -- Moroso REAL: tiene alguna factura emitida, vencida y sin pagar.
              -- (No se usa empresa.estado_pago porque quedó desactualizado desde la importación.)
              EXISTS (SELECT 1 FROM cobro_mensual cm
                      WHERE cm.empresa_id = e.id
                        AND cm.estado = 'PENDIENTE_PAGO'
                        AND cm.fecha_vencimiento < (now() AT TIME ZONE 'America/Santiago')::date) AS tiene_cobro_vencido,
              -- Cuánto y desde cuándo debe. Es lo que se muestra en el CRM en vez del
              -- campo estado_pago, que es un texto de la importación que nadie actualiza.
              (SELECT COALESCE(SUM(cm.monto_esperado), 0) FROM cobro_mensual cm
               WHERE cm.empresa_id = e.id
                 AND cm.estado = 'PENDIENTE_PAGO'
                 AND cm.fecha_vencimiento < (now() AT TIME ZONE 'America/Santiago')::date) AS deuda_vencida,
              (SELECT count(*) FROM cobro_mensual cm
               WHERE cm.empresa_id = e.id
                 AND cm.estado = 'PENDIENTE_PAGO'
                 AND cm.fecha_vencimiento < (now() AT TIME ZONE 'America/Santiago')::date) AS meses_vencidos,
              (SELECT min(cm.fecha_vencimiento) FROM cobro_mensual cm
               WHERE cm.empresa_id = e.id
                 AND cm.estado = 'PENDIENTE_PAGO'
                 AND cm.fecha_vencimiento < (now() AT TIME ZONE 'America/Santiago')::date) AS vence_mas_antiguo,
              -- Deuda TOTAL: todo lo facturado y no pagado, esté vencido o no.
              -- Sin esto, un cliente al que se le acaba de emitir la factura del mes
              -- aparecía "al día" cuando en realidad ya debe: solo que aún en plazo.
              (SELECT COALESCE(SUM(cm.monto_esperado), 0) FROM cobro_mensual cm
               WHERE cm.empresa_id = e.id AND cm.estado = 'PENDIENTE_PAGO') AS deuda_total,
              -- LO QUE FALTA COBRAR EN PESOS DE VERDAD · 30-09-2026
              -- Las dos sumas de arriba son NETAS y el cliente transfiere con
              -- IVA: el CRM decía «Pend. pago $10.000» a quien debe $11.900.
              -- Misma regla que src/lib/montosCobro.js (saldoDeCobro): neto
              -- facturado menos notas de crédito (o el esperado si no hay
              -- factura), +19% salvo exenta (34/41), menos lo abonado.
              ${SQL_FALTA_COBRO('vencida', `AND cm.fecha_vencimiento < (now() AT TIME ZONE 'America/Santiago')::date`)},
              ${SQL_FALTA_COBRO('en_plazo', `AND (cm.fecha_vencimiento IS NULL OR cm.fecha_vencimiento >= (now() AT TIME ZONE 'America/Santiago')::date)`)},
              (SELECT min(cm.fecha_vencimiento) FROM cobro_mensual cm
               WHERE cm.empresa_id = e.id
                 AND cm.estado = 'PENDIENTE_PAGO'
                 AND cm.fecha_vencimiento >= (now() AT TIME ZONE 'America/Santiago')::date) AS proximo_vencimiento,
              -- ÚLTIMA FACTURA · folio y fecha, para verlo en la lista sin abrir
              -- la ficha. Se ordena por fecha de emisión y no por período: una
              -- empresa puede tener varias facturas del mismo mes (trabajos
              -- extra), y la última es la más reciente en el tiempo, no la del
              -- período más alto.
              (SELECT cm.folio FROM cobro_mensual cm
                WHERE cm.empresa_id = e.id AND cm.folio IS NOT NULL
                ORDER BY cm.fecha_emision DESC NULLS LAST LIMIT 1) AS ultimo_folio,
              (SELECT cm.fecha_emision FROM cobro_mensual cm
                WHERE cm.empresa_id = e.id AND cm.folio IS NOT NULL
                ORDER BY cm.fecha_emision DESC NULLS LAST LIMIT 1) AS ultima_emision,
              -- Cuántas facturas lleva este mes: si es más de una, en la lista se
              -- dice, porque el folio solo mostraría una de ellas.
              (SELECT COUNT(*)::int FROM cobro_mensual cm
                WHERE cm.empresa_id = e.id AND cm.folio IS NOT NULL
                  AND date_trunc('month', cm.fecha_emision) = date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)) AS facturas_del_mes,
              -- QUIÉN PAGÓ · los nombres de quienes pagaron facturas de esta
              -- empresa, y los contactos cargados. Van juntos en un solo texto
              -- para que el buscador del CRM pueda encontrar por ahí sin tener
              -- que traer otra tabla entera a la pantalla.
              (SELECT string_agg(DISTINCT cm.pagado_por_nombre, ' | ')
                 FROM cobro_mensual cm
                WHERE cm.empresa_id = e.id AND cm.pagado_por_nombre IS NOT NULL) AS pagadores,
              (SELECT string_agg(DISTINCT ec.nombre, ' | ')
                 FROM empresa_contacto ec
                WHERE ec.empresa_id = e.id AND ec.activo) AS contactos_nombres,
              -- El nombre de quien pagó la ÚLTIMA factura: es lo que se muestra
              -- en la ficha sin tener que abrir el detalle de cobranza.
              (SELECT cm.pagado_por_nombre FROM cobro_mensual cm
                WHERE cm.empresa_id = e.id AND cm.pagado_por_nombre IS NOT NULL
                ORDER BY cm.fecha_pago DESC NULLS LAST LIMIT 1) AS ultimo_pagador,
              -- PRECIO SUGERIDO POR SU TRAMO DE FACTURACIÓN.
              --
              -- El plan no cobra lo mismo a todos: cobra según cuánto factura la
              -- empresa (ver plan_precio_tramo). Este es el precio que le
              -- correspondería HOY, dado lo que facturó.
              --
              -- Se calcula acá y no en el navegador porque la ficha ya lo hacía
              -- —y bien—, pero solo de a un cliente: para saber cuáles están
              -- descalzados había que abrir los 102 uno por uno. Medido el
              -- 04-09-2026: 32 empresas cobran distinto a su tramo, 16 de menos
              -- y 16 de más.
              --
              -- Un plan SIN tramos (precio único) devuelve NULL: no hay nada que
              -- comparar, y marcarlo como descalce sería una falsa alarma.
              --
              -- LA BASE ES LA FACTURACIÓN TOTAL, NO SOLO LAS VENTAS · 30-09-2026
              -- La oficina define el tramo con «TOTAL FACTURACIÓN» (compras +
              -- ventas) de la planilla. Se usaban las ventas de la ficha, un dato
              -- viejo que no calzaba con la planilla en 29 de los 33 «precio
              -- descalzado»: AGUSTO LE GLACE figuraba con $10,3 MM (tramo $50.000)
              -- cuando su facturación es $1,15 MM (tramo $30.000). Si la ficha no
              -- tiene facturación cargada, se cae a las ventas como antes.
              (SELECT t.precio_neto FROM plan_precio_tramo t
                WHERE t.plan_id = e.plan_id AND t.activo
                  AND COALESCE(e.facturacion_total, e.ventas_mensuales) IS NOT NULL
                  AND COALESCE(e.facturacion_total, e.ventas_mensuales) >= t.tramo_min
                  AND COALESCE(e.facturacion_total, e.ventas_mensuales) <  t.tramo_max
                LIMIT 1) AS precio_sugerido`;

        const clientesQuery = `
            SELECT
                e.*,
                p.nombre as plan_nombre,
                p.precio_base as plan_precio_base,
                -- Por to_jsonb: la columna llega con 2026-10-07_plan_periodicidad.sql
                -- y sin ella la lista del CRM no puede caerse (ver utils/planPeriodico.js).
                COALESCE(to_jsonb(p)->>'periodicidad', 'mensual') AS plan_periodicidad,
                ec.sii_rut_encrypted,
                ec.sii_email_encrypted,
                ec.sii_password_encrypted,
                ec.web_password_encrypted,
                -- Por to_jsonb: la columna llega con 2026-10-20_modulos_iva_previred.sql
                -- y sin ella la lista del CRM no puede caerse.
                (to_jsonb(ec)->>'previred_password_encrypted') AS previred_password_encrypted,
                s.direccion,
                s.comuna,
                s.ciudad,
                resp.nombre AS responsable_nombre
                ${creadorSelect}
                ${cobroSelect}
            FROM empresa e
            ${auditaJoin}
            LEFT JOIN plan p ON e.plan_id = p.id
            LEFT JOIN usuario resp ON resp.id = e.responsable_id
            LEFT JOIN empresa_credenciales ec ON e.id = ec.empresa_id
            LEFT JOIN sucursal s ON e.id = s.empresa_id AND s.es_casa_matriz = TRUE
            ${whereClauses.length ? 'WHERE ' + whereClauses.join(' AND ') : ''}
            ORDER BY ${esAdmin ? 'usuario_creador ASC NULLS LAST, e.razon_social ASC' : 'e.razon_social ASC'}
        `;

        const clientesResult = await pool.query(clientesQuery, empresaParams);

        // IDs visibles: se usan para acotar el resto de consultas (seguridad + rendimiento)
        const empresaIds = clientesResult.rows.map(r => r.id);
        const empty = { rows: [] };

        // LAS OCHO CONSULTAS DE ABAJO VAN EN PARALELO · 02-10-2026
        // Se hacían una detrás de otra aunque ninguna depende de las demás (solo
        // de `empresaIds`, que ya está). Abrir el CRM esperaba la suma de las
        // ocho; ahora espera la más lenta. Los dos respaldos de esquema viejo
        // (columnas de ticket, tablas aún no migradas) se conservan tal cual.
        const conIds = (sql) => (empresaIds.length === 0 ? Promise.resolve(empty) : pool.query(sql, [empresaIds]));
        const [
            serviciosResult, repsResult, planesContratadosResult, notasResult,
            planesResult, serviciosDisponiblesResult, preciosResult, planHistorialResult,
        ] = await Promise.all([
            conIds(`
            SELECT
                es.id,
                es.empresa_id,
                s.nombre,
                s.categoria,
                es.estado,
                es.precio_pactado,
                es.periodicidad,
                es.primera_facturacion,
                es.fecha_inicio,
                es.fecha_termino
            FROM empresa_servicio es
            JOIN servicio s ON es.servicio_id = s.id
            WHERE es.empresa_id = ANY($1)
            ORDER BY es.empresa_id`),

            // Representantes legales · pueden ser varios por empresa. El principal va
            // primero, que es el que se muestra cuando solo cabe uno.
            conIds(`
            SELECT id, empresa_id, nombre, rut_encrypted, email, telefono, principal
              FROM empresa_representante
             WHERE empresa_id = ANY($1)
             ORDER BY empresa_id, principal DESC, orden ASC`),

            // Planes contratados · el negocio vende más de uno a la vez.
            conIds(`
            SELECT ep.id, ep.empresa_id, ep.plan_id, pl.nombre, pl.precio_base,
                   COALESCE(to_jsonb(pl)->>'periodicidad', 'mensual') AS periodicidad,
                   ep.precio_pactado, ep.principal, ep.fecha_inicio, ep.fecha_termino
              FROM empresa_plan ep
              JOIN plan pl ON pl.id = ep.plan_id
             WHERE ep.empresa_id = ANY($1) AND ep.fecha_termino IS NULL
             ORDER BY ep.empresa_id, ep.principal DESC, pl.nombre ASC`),

            conIds(`
                    SELECT
                        id, empresa_id, texto, tipo_mensaje, usuario_nombre, leido,
                        prioridad, responsable_nombre, fecha_vencimiento, updated_at,
                        created_at
                    FROM bitacora_gestion
                    WHERE empresa_id = ANY($1)
                    ORDER BY created_at DESC`).catch((err) => {
                if (err.code !== '42703') throw err; // columnas de ticket aún no migradas → query base
                return conIds(`
                    SELECT id, empresa_id, texto, tipo_mensaje, usuario_nombre, leido, created_at
                    FROM bitacora_gestion
                    WHERE empresa_id = ANY($1)
                    ORDER BY created_at DESC`);
            }),

            // Catálogo de planes disponibles (para el selector en la ficha)
            // Los planes de cobro son de cada firma: cuánto cobra SIMPLE PYME no es
            // asunto de otra organización.
            pool.query(`
            SELECT pl.id, pl.nombre, pl.precio_base,
                   COALESCE(to_jsonb(pl)->>'periodicidad', 'mensual') AS periodicidad
            FROM plan pl
            WHERE pl.organizacion_id IS NOT DISTINCT FROM $1::uuid
            ORDER BY pl.precio_base ASC, pl.nombre ASC`, [organizacionId]),

            // Catálogo de servicios disponibles (para sumar servicios contratados)
            pool.query(`
            SELECT id, nombre, categoria, es_critico
            FROM servicio
            WHERE activo = TRUE
              AND organizacion_id IS NOT DISTINCT FROM $1::uuid
            ORDER BY nombre ASC`, [organizacionId]),

            // Matriz de precios Plan × Tramo (si la tabla existe).
            // Los tramos cuelgan del plan, así que basta con acotar el plan: son
            // los precios que cobra la firma y no los ve otra organización.
            pool.query(`
                SELECT p.nombre AS plan, ppt.tramo_orden, ppt.tramo_min, ppt.tramo_max, ppt.precio_neto, ppt.rrhh_gratis
                FROM plan_precio_tramo ppt JOIN plan p ON p.id = ppt.plan_id
                WHERE ppt.activo
                  AND p.organizacion_id IS NOT DISTINCT FROM $1::uuid
                ORDER BY p.nombre, ppt.tramo_orden`, [organizacionId]).catch((err) => {
                if (err.code !== '42P01') throw err; // tabla no existe aún → degradar
                return empty;
            }),

            // Historial de cambios de plan por empresa.
            // Si la migración aún no se corrió (tabla inexistente), degradamos a vacío
            // en lugar de romper toda la carga del CRM.
            conIds(`
                SELECT empresa_id, plan_anterior_nombre, plan_nuevo_nombre,
                       usuario_nombre, motivo, created_at
                FROM empresa_plan_historial
                WHERE empresa_id = ANY($1)
                ORDER BY created_at DESC`).catch((err) => {
                if (err.code !== '42P01') throw err; // undefined_table
                console.warn('⚠️ Tabla empresa_plan_historial no existe aún. Ejecuta la migración 2026-06-10_crm_ficha_planes_bitacora.sql');
                return empty;
            }),
        ]);

        // Representantes y planes, agrupados por empresa. El RUT se descifra acá,
        // en el servidor, igual que el resto: nunca viaja cifrado al navegador.
        const repsPorEmpresa = {};
        repsResult.rows.forEach(r => {
            (repsPorEmpresa[r.empresa_id] ||= []).push({
                id: r.id,
                nombre: r.nombre,
                rut: decryptData(r.rut_encrypted) || '',
                email: r.email || '',
                telefono: r.telefono || '',
                principal: r.principal === true,
            });
        });

        const planesPorEmpresa = {};
        planesContratadosResult.rows.forEach(p => {
            (planesPorEmpresa[p.empresa_id] ||= []).push({
                id: p.id,
                planId: p.plan_id,
                nombre: p.nombre,
                // El precio pactado manda; si no hay, el de lista del plan.
                precio: parseFloat(p.precio_pactado ?? p.precio_base) || 0,
                precioPactado: p.precio_pactado === null ? null : parseFloat(p.precio_pactado),
                precioBase: parseFloat(p.precio_base) || 0,
                periodicidad: p.periodicidad || 'mensual',
                principal: p.principal === true,
                desde: p.fecha_inicio,
            });
        });

        const serviciosPorEmpresa = {};
        serviciosResult.rows.forEach(srv => {
            if (!serviciosPorEmpresa[srv.empresa_id]) {
                serviciosPorEmpresa[srv.empresa_id] = [];
            }
            serviciosPorEmpresa[srv.empresa_id].push({
                id: srv.id,
                nombre: srv.nombre,
                categoria: srv.categoria,
                estado: srv.estado,
                precioPactado: parseFloat(srv.precio_pactado) || 0,
                periodicidad: srv.periodicidad || 'mensual',
                primeraFacturacion: srv.primera_facturacion ? new Date(srv.primera_facturacion).toLocaleDateString('es-CL') : null,
                fechaInicio: srv.fecha_inicio ? new Date(srv.fecha_inicio).toLocaleDateString('es-CL') : null,
                fechaTermino: srv.fecha_termino ? new Date(srv.fecha_termino).toLocaleDateString('es-CL') : null
            });
        });

        const notasPorEmpresa = {};
        notasResult.rows.forEach(nota => {
            if (!notasPorEmpresa[nota.empresa_id]) {
                notasPorEmpresa[nota.empresa_id] = [];
            }
            notasPorEmpresa[nota.empresa_id].push({
                id: nota.id,
                fecha: nota.created_at ? new Date(nota.created_at).toLocaleString('es-CL') : '',
                texto: nota.texto,
                tipo: nota.tipo_mensaje || 'conversacion',
                autor: nota.usuario_nombre || 'Sistema',
                resuelto: nota.leido === true,
                prioridad: nota.prioridad || null,
                responsable: nota.responsable_nombre || null,
                fechaVencimiento: nota.fecha_vencimiento ? new Date(nota.fecha_vencimiento).toLocaleDateString('es-CL') : null,
                editado: !!nota.updated_at
            });
        });

        const planHistorialPorEmpresa = {};
        planHistorialResult.rows.forEach(h => {
            if (!planHistorialPorEmpresa[h.empresa_id]) {
                planHistorialPorEmpresa[h.empresa_id] = [];
            }
            planHistorialPorEmpresa[h.empresa_id].push({
                planAnterior: h.plan_anterior_nombre || '—',
                planNuevo: h.plan_nuevo_nombre || '—',
                autor: h.usuario_nombre || 'Sistema',
                motivo: h.motivo || '',
                fecha: h.created_at ? new Date(h.created_at).toLocaleString('es-CL') : ''
            });
        });

        const clients = clientesResult.rows.map((cliente) => {
            const clientObj = {
                id: cliente.id,
                razonSocial: cliente.razon_social,
                razon_social: cliente.razon_social,
                rut: decryptData(cliente.rut_encrypted),
                rut_encrypted: cliente.rut_encrypted,
                repRut: decryptData(cliente.rut_rep_encrypted),
                repNombre: cliente.nombre_rep,
                // Dónde VIVE el representante (no la casa matriz): lo pide el contrato.
                repDireccion: cliente.direccion_rep || '',
                repComuna: cliente.comuna_rep || '',
                giro: cliente.giro,
                regimen: cliente.regimen_tributario,
                telefono: cliente.telefono_corporativo,
                correo: cliente.email_corporativo,
                logo: cliente.logo_url,
                plan: cliente.plan_nombre || 'FREE',

                // ESTADO DE PAGO · calculado, no escrito a mano.
                //
                // Antes salía de `empresa.estado_pago`, un texto que venía de la
                // importación y que nadie actualizaba: el 04-08-2026 decía que 12
                // clientes no habían pagado mientras el ciclo de cobro mostraba a
                // los 93 al día. La ficha y la lista se contradecían, y cambiar la
                // ficha no movía la lista porque son fuentes distintas.
                //
                // Ahora hay una sola verdad —el ciclo de cobro— y este campo se
                // deduce de ella. Para cambiarlo se registra el pago del cobro, que
                // es lo que de verdad pasó.
                pagoServicio: estadoDePago(cliente),
                estadoFormulario: cliente.estado_f29 || 'PENDIENTE',

                impuestoPagar: parseFloat(cliente.impuesto_pagar) || 0,
                neto: parseFloat(cliente.impuesto_pagar) || 0,
                // Lo que paga mensual a la firma = lo que FACTURA el Cobro del
                // Mes (empresa.precio_mensual). Salía de honorario_neto, que la
                // planilla de agosto no movió: en 9 clientes el CRM y la factura
                // manual proponían el precio viejo (BZF CAMBIOS $60.000 con
                // $100.000 facturados). Y con `|| 0` un honorario vacío llegaba
                // como $0 en vez de «sin honorario → precio del plan». (07-10-2026)
                honorarioNeto: cliente.precio_mensual === null || cliente.precio_mensual === undefined
                    ? null : parseFloat(cliente.precio_mensual),
                bruto: parseFloat(cliente.monto_bruto) || 0,
                monto_bruto: parseFloat(cliente.monto_bruto) || 0,
                ventas: parseFloat(cliente.ventas_mensuales) || 0,
                compras: parseFloat(cliente.compras_mensuales) || 0,
                facturacionTotal: parseFloat(cliente.facturacion_total) || 0,
                // De qué mes es el estado del F29 ('YYYY-MM'). Ver src/lib/f29Periodo.js.
                f29Periodo: cliente.estado_f29_periodo
                    ? (() => { const d = new Date(cliente.estado_f29_periodo);
                               return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; })()
                    : null,
                // Crudo: null = sin dato (≠ $0). La ficha lo usa para el tramo.
                facturacion_total: cliente.facturacion_total === null || cliente.facturacion_total === undefined
                    ? null : parseFloat(cliente.facturacion_total),
                numeroFactura: cliente.nro_factura || '',
                nro_factura: cliente.nro_factura || '',
                impuestoUnico: parseFloat(cliente.impuesto_unico) || 0,

                montoRenta: parseFloat(cliente.monto_renta) || 0,
                contratoRenta: cliente.contrato_renta || false,
                formularioRenta: cliente.estado_formulario_renta || '',
                rentaMarzoNeto: parseFloat(cliente.renta_marzo_neto) || 0,
                rentaMarzoBruto: parseFloat(cliente.renta_marzo_bruto) || 0,

                dts: parseInt(cliente.dts_mensuales) || 0,
                dtAtrasados: parseInt(cliente.dts_mensuales) || 0,
                dtPendientesFirma: parseInt(cliente.pendientes_firma) || 0,

                // LAS CLAVES DEL SII YA NO VIAJAN EN LA LISTA (11-09-2026).
                //
                // Antes acá se descifraban y se mandaban al navegador. Como esto
                // es `getClientesCRM` —la lista completa—, CADA CARGA DEL CRM
                // enviaba las claves del SII de las 94 empresas que las tienen
                // cargadas, en texto plano, a cualquiera con sesión.
                //
                // Una clave del SII es el acceso a la cuenta tributaria del
                // cliente: es el dato más sensible que guarda el sistema. No
                // tiene por qué estar en una lista que se pide para mostrar
                // nombres y montos.
                //
                // Ahora se piden DE A UNA al abrir la ficha, por
                // `GET /clientes/crm/:id/credenciales`, y cada consulta queda en
                // la bitácora. `tieneClaves` permite que la pantalla muestre
                // «registrada» o «sin clave» sin recibir el valor.
                tieneClaveWeb: Boolean(cliente.web_password_encrypted),
                tieneClaveSII: Boolean(cliente.sii_password_encrypted),
                tieneClavePrevired: Boolean(cliente.previred_password_encrypted),

                score: parseInt(cliente.score) || 50,
                activo: cliente.activo !== false, // estado real del cliente (de baja = false)
                direccion: cliente.direccion || '',
                comuna: cliente.comuna || '',
                ciudad: cliente.ciudad || '',
                whatsapp: cliente.whatsapp || '',
                importante: cliente.nota_urgente || '',

                planId: cliente.plan_id || null,
                fechaCambioPlan: cliente.fecha_cambio_plan ? new Date(cliente.fecha_cambio_plan).toLocaleDateString('es-CL') : null,
                planHistorial: planHistorialPorEmpresa[cliente.id] || [],

                notas: notasPorEmpresa[cliente.id] || [],
                servicios: serviciosPorEmpresa[cliente.id] || [],

                // Varios representantes y varios planes. Los campos sueltos de
                // arriba (repNombre / plan) siguen existiendo y apuntan al
                // principal, para no romper las pantallas que ya los leen.
                representantes: repsPorEmpresa[cliente.id] || [],
                planes: planesPorEmpresa[cliente.id] || [],
                responsableId: cliente.responsable_id || null,
                responsableNombre: cliente.responsable_nombre || null,
                type: cliente.tipo_cliente || 'Empresa',
                esNuevo: cliente.es_nuevo === true, // onboarding (inicio de actividades / verificación)
                ultimaModificacion: cliente.updated_at ? new Date(cliente.updated_at).toLocaleString('es-CL') : null,

                // --- Ciclo de cobro mensual ---
                // facturadoMesPasado: hubo cobro del mes pasado y llegó a emitirse.
                // Misma definición que usa la regla de suspensión (ver facturaEmitida),
                // para que la ficha y la lista no puedan contradecirse.
                facturadoMesPasado: facturaEmitida(cliente.cobro_mes_pasado),
                // clienteNuevo: se dio de alta tan tarde que no pudo tener factura
                // el mes pasado. La lista lo usa para no pintarle en rojo un mes en
                // el que la empresa todavía no existía.
                clienteNuevo: esClienteNuevo(cliente),
                cobroMesPasado: cliente.cobro_mes_pasado || null,   // PENDIENTE_PAGO | PAGADA | PENDIENTE_RECIBO | ANULADA
                cobroActual: cliente.cobro_actual || null,          // POR_EMITIR | PENDIENTE_PAGO | ...
                montoEsperado: parseFloat(cliente.monto_esperado) || 0,
                vencimientoMesPasado: cliente.vencimiento_mes_pasado || null,
                // Moroso real: factura emitida, vencida y sin pagar
                cobroVencido: cliente.tiene_cobro_vencido === true,
                deudaVencida: parseFloat(cliente.deuda_vencida) || 0,
                mesesVencidos: parseInt(cliente.meses_vencidos) || 0,
                venceMasAntiguo: cliente.vence_mas_antiguo || null,
                deudaTotal: parseFloat(cliente.deuda_total) || 0,
                // Con IVA y descontando abonos: lo que de verdad hay que pedir.
                faltaVencida: Math.round(parseFloat(cliente.falta_vencida) || 0),
                faltaEnPlazo: Math.round(parseFloat(cliente.falta_en_plazo) || 0),
                proximoVencimiento: cliente.proximo_vencimiento || null,
                ultimoFolio: cliente.ultimo_folio || null,
                ultimaEmision: cliente.ultima_emision || null,
                facturasDelMes: cliente.facturas_del_mes ?? 0,
                pagadores: cliente.pagadores || null,
                contactosNombres: cliente.contactos_nombres || null,
                ultimoPagador: cliente.ultimo_pagador || null,
                // El precio que le tocaría por su tramo, y si calza con lo que
                // se le cobra. `null` en los dos cuando el plan no tiene tramos.
                precioSugerido: cliente.precio_sugerido !== null && cliente.precio_sugerido !== undefined
                    ? Number(cliente.precio_sugerido) : null,
                // Monto mensual: NETO negociado → precio del plan → 0.
                // Ojo: precio_mensual puede venir NULL (cliente que no está en la planilla);
                // en ese caso NO es gratis, se cae al precio de su plan.
                // Salvo que el plan no sea mensual (Oficina Virtual, $70.000 al
                // año): eso no es lo que paga cada mes, se muestra aparte.
                precioMensual: parseFloat(
                    cliente.precio_mensual ?? (sumaAlMes(cliente.plan_periodicidad) ? cliente.plan_precio_base : 0) ?? 0
                ) || 0,
                planPeriodicidad: cliente.plan_periodicidad || 'mensual',
                planPrecioBase: parseFloat(cliente.plan_precio_base) || 0,
            };

            if (esAdmin) {
                clientObj.usuarioCreador = cliente.usuario_creador || 'Sin asignar';
                clientObj.usuarioCreadorRol = cliente.usuario_creador_rol || null;
            }

            return clientObj;
        });

        const planes = planesResult.rows.map(p => ({
            id: p.id,
            nombre: p.nombre,
            precioBase: parseFloat(p.precio_base) || 0,
            periodicidad: p.periodicidad || 'mensual',
        }));

        const serviciosDisponibles = serviciosDisponiblesResult.rows.map(s => ({
            id: s.id,
            nombre: s.nombre,
            categoria: s.categoria,
            esCritico: s.es_critico === true
        }));

        const preciosPlanTramo = preciosResult.rows.map(r => ({
            plan: r.plan,
            tramoOrden: r.tramo_orden,
            tramoMin: parseFloat(r.tramo_min) || 0,
            tramoMax: r.tramo_max === null ? null : parseFloat(r.tramo_max),
            precioNeto: parseFloat(r.precio_neto) || 0,
            rrhhGratis: parseInt(r.rrhh_gratis) || 0,
        }));

        // EL CLIENTE VE SU FICHA, NO LA DE LA OFICINA (28-10-2026). Sus empresas
        // ya vienen recortadas por `audita`; acá se le quita lo interno: notas y
        // bitácora, la nota urgente, quién lo atiende, el score, el precio que
        // «debería» pagar, qué claves tiene cargadas, y el tarifario completo.
        if (esCliente) {
            return res.json({
                success: true,
                clients: clients.map(paraElCliente),
                planes: [], serviciosDisponibles: [], preciosPlanTramo: [],
                total: clients.length,
            });
        }

        return res.json({
            success: true,
            clients,
            planes,
            serviciosDisponibles,
            preciosPlanTramo,
            total: clients.length
        });
    } catch (error) {
        console.error('❌ Error CRM Controller:', error.message);
        return res.status(500).json({
            success: false,
            message: 'Error al sincronizar datos con el CRM.'
        });
    }
};

const validarCorreoFmt = (c) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(c).trim());

// Registro de auditoría de acciones sobre el cliente (best-effort).
// Si la tabla no existe (migración no aplicada), se ignora silenciosamente.
const registrarAuditoria = async (empresaId, user, accion, detalle) => {
    try {
        await pool.query(
            `INSERT INTO empresa_auditoria (empresa_id, usuario_id, usuario_nombre, accion, detalle)
             VALUES ($1, $2, $3, $4, $5)`,
            [empresaId, user?.usuarioId || null, user?.nombre || null, accion, detalle || null]
        );
    } catch (err) {
        if (err.code !== '42P01') console.warn('Auditoría no registrada:', err.message);
    }
};

export const updateClienteCRM = async (req, res) => {
    try {
        if (await cortaPorOrganizacion(req, res)) return;
        const { empresaId } = req.params;
        const b = req.body;
        const { rut, repRut, plan, direccion, comuna, ciudad, claveWeb, claveSII } = b;

        // `null` ES VACÍO · 30-09-2026
        // La ficha manda el cliente entero, y un campo sin dato viaja como null.
        // `String(null)` es 'null', no '': el RUT del representante se validaba
        // como el texto «null», fallaba, y la ficha no se podía guardar. Pasaba
        // con las 23 empresas sin representante (INTER PACKING, al querer
        // cargarle el correo) y la pantalla igual decía «Cliente actualizado».
        const vacio = (v) => v === undefined || v === null || String(v).trim() === '';

        // --- Validación server-side ---
        if (!vacio(rut) && !validarRutDV(rut)) {
            return res.status(400).json({ success: false, message: 'El RUT no es válido (dígito verificador).' });
        }
        if (!vacio(repRut) && !validarRutDV(repRut)) {
            return res.status(400).json({ success: false, message: 'El RUT del representante no es válido.' });
        }
        if (!vacio(b.correo) && !validarCorreoFmt(b.correo)) {
            return res.status(400).json({ success: false, message: 'El correo electrónico no es válido.' });
        }
        // La razón social es lo único que no se puede dejar en blanco: es el nombre
        // con el que el cliente aparece en toda la aplicación. Antes se intentaba
        // escribir nulo y reventaba la base con un error genérico.
        if (b.razonSocial !== undefined && vacio(b.razonSocial)) {
            return res.status(400).json({ success: false, message: 'La razón social no puede quedar vacía.' });
        }

        // Montos en formato chileno. Antes se sacaba todo menos dígitos y puntos
        // y se hacía parseFloat: «12.500.000» escrito en la ficha se guardaba
        // como 12,5. En Chile el punto separa miles y la coma es el decimal.
        const parseNum = (val) => {
            if (val === undefined || val === null || val === '') return null;
            if (typeof val === 'number') return Number.isFinite(val) ? val : null;
            let s = String(val).replace(/[^0-9.,-]+/g, '');
            if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');   // 1.234,5
            else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, ''); // 12.500.000
            const n = parseFloat(s);
            return Number.isFinite(n) ? n : null;
        };
        const txt = (v) => (v === undefined || v === null || String(v).trim() === '') ? null : String(v).trim();

        // Mapeo campo body → columna. Solo se actualizan las claves presentes en el body,
        // y '' se convierte en null (ahora SÍ se puede vaciar un campo).
        const textCols = {
            razonSocial: 'razon_social', repNombre: 'nombre_rep', giro: 'giro',
            regimen: 'regimen_tributario', telefono: 'telefono_corporativo', correo: 'email_corporativo',
            // `pagoServicio` YA NO se escribe: se calcula desde el ciclo de cobro
            // (ver estadoDePago). Dejarlo editable era lo que permitía que la ficha
            // dijera "NO PAGADO" mientras la lista mostraba al cliente al día.
            // Para cambiarlo se registra el pago del cobro: PUT /cobros/:id/estado.
            estadoFormulario: 'estado_f29', numeroFactura: 'nro_factura',
            formularioRenta: 'estado_formulario_renta', whatsapp: 'whatsapp', importante: 'nota_urgente',
            logo: 'logo_url'
        };
        const numCols = {
            score: 'score', bruto: 'monto_bruto', neto: 'impuesto_pagar', ventas: 'ventas_mensuales',
            compras: 'compras_mensuales', impuestoUnico: 'impuesto_unico', montoRenta: 'monto_renta',
            rentaMarzoNeto: 'renta_marzo_neto', rentaMarzoBruto: 'renta_marzo_bruto',
            // El honorario se guarda en las DOS columnas (ver más abajo).
            honorario: 'honorario_neto',
            // «Fact. Total» se podía editar en la ficha y no tenía columna: lo
            // escrito se perdía. Ojo: define el TRAMO de precio del plan.
            facturacionTotal: 'facturacion_total'
        };

        // ENTRADAS IMPOSIBLES · 30-09-2026
        //   · un texto que no es texto (un arreglo) se guardaba convertido en «array»;
        //   · uno más largo que su columna reventaba en Postgres con un 500;
        //   · un honorario o una facturación negativos se guardaban tal cual.
        const LARGO_MAX = { razon_social: 255, nombre_rep: 255, regimen_tributario: 100, telefono_corporativo: 50,
            email_corporativo: 255, estado_f29: 30, nro_factura: 50, estado_formulario_renta: 100, whatsapp: 50 };
        for (const [key, col] of Object.entries(textCols)) {
            const v = b[key];
            if (v === undefined || v === null) continue;
            if (typeof v === 'object') {
                return res.status(400).json({ success: false, message: `El campo ${key} tiene que ser texto.` });
            }
            if (LARGO_MAX[col] && String(v).trim().length > LARGO_MAX[col]) {
                return res.status(400).json({ success: false, message: `El campo ${key} admite hasta ${LARGO_MAX[col]} caracteres.` });
            }
        }
        for (const key of ['honorario', 'facturacionTotal', 'ventas', 'compras', 'bruto']) {
            const n = parseNum(b[key]);
            if (n !== null && n < 0) {
                return res.status(400).json({ success: false, message: `El campo ${key} no puede ser negativo.` });
            }
        }

        // El logo, igual que al crear (crearEmpresaCRM): solo una imagen embebida
        // de tamaño de logo. LogoUploader manda un PNG de 400 px (03-10-2026).
        if (typeof b.logo === 'string' && b.logo.trim()
            && (!/^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(b.logo.trim()) || b.logo.length > 700_000)) {
            return res.status(400).json({ success: false, message: 'El logo tiene que ser una imagen PNG, JPG, GIF o WEBP de menos de 500 KB.' });
        }

        const sets = [];
        const vals = [];
        let i = 1;
        for (const [key, col] of Object.entries(textCols)) {
            if (b[key] !== undefined) { sets.push(`${col} = $${i++}`); vals.push(txt(b[key])); }
        }
        // DOMICILIO DEL REPRESENTANTE · 04-12-2026. La ficha solo tenía la dirección
        // de la empresa, y el contrato de oficina virtual pide la del representante.
        const domRep = leerDomicilioRep(b);
        if (domRep.error) return res.status(400).json({ success: false, message: domRep.error });
        if (domRep.direccion !== undefined || domRep.comuna !== undefined) {
            if (!(await tieneDomicilioRep())) {
                return res.status(409).json({ success: false, message: 'El domicilio del representante todavía no se puede guardar: falta actualizar la base de datos.' });
            }
            if (domRep.direccion !== undefined) { sets.push(`direccion_rep = $${i++}`); vals.push(domRep.direccion); }
            if (domRep.comuna !== undefined) { sets.push(`comuna_rep = $${i++}`); vals.push(domRep.comuna); }
        }
        // F29 CON PERÍODO (30-09-2026): al cambiar el estado se guarda de qué mes
        // es. Por omisión el ANTERIOR al actual, que es el que se declara ahora;
        // si la pantalla manda `f29Periodo` ('YYYY-MM'), manda ese.
        //
        // Sin período explícito, el mes solo se mueve si el estado CAMBIA: la
        // ficha mandaba el cliente entero y guardar un correo re-sellaba el
        // período de un estado que nadie tocó. En un UPDATE, `estado_f29` a la
        // derecha es el valor ANTERIOR de la fila.
        if (b.estadoFormulario !== undefined) {
            const per = /^\d{4}-\d{2}$/.test(String(b.f29Periodo || '')) ? `${b.f29Periodo}-01` : null;
            const porDefecto = `(date_trunc('month', (now() AT TIME ZONE 'America/Santiago')) - INTERVAL '1 month')::date`;
            sets.push(`estado_f29_periodo = CASE
                WHEN $${i}::date IS NOT NULL THEN $${i}::date
                WHEN estado_f29 IS NOT DISTINCT FROM $${i + 1}::text THEN COALESCE(estado_f29_periodo, ${porDefecto})
                ELSE ${porDefecto} END`);
            vals.push(per, txt(b.estadoFormulario));
            i += 2;
        }
        for (const [key, col] of Object.entries(numCols)) {
            if (b[key] !== undefined) { sets.push(`${col} = $${i++}`); vals.push(parseNum(b[key])); }
        }
        // UNA SOLA VERDAD PARA EL HONORARIO · 07-10-2026
        // Editar «Neto mensual (honorario)» en la ficha escribía solo
        // honorario_neto, y el Cobro del Mes factura precio_mensual: se cambiaba
        // el honorario, la ficha lo mostraba y se seguía facturando el de antes.
        // Así se separaron 9 clientes. Ahora se escriben las dos (como al crear
        // el cliente y al aplicar el plan desde el Cobro del Mes). Vacío = sin
        // honorario propio: se cobra el precio del plan.
        let precioAntes = null;
        if (b.honorario !== undefined) {
            sets.push(`precio_mensual = $${i++}`); vals.push(parseNum(b.honorario));
            const { rows: [antes] } = await pool.query(
                `SELECT COALESCE(e.precio_mensual, p.precio_base, 0) AS precio
                   FROM empresa e LEFT JOIN plan p ON p.id = e.plan_id WHERE e.id = $1`, [empresaId]);
            precioAntes = antes ? Number(antes.precio) : null;
        }
        // RUT propio: nunca se vacía (es el identificador). Si viene, se re-encripta + rehashea.
        if (!vacio(rut)) {
            const clean = cleanRut(rut);
            sets.push(`rut_encrypted = $${i++}`); vals.push(encrypt(clean));
            sets.push(`rut_hash = $${i++}`); vals.push(generateHash(clean));
        }
        // RUT representante: se puede vaciar
        if (repRut !== undefined) {
            if (vacio(repRut)) {
                sets.push(`rut_rep_encrypted = $${i++}`); vals.push(null);
                sets.push(`rut_rep_hash = $${i++}`); vals.push(null);
            } else {
                const cleanR = cleanRut(repRut);
                sets.push(`rut_rep_encrypted = $${i++}`); vals.push(encrypt(cleanR));
                sets.push(`rut_rep_hash = $${i++}`); vals.push(generateHash(cleanR));
            }
        }
        // QUIÉN RESPONDE POR ESTE CLIENTE.
        //
        // Se podía elegir AL CREAR la empresa y después no había forma de
        // cambiarlo: `updateClienteCRM` no tocaba la columna. Resultado medido
        // el 10-09-2026: 101 de 103 empresas activas sin responsable, porque
        // las que ya existían no tenían por dónde asignarse.
        //
        // Acepta null para dejarlo sin asignar —a veces hay que quitar a alguien
        // que se fue— y comprueba que el usuario sea de la misma organización:
        // sin eso se podría poner de responsable a alguien de otro despacho
        // mandando su id a mano.
        if (b.responsableId !== undefined) {
            const rid = txt(b.responsableId);
            if (rid) {
                const { rows } = await pool.query(
                    `SELECT 1 FROM usuario
                      WHERE id = $1 AND activo
                        AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
                    [rid, req.user?.organizacionId || null]);
                if (!rows.length) {
                    return res.status(400).json({
                        success: false,
                        message: 'Ese responsable no existe o no es de tu organización.',
                    });
                }
            }
            sets.push(`responsable_id = $${i++}`); vals.push(rid);
        }
        if (b.contratoRenta !== undefined) {
            sets.push(`contrato_renta = $${i++}`); vals.push(b.contratoRenta === 'SÍ' || b.contratoRenta === true);
        }
        // Estado del servicio: Activo / De baja (lo controla el usuario desde la ficha)
        if (b.activo !== undefined) {
            sets.push(`activo = $${i++}`); vals.push(b.activo === true || b.activo === 'activo' || b.activo === 'Activo');
        }
        let planNuevoId = null;
        if (plan) {
            // Acotado a la organización de quien pide. Los nombres de plan se
            // repiten entre dueños —FREE, GO, EXECUTIVE— así que sin este filtro
            // (y sin ORDER BY) esto tomaba una fila cualquiera con ese nombre:
            // podía ser el plan de otro tenant, y su precio_base es el que el
            // cobro mensual factura después como propio.
            const planResult = await pool.query(
                `SELECT id FROM plan
                  WHERE nombre = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid
                  LIMIT 1`,
                [plan, req.user?.organizacionId || null]);
            // Un plan que no existe se IGNORABA y la respuesta decía «Datos
            // actualizados»: la ficha mostraba el plan nuevo y la base seguía
            // con el viejo. Ahora se dice. (02-10-2026)
            if (!planResult.rows[0]?.id) {
                return res.status(400).json({ success: false, message: `El plan «${plan}» no existe en tu catálogo.` });
            }
            sets.push(`plan_id = $${i++}`); vals.push(planResult.rows[0].id);
            planNuevoId = planResult.rows[0].id;
        }

        // DAR DE BAJA / REACTIVAR QUEDA REGISTRADO · 30-09-2026
        // COMERCIALIZADORA ROVIRA apareció «de baja» con agosto y septiembre
        // facturados, y no había forma de saber quién ni cuándo la dio de baja:
        // este cambio no dejaba rastro. Se lee el estado anterior para anotar
        // solo si de verdad cambió.
        let activoAntes = null;
        if (b.activo !== undefined) {
            const { rows: [prev] } = await pool.query('SELECT activo, razon_social FROM empresa WHERE id = $1', [empresaId]);
            activoAntes = prev ? { activo: prev.activo !== false, razonSocial: prev.razon_social } : null;
        }

        // NADA QUE GUARDAR · 02-10-2026
        // Un pedido sin ningún campo reconocido no tocaba la empresa, pero igual
        // dejaba en la auditoría «Datos del cliente actualizados» y respondía
        // «actualizados correctamente». La auditoría tiene que decir lo que pasó.
        const tocaDireccion = direccion !== undefined || comuna !== undefined || ciudad !== undefined;
        const tocaClaves = claveWeb !== undefined || claveSII !== undefined;
        if (sets.length === 0 && !tocaDireccion && !tocaClaves) {
            return res.status(400).json({ success: false, message: 'No había ningún dato para cambiar.' });
        }

        // TODO O NADA · 30-09-2026
        // Eran tres UPDATE sueltos: si fallaba la dirección o las claves, la
        // empresa ya había quedado cambiada y la pantalla recibía un 500. Ahora
        // van en una transacción.
        const tx = await pool.connect();
        try {
            await tx.query('BEGIN');

            if (sets.length > 0) {
                vals.push(empresaId);
                const result = await tx.query(
                    `UPDATE empresa SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${i} RETURNING id`,
                    vals
                );
                if (result.rows.length === 0) {
                    await tx.query('ROLLBACK');
                    return res.status(404).json({ success: false, message: 'Empresa no encontrada.' });
                }
            }

            // PLANES CONTRATADOS · 28-10-2026. La ficha manda el cliente
            // entero en cada guardado, así que cada paso actúa solo si el dato
            // CAMBIÓ: guardar un correo no puede tocar los planes.
            //   · plan nuevo        → cambia el plan contratado principal;
            //   · honorario nuevo   → es el precio del plan principal (menos lo
            //                          que sumen otros planes mensuales);
            //   · dar de baja       → se cierran TODOS sus planes;
            //   · reactivar         → vuelve con el plan de su ficha.
            if (planNuevoId) await cambiarPlanPrincipal(tx, { empresaId, planId: planNuevoId });
            const honorarioNuevo = b.honorario !== undefined ? parseNum(b.honorario) : undefined;
            const honorarioCambio = honorarioNuevo !== undefined && precioAntes !== null
                && (honorarioNuevo === null || Math.round(honorarioNuevo) !== Math.round(precioAntes));
            if (honorarioCambio) {
                await tx.query(
                    `UPDATE empresa_plan ep
                        SET precio_pactado = CASE WHEN $2::numeric IS NULL THEN NULL
                                 ELSE GREATEST(0, $2::numeric - COALESCE((
                                     SELECT SUM(COALESCE(o.precio_pactado, op.precio_base, 0))
                                       FROM empresa_plan o JOIN plan op ON op.id = o.plan_id
                                      WHERE o.empresa_id = ep.empresa_id AND o.id <> ep.id AND o.fecha_termino IS NULL
                                        AND COALESCE(to_jsonb(op)->>'periodicidad', 'mensual') = 'mensual'), 0)) END,
                            updated_at = NOW()
                      WHERE ep.empresa_id = $1 AND ep.principal AND ep.fecha_termino IS NULL`,
                    [empresaId, honorarioNuevo]);
            }
            const activoAhora = b.activo === undefined ? null : (b.activo === true || b.activo === 'activo' || b.activo === 'Activo');
            if (activoAhora === false && activoAntes?.activo === true) await cerrarPlanesDeEmpresa(tx, empresaId);
            if (activoAhora === true && activoAntes?.activo === false) await reabrirPlanPrincipal(tx, empresaId);
            if (planNuevoId || honorarioCambio || activoAhora === true) await sincronizarFicha(tx, empresaId);

            // El cobro del mes AÚN NO EMITIDO sigue al honorario nuevo, igual
            // que al cambiar de plan: solo si su monto venía del precio anterior
            // (un monto editado a mano en el Cobro del Mes se respeta). Desde el
            // 28-10-2026, solo el del plan PRINCIPAL o uno sin plan: el
            // honorario no es el precio de su oficina virtual.
            if (precioAntes !== null) {
                await tx.query(
                    `UPDATE cobro_mensual cm
                        SET monto_esperado = CASE WHEN ep.id IS NOT NULL THEN COALESCE(ep.precio_pactado, p.precio_base, 0)
                                             ELSE COALESCE(e.precio_mensual, p.precio_base, 0) END, updated_at = NOW()
                       FROM empresa e
                       LEFT JOIN empresa_plan ep ON ep.empresa_id = e.id AND ep.principal AND ep.fecha_termino IS NULL
                       LEFT JOIN plan p ON p.id = COALESCE(ep.plan_id, e.plan_id)
                      WHERE e.id = cm.empresa_id AND cm.empresa_id = $1 AND cm.estado = 'POR_EMITIR'
                        AND cm.monto_esperado = $2 AND (cm.empresa_plan_id IS NULL OR cm.empresa_plan_id = ep.id)
                        AND cm.periodo = date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)::date`,
                    [empresaId, precioAntes]);
            }

            // Dirección (casa matriz).
            // 98 de las 110 empresas activas NO tenían casa matriz (medido el
            // 30-09-2026): el UPDATE no encontraba fila y lo escrito se perdía
            // sin aviso. Si no existe, se crea. Las tres columnas son NOT NULL:
            // vacío se guarda como en el alta ('Sin dirección' / 'Sin especificar'),
            // porque escribir null reventaba la base.
            if (direccion !== undefined || comuna !== undefined || ciudad !== undefined) {
                const dir = (v, porDefecto) => (vacio(v) ? porDefecto : String(v).trim());
                const campos = { direccion: [direccion, 'Sin dirección'], comuna: [comuna, 'Sin especificar'], ciudad: [ciudad, 'Sin especificar'] };
                const dsets = [];
                const dvals = [];
                let j = 1;
                for (const [col, [v, porDefecto]] of Object.entries(campos)) {
                    if (v !== undefined) { dsets.push(`${col} = $${j++}`); dvals.push(dir(v, porDefecto)); }
                }
                dvals.push(empresaId);
                const upd = await tx.query(
                    `UPDATE sucursal SET ${dsets.join(', ')}, updated_at = NOW() WHERE empresa_id = $${j} AND es_casa_matriz = TRUE`,
                    dvals
                );
                if (upd.rowCount === 0) {
                    await tx.query(
                        `INSERT INTO sucursal (empresa_id, direccion, comuna, ciudad, es_casa_matriz)
                         VALUES ($1, $2, $3, $4, TRUE)`,
                        [empresaId, dir(direccion, 'Sin dirección'), dir(comuna, 'Sin especificar'), dir(ciudad, 'Sin especificar')]
                    );
                }
            }

            // Claves del SII. 12 empresas activas no tenían fila en
            // `empresa_credenciales` y la clave cargada desde la ficha se perdía.
            // Vacío = '' (NOT NULL, misma convención que el alta).
            if (claveWeb !== undefined || claveSII !== undefined) {
                const cifrar = (v) => (vacio(v) ? '' : encrypt(String(v).trim()));
                const web = claveWeb !== undefined ? cifrar(claveWeb) : null;
                const sii = claveSII !== undefined ? cifrar(claveSII) : null;
                await tx.query(
                    `INSERT INTO empresa_credenciales
                        (empresa_id, sii_rut_encrypted, sii_email_encrypted, sii_password_encrypted, web_password_encrypted)
                     SELECT e.id, COALESCE(e.rut_encrypted, ''), '', COALESCE($2, ''), COALESCE($3, '')
                       FROM empresa e WHERE e.id = $1
                     ON CONFLICT (empresa_id) DO UPDATE SET
                        sii_password_encrypted = COALESCE($2, empresa_credenciales.sii_password_encrypted),
                        web_password_encrypted = COALESCE($3, empresa_credenciales.web_password_encrypted),
                        updated_at = NOW()`,
                    [empresaId, sii, web]
                );
            }

            await tx.query('COMMIT');
        } catch (err) {
            await tx.query('ROLLBACK').catch(() => {});
            throw err;
        } finally {
            tx.release();
        }

        if (activoAntes) {
            const activoAhora = b.activo === true || b.activo === 'activo' || b.activo === 'Activo';
            if (activoAhora !== activoAntes.activo) {
                await registrar(req, {
                    modulo: 'clientes', accion: activoAhora ? 'reactivar_cliente' : 'dar_de_baja_cliente',
                    entidad: 'empresa', entidadId: empresaId,
                    descripcion: `${activoAntes.razonSocial}: ${activoAhora ? 'reactivado (vuelve a Activos)' : 'dado de baja'}`,
                    detalle: { antes: activoAntes.activo, ahora: activoAhora },
                }).catch(() => {});
            }
        }

        // Si se cambió el F29 a mano, la declaración de ese mes en el módulo IVA
        // lo sigue (con el cambio en su historial). Sin declaración, no hace nada.
        if (b.estadoFormulario !== undefined) {
            const per = /^\d{4}-\d{2}$/.test(String(b.f29Periodo || '')) ? b.f29Periodo : periodoQueToca();
            await seguirCambioDelCrm(req, empresaId, per, b.estadoFormulario);
        }

        // Auditoría: registra la edición en tabla dedicada (best-effort, no rompe si falta)
        await registrarAuditoria(empresaId, req.user, 'editar', 'Datos del cliente actualizados');

        // Devuelve la última modificación para mostrarla en la ficha
        let updatedAt = null;
        try {
            const u = await pool.query('SELECT updated_at FROM empresa WHERE id = $1', [empresaId]);
            updatedAt = u.rows[0]?.updated_at || null;
        } catch { /* opcional */ }

        return res.json({ success: true, message: 'Datos de empresa actualizados correctamente.', updatedAt });
    } catch (error) {
        // Cambiar el RUT por uno que ya tiene otra empresa de la organización
        // choca con el índice único: es un dato repetido, no una falla del
        // servidor, y la persona tiene que saber cuál es.
        if (error.code === '23505') {
            return res.status(409).json({ success: false, code: 'DUPLICADO', message: 'Ya existe otro cliente con ese RUT en tu organización.' });
        }
        console.error('❌ Error updating cliente:', error.message);
        return res.status(500).json({
            success: false,
            message: 'Error al actualizar los datos en la base de datos.'
        });
    }
};

// 'llamada' (19-10-2026): las que se registran desde Interacciones.
const TIPOS_BITACORA = ['conversacion', 'ticket', 'llamada', 'cambio_plan', 'servicio', 'sistema'];
// Las que escribe el SISTEMA, no una persona: el cambio de plan deja aquí el
// rastro de quién lo cambió, de qué a qué y con qué monto quedó el cobro. Se
// podían editar y borrar como cualquier nota, y con eso desaparecía el único
// registro visible del cambio. Tampoco se pueden crear a mano: una nota
// «cambio_plan» escrita por alguien pasaría por rastro del sistema.
const TIPOS_AUTOMATICOS = ['cambio_plan', 'sistema'];
const MAX_NOTA = 10000;
// Una fecha de vencimiento que no es fecha llegaba hasta Postgres y la nota
// entera fallaba con un 500. Vacío = sin fecha.
const vencimientoInvalido = (v) => v !== undefined && v !== null && v !== '' && !esFechaValida(String(v).slice(0, 10));

const PRIORIDADES = ['Alta', 'Media', 'Baja'];

// Aislamiento multi-tenant de la bitácora: la empresa / nota debe pertenecer
// a la organización del usuario. Si no, se responde 404 (no se delata su existencia).
// La nota no dice de quién es: se sube hasta su empresa y se pasa por el mismo
// portero que el resto (organización + empresas asignadas). Devuelve la nota
// (con su tipo) o null.
const notaPermitida = async (req, notaId) => {
    const { rows } = await pool.query(
        `SELECT id, empresa_id, tipo_mensaje FROM bitacora_gestion WHERE id = $1`, [notaId]);
    const nota = rows[0];
    if (!nota || !await empresaPermitida(req, nota.empresa_id)) return null;
    return nota;
};

const mapNota = (nota) => ({
    id: nota.id,
    empresaId: nota.empresa_id,
    texto: nota.texto,
    tipo: nota.tipo_mensaje || 'conversacion',
    autor: nota.usuario_nombre || 'Sistema',
    resuelto: nota.leido === true,
    prioridad: nota.prioridad || null,
    responsable: nota.responsable_nombre || null,
    fechaVencimiento: nota.fecha_vencimiento ? new Date(nota.fecha_vencimiento).toLocaleDateString('es-CL') : null,
    editado: !!nota.updated_at,
    fecha: nota.created_at ? new Date(nota.created_at).toLocaleString('es-CL') : ''
});

export const addNotaCRM = async (req, res) => {
    try {
        if (await cortaPorOrganizacion(req, res)) return;
        const { empresaId } = req.params;
        const { texto, tipo, prioridad, responsable, fechaVencimiento } = req.body;
        if (typeof texto !== 'string' || !texto.trim()) return res.status(400).json({ success: false, message: 'La nota no puede estar vacía.' });
        if (texto.trim().length > MAX_NOTA) return res.status(400).json({ success: false, message: 'La nota es demasiado larga (máximo 10.000 caracteres).' });
        if (vencimientoInvalido(fechaVencimiento)) return res.status(400).json({ success: false, message: 'La fecha de vencimiento no es válida.' });

        const tipoMensaje = TIPOS_BITACORA.includes(tipo) && !TIPOS_AUTOMATICOS.includes(tipo) ? tipo : 'conversacion';
        const esTicket = tipoMensaje === 'ticket';
        const prio = esTicket && PRIORIDADES.includes(prioridad) ? prioridad : null;
        const resp = esTicket && typeof responsable === 'string' && responsable.trim() ? responsable.trim().slice(0, 150) : null;
        const venc = esTicket && fechaVencimiento ? fechaVencimiento : null;

        let result;
        try {
            result = await pool.query(
                `INSERT INTO bitacora_gestion
                    (empresa_id, usuario_id, texto, tipo_mensaje, usuario_nombre, leido, prioridad, responsable_nombre, fecha_vencimiento)
                 VALUES ($1, $2, $3, $4, $5, FALSE, $6, $7, $8)
                 RETURNING id, empresa_id, texto, tipo_mensaje, usuario_nombre, leido, prioridad, responsable_nombre, fecha_vencimiento, updated_at, created_at`,
                [empresaId, req.user?.usuarioId || null, texto.trim(), tipoMensaje, req.user?.nombre || null, prio, resp, venc]
            );
        } catch (err) {
            if (err.code !== '42703') throw err; // columnas de ticket no migradas → insert base
            result = await pool.query(
                `INSERT INTO bitacora_gestion (empresa_id, usuario_id, texto, tipo_mensaje, usuario_nombre, leido)
                 VALUES ($1, $2, $3, $4, $5, FALSE)
                 RETURNING id, empresa_id, texto, tipo_mensaje, usuario_nombre, leido, created_at`,
                [empresaId, req.user?.usuarioId || null, texto.trim(), tipoMensaje, req.user?.nombre || null]
            );
        }
        return res.json({ success: true, nota: mapNota(result.rows[0]) });
    } catch (error) {
        console.error('❌ Error guardando nota CRM:', error.message);
        return res.status(500).json({
            success: false,
            message: 'No se pudo guardar la gestión en la bitácora.'
        });
    }
};

// Edita el texto y, si vienen, los metadatos de ticket de una nota de la bitácora.
// Solo actualiza los campos presentes en el body (no borra prioridad/responsable/vencimiento al editar texto).
export const editarNotaCRM = async (req, res) => {
    try {
        const { notaId } = req.params;
        const { texto, prioridad, responsable, fechaVencimiento } = req.body;
        if (typeof texto !== 'string' || !texto.trim()) return res.status(400).json({ success: false, message: 'La nota no puede estar vacía.' });
        if (texto.trim().length > MAX_NOTA) return res.status(400).json({ success: false, message: 'La nota es demasiado larga (máximo 10.000 caracteres).' });
        if (vencimientoInvalido(fechaVencimiento)) return res.status(400).json({ success: false, message: 'La fecha de vencimiento no es válida.' });
        const nota = await notaPermitida(req, notaId);
        if (!nota) return res.status(404).json({ success: false, message: 'Nota no encontrada.' });
        if (TIPOS_AUTOMATICOS.includes(nota.tipo_mensaje)) {
            return res.status(409).json({ success: false, message: 'Es un registro automático del sistema y no se puede editar.' });
        }

        const sets = ['texto = $1'];
        const vals = [texto.trim()];
        let i = 2;
        if (prioridad !== undefined) { sets.push(`prioridad = $${i++}`); vals.push(PRIORIDADES.includes(prioridad) ? prioridad : null); }
        if (responsable !== undefined) { sets.push(`responsable_nombre = $${i++}`); vals.push(typeof responsable === 'string' ? (responsable.trim().slice(0, 150) || null) : null); }
        if (fechaVencimiento !== undefined) { sets.push(`fecha_vencimiento = $${i++}`); vals.push(fechaVencimiento || null); }

        const returning = `RETURNING id, empresa_id, texto, tipo_mensaje, usuario_nombre, leido, prioridad, responsable_nombre, fecha_vencimiento, updated_at, created_at`;
        vals.push(notaId);

        let result;
        try {
            result = await pool.query(
                `UPDATE bitacora_gestion SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${i} ${returning}`,
                vals
            );
        } catch (err) {
            if (err.code !== '42703') throw err; // columnas de ticket no migradas → solo texto
            result = await pool.query(
                `UPDATE bitacora_gestion SET texto = $1 WHERE id = $2
                 RETURNING id, empresa_id, texto, tipo_mensaje, usuario_nombre, leido, created_at`,
                [texto.trim(), notaId]
            );
        }
        if (result.rows.length === 0) return res.status(404).json({ success: false, message: 'Nota no encontrada.' });
        return res.json({ success: true, nota: mapNota(result.rows[0]) });
    } catch (error) {
        console.error('❌ Error editando nota CRM:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo editar la nota.' });
    }
};

// Elimina una nota de la bitácora
export const eliminarNotaCRM = async (req, res) => {
    try {
        const { notaId } = req.params;
        const nota = await notaPermitida(req, notaId);
        if (!nota) return res.status(404).json({ success: false, message: 'Nota no encontrada.' });
        if (TIPOS_AUTOMATICOS.includes(nota.tipo_mensaje)) {
            return res.status(409).json({ success: false, message: 'Es un registro automático del sistema y no se puede eliminar.' });
        }
        const result = await pool.query(`DELETE FROM bitacora_gestion WHERE id = $1 RETURNING id`, [notaId]);
        if (result.rows.length === 0) return res.status(404).json({ success: false, message: 'Nota no encontrada.' });
        return res.json({ success: true });
    } catch (error) {
        console.error('❌ Error eliminando nota CRM:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo eliminar la nota.' });
    }
};

// Marca un ticket de la bitácora como resuelto / reabierto (columna leido)
export const toggleTicketCRM = async (req, res) => {
    try {
        const { notaId } = req.params;
        const { resuelto } = req.body;
        if (!await notaPermitida(req, notaId)) {
            return res.status(404).json({ success: false, message: 'Ticket no encontrado.' });
        }
        const result = await pool.query(
            `UPDATE bitacora_gestion SET leido = $1 WHERE id = $2 RETURNING id`,
            [resuelto === true, notaId]
        );
        if (result.rows.length === 0) return res.status(404).json({ success: false, message: 'Ticket no encontrado.' });
        return res.json({ success: true });
    } catch (error) {
        console.error('❌ Error actualizando ticket CRM:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo actualizar el ticket.' });
    }
};

// =========================================================
// ADMINISTRACIÓN DE PLANES (cambio + historial + fecha)
// =========================================================
export const cambiarPlanCRM = async (req, res) => {
    const client = await pool.connect();
    try {
        if (await cortaPorOrganizacion(req, res)) return;
        const { empresaId } = req.params;
        const { planId, motivo } = req.body;
        if (!planId) return res.status(400).json({ success: false, message: 'Debe indicar el nuevo plan.' });
        // Un id que no es UUID reventaba en Postgres (500): es un plan que no existe.
        if (!ES_UUID.test(String(planId))) return res.status(404).json({ success: false, message: 'Plan no encontrado.' });

        await client.query('BEGIN');

        // Estado actual de la empresa (plan anterior)
        const empResult = await client.query(
            `SELECT e.plan_id, p.nombre AS plan_nombre
             FROM empresa e LEFT JOIN plan p ON e.plan_id = p.id
             WHERE e.id = $1`,
            [empresaId]
        );
        if (empResult.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ success: false, message: 'Empresa no encontrada.' });
        }
        const planAnteriorId = empResult.rows[0].plan_id;
        const planAnteriorNombre = empResult.rows[0].plan_nombre;

        // Plan nuevo. Acotado a la organización de quien pide, igual que en el
        // catálogo (ver catalogo.controllers.js): los planes son de cada dueño.
        // Sin este filtro se podía asignar el plan de OTRA organización, y desde
        // que el cambio de plan recalcula el cobro eso ya no era solo un nombre
        // ajeno en la ficha: era el PRECIO de otro tenant entrando a la factura.
        const nuevoPlanResult = await client.query(
            `SELECT id, nombre FROM plan
              WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
            [planId, req.user?.organizacionId || null]);
        if (nuevoPlanResult.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ success: false, message: 'El plan indicado no existe.' });
        }
        const planNuevoNombre = nuevoPlanResult.rows[0].nombre;

        if (planAnteriorId === planId) {
            await client.query('ROLLBACK');
            return res.status(400).json({ success: false, message: 'El cliente ya tiene ese plan.' });
        }

        // Aplica el cambio y registra la fecha
        await client.query(
            `UPDATE empresa SET plan_id = $1, fecha_cambio_plan = NOW(), updated_at = NOW() WHERE id = $2`,
            [planId, empresaId]
        );
        // El plan contratado principal también cambia (28-10-2026): de ahí sale
        // el cobro del mes. Antes este botón solo tocaba empresa.plan_id y la
        // tabla de planes quedaba diciendo otro plan (6 clientes así al 28-10).
        const principalId = await cambiarPlanPrincipal(client, { empresaId, planId });

        // EL COBRO DEL MES TAMBIÉN TIENE QUE MOVERSE.
        //
        // El cobro de este mes se creó con el precio del plan ANTERIOR y nadie lo
        // volvía a mirar: `generarCobros` inserta con ON CONFLICT DO NOTHING, así
        // que cambiar el plan no cambiaba un peso de lo que se iba a facturar.
        // Es lo que reportó Matías el 07-09-2026: le puso plan GO a METALURGICA
        // CASTINOX y el cobro de septiembre siguió en $0.
        //
        // Se toca solo el cobro AÚN NO EMITIDO del mes en curso —una factura ya
        // emitida es un documento real, no se reescribe— y solo si su monto venía
        // del plan (estaba en 0, o valía justo el precio del plan viejo). Un monto
        // editado a mano se respeta: ahí alguien decidió otra cosa a propósito.
        // Desde el 28-10-2026 se mueve el cobro DEL PLAN PRINCIPAL (o uno sin
        // plan, anterior a la regla), con el precio de ese plan contratado: la
        // oficina virtual de un cliente con GO no se toca al cambiarle el GO.
        const recalculo = await client.query(
            `UPDATE cobro_mensual cm
                SET monto_esperado = COALESCE(ep.precio_pactado, pn.precio_base, 0),
                    empresa_plan_id = COALESCE(cm.empresa_plan_id, ep.id),
                    updated_at = NOW()
               FROM empresa_plan ep
                    LEFT JOIN plan pn ON pn.id = $2
                    LEFT JOIN plan pa ON pa.id = $3
              WHERE ep.id = $4
                AND cm.empresa_id = $1
                AND (cm.empresa_plan_id = ep.id OR cm.empresa_plan_id IS NULL)
                AND cm.periodo = date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)::date
                AND cm.estado = 'POR_EMITIR'
                AND (cm.monto_esperado = 0 OR cm.monto_esperado = pa.precio_base)
              RETURNING cm.monto_esperado`,
            [empresaId, planId, planAnteriorId, principalId]
        );
        await sincronizarFicha(client, empresaId);
        const montoNuevo = recalculo.rows[0]?.monto_esperado ?? null;

        // Registra en el historial
        await client.query(
            `INSERT INTO empresa_plan_historial
                (empresa_id, plan_anterior_id, plan_nuevo_id, plan_anterior_nombre, plan_nuevo_nombre, usuario_id, usuario_nombre, motivo)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [empresaId, planAnteriorId, planId, planAnteriorNombre, planNuevoNombre,
             req.user?.usuarioId || null, req.user?.nombre || null, motivo?.trim() || null]
        );

        // Deja rastro también en la bitácora del cliente
        await client.query(
            `INSERT INTO bitacora_gestion (empresa_id, usuario_id, texto, tipo_mensaje, usuario_nombre, leido)
             VALUES ($1, $2, $3, 'cambio_plan', $4, TRUE)`,
            [empresaId, req.user?.usuarioId || null,
             `Cambio de plan: ${planAnteriorNombre || '—'} → ${planNuevoNombre}${motivo?.trim() ? ` (${motivo.trim()})` : ''}` +
             (montoNuevo !== null
                ? ` · el cobro de este mes queda en $${Math.round(Number(montoNuevo)).toLocaleString('es-CL')}`
                : ''),
             req.user?.nombre || null]
        );

        await client.query('COMMIT');
        return res.json({
            success: true,
            message: 'Plan actualizado correctamente.',
            plan: planNuevoNombre,
            planId
        });
    } catch (error) {
        await client.query('ROLLBACK');
        console.error('❌ Error cambiando plan CRM:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo cambiar el plan.' });
    } finally {
        client.release();
    }
};

// =========================================================
// ¿ESTE RUT YA ES REPRESENTANTE DE OTRA EMPRESA?
// ---------------------------------------------------------
// Cada empresa guarda su representante por separado: la misma persona en dos
// empresas son dos fichas independientes, y nada avisa que son la misma. Si
// cambia de teléfono hay que editar las dos.
//
// Peor todavía, así se colaron dos RUT con nombres cruzados —el mismo RUT
// escrito para dos personas distintas—. Y con el RUT equivocado el robot del
// SII entra mal, que es un problema silencioso: no falla, entra a la cuenta
// que no era.
//
// Esto no impide nada: AVISA al cargar el RUT, que es el momento en que la
// persona puede mirar y decidir. Bloquearlo sería un error, porque un
// representante en varias empresas es perfectamente normal.
//
// Se compara por `rut_hash` y no descifrando: el hash existe justo para poder
// buscar sin exponer el dato.
export const representanteExistente = async (req, res) => {
    try {
        const rut = String(req.query.rut || '').trim();
        if (!rut) return res.json({ success: true, empresas: [] });

        const limpio = cleanRut(rut);
        if (!limpio) return res.json({ success: true, empresas: [] });

        const { rows } = await pool.query(
            `SELECT DISTINCT e.id, e.razon_social, r.nombre AS nombre_representante
               FROM empresa_representante r
               JOIN empresa e ON e.id = r.empresa_id
              WHERE r.rut_hash = $1
                AND e.organizacion_id IS NOT DISTINCT FROM $2::uuid
                AND ($3::uuid IS NULL OR e.id <> $3::uuid)
              ORDER BY e.razon_social`,
            [generateHash(limpio), req.user?.organizacionId || null, req.query.excluirEmpresaId || null]);

        // Los nombres distintos para el mismo RUT son la señal de que algo se
        // cargó mal; se devuelven para poder decirlo en pantalla.
        const nombres = [...new Set(rows.map(r => (r.nombre_representante || '').trim()).filter(Boolean))];

        return res.json({
            success: true,
            empresas: rows.map(r => ({ id: r.id, razonSocial: r.razon_social })),
            nombres,
            nombresDistintos: nombres.length > 1,
        });
    } catch (error) {
        console.error('❌ Error revisando el representante:', error.message);
        // Un aviso que falla no puede impedir dar de alta un cliente.
        return res.json({ success: true, empresas: [] });
    }
};

// =========================================================
// SERVICIOS CONTRATADOS (agregar / quitar)
// =========================================================
// «una_vez» es la que faltaba: los trámites que se cobran UNA sola vez (inicio
// de actividades, constitución) no son mensuales ni anuales, y había que
// elegirles una periodicidad falsa. La lista para las pantallas, con sus
// etiquetas, vive en src/lib/periodicidades.js; acá solo se valida.
const PERIODICIDADES = ['mensual', 'bimensual', 'trimestral', 'cuatrimestral', 'semestral', 'anual', 'trienal', 'quinquenal', 'una_vez'];

// PRECIO EN PESOS · 02-10-2026
// Quitar todo lo que no es dígito convertía «-45.000» en 45.000 y
// «45.000,50» (copiado de una planilla) en 4.500.050. Se corta en la coma
// decimal y se rechaza el signo, igual que en los pagos parciales.
// Devuelve { valor } (null si vino vacío) o { error }.
const precioPesos = (v) => {
    if (v === undefined || v === null || String(v).trim() === '') return { valor: null };
    if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? { valor: Math.round(v) } : { error: 'El precio no es válido.' };
    const t = String(v).trim();
    if (/-/.test(t)) return { error: 'El precio no puede ser negativo.' };
    const entero = t.split(',')[0].replace(/[^\d]/g, '');
    if (!entero) return { error: 'El precio no es válido.' };
    return { valor: parseInt(entero, 10) };
};

export const addServicioCRM = async (req, res) => {
    try {
        if (await cortaPorOrganizacion(req, res)) return;
        const { empresaId } = req.params;
        const { servicioId, precioPactado, periodicidad, primeraFacturacion } = req.body;
        if (!servicioId) return res.status(400).json({ success: false, message: 'Debe indicar el servicio.' });
        if (!ES_UUID.test(String(servicioId))) return res.status(404).json({ success: false, message: 'Servicio no encontrado.' });
        // EL SERVICIO TAMBIÉN TIENE QUE SER DE TU ORGANIZACIÓN · 02-10-2026
        // El catálogo es de cada firma (ver catalogo.controllers.js), pero acá
        // se aceptaba cualquier servicio_id: se podía contratar a un cliente
        // propio un servicio del catálogo de otra firma, y su nombre aparecía
        // después en la ficha.
        const { rows: srvOk } = await pool.query(
            `SELECT 1 FROM servicio WHERE id = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
            [servicioId, req.user?.organizacionId || null]);
        if (!srvOk.length) return res.status(404).json({ success: false, message: 'Servicio no encontrado.' });
        if (primeraFacturacion && !esFechaValida(String(primeraFacturacion).slice(0, 10))) {
            return res.status(400).json({ success: false, message: 'La fecha de primera facturación no es válida.' });
        }

        // Evita duplicar un servicio ya activo
        const dup = await pool.query(
            `SELECT id FROM empresa_servicio WHERE empresa_id = $1 AND servicio_id = $2 AND estado <> 'Suspendido'`,
            [empresaId, servicioId]
        );
        if (dup.rows.length > 0) {
            return res.status(409).json({ success: false, message: 'El cliente ya tiene contratado ese servicio.' });
        }

        // El peso chileno no usa decimales y el frontend envía el precio con
        // punto de miles ("45.000"). Ver precioPesos.
        const precio = precioPesos(precioPactado);
        if (precio.error) return res.status(400).json({ success: false, message: precio.error });
        const parsedPrecio = precio.valor;
        // Al editar ya se rechazaba; al agregar, una periodicidad inventada
        // quedaba como «mensual» sin avisar.
        if (periodicidad && !PERIODICIDADES.includes(periodicidad)) {
            return res.status(400).json({ success: false, message: 'Periodicidad no válida.' });
        }
        const per = periodicidad || 'mensual';
        if (primeraFacturacion && !esFechaValida(String(primeraFacturacion).slice(0, 10))) {
            return res.status(400).json({ success: false, message: 'La fecha de primera facturación no es válida.' });
        }
        const primera = primeraFacturacion ? String(primeraFacturacion).slice(0, 10) : null;

        const result = await pool.query(
            `INSERT INTO empresa_servicio (empresa_id, servicio_id, estado, precio_pactado, periodicidad, primera_facturacion, fecha_inicio)
             VALUES ($1, $2, 'Activo', $3, $4, $5, NOW())
             RETURNING id`,
            [empresaId, servicioId, parsedPrecio, per, primera]
        );

        const srv = await pool.query(
            // La fecha va como texto, igual que al editar (ver actualizarServicioCRM).
            `SELECT es.id, s.nombre, s.categoria, es.estado, es.precio_pactado, es.periodicidad,
                    to_char(es.primera_facturacion, 'YYYY-MM-DD') AS primera_facturacion
             FROM empresa_servicio es JOIN servicio s ON es.servicio_id = s.id
             WHERE es.id = $1`,
            [result.rows[0].id]
        );
        const row = srv.rows[0];
        return res.json({
            success: true,
            servicio: {
                id: row.id,
                nombre: row.nombre,
                categoria: row.categoria,
                estado: row.estado,
                precioPactado: parseFloat(row.precio_pactado) || 0,
                periodicidad: row.periodicidad || 'mensual',
                primeraFacturacion: row.primera_facturacion || null,
            }
        });
    } catch (error) {
        console.error('❌ Error agregando servicio CRM:', error.message);
        // Un id con forma válida que no existe (responsable, empresa, AFP…) chocaba
        // con la clave foránea y respondía 500 sin decir qué faltaba.
        if (error.code === '23503') {
          const msg = `Uno de los datos indicados no existe (${error.constraint || 'referencia'}).`;
          return res.status(400).json({ success: false, message: msg });
        }
        return res.status(500).json({ success: false, message: 'No se pudo agregar el servicio.' });
    }
};

// El id de un servicio contratado no dice de qué empresa es: se sube hasta ella
// y se pasa por el mismo portero que el resto. Devuelve true si cortó.
const cortaPorServicio = async (req, res, empresaServicioId) => {
    const { rows } = await pool.query(
        `SELECT empresa_id FROM empresa_servicio WHERE id = $1`, [empresaServicioId]);
    if (!rows.length || !await empresaPermitida(req, rows[0].empresa_id)) {
        res.status(404).json({ success: false, message: 'Servicio no encontrado.' });
        return true;
    }
    return false;
};

// ----------------------------------------------------------------------------
// MODIFICAR UN SERVICIO YA CONTRATADO
// ----------------------------------------------------------------------------
// Esto NO existía. Se podía agregar un servicio, darlo de baja y reactivarlo,
// pero no corregirle el precio ni la periodicidad: la ficha solo mostraba el
// tarrito de basura. Para subir un honorario había que dar de baja el servicio
// y volver a agregarlo, lo que corta el historial —`fecha_inicio` se reinicia—
// y encima choca con la comprobación de duplicados si no alcanzó a suspenderse.
//
// De ahí venía «AL MODIFICAR UN SERVICIO NO SE GUARDA»: no es que no guardara,
// es que no había dónde.
//
// Se actualiza SOLO lo que venga en la petición. Mandar `precioPactado` vacío a
// propósito tiene que poder dejar el precio en blanco, así que se distingue
// «no lo mandó» de «lo mandó vacío» con `!== undefined`.
export const actualizarServicioCRM = async (req, res) => {
    try {
        const { empresaServicioId } = req.params;
        const { precioPactado, periodicidad, primeraFacturacion } = req.body || {};

        const campos = [];
        const args = [empresaServicioId, req.user?.organizacionId || null];

        if (precioPactado !== undefined) {
            // Mismo criterio que al agregar: el peso chileno no usa decimales y
            // la pantalla manda "45.000" con punto de miles.
            const precio = precioPesos(precioPactado);
            if (precio.error) return res.status(400).json({ success: false, message: precio.error });
            args.push(precio.valor);
            campos.push(`precio_pactado = $${args.length}`);
        }
        if (periodicidad !== undefined) {
            if (!PERIODICIDADES.includes(periodicidad)) {
                return res.status(400).json({ success: false, message: 'Periodicidad no válida.' });
            }
            args.push(periodicidad);
            campos.push(`periodicidad = $${args.length}`);
        }
        if (primeraFacturacion !== undefined) {
            if (primeraFacturacion && !esFechaValida(String(primeraFacturacion).slice(0, 10))) {
                return res.status(400).json({ success: false, message: 'La fecha de primera facturación no es válida.' });
            }
            args.push(primeraFacturacion ? String(primeraFacturacion).slice(0, 10) : null);
            campos.push(`primera_facturacion = $${args.length}`);
        }
        if (campos.length === 0) {
            return res.status(400).json({ success: false, message: 'Nada que modificar.' });
        }
        if (await cortaPorServicio(req, res, empresaServicioId)) return;

        // El id del servicio no dice de quién es: el candado de organización se
        // pone subiendo hasta la empresa, igual que en dar de baja.
        const { rows } = await pool.query(
            `UPDATE empresa_servicio es
                SET ${campos.join(', ')}, updated_at = NOW()
               FROM empresa e
              WHERE es.id = $1 AND e.id = es.empresa_id
                AND e.organizacion_id IS NOT DISTINCT FROM $2::uuid
              RETURNING es.id, es.precio_pactado, es.periodicidad,
                        -- Se devuelve como TEXTO y no como fecha a proposito.
                        -- La columna es un date sin hora; el driver lo convierte
                        -- a un Date con la hora 00:00 de la zona del servidor, y
                        -- al viajar como JSON se vuelve UTC. En Chile (UTC-4) y
                        -- en Railway (UTC) sale bien, pero en cualquier zona por
                        -- delante de UTC la medianoche local cae en el dia
                        -- ANTERIOR y la pantalla mostraria un dia menos. En texto
                        -- no hay zona horaria que corra nada.
                        to_char(es.primera_facturacion, 'YYYY-MM-DD') AS primera_facturacion,
                        es.estado, es.servicio_id`,
            args);
        if (rows.length === 0) return res.status(404).json({ success: false, message: 'Servicio no encontrado.' });

        const row = rows[0];
        const { rows: nom } = await pool.query(
            `SELECT nombre, categoria FROM servicio WHERE id = $1`, [row.servicio_id]);

        await registrar(req, {
            modulo: 'clientes', accion: 'editar', entidad: 'empresa_servicio', entidadId: row.id,
            descripcion: `Modificó el servicio «${nom[0]?.nombre || row.servicio_id}»`,
        });

        return res.json({
            success: true,
            servicio: {
                id: row.id,
                nombre: nom[0]?.nombre || null,
                categoria: nom[0]?.categoria || null,
                estado: row.estado,
                precioPactado: parseFloat(row.precio_pactado) || 0,
                periodicidad: row.periodicidad || 'mensual',
                primeraFacturacion: row.primera_facturacion || null,
            },
        });
    } catch (error) {
        console.error('❌ Error modificando servicio CRM:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo modificar el servicio.' });
    }
};

export const removeServicioCRM = async (req, res) => {
    try {
        const { empresaServicioId } = req.params;
        if (await cortaPorServicio(req, res, empresaServicioId)) return;
        // Suspende el servicio (el trigger registra fecha_termino). No se borra para conservar historial.
        // El id del servicio no dice de quién es: se comprueba subiendo hasta la
        // empresa y de ahí a la organización.
        const result = await pool.query(
            `UPDATE empresa_servicio es SET estado = 'Suspendido', updated_at = NOW()
               FROM empresa e
              WHERE es.id = $1 AND e.id = es.empresa_id
                AND e.organizacion_id IS NOT DISTINCT FROM $2::uuid
              RETURNING es.id`,
            [empresaServicioId, req.user?.organizacionId || null]
        );
        if (result.rows.length === 0) return res.status(404).json({ success: false, message: 'Servicio no encontrado.' });
        return res.json({ success: true });
    } catch (error) {
        console.error('❌ Error quitando servicio CRM:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo quitar el servicio.' });
    }
};

// ============================================================================
// PLANES CONTRATADOS DESDE LA FICHA · 28-10-2026
// ----------------------------------------------------------------------------
// «Debería darse de baja el plan que tiene contratado, no el cliente completo»
// (Felipe). Cada plan genera su propio cobro (services/cobrosPorPlan.js), así
// que agregar, cambiar el precio o dar de baja se hace plan por plan. Dar de
// baja el último plan deja al cliente «De baja».
// ============================================================================
const conTransaccion = async (fn) => {
    const tx = await pool.connect();
    try {
        await tx.query('BEGIN');
        const r = await fn(tx);
        await tx.query(r?.error ? 'ROLLBACK' : 'COMMIT');
        return r;
    } catch (e) {
        await tx.query('ROLLBACK').catch(() => {});
        throw e;
    } finally {
        tx.release();
    }
};
const notaEnFicha = (empresaId, req, texto) => pool.query(
    `INSERT INTO bitacora_gestion (empresa_id, usuario_id, texto, tipo_mensaje, usuario_nombre, leido)
     VALUES ($1, $2, $3, 'cambio_plan', $4, TRUE)`,
    [empresaId, req.user?.usuarioId || null, texto, req.user?.nombre || null]).catch(() => {});
const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;

export const agregarPlanCRM = async (req, res) => {
    try {
        if (await cortaPorOrganizacion(req, res)) return;
        const { empresaId } = req.params;
        const { planId, precioPactado } = req.body || {};
        if (!ES_UUID.test(String(planId || ''))) return res.status(400).json({ success: false, message: 'Elige el plan que se agrega.' });
        const r = await conTransaccion((tx) => agregarPlan(tx, {
            empresaId, planId, precioPactado, organizacionId: req.user?.organizacionId || null }));
        if (r.error) return res.status(r.status || 400).json({ success: false, message: r.error });
        const texto = `Plan agregado: ${r.plan}${precioPactado !== undefined && precioPactado !== '' && precioPactado !== null ? ` por ${pesos(precioPactado)}` : ''}`
            + (r.reactivado ? ' · el cliente vuelve a Activos' : '');
        await notaEnFicha(empresaId, req, texto);
        await registrar(req, { modulo: 'clientes', accion: 'agregar_plan', entidad: 'empresa', entidadId: empresaId,
            descripcion: `${r.razonSocial}: ${texto}`, detalle: { empresaPlanId: r.id, planId, precioPactado: precioPactado ?? null } }).catch(() => {});
        return res.json({ success: true, id: r.id, message: texto });
    } catch (error) {
        console.error('❌ Error agregando plan:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo agregar el plan.' });
    }
};

// El id del plan contratado no dice de quién es: se sube a la empresa.
const empresaDelPlan = async (req, res, empresaPlanId) => {
    if (!ES_UUID.test(String(empresaPlanId || ''))) { res.status(404).json({ success: false, message: 'Plan no encontrado.' }); return null; }
    const { rows: [ep] } = await pool.query(`SELECT empresa_id FROM empresa_plan WHERE id = $1`, [empresaPlanId]);
    if (!ep || await cortaPorOrganizacion(req, res, ep.empresa_id)) {
        if (!res.headersSent) res.status(404).json({ success: false, message: 'Plan no encontrado.' });
        return null;
    }
    return ep.empresa_id;
};

export const precioPlanCRM = async (req, res) => {
    try {
        const empresaId = await empresaDelPlan(req, res, req.params.empresaPlanId);
        if (!empresaId) return;
        const r = await conTransaccion((tx) => cambiarPrecioPlan(tx, {
            empresaPlanId: req.params.empresaPlanId, precio: req.body?.precioPactado, organizacionId: req.user?.organizacionId || null }));
        if (r.error) return res.status(r.status || 400).json({ success: false, message: r.error });
        const texto = `Precio de ${r.plan}: ${pesos(r.antes)} → ${pesos(r.ahora)}`;
        await notaEnFicha(empresaId, req, texto);
        await registrar(req, { modulo: 'clientes', accion: 'precio_plan', entidad: 'empresa', entidadId: empresaId,
            descripcion: `${r.razonSocial}: ${texto}`, detalle: { empresaPlanId: req.params.empresaPlanId, antes: r.antes, ahora: r.ahora } }).catch(() => {});
        return res.json({ success: true, message: texto });
    } catch (error) {
        console.error('❌ Error cambiando el precio del plan:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo cambiar el precio del plan.' });
    }
};

export const bajaPlanCRM = async (req, res) => {
    try {
        const empresaId = await empresaDelPlan(req, res, req.params.empresaPlanId);
        if (!empresaId) return;
        const motivo = String(req.body?.motivo || '').trim().slice(0, 300);
        const r = await conTransaccion((tx) => darDeBajaPlan(tx, {
            empresaPlanId: req.params.empresaPlanId, organizacionId: req.user?.organizacionId || null }));
        if (!r) return res.status(404).json({ success: false, message: 'Ese plan ya no está vigente.' });
        const texto = `Plan dado de baja: ${r.plan}${motivo ? ` (${motivo})` : ''}`
            + (r.cobrosBorrados.length ? ` · se quitó su cobro por emitir de este mes (${pesos(r.cobrosBorrados[0].monto)})` : '')
            + (r.clienteDeBaja ? ' · era su último plan: el cliente pasa a De baja' : '');
        await notaEnFicha(empresaId, req, texto);
        await registrar(req, { modulo: 'clientes', accion: r.clienteDeBaja ? 'dar_de_baja_cliente' : 'baja_plan', entidad: 'empresa', entidadId: empresaId,
            descripcion: `${r.razonSocial}: ${texto}`,
            detalle: { empresaPlanId: req.params.empresaPlanId, cobrosBorrados: r.cobrosBorrados, clienteDeBaja: r.clienteDeBaja, motivo: motivo || null } }).catch(() => {});
        return res.json({ success: true, clienteDeBaja: r.clienteDeBaja, message: texto });
    } catch (error) {
        console.error('❌ Error dando de baja el plan:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo dar de baja el plan.' });
    }
};

// Reactiva un servicio suspendido (el trigger restablece fecha_inicio y limpia fecha_termino)
export const reactivarServicioCRM = async (req, res) => {
    try {
        const { empresaServicioId } = req.params;
        if (await cortaPorServicio(req, res, empresaServicioId)) return;

        // Evita reactivar si ya hay otro servicio activo del mismo tipo.
        // El JOIN con empresa es el candado de organización: si el servicio es de
        // otra firma, no aparece y se responde 404 sin delatar que existe.
        const info = await pool.query(
            `SELECT es.empresa_id, es.servicio_id
               FROM empresa_servicio es JOIN empresa e ON e.id = es.empresa_id
              WHERE es.id = $1 AND e.organizacion_id IS NOT DISTINCT FROM $2::uuid`,
            [empresaServicioId, req.user?.organizacionId || null]);
        if (info.rows.length === 0) return res.status(404).json({ success: false, message: 'Servicio no encontrado.' });
        const { empresa_id, servicio_id } = info.rows[0];
        const dup = await pool.query(
            `SELECT id FROM empresa_servicio WHERE empresa_id = $1 AND servicio_id = $2 AND estado = 'Activo' AND id <> $3`,
            [empresa_id, servicio_id, empresaServicioId]
        );
        if (dup.rows.length > 0) {
            return res.status(409).json({ success: false, message: 'Ya existe una versión activa de ese servicio.' });
        }

        const result = await pool.query(
            `UPDATE empresa_servicio SET estado = 'Activo', updated_at = NOW() WHERE id = $1
             RETURNING id, fecha_inicio, fecha_termino`,
            [empresaServicioId]
        );
        const row = result.rows[0];
        return res.json({
            success: true,
            servicio: {
                id: row.id,
                estado: 'Activo',
                fechaInicio: row.fecha_inicio ? new Date(row.fecha_inicio).toLocaleDateString('es-CL') : null,
                fechaTermino: null
            }
        });
    } catch (error) {
        console.error('❌ Error reactivando servicio CRM:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo reactivar el servicio.' });
    }
};

// =========================================================
// CREAR CLIENTE (EMPRESA) — inserción real en la BD
// =========================================================
export const crearEmpresaCRM = async (req, res) => {
    const client = await pool.connect();
    try {
        const {
            razonSocial, rut, giro, regimen,
            telefono, correo, whatsapp,
            repNombre, repRut,
            planId, tipoCliente,
            direccion, comuna, ciudad,
            importante,
            // --- Lo nuevo: se carga todo al crear, sin volver a entrar a la ficha ---
            // `representantes` y `planes` son listas. Los campos sueltos de arriba
            // (repNombre/repRut/planId) siguen aceptándose: son los que manda la
            // pantalla vieja, y no se rompe mientras convive con la nueva.
            representantes, planes, servicios, responsableId,
        } = req.body;

        // EL LOGO ES UNA IMAGEN · 03-10-2026
        // Se guardaba cualquier texto (hasta los 10 MB del body) en una columna
        // que viaja con cada ficha. Solo una imagen embebida, y de un tamaño que
        // un logo de verdad no pasa. SVG no: puede llevar código adentro.
        const logo = typeof req.body.logo === 'string' ? req.body.logo.trim() : '';
        if (logo && (!/^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(logo) || logo.length > 700_000)) {
            return res.status(400).json({ success: false, message: 'El logo tiene que ser una imagen PNG, JPG, GIF o WEBP de menos de 500 KB.' });
        }

        // Un representante sin nombre no se puede mostrar en ninguna parte.
        const repsEntrada = (Array.isArray(representantes) ? representantes : [])
            .filter(r => r?.nombre?.trim());
        // Si no vino la lista nueva, se arma con los campos sueltos de siempre.
        const repsFinales = repsEntrada.length
            ? repsEntrada
            : (repNombre?.trim() ? [{ nombre: repNombre, rut: repRut }] : []);

        for (const r of repsFinales) {
            if (r.rut?.trim() && !validarRutDV(r.rut)) {
                return res.status(400).json({
                    success: false,
                    message: `El RUT del representante ${r.nombre.trim()} no es válido.`,
                });
            }
        }

        const planesEntrada = (Array.isArray(planes) ? planes : []).filter(p => p?.planId);

        // El domicilio del representante PRINCIPAL va a la ficha (04-12-2026).
        const domRep = leerDomicilioRep({ repDireccion: repsFinales[0]?.direccion, repComuna: repsFinales[0]?.comuna });
        if (domRep.error) return res.status(400).json({ success: false, message: domRep.error });
        const guardarDomRep = Boolean(domRep.direccion || domRep.comuna);
        if (guardarDomRep && !(await tieneDomicilioRep(client))) {
            return res.status(409).json({ success: false, message: 'El domicilio del representante todavía no se puede guardar: falta actualizar la base de datos. Déjalo vacío por ahora.' });
        }

        if (!rut || !rut.trim() || !validarRutDV(rut)) {
            return res.status(400).json({ success: false, message: 'El RUT ingresado no es válido (revisa el dígito verificador).' });
        }
        if (correo && correo.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo.trim())) {
            return res.status(400).json({ success: false, message: 'El correo electrónico no es válido.' });
        }

        const rutStandard = cleanRut(rut);
        const rutHash = generateHash(rutStandard);
        // El nombre es opcional: si no viene, usamos el RUT como identificador provisional
        const nombreFinal = razonSocial?.trim() || rutStandard;

        // LO QUE SE ENGANCHA AL CLIENTE NUEVO ES DE TU ORGANIZACIÓN · 02-10-2026
        // El plan suelto ya se acotaba cuando venía vacío (se busca el FREE de
        // la firma), pero los que venían en la lista entraban tal cual: con el
        // id de un plan de otra firma, `precio_mensual` se calculaba sumando SU
        // precio — el precio de otro tenant entrando a la factura. Lo mismo con
        // los servicios y el responsable.
        const org = req.user?.organizacionId || null;
        const planIds = [...new Set([...planesEntrada.map(p => p.planId), planId].filter(Boolean))];
        const servIds = [...new Set((Array.isArray(servicios) ? servicios : []).map(x => x?.servicioId).filter(Boolean))];
        const todos = [...planIds, ...servIds, ...(responsableId ? [responsableId] : [])];
        if (todos.some(x => !ES_UUID.test(String(x)))) {
            return res.status(400).json({ success: false, message: 'Hay un plan, servicio o responsable con identificador inválido.' });
        }
        const { rows: [ref] } = await client.query(
            `SELECT (SELECT COUNT(*)::int FROM plan     WHERE id = ANY($1::uuid[]) AND organizacion_id IS NOT DISTINCT FROM $4::uuid) AS planes,
                    (SELECT COUNT(*)::int FROM servicio WHERE id = ANY($2::uuid[]) AND organizacion_id IS NOT DISTINCT FROM $4::uuid) AS servicios,
                    ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM usuario WHERE id = $3 AND activo AND organizacion_id IS NOT DISTINCT FROM $4::uuid)) AS responsable`,
            [planIds, servIds, responsableId || null, org]);
        if (ref.planes !== planIds.length) return res.status(400).json({ success: false, message: 'Uno de los planes no existe en tu catálogo.' });
        if (ref.servicios !== servIds.length) return res.status(400).json({ success: false, message: 'Uno de los servicios no existe en tu catálogo.' });
        if (!ref.responsable) return res.status(400).json({ success: false, message: 'Ese responsable no existe o no es de tu organización.' });

        await client.query('BEGIN');

        // Detección de duplicado por RUT · SOLO dentro de la organización.
        //
        // Antes esta consulta miraba la tabla entera. El sistema es
        // multi-organización, y que dos oficinas contables atiendan a la misma
        // empresa es normal —un cliente puede cambiarse de contador o tener
        // dos—, así que a la segunda oficina se le rechazaba un alta legítima.
        // Y el mensaje era peor que el bloqueo: decía «Ya existe un cliente con
        // ese RUT: <razón social>», nombrando una empresa de OTRA organización
        // que quien lo leía no podía ver. Un dato ajeno filtrado en un error.
        //
        // La restricción de la base acompaña este cambio:
        // 2026-08-20_rut_unico_por_organizacion.sql
        const dup = await client.query(
            `SELECT id, razon_social FROM empresa
              WHERE rut_hash = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid`,
            [rutHash, req.user?.organizacionId || null]
        );
        if (dup.rows.length > 0) {
            await client.query('ROLLBACK');
            return res.status(409).json({
                success: false,
                code: 'DUPLICADO',
                message: `Ya existe un cliente con ese RUT: ${dup.rows[0].razon_social}.`,
                empresaId: dup.rows[0].id
            });
        }

        // El plan PRINCIPAL es el primero de la lista, o el suelto de la pantalla
        // vieja, o FREE. Se sigue guardando en empresa.plan_id porque de ahí lo
        // leen el cobro mensual y la facturación; los demás van a empresa_plan.
        let finalPlanId = planesEntrada[0]?.planId || planId || null;
        if (!finalPlanId) {
            // El FREE de MI organización. Cada dueño tiene el suyo, y la empresa
            // se está insertando con `req.user.organizacionId`: sin este filtro
            // la empresa nueva quedaba apuntando al plan de otro tenant.
            const free = await client.query(
                `SELECT id FROM plan
                  WHERE UPPER(nombre) = 'FREE'
                    AND organizacion_id IS NOT DISTINCT FROM $1::uuid
                  LIMIT 1`,
                [req.user?.organizacionId || null]);
            finalPlanId = free.rows[0]?.id || null;
        }

        // El representante principal también se refleja en las columnas de
        // `empresa`: el robot del SII las lee de ahí.
        const repPrincipal = repsFinales[0] || null;
        const repRutLimpio = repPrincipal?.rut?.trim() ? cleanRut(repPrincipal.rut) : null;

        const ins = await client.query(
            `INSERT INTO empresa (
                razon_social, rut_encrypted, rut_hash, giro, regimen_tributario,
                telefono_corporativo, email_corporativo, whatsapp,
                nombre_rep, rut_rep_encrypted, rut_rep_hash,
                plan_id, tipo_cliente, nota_urgente, organizacion_id, responsable_id,
                drive_url, en_cartera, logo_url
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
            RETURNING id, razon_social`,
            [
                nombreFinal,
                encrypt(rutStandard),
                rutHash,
                // Vacío es NULL, no el texto "Sin especificar": ese relleno
                // después hay que limpiarlo a mano y ensucia los informes.
                giro?.trim() || null,
                regimen?.trim() || null,
                telefono?.trim() || null,
                correo?.trim() || null,
                whatsapp?.trim() || null,
                repPrincipal?.nombre?.trim() || null,
                repRutLimpio ? encrypt(repRutLimpio) : null,
                repRutLimpio ? generateHash(repRutLimpio) : null,
                finalPlanId,
                tipoCliente || 'Empresa',
                importante?.trim() || null,
                req.user?.organizacionId || null,
                responsableId || null,
                req.body.driveUrl?.trim() || null,
                // Un cliente que se crea a mano es un cliente que se va a
                // facturar. Si naciera fuera de cartera no entraría al cobro del
                // mes y nadie se daría cuenta hasta fin de mes.
                req.body.enCartera === false ? false : true,
                // Logo del cliente: imagen embebida (data URI base64) o null.
                req.body.logo?.trim() || null
            ]
        );
        const empresaId = ins.rows[0].id;
        if (guardarDomRep) {
            await client.query('UPDATE empresa SET direccion_rep = $2, comuna_rep = $3 WHERE id = $1',
                [empresaId, domRep.direccion ?? null, domRep.comuna ?? null]);
        }

        // ---- Representantes legales · pueden ser varios ----
        // El primero queda como principal; es el que se muestra en la ficha y el
        // que usa el robot del SII para entrar al portal.
        for (let i = 0; i < repsFinales.length; i++) {
            const r = repsFinales[i];
            const limpio = r.rut?.trim() ? cleanRut(r.rut) : null;
            await client.query(
                `INSERT INTO empresa_representante
                    (empresa_id, nombre, rut_encrypted, rut_hash, email, telefono, principal, orden)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
                [empresaId, r.nombre.trim(),
                 limpio ? encrypt(limpio) : null, limpio ? generateHash(limpio) : null,
                 r.email?.trim() || null, r.telefono?.trim() || null, i === 0, i]
            );
        }

        // ---- Planes · pueden ser varios ----
        // El precio pactado se guarda por plan. Lo que se factura sale igual de
        // empresa.precio_mensual: el plan propone, el precio negociado manda.
        const planesFinales = planesEntrada.length
            ? planesEntrada
            : (finalPlanId ? [{ planId: finalPlanId }] : []);
        for (let i = 0; i < planesFinales.length; i++) {
            const p = planesFinales[i];
            const precio = Number(p.precioPactado);
            await client.query(
                `INSERT INTO empresa_plan (empresa_id, plan_id, precio_pactado, principal)
                 VALUES ($1,$2,$3,$4)
                 ON CONFLICT DO NOTHING`,
                [empresaId, p.planId, Number.isFinite(precio) && precio >= 0 ? precio : null, i === 0]
            );
        }

        // ---- Servicios contratados ----
        for (const s of (Array.isArray(servicios) ? servicios : [])) {
            if (!s?.servicioId) continue;
            const precio = Number(s.precio);
            await client.query(
                `INSERT INTO empresa_servicio
                    (empresa_id, servicio_id, estado, precio_pactado, periodicidad, fecha_inicio)
                 VALUES ($1,$2,'Activo',$3,$4,NOW())`,
                [empresaId, s.servicioId,
                 Number.isFinite(precio) && precio >= 0 ? precio : null,
                 // Se valida igual que al agregar un servicio desde la ficha.
                 // Acá NO se validaba, y la pantalla de alta mandaba «unica»
                 // —un valor que no existe en la lista— así que quedaba guardado
                 // crudo y después ningún desplegable lo reconocía.
                 PERIODICIDADES.includes(s.periodicidad) ? s.periodicidad : 'mensual']
            );
        }

        // El precio a cobrar: lo que se indique, o la suma de los planes. Sin
        // esto el cliente nuevo quedaría sin monto y no entraría al cobro del mes.
        //
        // Se calcula ANTES de escribir. En un UPDATE, `honorario_neto =
        // precio_mensual` tomaría el valor VIEJO de la columna (NULL), no el que
        // se acaba de poner en la misma sentencia.
        // `Number(null)` y `Number('')` son 0: un honorario vacío quedaba como
        // $0 —cliente que no se factura— en vez de caer a la suma de sus planes.
        const crudo = req.body.precioMensual;
        const pedido = crudo === null || crudo === undefined || String(crudo).trim() === '' ? NaN : Number(crudo);
        let montoFinal = Number.isFinite(pedido) && pedido >= 0 ? pedido : null;
        if (montoFinal === null) {
            // Solo los planes MENSUALES suman al honorario del mes. La Oficina
            // Virtual ($70.000 al año) sumada acá quedaba como honorario
            // mensual y se facturaba $70.000 todos los meses. Si el cliente
            // solo tiene planes que no son mensuales, el honorario queda vacío:
            // el Cobro del Mes le cobra su plan cuando le toca (planPeriodico.js).
            const { rows: suma } = await client.query(
                `SELECT COALESCE(SUM(COALESCE(ep.precio_pactado, pl.precio_base, 0))
                          FILTER (WHERE COALESCE(to_jsonb(pl)->>'periodicidad', 'mensual') = 'mensual'), 0) AS total,
                        COUNT(*) FILTER (WHERE COALESCE(to_jsonb(pl)->>'periodicidad', 'mensual') = 'mensual')::int AS mensuales,
                        COUNT(*)::int AS planes
                   FROM empresa_plan ep JOIN plan pl ON pl.id = ep.plan_id
                  WHERE ep.empresa_id = $1 AND ep.fecha_termino IS NULL`,
                [empresaId]
            );
            const soloNoMensuales = suma[0].planes > 0 && suma[0].mensuales === 0;
            montoFinal = soloNoMensuales ? null : (Number(suma[0].total) || 0);
        }
        await client.query(
            `UPDATE empresa SET precio_mensual = $2, honorario_neto = $2 WHERE id = $1`,
            [empresaId, montoFinal]
        );

        // ---- Credenciales ----
        // Se cargan AL CREAR. Antes la fila nacía con las cuatro columnas en
        // blanco y había que volver a entrar a la ficha para llenarlas, que es
        // justo lo que este formulario vino a evitar.
        //
        // Los nombres son los que tiene el sistema HOY —"Clave SII" y "Clave
        // Portal Web"—. Cuál es de la empresa y cuál del representante legal es
        // otra discusión, congelada a propósito: está en el ticket CLAVE SII
        // CLIENTE. Acá solo se guarda lo que la persona escribe, en la misma
        // columna donde el resto del sistema ya lo busca.
        //
        // `sii_rut_encrypted` se llena con el RUT DE LA EMPRESA: es lo que esa
        // columna contiene en las 155 fichas que lo tienen cargado.
        //
        // `encrypt('')` devuelve null y estas columnas son NOT NULL, así que lo
        // vacío se guarda como cadena vacía —igual que hacía la versión anterior
        // al crear la fila en blanco—. Cifrar el vacío tampoco tendría sentido.
        const cifrarOVacio = (v) => (v && v.trim() ? encrypt(v.trim()) : '');
        await client.query(
            `INSERT INTO empresa_credenciales
                (empresa_id, sii_rut_encrypted, sii_email_encrypted, sii_password_encrypted, web_password_encrypted)
             VALUES ($1,$2,$3,$4,$5)`,
            [
                empresaId,
                cifrarOVacio(rutStandard),
                cifrarOVacio(req.body.correoSII || correo),
                cifrarOVacio(req.body.claveSII),
                cifrarOVacio(req.body.claveWeb),
            ]
        );

        // Casa matriz para que luego se pueda editar dirección/comuna/ciudad
        await client.query(
            `INSERT INTO sucursal (empresa_id, direccion, comuna, ciudad, es_casa_matriz)
             VALUES ($1, $2, $3, $4, TRUE)`,
            [empresaId, direccion?.trim() || 'Sin dirección', comuna?.trim() || 'Sin especificar', ciudad?.trim() || 'Sin especificar']
        );

        // Vincula la empresa al usuario que la creó (para que aparezca en su selector)
        if (req.user?.usuarioId) {
            await client.query(
                `INSERT INTO audita (usuario_id, empresa_id) VALUES ($1, $2)
                 ON CONFLICT DO NOTHING`,
                [req.user.usuarioId, empresaId]
            );
        }

        await client.query('COMMIT');
        await registrarAuditoria(empresaId, req.user, 'crear', `Cliente creado: ${ins.rows[0].razon_social}`);
        // CLIENTE NUEVO CON SU CLAVE DE EMPRESA → se completa solo desde el SII
        // (06-10-2026), en segundo plano y solo los campos vacíos.
        if (typeof req.body?.claveWeb === 'string' && req.body.claveWeb.trim()) completarDesdeSiiEnFondo(empresaId, req.user);
        return res.status(201).json({
            success: true,
            id: empresaId,
            empresaId,
            razonSocial: ins.rows[0].razon_social,
            message: 'Cliente creado correctamente.'
        });
    } catch (error) {
        await client.query('ROLLBACK');
        console.error('❌ Error creando empresa CRM:', error.message);
        if (error.code === '23505') {
            return res.status(409).json({ success: false, code: 'DUPLICADO', message: 'El RUT ya existe en los registros.' });
        }
        return res.status(500).json({ success: false, message: 'No se pudo crear el cliente.' });
    } finally {
        client.release();
    }
};

// =========================================================
// ELIMINAR CLIENTE (EMPRESA) — borrado definitivo con guarda de FK
// =========================================================
export const eliminarEmpresaCRM = async (req, res) => {
    const client = await pool.connect();
    try {
        // BORRAR UN CLIENTE ES DEL ADMINISTRADOR · 02-10-2026
        // Es definitivo y se lleva su bitácora, servicios, credenciales,
        // sucursal y asignaciones. Lo podía hacer cualquier rol con acceso al
        // CRM —incluido un Cliente externo sobre su propia empresa—, y no hay
        // forma de deshacerlo. Darlo de baja (activo = false) sigue abierto a
        // todos: eso sí se revierte.
        if (req.user?.rol !== 'Administrador') {
            return res.status(403).json({ success: false, message: 'Solo un administrador puede eliminar un cliente. Si dejó de serlo, dalo de baja.' });
        }
        if (await cortaPorOrganizacion(req, res)) return;
        const { empresaId } = req.params;

        const existe = await client.query('SELECT id, razon_social FROM empresa WHERE id = $1', [empresaId]);
        if (existe.rows.length === 0) {
            return res.status(404).json({ success: false, message: 'Empresa no encontrada.' });
        }

        await client.query('BEGIN');

        // Limpia primero las filas dependientes del CRM (por si no cascadean)
        await client.query('DELETE FROM bitacora_gestion WHERE empresa_id = $1', [empresaId]);
        await client.query('DELETE FROM empresa_servicio WHERE empresa_id = $1', [empresaId]);
        try { await client.query('DELETE FROM empresa_plan_historial WHERE empresa_id = $1', [empresaId]); }
        catch (e) { if (e.code !== '42P01') throw e; }
        await client.query('DELETE FROM empresa_credenciales WHERE empresa_id = $1', [empresaId]);
        await client.query('DELETE FROM sucursal WHERE empresa_id = $1', [empresaId]);
        await client.query('DELETE FROM persona_empresa WHERE empresa_id = $1', [empresaId]);
        await client.query('DELETE FROM audita WHERE empresa_id = $1', [empresaId]);

        await client.query('DELETE FROM empresa WHERE id = $1', [empresaId]);

        await client.query('COMMIT');

        // Se registra DESPUÉS del COMMIT, en la bitácora del sistema (que no
        // depende de la empresa y sobrevive al borrado). Antes se escribía
        // antes del DELETE y fuera de la transacción: si el borrado fallaba por
        // una factura asociada, la bitácora decía «Empresa eliminada» de una
        // empresa que seguía ahí.
        await registrar(req, {
            modulo: 'empresas', accion: 'eliminar',
            entidad: 'empresa', entidadId: empresaId,
            descripcion: `Empresa eliminada: ${existe.rows[0]?.razon_social || empresaId}`,
        });
        return res.json({ success: true, message: `Cliente "${existe.rows[0].razon_social}" eliminado.` });
    } catch (error) {
        await client.query('ROLLBACK');
        console.error('❌ Error eliminando empresa CRM:', error.message);
        // FK: la empresa tiene registros contables/asociados que impiden el borrado
        if (error.code === '23503') {
            return res.status(409).json({
                success: false,
                message: 'No se puede eliminar: el cliente tiene registros asociados (facturación, movimientos, etc.).'
            });
        }
        return res.status(500).json({ success: false, message: 'No se pudo eliminar el cliente.' });
    } finally {
        client.release();
    }
};

// ==========================================
// NUEVA FUNCIÓN AÑADIDA: CREAR CLIENTE
// ==========================================
export const crear_cliente = async (req, res) => {
    try {
        const empresaId = req.empresaId || req.body?.empresaId;
        const { rut, nombre, email, tipo_cliente } = req.body;

        // Por ahora, simularemos la creación con un ID para que el proceso 
        // de facturación en DTE.controllers no se interrumpa.
        // Si tienes una tabla específica para esto después, puedes poner el INSERT INTO aquí.
        
        return res.status(201).json({ 
            success: true, 
            id: 999, 
            mensaje: "Cliente validado/creado con éxito para la emisión del DTE." 
        });
    } catch (error) {
        console.error('❌ Error creando cliente desde DTE:', error.message);
        return res.status(500).json({ 
            success: false, 
            message: 'Error interno al intentar crear el cliente.' 
        });
    }
};

// ============================================================================
// LAS CLAVES DEL SII, DE A UNA Y CON RASTRO
// ----------------------------------------------------------------------------
// POR QUÉ EXISTE ESTE ENDPOINT
// Hasta el 11-09-2026 las claves del SII viajaban dentro de `getClientesCRM`,
// que es la lista completa del CRM. Cada vez que alguien abría el módulo, el
// servidor descifraba y enviaba al navegador las claves de las 94 empresas que
// las tienen cargadas.
//
// Una clave del SII es el acceso a la cuenta tributaria del cliente. Mandarlas
// todas juntas, en cada carga, para mostrar una pantalla de nombres y montos,
// era regalar el dato más sensible del sistema sin que nadie lo pidiera.
//
// LAS TRES COSAS QUE CAMBIAN
//   1. se piden de a una, y solo cuando alguien abre esa ficha
//   2. cada consulta QUEDA EN LA BITÁCORA: quién, cuándo, de qué empresa.
//      Antes no había forma de saber quién había visto una clave.
//   3. la lista solo dice `tieneClaveSII: true/false`, sin el valor
//
// LO QUE NO HACE, Y HAY QUE DECIDIR
// No restringe por rol: cualquiera con sesión y acceso a la empresa puede
// pedirla, igual que antes. Limitar QUIÉN puede ver una clave del SII es una
// decisión del despacho, no mía —está anotada como pregunta abierta—. Lo que sí
// cambia es que ahora queda registrado.
// ============================================================================
export const getCredencialesCliente = async (req, res) => {
    try {
        const { id } = req.params;
        const org = req.user?.organizacionId || null;

        // Además de la organización, el recorte por usuario: un Cliente o
        // alguien que entra «desde cero» solo ve las claves de las empresas que
        // tiene asignadas. Antes cualquiera de la firma podía pedir la clave
        // del SII de cualquier empresa conociendo su id. (02-10-2026)
        if (!await empresaPermitida(req, id)) {
            return res.status(404).json({ success: false, message: 'Esa empresa no existe.' });
        }

        // El filtro por organización va en la consulta, no en un `if` previo:
        // así una empresa de otro despacho simplemente no existe para esta
        // petición.
        const { rows } = await pool.query(
            `SELECT e.razon_social,
                    ec.sii_password_encrypted,
                    ec.web_password_encrypted,
                    ec.sii_email_encrypted
               FROM empresa e
               LEFT JOIN empresa_credenciales ec ON ec.empresa_id = e.id
              WHERE e.id = $1::uuid
                AND e.organizacion_id IS NOT DISTINCT FROM $2::uuid`,
            [id, org]);

        if (!rows.length) {
            return res.status(404).json({ success: false, message: 'Esa empresa no existe.' });
        }
        const c = rows[0];

        // El rastro se deja ANTES de responder: si la bitácora falla, mejor no
        // entregar la clave que entregarla sin registro.
        await registrar(req, {
            modulo: 'clientes', accion: 'ver_credenciales',
            entidad: 'empresa', entidadId: id,
            descripcion: `Consultó las claves del SII de «${c.razon_social}»`,
        });

        const leer = (v) => { try { return v ? decrypt(v) : null; } catch { return null; } };
        return res.json({
            success: true,
            credenciales: {
                claveSII: leer(c.sii_password_encrypted),
                claveWeb: leer(c.web_password_encrypted),
                correoSII: leer(c.sii_email_encrypted),
            },
        });
    } catch (error) {
        console.error('❌ Error leyendo las credenciales:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudieron leer las credenciales.' });
    }
};
