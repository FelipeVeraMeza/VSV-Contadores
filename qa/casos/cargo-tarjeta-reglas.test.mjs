// ============================================================================
// ¿SE LE COBRA HOY A LA TARJETA? · reglas · 09-12-2026
// ----------------------------------------------------------------------------
// src/lib/cargoTarjeta.js, sin base ni Flow. Casos de la matriz de
// docs/plan-flow-cargo-automatico.md (C01…, R…) y de lo decidido el 09-12:
// se factura el 28, el día 3 se cobra SOLO a quien sigue impago.
// P = a favor (se cobra) · C = en contra (no se cobra).
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
    decidirCargo, bloqueoPorEstado, vencimientoDe, ordenDeCargo, sumarDias, TOPE_ABSOLUTO, TOPE_MAXIMO, topeDeCargo,
} from '../../src/lib/cargoTarjeta.js';

// Factura de noviembre: emitida el 28-11, vence el 05-12, cliente con tarjeta.
const base = (extra = {}) => ({
    estado: 'PENDIENTE_PAGO', folio: '1850', esPrueba: false,
    saldo: 71995, referencia: 71995,
    vence: '2026-12-05', periodo: '2026-11', emitida: '2026-11-28',
    pagadoPorFlow: false, transferido: false, enCartera: true,
    tarjeta: { estado: 'inscrita', pausaMes: null },
    intentos: [],
    ...extra,
});
const accion = (c, hoy) => decidirCargo(c, hoy).accion;

describe('El día 3: solo a quien sigue impago', () => {
    test('C01 P · día 3, factura impaga, tarjeta inscrita → se cobra (intento 1)', () => {
        assert.deepEqual(decidirCargo(base(), '2026-12-03'), { accion: 'cobrar', motivo: 'cargo del mes', intento: 1 });
    });
    test('C01a C · facturado el 28 y ya pagado → no se cobra', () => {
        assert.equal(accion(base({ estado: 'PAGADA' }), '2026-12-03'), 'saltar');
    });
    test('C01a C · pagó por Flow, falta el visto bueno → no se cobra', () => {
        assert.match(decidirCargo(base({ pagadoPorFlow: true }), '2026-12-03').motivo, /Flow/);
    });
    test('C04 C · transfirió, falta el visto bueno → no se cobra', () => {
        assert.match(decidirCargo(base({ transferido: true }), '2026-12-03').motivo, /transfirió/);
    });
    test('C01c C · el 1 y el 2 todavía no se cobra (aunque esté emitida)', () => {
        assert.equal(accion(base(), '2026-12-01'), 'esperar');
        assert.equal(accion(base(), '2026-12-02'), 'esperar');
    });
    test('C01c P · emitida el 1 → se cobra el 3, no antes', () => {
        const c = base({ emitida: '2026-12-01' });
        assert.equal(accion(c, '2026-12-02'), 'esperar');
        assert.equal(accion(c, '2026-12-03'), 'cobrar');
    });
    test('C01b C · día 3 y la factura aún sin emitir → espera', () => {
        assert.equal(accion(base({ estado: 'POR_EMITIR', folio: null, emitida: null }), '2026-12-03'), 'esperar');
    });
    test('C01b P · emitida el 10 (atrasada) → se cobra el 11, no el 10', () => {
        const c = base({ emitida: '2026-12-10', vence: '2026-12-05' });
        assert.equal(accion(c, '2026-12-10'), 'esperar');
        assert.equal(accion(c, '2026-12-11'), 'cobrar');
    });
    test('C P · si la corrida del 3 no pasó, el 4 todavía cobra (no se pierde)', () => {
        assert.equal(accion(base(), '2026-12-04'), 'cobrar');
    });
    test('C C · sin tarjeta inscrita no se cobra', () => {
        assert.equal(accion(base({ tarjeta: { estado: 'sin_tarjeta' } }), '2026-12-03'), 'saltar');
        assert.equal(accion(base({ tarjeta: { estado: 'baja' } }), '2026-12-03'), 'saltar');
        assert.equal(accion(base({ tarjeta: null }), '2026-12-03'), 'saltar');
    });
    test('C06 C · anulada (o con nota de crédito total, saldo 0) → no se cobra', () => {
        assert.equal(accion(base({ estado: 'ANULADA' }), '2026-12-03'), 'saltar');
        assert.equal(accion(base({ saldo: 0 }), '2026-12-03'), 'saltar');
    });
    test('C07 P · abono parcial → se cobra (el monto es el saldo, lo pone el servicio)', () => {
        assert.equal(accion(base({ saldo: 30000 }), '2026-12-03'), 'cobrar');
    });
    test('C C · cobro de prueba nunca se cobra', () => {
        assert.equal(accion(base({ esPrueba: true }), '2026-12-03'), 'saltar');
    });
});

