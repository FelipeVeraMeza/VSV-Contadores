// ============================================================================
// HUECOS EN LA FACTURACIÓN MENSUAL
// ----------------------------------------------------------------------------
// EL REPORTE (WhatsApp con Matías, 10-09-2026)
//   «hay que ver algo con las fechas de vencimiento»
//   «rovira, esa factura corresponde que expire el 5 de septiembre,
//    independiente de que se facturara después»
//   «esa factura corresponde al servicio de agosto»
//   «xq rovira no había pagado la factura anterior»
//
// LO QUE ENCONTRÉ AL MEDIRLO
// El cálculo del vencimiento está bien: periodo + 1 mes, día 5. Siempre.
//
//     periodo 2026-08  ->  vence 2026-09-05
//     periodo 2026-09  ->  vence 2026-10-05
//
// El problema es que a Rovira LE FALTA EL PERIODO DE AGOSTO: salta de julio a
// septiembre. El servicio de agosto se facturó como septiembre —porque no había
// pagado julio— y el vencimiento salió un mes tarde. El cálculo hizo lo correcto
// con un dato equivocado.
//
// Y no era solo Rovira: 8 empresas tienen septiembre y no tienen agosto.
// CUATRO de ellas son las mismas que aparecían como «no vencidas» en el tema de
// los 40 vs 35 — son el mismo problema visto desde dos lados.
//
// POR QUÉ ESTA PRUEBA
// Esto se descubrió por WhatsApp, mirando una factura a ojo. Un salto de mes en
// la facturación de un cliente es detectable: si un cliente tiene el mes N-1 y
// el N+1 pero no el N, o dejó de ser cliente ese mes, o se le facturó tarde.
//
// NO FALLA POR ENCONTRARLOS —puede haber altas y bajas legítimas— pero los
// LISTA, que es lo que faltaba.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, cerrar } from '../arnes.mjs';

after(async () => { await cerrar(); });

describe('La regla de vencimiento', () => {
    test('EL VENCIMIENTO SALE DEL PERÍODO, SIEMPRE IGUAL', async () => {
        // Si esto cambiara, el diagnóstico de arriba deja de valer: habría que
        // volver a mirar de dónde sale la fecha.
        // Regla: día 5 del mes siguiente al PERÍODO, salvo que se haya
        // facturado tarde — entonces nunca antes del día 5 del mes siguiente a
        // la EMISIÓN (cobroDeFactura.js). Agosto facturado en septiembre vence
        // el 5 de octubre y está bien: si no, nacería vencido.
        const { rows } = await pool.query(
            `SELECT to_char(periodo, 'YYYY-MM') AS periodo,
                    to_char(fecha_vencimiento, 'YYYY-MM-DD') AS vence,
                    to_char(fecha_emision AT TIME ZONE 'America/Santiago', 'YYYY-MM') AS emitido,
                    COUNT(*)::int AS n
               FROM cobro_mensual
              WHERE fecha_vencimiento IS NOT NULL AND periodo >= '2026-01-01'
              GROUP BY 1, 2, 3`);

        const dia5Siguiente = (aaaamm) => {
            const [a, m] = aaaamm.split('-').map(Number);
            return new Date(Date.UTC(a, m, 5));
        };
        const raros = rows.filter(r => {
            const real = new Date(`${r.vence}T00:00:00Z`);
            // Se admite un día de diferencia: hay 2 cobros con vencimiento el 6.
            const cerca = (f) => Math.abs(real - f) <= 36 * 3600 * 1000;
            // «Mes de pago» elegido al facturar (src/lib/vencimiento.js): el
            // selector parte en el MISMO mes del servicio (cobro adelantado), y
            // la regla del 06-10 deja que la factura nazca vencida si alguien lo
            // decide. Así quedaron 9 cobros de octubre que vencen el 05-10
            // (todos pagados; revisado el 01-12-2026).
            const [pa, pm] = r.periodo.split('-').map(Number);
            const dia5MismoMes = new Date(Date.UTC(pa, pm - 1, 5));
            return !cerca(dia5Siguiente(r.periodo))
                && !cerca(dia5MismoMes)
                && !(r.emitido && cerca(dia5Siguiente(r.emitido)));
        });
        assert.deepEqual(raros, [],
            `hay períodos cuyo vencimiento no sigue la regla: ${JSON.stringify(raros)}`);
    });
});

