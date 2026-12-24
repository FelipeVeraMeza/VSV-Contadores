// ============================================================================
// ¿SE LE COBRA HOY A LA TARJETA? · reglas · 09-12-2026, regla nueva el 23-12-2026
// ----------------------------------------------------------------------------
// src/lib/cargoTarjeta.js, sin base ni Flow. Lo que decidió Felipe el 23-12: nunca
// se carga sin que alguien lo pida viendo el monto, y pasan 1 o 2 días para poder
// cancelarlo. P = a favor (se cobra) · C = en contra (no se cobra).
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
    decidirCargo, avisosDeCargo, bloqueoPorEstado, cargoProgramado, marcaDeTarjeta, esperaDe, vencimientoDe, ordenDeCargo, sumarDias,
    TOPE_ABSOLUTO, TOPE_MAXIMO, topeDeCargo, TEXTO_AUTORIZACION,
} from '../../src/lib/cargoTarjeta.js';

// Factura de noviembre, pedida el 1 de diciembre para el 3.
const PEDIDO = { id: 'ped-1', monto: 71995, dia: '2026-12-03' };
const base = (extra = {}) => ({
    estado: 'PENDIENTE_PAGO', folio: '1850', esPrueba: false,
    saldo: 71995, referencia: 71995,
    vence: '2026-12-05', periodo: '2026-11',
    pagadoPorFlow: false, transferido: false, enCartera: true,
    tarjeta: { estado: 'inscrita', pausaMes: null },
    solicitud: PEDIDO, intentos: [],
    ...extra,
});
const accion = (c, hoy) => decidirCargo(c, hoy).accion;
const intento = (vuelta, estado, dia, solicitudId = 'ped-1') => ({ intento: vuelta, vuelta, estado, dia, solicitudId });

describe('Sin pedido no hay cargo', () => {
    test('C · impaga, con tarjeta y vencida: ningún día se cobra sola', () => {
        for (let d = '2026-11-28'; d <= '2027-02-28'; d = sumarDias(d, 1)) assert.equal(accion(base({ solicitud: null }), d), 'pedir', d);
    });
    test('P · pedida para el 3: el 1 y el 2 espera, el 3 se cobra', () => {
        assert.deepEqual(decidirCargo(base(), '2026-12-01'), { accion: 'esperar', motivo: 'se cobra el 03-12-2026', dia: '2026-12-03', vuelta: 1 });
        assert.equal(accion(base(), '2026-12-02'), 'esperar');
        assert.deepEqual(decidirCargo(base(), '2026-12-03'), { accion: 'cobrar', motivo: 'pedido', vuelta: 1 });
    });
    test('P · la pasada del 3 no corrió → todavía se cobra hasta 3 días después; más tarde se cae', () => {
        assert.equal(accion(base(), '2026-12-06'), 'cobrar');
        const tarde = decidirCargo(base(), '2026-12-07');
        assert.equal(tarde.accion, 'revisar'); assert.equal(tarde.detener, true); assert.match(tarde.motivo, /pedirlo de nuevo/);
    });
    test('la espera es de 1 o 2 días; cualquier otra cosa son 2', () => {
        assert.equal(esperaDe(1), 1); assert.equal(esperaDe('1'), 1); assert.equal(esperaDe(2), 2);
        for (const x of [0, -1, 3, 1.5, '', null, undefined, 'hoy', NaN]) assert.equal(esperaDe(x), 2, String(x));
    });
});

describe('El monto queda fijo en lo que se vio', () => {
    test('C · el saldo bajó (abono, nota de crédito) o subió → no se cobra y se cierra', () => {
        for (const saldo of [30000, 71994, 71996, 90000]) {
            const d = decidirCargo(base({ saldo }), '2026-12-03');
            assert.deepEqual([d.accion, d.detener], ['revisar', true], String(saldo));
            assert.match(d.motivo, /se pidió cobrar \$71\.995 y ahora debe/);
        }
    });
    test('P · con un abono anterior al pedido se cobra el resto', () => {
        assert.equal(accion(base({ saldo: 30000, solicitud: { ...PEDIDO, monto: 30000 } }), '2026-12-03'), 'cobrar');
    });
});

