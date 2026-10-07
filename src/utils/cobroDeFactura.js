// ============================================================================
// TODA FACTURA EMITIDA TIENE QUE TENER SU COBRO
// ----------------------------------------------------------------------------
// Emitir una factura y crear su cobro eran dos caminos separados. Nada obligaba
// a que quedaran unidos, y el resultado fue que 24 facturas por $2.132.080 se
// emitieron al SII sin que la cobranza las viera: no vencían el día 5, no
// salían en el recordatorio de pago y no contaban en «por cobrar».
//
// Detectado en la auditoría del 03-09-2026.
//
// POR QUÉ ACÁ Y NO EN CADA SITIO QUE FACTURA
// Hay cuatro lugares que insertan en `documentos_emitidos` —factura manual,
// factura masiva, exenta manual, exenta masiva— y parchear los cuatro deja el
// quinto que alguien agregue mañana sin cubrir. Con una función común, quien
// agregue un camino nuevo la llama y ya.
// ============================================================================
import { diaDe } from '../lib/hoyChile.js';
import { vencimientoQueCorresponde, vencimientoDe } from '../lib/vencimiento.js';

/**
 * Se asegura de que la factura recién emitida tenga un cobro que la persiga.
 *
 * Es IDEMPOTENTE: si ya existe un cobro con ese folio no hace nada, así que se
 * puede llamar sin miedo a duplicar. Eso importa porque los procesos masivos
 * reintentan.
 *
 * NO lanza excepción si algo falla: la factura ya está en el SII y es
 * irreversible. Perder el cobro es malo, pero tumbar el proceso de facturación
 * a mitad de camino es peor. Se devuelve el resultado para que quien llame lo
 * registre.
 *
 * @param {object} cliente  cliente de pg (puede ser una transacción en curso)
 * @param {object} datos
 * @param {string} datos.empresaId
 * @param {string|number} datos.folio
 * @param {number} datos.montoTotal      con IVA. Solo se usa si no viene el neto:
 *                                       el cobro guarda NETO, que es la convención
 *                                       de `cobro_mensual` (ver el comentario del
 *                                       INSERT).
 * @param {number} [datos.montoNeto]
 * @param {number} [datos.tipoDte]
 * @param {Date|string} [datos.fechaEmision]
 * @param {string} [datos.organizacionId]
 * @param {string} [datos.cobroId]       el cobro del mes que esta factura paga.
 *                                       Lo manda el robot masivo: con él, el
 *                                       folio se escribe en ESE cobro en vez de
 *                                       crear uno nuevo al lado.
 * @param {string} [datos.periodoServicio] 'YYYY-MM': el mes que cubre la factura.
 *                                       Lo mandan la factura manual y la masiva
 *                                       por archivo (ver «EL MES DEL SERVICIO»).
 * @param {string} [datos.mesPago]       'YYYY-MM': el mes en que se paga. Vence
 *                                       el día 5 de ese mes (src/lib/vencimiento.js).
 * @returns {Promise<{creado: boolean, vinculado?: boolean, motivo?: string, cobroId?: string}>}
 */
// 'YYYY-MM' o 'YYYY-MM-DD' → 'YYYY-MM-01'. Cualquier otra cosa → null.
export const mesDeServicio = (valor) => {
    const m = String(valor || '').match(/^(\d{4})-(\d{2})/);
    if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return null;
    return `${m[1]}-${m[2]}-01`;
};

// El MES de la emisión es el de Chile (diaDe): con getMonth() mandaba la zona del
// servidor, y en Railway (UTC) una factura emitida el 30-09 a las 22 h quedaba
// con período octubre y vencimiento el 5 de noviembre.
const mesDeEmision = (emision) => {
    const [a, m] = diaDe(emision).split('-').map(Number);
    return { a, m };
};