describe('Reintento y tope de dos intentos', () => {
    const rechazo3 = [{ intento: 1, estado: 'rechazado', dia: '2026-12-03' }];
    test('C08 C · rechazó el 3 → el 4 no reintenta', () => {
        assert.equal(accion(base({ intentos: rechazo3 }), '2026-12-04'), 'esperar');
    });
    test('C08 P · rechazó el 3 → el 5 (vencimiento) reintenta con el intento 2', () => {
        assert.deepEqual(decidirCargo(base({ intentos: rechazo3 }), '2026-12-05'), { accion: 'cobrar', motivo: 'reintento', intento: 2 });
    });
    test('C08 P · un error (no rechazo) también cuenta como intento fallido', () => {
        assert.equal(decidirCargo(base({ intentos: [{ intento: 1, estado: 'error', dia: '2026-12-03' }] }), '2026-12-05').intento, 2);
    });
    test('C08 C · rechazó dos veces → no más: cobranza normal', () => {
        const dos = [...rechazo3, { intento: 2, estado: 'rechazado', dia: '2026-12-05' }];
        assert.match(decidirCargo(base({ intentos: dos }), '2026-12-06').motivo, /dos veces/);
    });
    test('C08 C · primer intento el 5 (emitida tarde) → el reintento es el 6, nunca el mismo día', () => {
        const c = base({ intentos: [{ intento: 1, estado: 'rechazado', dia: '2026-12-05' }] });
        assert.equal(accion(c, '2026-12-05'), 'esperar');
        assert.equal(accion(c, '2026-12-06'), 'cobrar');
    });
    test('C02 C · ya cobrado con la tarjeta (esperando visto bueno) → no otra vez', () => {
        assert.equal(accion(base({ intentos: [{ intento: 1, estado: 'pagado', dia: '2026-12-03' }] }), '2026-12-05'), 'saltar');
    });
    test('C03 C · un cargo sin confirmar en Flow bloquea: revisar, nunca cobrar', () => {
        assert.equal(accion(base({ intentos: [{ intento: 1, estado: 'dudoso', dia: '2026-12-03' }] }), '2026-12-05'), 'revisar');
        assert.equal(accion(base({ intentos: [{ intento: 1, estado: 'creando', dia: '2026-12-03' }] }), '2026-12-05'), 'revisar');
    });
    test('C P · rechazó al inscribir (intento 0) → el día 3 igual intenta', () => {
        assert.equal(decidirCargo(base({ intentos: [{ intento: 0, estado: 'rechazado', dia: '2026-11-29' }] }), '2026-12-03').intento, 1);
    });
});

describe('Lo que no se cobra solo', () => {
    test('RQ-16 C · deuda de un mes anterior no se cobra sola', () => {
        assert.match(decidirCargo(base(), '2027-01-03').motivo, /mes anterior/);
    });
    test('C · todavía no es el mes de pago → espera', () => {
        assert.equal(accion(base(), '2026-11-29'), 'esperar');
    });
    test('RQ-20 C · pausado este mes', () => {
        assert.match(decidirCargo(base({ tarjeta: { estado: 'inscrita', pausaMes: '2026-12' } }), '2026-12-03').motivo, /pausado/);
    });
    test('RQ-20 P · la pausa de otro mes no afecta', () => {
        assert.equal(accion(base({ tarjeta: { estado: 'inscrita', pausaMes: '2026-11' } }), '2026-12-03'), 'cobrar');
    });
    test('RQ-15 C · más del doble de lo que paga normalmente → revisar', () => {
        assert.equal(accion(base({ saldo: 150000, referencia: 71995 }), '2026-12-03'), 'revisar');
    });
    test('RQ-15 P · justo el doble todavía se cobra', () => {
        assert.equal(accion(base({ saldo: 143990, referencia: 71995 }), '2026-12-03'), 'cobrar');
    });
    test('C · el tope parte en los $250.000 de Flow y nunca pasa de $500.000', () => {
        assert.equal(TOPE_ABSOLUTO, 250000);
        assert.equal(topeDeCargo(undefined), 250000);
        assert.equal(topeDeCargo('400000'), 400000);
        assert.equal(topeDeCargo('9000000'), TOPE_MAXIMO);
    });
    test('C · factura puntual o cliente con un pago sin ligar → revisar', () => {
        assert.equal(accion(base({ puntual: true }), '2026-12-03'), 'revisar');
        assert.equal(accion(base({ pagoSinLigar: { monto: 70000, dia: '2026-12-01' } }), '2026-12-03'), 'revisar');
    });
    test('RQ-15 C · sobre el tope absoluto → revisar aunque no haya referencia', () => {
        assert.equal(accion(base({ saldo: TOPE_ABSOLUTO + 1, referencia: 0 }), '2026-12-03'), 'revisar');
    });
    test('RQ-21 C · fuera de cartera → revisar', () => {
        assert.equal(accion(base({ enCartera: false }), '2026-12-03'), 'revisar');
    });
    test('C · saldo bajo el mínimo de Flow → revisar', () => {
        assert.equal(accion(base({ saldo: 200 }), '2026-12-03'), 'revisar');
    });
});

describe('Piezas', () => {
    test('sin vencimiento → el 5 del mes siguiente al servicio', () => {
        assert.equal(vencimientoDe({ periodo: '2026-11' }), '2026-12-05');
        assert.equal(vencimientoDe({ periodo: '2026-12' }), '2027-01-05');
        assert.equal(vencimientoDe({ vence: '2026-12-07', periodo: '2026-11' }), '2026-12-07');
    });
    test('C02 · el número de orden es fijo por factura e intento y cabe en 45', () => {
        const id = 'a1b2c3d4-e5f6-4789-8abc-def012345678';
        assert.equal(ordenDeCargo(id, 1), ordenDeCargo(id, 1));
        assert.notEqual(ordenDeCargo(id, 1), ordenDeCargo(id, 2));
        assert.ok(ordenDeCargo(id, 12).length <= 45);
    });
    test('sumarDias cruza meses y años', () => {
        assert.equal(sumarDias('2026-12-31', 1), '2027-01-01');
        assert.equal(sumarDias('2026-11-28', 6), '2026-12-04');
    });
    test('bloqueoPorEstado: null cuando nada lo impide', () => {
        assert.equal(bloqueoPorEstado(base()), null);
    });
});