describe('Entre el pedido y el cargo pudo pasar algo', () => {
    for (const [que, extra, motivo] of [
        ['pagada', { estado: 'PAGADA' }, /pagada/], ['anulada', { estado: 'ANULADA' }, /anulada/],
        ['pagó por Flow, falta el visto bueno', { pagadoPorFlow: true }, /Flow/],
        ['transfirió, falta el visto bueno', { transferido: true }, /transfirió/],
        ['nota de crédito total', { saldo: 0 }, /saldo/], ['cobro de prueba', { esPrueba: true }, /prueba/],
        ['ya se cargó y espera el visto bueno', { intentos: [intento(1, 'pagado', '2026-12-03')] }, /ya se cobró/],
        ['en pausa este mes', { tarjeta: { estado: 'inscrita', pausaMes: '2026-12' } }, /pausa/],
        ['sin tarjeta', { tarjeta: { estado: 'sin_tarjeta' } }, /tarjeta/], ['tarjeta de baja', { tarjeta: { estado: 'baja' } }, /tarjeta/], ['sin ficha en Flow', { tarjeta: null }, /tarjeta/],
    ]) {
        test(`C · ${que} → no se cobra`, () => {
            const d = decidirCargo(base(extra), '2026-12-03');
            assert.equal(d.accion, 'saltar'); assert.match(d.motivo, motivo);
        });
    }
    test('C · aún sin emitir → espera', () => assert.equal(accion(base({ estado: 'POR_EMITIR', folio: null }), '2026-12-03'), 'esperar'));
    test('P · la pausa de otro mes no afecta', () => assert.equal(accion(base({ tarjeta: { estado: 'inscrita', pausaMes: '2026-11' } }), '2026-12-03'), 'cobrar'));
    test('C · un cargo sin confirmar en Flow bloquea siempre, y nunca cierra el pedido', () => {
        for (const estado of ['dudoso', 'creando']) for (const hoy of ['2026-12-03', '2026-12-20']) {
            const d = decidirCargo(base({ intentos: [intento(1, estado, '2026-12-03')] }), hoy);
            assert.deepEqual([d.accion, d.detener], ['revisar', undefined]);
        }
    });
    test('C · con un pago sin ligar se revisa; si pasan los días sin aclararlo, el pedido se cierra', () => {
        const c = base({ pagoSinLigar: { monto: 70000, dia: '2026-12-01' } });
        assert.deepEqual([decidirCargo(c, '2026-12-03').accion, decidirCargo(c, '2026-12-03').detener], ['revisar', undefined]);
        assert.equal(decidirCargo(c, '2026-12-07').detener, true);
    });
});

describe('Si la tarjeta rechaza', () => {
    const rechazo = [intento(1, 'rechazado', '2026-12-03')];
    test('un solo reintento, 2 días después', () => {
        assert.equal(accion(base({ intentos: rechazo }), '2026-12-03'), 'esperar');
        assert.equal(accion(base({ intentos: rechazo }), '2026-12-04'), 'esperar');
        assert.deepEqual(decidirCargo(base({ intentos: rechazo }), '2026-12-05'), { accion: 'cobrar', motivo: 'reintento', vuelta: 2 });
    });
    test('P · un error (no rechazo) también cuenta como intento', () => {
        assert.equal(decidirCargo(base({ intentos: [intento(1, 'error', '2026-12-03')] }), '2026-12-05').vuelta, 2);
    });
    test('C · dos rechazos → no más', () => {
        assert.match(decidirCargo(base({ intentos: [...rechazo, intento(2, 'rechazado', '2026-12-05')] }), '2026-12-06').motivo, /dos veces/);
    });
    test('P · un pedido nuevo parte de cero, con el aviso de que ya rechazó', () => {
        const c = base({ solicitud: null, intentos: [...rechazo, intento(2, 'rechazado', '2026-12-05')] });
        assert.equal(accion(c, '2026-12-10'), 'pedir');
        assert.deepEqual(avisosDeCargo(c, '2026-12-10'), ['la tarjeta ya rechazó el 05-12-2026']);
        assert.equal(decidirCargo({ ...c, solicitud: { ...PEDIDO, id: 'ped-2', dia: '2026-12-12' } }, '2026-12-12').vuelta, 1);
    });
});

