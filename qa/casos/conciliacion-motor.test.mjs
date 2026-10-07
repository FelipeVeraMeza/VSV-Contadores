// ============================================================================
// EL MOTOR DE IDENTIFICACIÓN DE PAGOS · casos D del plan
// ----------------------------------------------------------------------------
// docs/plan-pagos-flow-conciliacion.md, sección 7 · D. Cada prueba lleva el
// número del caso. El motor es puro: no necesita base ni servidor.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { proponer, detectarDepositosFlow, foliosEnTexto, EN_BLOQUE } from '../../src/services/conciliacion/motor.js';

// Una cartera chica que reproduce lo medido: montos repetidos entre empresas.
const C = (id, empresaId, folio, periodo, saldo, emision = `${periodo}-05`) =>
    ({ id, empresaId, empresa: `EMPRESA ${empresaId}`, folio, periodo, emision, saldo });
const cobros = [
    C('a1', 'A', '1001', '2026-07', 59500),
    C('a2', 'A', '1101', '2026-08', 59500),
    C('b1', 'B', '1002', '2026-08', 35700),
    C('c1', 'C', '1003', '2026-08', 11900),
    C('d1', 'D', '1004', '2026-08', 11900),
    C('e1', 'E', '1005', '2026-06', 47600),
    C('e2', 'E', '1105', '2026-07', 47600),
    C('e3', 'E', '1205', '2026-08', 35700),
    C('f1', 'F', '1006', '2026-08', 83300),
];
const correos = new Map([
    ['pagos@empresa-a.cl', new Set(['A'])],
    ['b@empresa-b.cl', new Set(['B'])],
    ['e@empresa-e.cl', new Set(['E'])],
    ['contador@estudio.cl', new Set(['C', 'D'])],
    ['f@empresa-f.cl', new Set(['F'])],
]);
const datos = { cobros, correos };
const ids = (r) => r.aplicaciones.map((a) => a.cobroId);

