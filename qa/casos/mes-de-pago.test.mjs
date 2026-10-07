// ============================================================================
// EL MES DE PAGO Y EL VENCIMIENTO · 50 casos (punto F del plan)
// ----------------------------------------------------------------------------
// docs/plan-pagos-flow-conciliacion.md · F. La regla vive en
// src/lib/vencimiento.js y la usan la pantalla y el servidor.
// F01–F25 a favor (lo que tiene que funcionar), F26–F50 en contra (lo que se
// tiene que manejar). Puras: no necesitan base ni servidor.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
    mesDe, sumarMeses, mesPagoPorDefecto, vencimientoDe, textoFecha, textoMes,
    naceVencida, opcionesMesPago, vencimientoQueCorresponde, DIA_VENCIMIENTO,
} from '../../src/lib/vencimiento.js';

const casos = [
    // ---------------------------------------------------------------- a favor
    ['F01', 'servicio septiembre → paga octubre', () => assert.equal(mesPagoPorDefecto('2026-09'), '2026-10')],
    ['F02', 'vence el día 5 del mes de pago', () => assert.equal(vencimientoDe('2026-10'), '2026-10-05')],
    ['F03', 'folio 1607: servicio sept., sin elegir → 5 de octubre', () =>
        assert.equal(vencimientoQueCorresponde({ mesServicio: '2026-09', diaEmision: '2026-10-06' }), '2026-10-05')],
    ['F04', 'elegido noviembre → 5 de noviembre', () =>
        assert.equal(vencimientoQueCorresponde({ mesPago: '2026-11', mesServicio: '2026-09' }), '2026-11-05')],
    ['F05', 'el elegido manda sobre el servicio', () =>
        assert.equal(vencimientoQueCorresponde({ mesPago: '2026-12', mesServicio: '2026-09', diaEmision: '2026-10-01' }), '2026-12-05')],
    ['F06', 'diciembre → enero del año siguiente', () => assert.equal(mesPagoPorDefecto('2026-12'), '2027-01')],
    ['F07', 'noviembre → diciembre del mismo año', () => assert.equal(mesPagoPorDefecto('2026-11'), '2026-12')],
    ['F08', 'enero → febrero', () => assert.equal(mesPagoPorDefecto('2027-01'), '2027-02')],
    ['F09', 'sumar 13 meses cruza el año', () => assert.equal(sumarMeses('2026-12', 13), '2028-01')],
    ['F10', 'restar meses también sirve', () => assert.equal(sumarMeses('2026-01', -1), '2025-12')],
    ['F11', 'sin servicio usa el mes siguiente a la emisión', () =>
        assert.equal(vencimientoQueCorresponde({ diaEmision: '2026-10-06' }), '2026-11-05')],
    ['F12', 'acepta el servicio como fecha completa', () =>
        assert.equal(vencimientoQueCorresponde({ mesServicio: '2026-09-01' }), '2026-10-05')],
    ['F13', 'texto de la fecha en español', () => assert.equal(textoFecha('2026-10-05'), '5 de octubre de 2026')],
    ['F14', 'texto del mes', () => assert.equal(textoMes('2026-11'), 'noviembre de 2026')],
    ['F15', 'el selector ofrece 4 meses desde el del servicio', () =>
        assert.deepEqual(opcionesMesPago('2026-09').map((o) => o.valor), ['2026-09', '2026-10', '2026-11', '2026-12'])],
    ['F16', 'el sugerido del selector es el mes siguiente', () =>
        assert.equal(opcionesMesPago('2026-09').find((o) => o.sugerida).valor, '2026-10')],
    ['F17', 'cada opción dice su fecha', () =>
        assert.equal(opcionesMesPago('2026-09')[1].texto, 'Vence el 5 de octubre de 2026')],
    ['F18', 'emitida el 1 de octubre, vence el 5: no nace vencida', () => assert.equal(naceVencida('2026-10-05', '2026-10-01'), false)],
    ['F19', 'emitida el mismo día 5: no nace vencida (vence ese día)', () => assert.equal(naceVencida('2026-10-05', '2026-10-05'), false)],
    ['F20', 'emitida el 6 con vencimiento el 5: nace vencida', () => assert.equal(naceVencida('2026-10-05', '2026-10-06'), true)],
    ['F21', 'el día de vencimiento es 5', () => assert.equal(DIA_VENCIMIENTO, 5)],
    ['F22', 'se puede pedir otro día', () => assert.equal(vencimientoDe('2026-10', 15), '2026-10-15')],
    ['F23', 'mesDe normaliza fecha completa a mes', () => assert.equal(mesDe('2026-10-31'), '2026-10')],
    ['F24', 'cobro adelantado: pagar en el mismo mes del servicio', () =>
        assert.equal(vencimientoQueCorresponde({ mesPago: '2026-09', mesServicio: '2026-09' }), '2026-09-05')],
    ['F25', 'año bisiesto no afecta (día 5)', () => assert.equal(vencimientoDe('2028-02'), '2028-02-05')],
    // -------------------------------------------------------------- en contra
    ['F26', 'mes 13 no existe', () => assert.equal(mesDe('2026-13'), null)],
    ['F27', 'mes 00 no existe', () => assert.equal(mesDe('2026-00'), null)],
    ['F28', 'texto cualquiera', () => assert.equal(mesDe('octubre'), null)],
    ['F29', 'vacío', () => assert.equal(mesDe(''), null)],
    ['F30', 'null', () => assert.equal(mesDe(null), null)],
    ['F31', 'undefined', () => assert.equal(mesDe(undefined), null)],
    ['F32', 'año absurdo (1900)', () => assert.equal(mesDe('1900-05'), null)],
    ['F33', 'año absurdo (3000)', () => assert.equal(mesDe('3000-05'), null)],
    ['F34', 'formato al revés (10-2026)', () => assert.equal(mesDe('10-2026'), null)],
    ['F35', 'mes de pago inválido cae al del servicio', () =>
        assert.equal(vencimientoQueCorresponde({ mesPago: '2026-13', mesServicio: '2026-09' }), '2026-10-05')],
    ['F36', 'todo inválido no inventa una fecha', () =>
        assert.equal(vencimientoQueCorresponde({ mesPago: 'x', mesServicio: 'y', diaEmision: 'z' }), null)],
    ['F37', 'sin datos no inventa una fecha', () => assert.equal(vencimientoQueCorresponde({}), null)],
    ['F38', 'sumar a un mes inválido da null', () => assert.equal(sumarMeses('2026-13', 1), null)],
    ['F39', 'vencimiento de un mes inválido da null', () => assert.equal(vencimientoDe('abc'), null)],
    ['F40', 'texto de una fecha inválida queda vacío', () => assert.equal(textoFecha('05/10/2026'), '')],
    ['F41', 'texto de un mes inválido queda vacío', () => assert.equal(textoMes('2026-13'), '')],
    ['F42', 'opciones de un servicio inválido: ninguna', () => assert.deepEqual(opcionesMesPago('nada'), [])],
    ['F43', 'naceVencida sin vencimiento no alarma', () => assert.equal(naceVencida(null, '2026-10-06'), false)],
    ['F44', 'naceVencida sin emisión no alarma', () => assert.equal(naceVencida('2026-10-05', null), false)],
    ['F45', 'naceVencida compara días, no horas', () => assert.equal(naceVencida('2026-10-05', '2026-10-05T23:59:59'), false)],
    ['F46', 'un mes de pago con espacios no se acepta a medias', () => assert.equal(mesDe(' 2026-10'), null)],
    ['F47', 'sumar 0 meses deja el mismo', () => assert.equal(sumarMeses('2026-10', 0), '2026-10')],
    ['F48', 'restar 12 meses vuelve un año', () => assert.equal(sumarMeses('2026-10', -12), '2025-10')],
    ['F49', 'la emisión del 31 de diciembre vence el 5 de febrero sin servicio', () =>
        assert.equal(vencimientoQueCorresponde({ diaEmision: '2026-12-31' }), '2027-01-05')],
    ['F50', 'el sugerido nunca es el mismo mes del servicio', () =>
        assert.notEqual(opcionesMesPago('2026-12').find((o) => o.sugerida).valor, '2026-12')],
];

describe('F · mes de pago y vencimiento (50 casos)', () => {
    test('son exactamente 50, sin números repetidos', () => {
        assert.equal(casos.length, 50);
        assert.equal(new Set(casos.map(([id]) => id)).size, 50);
    });
    for (const [id, nombre, comprobar] of casos) test(`${id} ${nombre}`, comprobar);
});