describe('Lo raro se avisa antes de pedir; lo que Flow no deja, se bloquea', () => {
    const aviso = (extra, hoy = '2026-12-03') => avisosDeCargo(base({ solicitud: null, ...extra }), hoy);
    test('nada raro → sin avisos', () => assert.deepEqual(aviso({}), []));
    test('más del doble de lo habitual sí, justo el doble no', () => {
        assert.match(aviso({ saldo: 150000 })[0], /más del doble/); assert.deepEqual(aviso({ saldo: 143990 }), []);
    });
    test('puntual, fuera de cartera y deuda de un mes anterior', () => {
        assert.match(aviso({ puntual: true })[0], /puntual/); assert.match(aviso({ enCartera: false })[0], /cartera/);
        assert.match(aviso({}, '2027-01-03')[0], /mes anterior/);
    });
    test('C · sobre el tope o bajo el mínimo de Flow no se puede ni pedir', () => {
        assert.equal(accion(base({ solicitud: null, saldo: TOPE_ABSOLUTO + 1 }), '2026-12-03'), 'revisar');
        assert.equal(accion(base({ solicitud: null, saldo: 200 }), '2026-12-03'), 'revisar');
    });
    test('el tope parte en los $250.000 de Flow y nunca pasa de $500.000', () => {
        assert.equal(TOPE_ABSOLUTO, 250000); assert.equal(topeDeCargo(undefined), 250000);
        assert.equal(topeDeCargo('400000'), 400000); assert.equal(topeDeCargo('9000000'), TOPE_MAXIMO);
    });
});

describe('45 · La marca «Tarjeta ···1234» en Cobranza', () => {
    const fila = (c, hoy) => marcaDeTarjeta({ ultimos: '4242', monto: c.saldo, solicitud: c.solicitud, ...decidirCargo(c, hoy) }, hoy);
    test('pedida: dice el día, el monto y quién la pidió', () => {
        assert.deepEqual(fila(base({ solicitud: { ...PEDIDO, por: 'Matías' } }), '2026-12-01'), { tarjeta: 'Tarjeta ···4242', cobro: '2026-12-03',
            texto: 'Se cargan $71.995 el 03-12-2026 (lo pidió Matías). No hace falta llamar a cobrar.' });
        assert.equal(fila(base(), '2026-12-03').cobro, '2026-12-03', 'el mismo día');
    });
    test('rechazó una vez: dice cuándo se reintenta', () => {
        const m = fila(base({ intentos: [intento(1, 'rechazado', '2026-12-03')] }), '2026-12-04');
        assert.equal(m.cobro, '2026-12-05'); assert.match(m.texto, /rechazó: se reintenta \$71\.995 el 05-12-2026/);
    });
    test('C · sin pedido, ya pagada, rechazada dos veces o con el monto cambiado: ningún día', () => {
        assert.match(fila(base({ solicitud: null }), '2026-12-01').texto, /Nadie ha pedido este cobro/);
        for (const [c, dice] of [[{ transferido: true }, /ya transfirió/], [{ saldo: 50000 }, /pedirlo de nuevo/],
            [{ intentos: [intento(1, 'rechazado', '2026-12-03'), intento(2, 'rechazado', '2026-12-05')] }, /rechazó dos veces/]]) {
            const m = fila(base(c), '2026-12-05'); assert.equal(m.cobro, null); assert.match(m.texto, dice);
        }
    });
});

describe('Piezas', () => {
    test('cargoProgramado: sin pedido no se le promete ningún día', () => {
        assert.equal(cargoProgramado(base({ solicitud: null }), '2026-12-01'), null);
        assert.deepEqual(cargoProgramado(base(), '2026-12-01'), { dia: '2026-12-03', reintento: false });
        assert.deepEqual(cargoProgramado(base({ intentos: [intento(1, 'rechazado', '2026-12-03')] }), '2026-12-04'), { dia: '2026-12-05', reintento: true });
    });
    test('sin vencimiento → el 5 del mes siguiente al servicio', () => {
        assert.equal(vencimientoDe({ periodo: '2026-11' }), '2026-12-05');
        assert.equal(vencimientoDe({ periodo: '2026-12' }), '2027-01-05');
        assert.equal(vencimientoDe({ vence: '2026-12-07', periodo: '2026-11' }), '2026-12-07');
    });
    test('el número de orden es fijo por factura e intento y cabe en 45', () => {
        const id = 'a1b2c3d4-e5f6-4789-8abc-def012345678';
        assert.equal(ordenDeCargo(id, 1), ordenDeCargo(id, 1)); assert.notEqual(ordenDeCargo(id, 1), ordenDeCargo(id, 2));
        assert.ok(ordenDeCargo(id, 12).length <= 45);
    });
    test('sumarDias cruza meses y años', () => {
        assert.equal(sumarDias('2026-12-31', 1), '2027-01-01'); assert.equal(sumarDias('2026-11-28', 6), '2026-12-04');
    });
    test('bloqueoPorEstado: null cuando nada lo impide', () => assert.equal(bloqueoPorEstado(base()), null));
    test('el texto que autoriza el cliente ya no promete un día fijo ni cobra al registrar', () => {
        assert.doesNotMatch(TEXTO_AUTORIZACION, /día 3|cada mes|automátic/); assert.match(TEXTO_AUTORIZACION, /no se cobra ninguna/);
    });
});