describe('D · a favor', () => {
    test('D01 orden de Flow con el saldo exacto → exacta', () => {
        const r = proponer({ monto: 35700, cobroOrdenId: 'b1' }, datos);
        assert.equal(r.confianza, 'exacta');
        assert.deepEqual(ids(r), ['b1']);
    });
    test('D02 correo de una empresa con una factura de ese saldo → alta', () => {
        const r = proponer({ monto: 83300, pagador: 'f@empresa-f.cl', fecha: '2026-09-01' }, datos);
        assert.equal(r.confianza, 'alta');
        assert.deepEqual(ids(r), ['f1']);
        assert.match(r.motivo, /f@empresa-f\.cl es de EMPRESA F/);
    });
    test('D03 el pago = la suma de dos facturas de la empresa → alta a las dos', () => {
        const r = proponer({ monto: 119000, pagador: 'pagos@empresa-a.cl', fecha: '2026-09-01' }, datos);
        assert.equal(r.confianza, 'alta');
        assert.deepEqual(ids(r), ['a1', 'a2']);
    });
    test('D04 tres facturas y el pago = la más antigua → alta a esa', () => {
        const r = proponer({ monto: 47600, pagador: 'e@empresa-e.cl', fecha: '2026-09-01' }, datos);
        assert.equal(r.confianza, 'alta');
        assert.deepEqual(ids(r), ['e1']);
    });
    test('D05 el pago calza con una que no es la más antigua → media', () => {
        const r = proponer({ monto: 35700, pagador: 'e@empresa-e.cl', fecha: '2026-09-01' }, datos);
        assert.equal(r.confianza, 'media');
        assert.deepEqual(ids(r), ['e3']);
        assert.match(r.motivo, /no es la más antigua/);
    });
    test('D06 transferencia sin pagador, monto único → media', () => {
        const r = proponer({ monto: 83300, fecha: '2026-09-01' }, datos);
        assert.equal(r.confianza, 'media');
        assert.deepEqual(ids(r), ['f1']);
    });
    test('D07 transferencia con monto repetido → baja, sin aplicar, con candidatas', () => {
        const r = proponer({ monto: 11900, fecha: '2026-09-01' }, datos);
        assert.equal(r.confianza, 'baja');
        assert.deepEqual(r.aplicaciones, []);
        assert.deepEqual(r.candidatas.sort(), ['c1', 'd1']);
        assert.ok(!EN_BLOQUE.has(r.confianza), 'una «baja» nunca entra en bloque');
    });
    test('D08 transferencia con la pista del comprobante de WhatsApp → alta', () => {
        const r = proponer({ monto: 11900, fecha: '2026-09-01', empresasPista: ['D'] }, datos);
        assert.equal(r.confianza, 'alta');
        assert.deepEqual(ids(r), ['d1']);
    });
    test('D09 la glosa trae el N° de factura → alta a ese folio', () => {
        const r = proponer({ monto: 11900, fecha: '2026-09-01', texto: 'TRANSF FACTURA 1004 SPA' }, datos);
        assert.equal(r.confianza, 'alta');
        assert.deepEqual(ids(r), ['d1']);
    });
    test('D15 pago menor al saldo → media, abono parcial a la más antigua', () => {
        const r = proponer({ monto: 20000, pagador: 'b@empresa-b.cl', fecha: '2026-09-01' }, datos);
        assert.equal(r.confianza, 'media');
        assert.deepEqual(r.aplicaciones, [{ cobroId: 'b1', monto: 20000 }]);
        assert.match(r.motivo, /abono parcial/);
    });
    test('D16 pago mayor a todo lo que debe → media con excedente', () => {
        const r = proponer({ monto: 50000, pagador: 'b@empresa-b.cl', fecha: '2026-09-01' }, datos);
        assert.equal(r.confianza, 'media');
        assert.equal(r.excedente, 14300);
        assert.deepEqual(ids(r), ['b1']);
    });
    test('D16b orden de Flow con más que el saldo → media con excedente', () => {
        const r = proponer({ monto: 40000, cobroOrdenId: 'b1' }, datos);
        assert.equal(r.confianza, 'media');
        assert.equal(r.excedente, 4300);
    });
    test('D17 una transferencia que paga dos meses (combinación) → propone las dos', () => {
        const r = proponer({ monto: 83300, pagador: 'e@empresa-e.cl', fecha: '2026-09-01' }, datos);
        // $83.300 = $47.600 + $35.700, y hay DOS facturas de $47.600 (e1 de junio
        // y e2 de julio): se toma la más antigua. No son seguidas → «media».
        assert.equal(r.confianza, 'media');
        assert.deepEqual(ids(r).sort(), ['e1', 'e3']);
    });
    test('D19 el motivo dice el correo, la empresa y la factura', () => {
        const r = proponer({ monto: 83300, pagador: 'f@empresa-f.cl', fecha: '2026-09-01' }, datos);
        assert.match(r.motivo, /f@empresa-f\.cl.*EMPRESA F.*factura 1006 \(2026-08, \$83\.300\)/);
    });
    test('D23 el correo de un contacto cuenta como el de la empresa', () => {
        const conContacto = new Map([...correos, ['juan@gmail.com', new Set(['F'])]]);
        const r = proponer({ monto: 83300, pagador: 'Juan@Gmail.com ', fecha: '2026-09-01' }, { cobros, correos: conContacto });
        assert.equal(r.confianza, 'alta');
    });
});