describe('Huecos en la facturación de un cliente', () => {
    test('QUÉ CLIENTES SALTARON UN MES', async () => {
        // El patrón que delata el caso de Rovira: tiene el mes anterior y el
        // siguiente, pero no el del medio.
        const { rows } = await pool.query(
            `WITH meses AS (
                SELECT cm.empresa_id, e.razon_social,
                       date_trunc('month', cm.periodo) AS mes
                  FROM cobro_mensual cm JOIN empresa e ON e.id = cm.empresa_id
                 GROUP BY 1, 2, 3)
             SELECT m.razon_social, to_char(m.mes + INTERVAL '1 month', 'YYYY-MM') AS mes_que_falta
               FROM meses m
              WHERE EXISTS (SELECT 1 FROM meses s
                             WHERE s.empresa_id = m.empresa_id
                               AND s.mes = m.mes + INTERVAL '2 months')
                AND NOT EXISTS (SELECT 1 FROM meses f
                                 WHERE f.empresa_id = m.empresa_id
                                   AND f.mes = m.mes + INTERVAL '1 month')
              ORDER BY 2 DESC, 1`);

        if (rows.length) {
            console.log(`      ℹ ${rows.length} cliente(s) con un mes salteado:`);
            for (const r of rows.slice(0, 10)) {
                console.log(`         ${r.razon_social} · falta ${r.mes_que_falta}`);
            }
        } else {
            console.log('      ℹ ningún cliente tiene meses salteados.');
        }
        // Informa, no falla: una baja y una reactivación producen el mismo
        // patrón y son legítimas. Lo que importa es que se vean.
    });

    test('CUÁNTOS TIENEN EL MES EN CURSO Y NO EL ANTERIOR', async () => {
        // El caso de las 8: se les facturó el servicio del mes pasado como si
        // fuera el de este, y el vencimiento salió un mes tarde.
        const { rows } = await pool.query(
            `SELECT e.razon_social, cm.folio,
                    cm.monto_facturado::float8 AS monto, cm.estado
               FROM cobro_mensual cm JOIN empresa e ON e.id = cm.empresa_id
              WHERE date_trunc('month', cm.periodo) = date_trunc('month', CURRENT_DATE)
                AND NOT EXISTS (
                    SELECT 1 FROM cobro_mensual a
                     WHERE a.empresa_id = cm.empresa_id
                       AND date_trunc('month', a.periodo)
                           = date_trunc('month', CURRENT_DATE) - INTERVAL '1 month')
              ORDER BY e.razon_social`);

        const pendientes = rows.filter(r => r.estado === 'PENDIENTE_PAGO');
        const total = pendientes.reduce((a, r) => a + Number(r.monto || 0), 0);
        console.log(`      ℹ ${rows.length} con el mes en curso y sin el anterior · ` +
                    `${pendientes.length} pendientes por $${total.toLocaleString('es-CL')}`);
        for (const r of rows.slice(0, 10)) {
            console.log(`         ${r.razon_social} · folio ${r.folio || '—'} · ${r.estado}`);
        }
    });

    test('el caso de Rovira sigue siendo el que se reportó', async () => {
        // Ancla el diagnóstico: si algún día Rovira tiene su agosto, esta
        // prueba avisa de que el caso cambió y hay que releer la decisión 19.
        const { rows } = await pool.query(
            `SELECT to_char(cm.periodo, 'YYYY-MM') AS periodo, cm.folio
               FROM cobro_mensual cm JOIN empresa e ON e.id = cm.empresa_id
              WHERE e.razon_social ILIKE '%rovira%' AND cm.periodo >= '2026-07-01'
              ORDER BY cm.periodo`);
        const meses = rows.map(r => r.periodo);
        console.log(`      ℹ Rovira tiene: ${meses.join(', ') || '(nada)'}`);
        if (meses.includes('2026-08')) {
            console.log('         ✓ ya tiene agosto: la decisión 19 se resolvió.');
        }
    });
});

describe('Lo que importa para cobrar', () => {
    test('facturas que NACEN VENCIDAS', async () => {
        // Emitidas después de su propia fecha de vencimiento: salen como
        // atrasadas el mismo día que se crean.
        //
        // NO FALLA, informa. Es el mismo fenómeno que el hueco de agosto —se
        // facturó tarde— y no un error de cálculo: el vencimiento sigue la
        // regla del período, que es correcta. Al 10-09-2026 había UNA, ya
        // pagada: VIMAGU TRUCKS, emitida el 10-07 con vencimiento el 05-07.
        //
        // Lo que sí importa vigilar es que no se acumulen ni queden pendientes:
        // una factura que nace vencida le llega al cliente con un aviso de
        // atraso que no le corresponde.
        const { rows } = await pool.query(
            `SELECT e.razon_social, cm.folio, cm.estado,
                    (cm.fecha_emision::date - cm.fecha_vencimiento::date) AS dias
               FROM cobro_mensual cm JOIN empresa e ON e.id = cm.empresa_id
              WHERE cm.fecha_emision IS NOT NULL AND cm.fecha_vencimiento IS NOT NULL
                AND cm.fecha_vencimiento < cm.fecha_emision
              ORDER BY dias DESC`);
        if (rows.length) {
            console.log(`      ℹ ${rows.length} factura(s) emitidas después de vencer:`);
            for (const r of rows.slice(0, 6)) {
                console.log(`         ${r.razon_social} · folio ${r.folio} · ${r.dias} día(s) · ${r.estado}`);
            }
        }
        // Lo único que sí es un problema: que una de ésas siga sin cobrarse.
        //
        // Salvo las decididas a sabiendas: el folio 1607 (RYG SPA) se emitió el
        // 06-10 y Felipe pidió dejarlo venciendo el 05-10 por la regla del mes
        // de pago, sabiendo que quedaba vencido desde ese día.
        const DECIDIDAS = new Set(['1607']);
        const pendientes = rows.filter(r => r.estado === 'PENDIENTE_PAGO' && !DECIDIDAS.has(String(r.folio)));
        assert.equal(pendientes.length, 0,
            `${pendientes.length} factura(s) nacieron vencidas y siguen impagas: ` +
            pendientes.map(r => `${r.razon_social} (${r.folio})`).join(', '));
    });

    test('toda factura pendiente tiene fecha de vencimiento', async () => {
        // Sin fecha no se puede saber si está atrasada: es el mismo problema
        // que los 4 F29 sueltos, que llevan 15 días invisibles.
        const { rows: [n] } = await pool.query(
            `SELECT COUNT(*)::int AS sin_fecha FROM cobro_mensual
              WHERE estado = 'PENDIENTE_PAGO' AND fecha_vencimiento IS NULL`);
        assert.equal(n.sin_fecha, 0,
            `${n.sin_fecha} cobro(s) pendientes sin fecha de vencimiento: son invisibles`);
    });
});
