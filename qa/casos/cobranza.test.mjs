// ============================================================================
// GESTIÓN DE COBRANZA · lógica pura (27-10-2026)
// ----------------------------------------------------------------------------
// src/lib/cobranza.js: tramos de mora, agrupar por cliente, candidatos a
// suspender, promesas, recordatorios programados, indicadores, WhatsApp y el
// mes de pago sugerido (src/lib/vencimiento.js). No necesitan base ni servidor.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
    diasEntre, diasDeAtraso, tramoDe, resumenTramos, agruparPorEmpresa, motivoSuspension,
    estadoPromesa, tocaRecordatorio, normalizarDias, indicadoresDe, telefonoWhatsapp, mensajeWhatsappCobro,
    TOPE_AUTOMATICO,
} from '../../src/lib/cobranza.js';
import { mesPagoSugerido } from '../../src/lib/vencimiento.js';
import { textoFalloEmision } from '../../src/lib/falloEmision.js';

const HOY = '2026-10-27';
const vencida = (vence, falta = 59500, extra = {}) => ({ estado: 'PENDIENTE_PAGO', fechaVencimiento: vence, falta, vencido: vence < HOY, ...extra });

const casos = [
    // ---------------------------------------------------------------- atraso
    ['C01', 'días entre fechas', () => assert.equal(diasEntre('2026-10-05', HOY), 22)],
    ['C02', 'días entre cruzando el cambio de hora', () => assert.equal(diasEntre('2026-09-01', '2026-09-10'), 9)],
    ['C03', 'vencida el 05-10 lleva 22 días', () => assert.equal(diasDeAtraso(vencida('2026-10-05'), HOY), 22)],
    ['C04', 'la que vence hoy no está atrasada', () => assert.equal(diasDeAtraso(vencida(HOY), HOY), 0)],
    ['C05', 'una pagada no tiene atraso', () => assert.equal(diasDeAtraso({ estado: 'PAGADA', fechaVencimiento: '2026-01-05' }, HOY), 0)],
    ['C06', 'sin vencimiento no hay atraso', () => assert.equal(diasDeAtraso({ estado: 'PENDIENTE_PAGO' }, HOY), 0)],
    ['C07', 'acepta la fecha con hora', () => assert.equal(diasDeAtraso(vencida('2026-10-05T03:00:00.000Z'), HOY), 22)],
    // ---------------------------------------------------------------- tramos
    ['C08', '1 día → tramo 1-30', () => assert.equal(tramoDe(1), '1-30')],
    ['C09', '30 días → tramo 1-30', () => assert.equal(tramoDe(30), '1-30')],
    ['C10', '31 días → tramo 31-60', () => assert.equal(tramoDe(31), '31-60')],
    ['C11', '90 días → 61-90', () => assert.equal(tramoDe(90), '61-90')],
    ['C12', '91 días → 90+', () => assert.equal(tramoDe(91), '90+')],
    ['C13', '0 días no es tramo', () => assert.equal(tramoDe(0), null)],
    ['C14', 'resumen suma por tramo', () => {
        const r = resumenTramos([vencida('2026-10-05', 100), vencida('2026-10-01', 50), vencida('2026-08-05', 10), { estado: 'PAGADA' }], HOY);
        assert.deepEqual(r['1-30'], { n: 2, falta: 150 });
        assert.deepEqual(r['61-90'], { n: 1, falta: 10 });
        assert.equal(r['90+'].n, 0);
    }],
    // ---------------------------------------------------------------- agrupar
    ['C15', 'agrupa por empresa y suma la deuda', () => {
        const g = agruparPorEmpresa([
            vencida('2026-10-05', 100, { empresaId: 'a', razonSocial: 'ROVIRA' }),
            vencida('2026-09-05', 100, { empresaId: 'a', razonSocial: 'ROVIRA' }),
            vencida('2026-10-05', 500, { empresaId: 'b', razonSocial: 'OTRA' }),
        ], HOY);
        assert.equal(g.length, 2);
        assert.equal(g[0].empresaId, 'b');           // el que más debe, primero
        assert.equal(g[1].falta, 200);
        assert.equal(g[1].maxAtraso, 52);
    }],
    // ---------------------------------------------------------------- suspender
    ['C16', 'dos vencidas → candidato', () =>
        assert.equal(motivoSuspension({ cobros: [vencida('2026-10-05'), vencida('2026-09-05')], maxAtraso: 52 }), '2 facturas vencidas')],
    ['C17', 'una con 61 días → candidato', () =>
        assert.match(motivoSuspension({ cobros: [vencida('2026-08-27')], maxAtraso: 61 }), /61 días/)],
    ['C18', 'una con 22 días → no', () =>
        assert.equal(motivoSuspension({ cobros: [vencida('2026-10-05')], maxAtraso: 22 }), null)],
    ['C19', 'sin grupo → no', () => assert.equal(motivoSuspension(null), null)],
    // ---------------------------------------------------------------- promesas
    ['C20', 'promesa futura está pendiente', () => assert.equal(estadoPromesa({ promesaFecha: '2026-10-30' }, HOY), 'pendiente')],
    ['C21', 'promesa de hoy sigue pendiente', () => assert.equal(estadoPromesa({ promesaFecha: HOY }, HOY), 'pendiente')],
    ['C22', 'promesa pasada está vencida', () => assert.equal(estadoPromesa({ promesaFecha: '2026-10-20' }, HOY), 'vencida')],
    ['C23', 'cumplida queda cumplida aunque pase la fecha', () =>
        assert.equal(estadoPromesa({ promesaFecha: '2026-10-20', promesaEstado: 'cumplida' }, HOY), 'cumplida')],
    // ---------------------------------------------------------------- recordatorios
    ['C24', 'apagado no manda nunca', () => assert.equal(tocaRecordatorio({ activo: false, dias: [27] }, HOY), false)],
    ['C25', 'activo y hoy es el día → manda', () => assert.equal(tocaRecordatorio({ activo: true, dias: [5, 27] }, HOY), true)],
    ['C26', 'activo pero no es el día → no', () => assert.equal(tocaRecordatorio({ activo: true, dias: [5, 10, 20] }, HOY), false)],
    ['C27', 'ya se mandó hoy → no repite', () => assert.equal(tocaRecordatorio({ activo: true, dias: [27], ultimoEnvio: HOY }, HOY), false)],
    ['C28', 'se mandó el mes pasado → sí', () => assert.equal(tocaRecordatorio({ activo: true, dias: [27], ultimoEnvio: '2026-09-27' }, HOY), true)],
    ['C29', 'días como texto «5, 10 20»', () => assert.deepEqual(normalizarDias('5, 10 20'), [5, 10, 20])],
    ['C30', 'días fuera de rango se descartan', () => assert.deepEqual(normalizarDias([0, 29, 31, -1, 3]), [3])],
    ['C31', 'días repetidos y desordenados', () => assert.deepEqual(normalizarDias([20, 5, 20, 10]), [5, 10, 20])],
    ['C32', 'el tope automático cubre la cartera y sigue siendo un freno (Resend Pro)', () => assert.ok(TOPE_AUTOMATICO >= 150 && TOPE_AUTOMATICO <= 1000)],
    // ---------------------------------------------------------------- indicadores
    ['C33', 'tasa de cobro y días a pagar', () => {
        const r = indicadoresDe([
            { estado: 'PAGADA', montoBruto: 100, pagado: 100, fechaEmision: '2026-10-01', fechaPago: '2026-10-11' },
            { estado: 'PENDIENTE_PAGO', montoBruto: 100, pagado: 0 },
            { estado: 'POR_EMITIR', montoBruto: 500, pagado: 0 },
            { estado: 'ANULADA', montoBruto: 500, pagado: 0 },
        ]);
        assert.equal(r.tasa, 50);
        assert.equal(r.emitidos, 2);
        assert.equal(r.diasPromedioPago, 10);
    }],
    ['C34', 'sin emitidos la tasa es null, no 0', () => assert.equal(indicadoresDe([]).tasa, null)],
    // ---------------------------------------------------------------- whatsapp
    ['C35', 'celular de 9 dígitos', () => assert.equal(telefonoWhatsapp('9 5654 7490'), '56956547490')],
    ['C36', 'con +56 y espacios', () => assert.equal(telefonoWhatsapp('+56 9 5654 7490'), '56956547490')],
    ['C37', 'de 8 dígitos le agrega el 9', () => assert.equal(telefonoWhatsapp('56547490'), '56956547490')],
    ['C38', 'basura → null', () => assert.equal(telefonoWhatsapp('sin fono'), null)],
    ['C39', 'el mensaje nombra folio y monto con IVA', () => {
        const t = mensajeWhatsappCobro({ folio: '1576', razonSocial: 'MADSAL', falta: 35700 });
        assert.match(t, /N° 1576/); assert.match(t, /\$35\.700/); assert.match(t, /IVA incluido/);
    }],
    // ---------------------------------------------------------------- mes de pago sugerido
    ['C40', 'servicio octubre el 27-10 → 5 de noviembre', () => assert.equal(mesPagoSugerido('2026-10', HOY), '2026-11')],
    ['C41', 'servicio agosto el 27-10 → noviembre, no septiembre', () => assert.equal(mesPagoSugerido('2026-08', HOY), '2026-11')],
    ['C42', 'servicio septiembre el 03-10 → octubre (el 5 no pasó)', () => assert.equal(mesPagoSugerido('2026-09', '2026-10-03'), '2026-10')],
    ['C43', 'el día 5 mismo todavía vale', () => assert.equal(mesPagoSugerido('2026-09', '2026-10-05'), '2026-10')],
    // ---------------------------------------------------------------- fallo de emisión
    ['C44', 'el 502 de Railway no dice «Error SII»', () => {
        const t = textoFalloEmision(502, { status: 'error', code: 502, message: 'Application failed to respond' });
        assert.match(t, /HTTP 502/); assert.match(t, /Application failed to respond/); assert.match(t, /revisa/i);
    }],
    ['C45', 'respuesta que no era JSON', () => assert.match(textoFalloEmision(504, null), /HTTP 504/)],
    ['C46', 'dice el paso, el motivo y los reintentos', () => {
        const t = textoFalloEmision(502, { ok: false, error: 'El SII no abrió el cuadro', paso: 'Firmando la factura', intentos: 3 });
        assert.match(t, /Firmando la factura/); assert.match(t, /3 veces/);
    }],
    ['C47', 'si ya se envió al SII avisa que no se reintentó', () =>
        assert.match(textoFalloEmision(502, { ok: false, error: 'No se detectó el folio', enviadoAlSii: true }), /NO se reintentó/)],
];

describe('Gestión de cobranza · lógica pura', () => {
    for (const [id, nombre, fn] of casos) test(`${id} ${nombre}`, fn);
});