describe('D · en contra', () => {
    test('D22/D41 una factura sin saldo (anulada o pagada) nunca se propone', () => {
        const r = proponer({ monto: 59500 }, { cobros: [{ ...cobros[0], saldo: 0 }], correos });
        assert.equal(r.confianza, null);
    });
    test('D31 correo compartido por dos empresas → nunca alta', () => {
        const r = proponer({ monto: 11900, pagador: 'contador@estudio.cl', fecha: '2026-09-01' }, datos);
        assert.notEqual(r.confianza, 'alta');
        assert.ok(!EN_BLOQUE.has(r.confianza));
        assert.deepEqual(r.candidatas.sort(), ['c1', 'd1']);
    });
    test('D32 correo desconocido cae al monto', () => {
        const r = proponer({ monto: 83300, pagador: 'tia.rosa@gmail.com', fecha: '2026-09-01' }, datos);
        assert.equal(r.confianza, 'media');
        assert.match(r.motivo, /No se sabe quién pagó/);
    });
    test('D35 tolerancia de $1 por redondeo de IVA', () => {
        assert.equal(proponer({ monto: 35699, cobroOrdenId: 'b1' }, datos).confianza, 'exacta');
        assert.equal(proponer({ monto: 35698, cobroOrdenId: 'b1' }, datos).confianza, 'media');
    });
    test('D37 el bloque solo toma exactas y altas', () => {
        assert.deepEqual([...EN_BLOQUE].sort(), ['alta', 'exacta']);
    });
    test('D43 un pago anterior a la factura baja la confianza', () => {
        const r = proponer({ monto: 83300, pagador: 'f@empresa-f.cl', fecha: '2026-07-01' }, datos);
        assert.equal(r.confianza, 'media');
        assert.match(r.motivo, /anterior a la factura/);
    });
    test('D45 muchas facturas: la búsqueda de combinaciones tiene límite y no se cuelga', () => {
        const muchas = Array.from({ length: 300 }, (_, i) => C(`z${i}`, 'Z', String(5000 + i), '2026-08', 1000 + i));
        const t0 = Date.now();
        proponer({ monto: 999999, pagador: 'z@z.cl' }, { cobros: muchas, correos: new Map([['z@z.cl', new Set(['Z'])]]) });
        assert.ok(Date.now() - t0 < 500, 'tardó demasiado');
    });
    test('D46 empresa sin facturas pendientes → sin propuesta, lo dice', () => {
        const r = proponer({ monto: 10000, pagador: 'x@x.cl' }, { cobros, correos: new Map([['x@x.cl', new Set(['X'])]]) });
        assert.equal(r.confianza, null);
        assert.match(r.motivo, /no tiene facturas pendientes/);
    });
    test('D47 un pago sin monto o negativo no se propone', () => {
        assert.equal(proponer({ monto: 0 }, datos).confianza, null);
        assert.equal(proponer({ monto: -500 }, datos).confianza, null);
    });
    test('la orden de una factura que ya no está pendiente baja un nivel y lo avisa', () => {
        const r = proponer({ monto: 83300, cobroOrdenId: 'ya-pagada', pagador: 'f@empresa-f.cl', fecha: '2026-09-01' }, datos);
        assert.equal(r.confianza, 'media');
        assert.match(r.motivo, /ya no está pendiente/);
    });
    test('un número cualquiera en la glosa no basta: debe calzar el monto', () => {
        const r = proponer({ monto: 11900, texto: 'Abono 1006 cuenta' }, datos);
        assert.equal(r.confianza, 'baja');
    });
    test('foliosEnTexto ignora RUT y montos con puntos', () => {
        assert.deepEqual(foliosEnTexto('RUT 78.306.207-0 factura 1234 monto 59.500'), ['1234']);
    });
});

describe('E08/E19/E20 · depósitos de Flow en el banco', () => {
    const pagosFlow = [
        { id: 'p1', estado: 'pagado', neto: 96204, fechaDeposito: '2026-09-02' },
        { id: 'p2', estado: 'pagado', neto: 57241, fechaDeposito: '2026-09-02' },
        { id: 'p3', estado: 'pagado', neto: 78165, fechaDeposito: '2026-09-02' },
        { id: 'p4', estado: 'pagado', neto: 35161, fechaDeposito: '2026-09-04' },
        { id: 'p5', estado: 'anulado', neto: null, fechaDeposito: null },
    ];
    test('el abono del día = suma de netos de esa fecha de depósito', () => {
        const m = detectarDepositosFlow([{ id: 'm1', fecha: '2026-09-02', monto: 231610 }], pagosFlow);
        assert.deepEqual(m.get('m1').pagoIds.sort(), ['p1', 'p2', 'p3']);
    });
    test('el banco lo muestra uno o dos días después: igual calza', () => {
        const m = detectarDepositosFlow([{ id: 'm2', fecha: '2026-09-05', monto: 35161 }], pagosFlow);
        assert.deepEqual(m.get('m2').pagoIds, ['p4']);
    });
    test('un abono ANTES de la fecha de depósito no es de Flow', () => {
        const m = detectarDepositosFlow([{ id: 'm3', fecha: '2026-09-01', monto: 231610 }], pagosFlow);
        assert.equal(m.size, 0);
    });
    test('una fecha de depósito se usa en un solo abono', () => {
        const m = detectarDepositosFlow([
            { id: 'x1', fecha: '2026-09-04', monto: 35161 },
            { id: 'x2', fecha: '2026-09-05', monto: 35161 },
        ], pagosFlow);
        assert.equal(m.size, 1);
    });
});