export async function asegurarCobroDeFactura(cliente, {
    empresaId, folio, montoTotal, montoNeto = null, tipoDte = null,
    fechaEmision = null, organizacionId = null, cobroId = null, periodoServicio = null,
    mesPago = null,
} = {}) {
    if (!empresaId || !folio) {
        return { creado: false, motivo: 'faltan empresa o folio' };
    }

    const folioTexto = String(folio).trim();
    const emision = fechaEmision ? new Date(fechaEmision) : new Date();
    if (Number.isNaN(emision.getTime())) {
        return { creado: false, motivo: 'fecha de emisión inválida' };
    }

    try {
        // ¿Ya hay un cobro con este folio? Entonces no hay nada que hacer: es
        // el caso normal del ciclo mensual, donde el cobro nace antes que la
        // factura y `emitirCobro` le pone el folio.
        const { rows: existente } = await cliente.query(
            `SELECT id FROM cobro_mensual WHERE TRIM(folio) = $1 LIMIT 1`, [folioTexto]);
        if (existente.length) {
            return { creado: false, motivo: 'ya existe', cobroId: existente[0].id };
        }

        // LA FACTURA DEL COBRO DEL MES VA A ESE COBRO · 28-09-2026
        //
        // El robot masivo factura cobros que YA existen (POR_EMITIR, sin folio).
        // Sin esto, la función no los encontraba —busca por folio y el cobro
        // todavía no tiene— y creaba un segundo cobro al lado. Después
        // `vincularFolios` veía el folio «ya usado» por ese segundo cobro y no
        // tocaba el del mes: quedaban dos cobros por cliente, el del mes en
        // POR_EMITIR para siempre. Se comprobó contra la base el 28-09, antes
        // del primer lote masivo desde que esta función existe (04-09).
        //
        // Solo se adopta un cobro de la misma empresa, todavía POR_EMITIR y sin
        // folio: nunca se le pisa el folio a un cobro ya facturado.
        const neto = montoNeto ?? montoTotal ?? 0;
        const servicio = mesDeServicio(periodoServicio);
        // EL DÍA 5 DEL MES DE PAGO · 06-10-2026 (decisión de Felipe, folio 1607).
        // Ver src/lib/vencimiento.js: mes de pago elegido → mes siguiente al
        // servicio → mes siguiente a la emisión.
        const pagoElegido = vencimientoDe(mesPago);
        const vence = vencimientoQueCorresponde({ mesPago, mesServicio: servicio, diaEmision: diaDe(emision) });

        // EL MES DEL SERVICIO · 29-09-2026
        //
        // En octubre se puede facturar un servicio de septiembre —pasa: un
        // cliente que llega tarde, un cobro que quedó sin emitir—. Antes la
        // factura manual caía siempre en el cobro del MES DE EMISIÓN: el
        // cliente quedaba con un cobro de octubre y, al lado, el de septiembre
        // «por emitir» para siempre, como si nunca se le hubiera facturado.
        //
        // Con el mes del servicio, si la empresa tiene un cobro POR_EMITIR de
        // ese mes por el MISMO MONTO, la factura es ese cobro y lo salda. Si el
        // monto no calza, es otra cosa (un trabajo adicional) y nace un cobro
        // aparte en ese mes: no se le pisa el honorario del mes a nadie.
        if (!cobroId && servicio) {
            const { rows: candidato } = await cliente.query(
                `SELECT id FROM cobro_mensual
                  WHERE empresa_id = $1 AND periodo = $2::date
                    AND estado = 'POR_EMITIR'
                    AND (folio IS NULL OR TRIM(folio) = '')
                    AND ROUND(monto_esperado) = ROUND($3::numeric)
                  ORDER BY created_at
                  LIMIT 1`,
                [empresaId, servicio, neto]);
            if (candidato.length) cobroId = candidato[0].id;
        }

        if (cobroId) {
            // Al saldar un cobro:
            //  · el mes del servicio queda escrito (si no lo estaba, es su propio
            //    período: el cobro de septiembre es servicio de septiembre)
            //  · el vencimiento es el día 5 del MES DE PAGO elegido al facturar.
            //    Si no se eligió, se respeta el que ya tenía el cobro (el del
            //    ciclo: septiembre vence el 5 de octubre) o, si no tenía, el del
            //    mes siguiente al servicio.
            //    Hasta el 06-10-2026 se corría al mes siguiente a la emisión para
            //    que no naciera vencido; Felipe pidió que diga el 5 de octubre.
            //    El aviso de «nace vencida» quedó en la pantalla, antes de emitir.
            const { rows: adoptado } = await cliente.query(
                `UPDATE cobro_mensual
                    SET folio = $3, monto_facturado = $4, tipo_dte = $5,
                        estado = 'PENDIENTE_PAGO', fecha_emision = $6,
                        servicio_desde = COALESCE(servicio_desde, $8::date, periodo),
                        servicio_hasta = COALESCE(servicio_hasta, $8::date, periodo),
                        fecha_vencimiento = COALESCE($9::date, fecha_vencimiento, $7::date),
                        updated_at = NOW()
                  WHERE id = $1 AND empresa_id = $2
                    AND estado = 'POR_EMITIR'
                    AND (folio IS NULL OR TRIM(folio) = '')
                  RETURNING id`,
                [cobroId, empresaId, folioTexto, neto,
                 tipoDte != null ? String(tipoDte) : null, emision, vence, servicio, pagoElegido]);
            if (adoptado.length) {
                return { creado: false, vinculado: true, cobroId: adoptado[0].id };
            }
            // Si el cobro ya no está POR_EMITIR (lo facturaron por otro lado
            // mientras corría el lote), se sigue al camino de siempre: la
            // factura existe en el SII y necesita un cobro que la persiga.
        }

        // El período es el MES DEL SERVICIO si se indicó, y si no el mes de
        // emisión. El vencimiento, el día 5 del mes de pago (ver arriba).
        const periodo = servicio
            || (({ a, m }) => `${a}-${String(m).padStart(2, '0')}-01`)(mesDeEmision(emision));
        const vencimiento = vence;

        // Una empresa puede tener varios cobros del mismo mes: el del plan más
        // los extras, cada uno con su factura. Lo permite la migración
        // 2026-09-04_cobros_multiples_por_mes.sql; antes la restricción
        // (empresa_id, periodo) lo impedía y por eso las facturas extra se
        // quedaban sin cobro que las persiguiera.
        //
        // El índice único va sobre (empresa, periodo, folio), así que un
        // reintento con el mismo folio no duplica.
        // LA ORGANIZACIÓN SE HEREDA DE LA EMPRESA CUANDO NO VIENE.
        //
        // Un cobro con `organizacion_id` en NULL NO LO VE NADIE: ni su dueño,
        // que lo tiene fuera de su filtro, ni ninguna otra organización. Queda
        // en la base sin poder cobrarse ni editarse desde la aplicación.
        //
        // Pasó de verdad: los folios 1483 al 1486, por $642.600, emitidos entre
        // el 08 y el 11-09-2026 desde el facturador manual. Eran 2 el 11-09 y 4
        // el 14-09 — crecía con cada factura manual. El llamador de
        // `factura_manual.mjs` no mandaba `organizacionId`, así que entraba el
        // valor por omisión (null) sin que nada avisara.
        //
        // El arreglo va en el SQL y no en cada llamador a propósito: son cuatro
        // —factura manual, factura masiva, exenta manual y exenta masiva— y
        // basta que uno se olvide para que vuelva. Acá la empresa siempre sabe
        // de quién es, y un cobro es de quien es la empresa.
        //
        // El `::uuid` no es decoración: sin él Postgres no puede deducir el tipo
        // del parámetro dentro del COALESCE y revienta con
        // «could not determine data type of parameter».
        const { rows } = await cliente.query(
            `INSERT INTO cobro_mensual
                (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado,
                 folio, tipo_dte, estado, fecha_emision, fecha_vencimiento,
                 servicio_desde, servicio_hasta)
             VALUES (COALESCE($1::uuid, (SELECT organizacion_id FROM empresa WHERE id = $2)),
                     $2, $3::date, $4, $4, $5, $6, 'PENDIENTE_PAGO', $7, $8::date, $9::date, $9::date)
             ON CONFLICT (empresa_id, periodo, TRIM(folio))
                  WHERE folio IS NOT NULL AND TRIM(folio) <> ''
             DO NOTHING
             RETURNING id`,
            // EL COBRO GUARDA EL NETO, NO EL TOTAL CON IVA.
            //
            // No es una preferencia: es la convención de la tabla, y mezclarla
            // corrompe la cobranza. `monto_esperado` nace del precio del plan,
            // que es neto; `vincularFolios` escribe `de.monto_neto`; y el
            // Cobro del Mes compara esperado contra facturado para avisar
            // «Facturado $X» cuando no calzan.
            //
            // Medido el 17-09-2026 sobre los cobros que tienen su DTE al lado:
            // 951 guardaban neto y 4 guardaban el total con IVA. Esos 4 son los
            // folios 1483-1486 —los mismos que quedaron sin organización—, y la
            // diferencia es de $102.600 sobre $540.000 reales.
            //
            // El 83.300 de JESÚSTEAMA es 70.000 × 1,19: contra el cobro se veía
            // un cliente debiendo $83.300 cuando lo pactado eran $70.000. Con
            // IVA mezclado, cualquier suma del mes —«por cobrar», el recordatorio
            // de pago, el IVA que se muestra en pantalla— sale mal para esas
            // filas y bien para el resto, que es la peor forma de estar mal.
            [organizacionId, empresaId, periodo, neto,
             folioTexto, tipoDte, emision, vencimiento, servicio]);

        if (rows.length) return { creado: true, cobroId: rows[0].id };
        return { creado: false, motivo: 'ya existía un cobro con ese folio' };
    } catch (error) {
        // Nunca se propaga: la factura ya existe en el SII.
        console.error(`⚠️ No se pudo crear el cobro del folio ${folioTexto}:`, error.message);
        return { creado: false, motivo: `error: ${error.message}` };
    }
}