// ============================================================================
// «ESTÁ EN 2 EMPRESAS: ELIGE» SIN NADA QUE ELEGIR · 07-10-2026
// PARTY CARS y J. JARA: el correo está en dos empresas, ninguna debe nada y
// las dos tienen facturas ya pagadas por ese monto. La bandeja decía «elige»
// con la lista vacía. Ahora ofrece esas facturas pagadas para ligar el pago.
// ============================================================================
describe('D · dos empresas y facturas ya pagadas', () => {
    const P = (id, empresaId, folio, monto) => ({ id, empresaId, empresa: `EMPRESA ${empresaId}`, folio, periodo: '2026-09', monto, fechaPago: '2026-10-02' });
    const correos2 = new Map([['socio@dos.cl', new Set(['X', 'Y'])]]);
    const base = { cobros: [], correos: correos2 };

    test('D48 dos facturas pagadas por ese monto → media, con las dos como candidatas', () => {
        const r = proponer({ monto: 83300, pagador: 'socio@dos.cl' },
            { ...base, yaPagadas: [P('x1', 'X', '1500', 83300), P('y1', 'Y', '1501', 83300)] });
        assert.equal(r.confianza, 'media');
        assert.deepEqual(r.aplicaciones, []);
        assert.deepEqual(r.candidatas.sort(), ['x1', 'y1']);
        assert.match(r.motivo, /2 facturas suyas ya figuran pagadas/);
        assert.match(r.motivo, /1500, 1501/);
    });
    test('D49 una sola pagada por ese monto → se sigue ligando sola (registrado)', () => {
        const r = proponer({ monto: 83300, pagador: 'socio@dos.cl' },
            { ...base, yaPagadas: [P('x1', 'X', '1500', 83300), P('y1', 'Y', '1501', 59500)] });
        assert.equal(r.confianza, 'registrado');
        assert.deepEqual(ids(r), ['x1']);
    });
    test('D50 ninguna pagada por ese monto → sin propuesta, lo dice', () => {
        const r = proponer({ monto: 83300, pagador: 'socio@dos.cl' },
            { ...base, yaPagadas: [P('x1', 'X', '1500', 59500)] });
        assert.equal(r.confianza, null);
        assert.match(r.motivo, /ninguna tiene facturas pendientes ni pagadas/);
    });
    test('D51 si una de ellas debe algo, se ofrecen sus pendientes (no las pagadas)', () => {
        const r = proponer({ monto: 83300, pagador: 'socio@dos.cl' }, {
            cobros: [{ id: 'x9', empresaId: 'X', empresa: 'EMPRESA X', folio: '1600', periodo: '2026-10', emision: '2026-10-01', saldo: 35700 }],
            correos: correos2,
            yaPagadas: [P('x1', 'X', '1500', 83300), P('y1', 'Y', '1501', 83300)],
        });
        assert.ok(r.candidatas.includes('x9'));
        assert.ok(!r.candidatas.includes('y1'));
    });
    test('D52 «elige» nunca llega con la lista vacía', () => {
        const casos = [
            { monto: 83300, pagador: 'socio@dos.cl' },
            { monto: 11900, pagador: 'socio@dos.cl' },
            { monto: 59500 },
        ];
        const yaPagadas = [P('x1', 'X', '1500', 83300), P('y1', 'Y', '1501', 83300), P('x2', 'X', '1502', 11900), P('y2', 'Y', '1503', 11900)];
        for (const pago of casos) {
            const r = proponer(pago, { ...base, yaPagadas });
            if (/elige/.test(r.motivo)) assert.ok(r.candidatas.length > 0 || r.aplicaciones.length > 0, r.motivo);
        }
    });
});

describe('D · orden de las facturas pagadas', () => {
    test('D53 la pagada más cercana a la fecha del pago va primero', () => {
        const P = (id, empresaId, folio, fechaPago) => ({ id, empresaId, empresa: `EMPRESA ${empresaId}`, folio, periodo: fechaPago.slice(0, 7), monto: 119000, fechaPago });
        const r = proponer({ monto: 119000, pagador: 'socio@dos.cl', fecha: '2026-10-02' }, {
            cobros: [], correos: new Map([['socio@dos.cl', new Set(['X', 'Y'])]]),
            yaPagadas: [P('jul', 'X', '1357', '2026-07-07'), P('may', 'X', '1083', '2026-05-07'), P('sep', 'Y', '1463', '2026-09-30')],
        });
        assert.deepEqual(r.candidatas, ['sep', 'jul', 'may']);
    });
});
