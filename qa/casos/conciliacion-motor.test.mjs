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

// ============================================================================
// PAGOS ANTERIORES A LA FACTURA · 04-11-2026
// Medido en la bandeja real: 16 propuestas apuntaban a una factura emitida
// después del pago y 9 no lo avisaban. Solo la rama de saldo exacto miraba la
// fecha. Además el motor prefería esa factura futura antes que la del mes, ya
// pagada a mano: MIARTE paga el 04-09 y proponía la 1675 (emitida el 28-10) en
// vez de la 1439, marcada pagada el 07-09.
// ============================================================================
describe('D · un pago anterior a la factura, en todas las ramas', () => {
    const OCT = '2026-10-28';
    const correosAntes = new Map([
        ['a@a.cl', new Set(['A'])],
        ['dos@ab.cl', new Set(['A', 'B'])],
    ]);
    const pend = (id, empresaId, folio, saldo, emision = OCT) =>
        ({ id, empresaId, empresa: `EMPRESA ${empresaId}`, folio, periodo: emision.slice(0, 7), emision, saldo });
    const pagada = (id, empresaId, folio, monto, emision, fechaPago) =>
        ({ id, empresaId, empresa: `EMPRESA ${empresaId}`, folio, periodo: emision.slice(0, 7), emision, monto, fechaPago });
    const yaAvisa = (r) => {
        assert.match(r.motivo, /anterior a la factura/);
        assert.ok(!EN_BLOQUE.has(r.confianza), `«${r.confianza}» entraría en la aprobación en bloque`);
    };

    test('D54 suma de facturas seguidas: avisa y baja de alta a media', () => {
        const r = proponer({ monto: 71400, pagador: 'a@a.cl', fecha: '2026-09-01' },
            { cobros: [pend('p1', 'A', '2001', 35700, '2026-09-30'), pend('p2', 'A', '2002', 35700)], correos: correosAntes });
        assert.equal(r.confianza, 'media');
        assert.deepEqual(ids(r), ['p1', 'p2']);
        yaAvisa(r);
    });
    test('D55 suma seguida con una sola factura posterior al pago: también avisa', () => {
        const r = proponer({ monto: 71400, pagador: 'a@a.cl', fecha: '2026-10-01' },
            { cobros: [pend('p1', 'A', '2001', 35700, '2026-09-30'), pend('p2', 'A', '2002', 35700)], correos: correosAntes });
        assert.equal(r.confianza, 'media');
        yaAvisa(r);
    });
    test('D56 combinación: avisa y baja de media a baja', () => {
        const r = proponer({ monto: 83300, pagador: 'a@a.cl', fecha: '2026-09-01' }, {
            cobros: [pend('p1', 'A', '2001', 47600), pend('p2', 'A', '2002', 11900), pend('p3', 'A', '2003', 35700)],
            correos: correosAntes,
        });
        assert.equal(r.confianza, 'baja');
        assert.deepEqual(ids(r).sort(), ['p1', 'p3']);
        yaAvisa(r);
    });
    test('D57 abono parcial: avisa y baja de media a baja', () => {
        const r = proponer({ monto: 11000, pagador: 'a@a.cl', fecha: '2026-08-21' },
            { cobros: [pend('p1', 'A', '2001', 35700)], correos: correosAntes });
        assert.equal(r.confianza, 'baja');
        assert.deepEqual(r.aplicaciones, [{ cobroId: 'p1', monto: 11000 }]);
        assert.match(r.motivo, /abono parcial/);
        yaAvisa(r);
    });
    test('D58 excedente: avisa y baja de media a baja', () => {
        const r = proponer({ monto: 50000, pagador: 'a@a.cl', fecha: '2026-08-21' },
            { cobros: [pend('p1', 'A', '2001', 35700)], correos: correosAntes });
        assert.equal(r.confianza, 'baja');
        assert.equal(r.excedente, 14300);
        yaAvisa(r);
    });
    test('D59 correo en dos empresas con una sola factura de ese saldo: avisa y baja', () => {
        const r = proponer({ monto: 35700, pagador: 'dos@ab.cl', fecha: '2026-09-01' },
            { cobros: [pend('p1', 'A', '2001', 35700)], correos: correosAntes });
        assert.equal(r.confianza, 'baja');
        yaAvisa(r);
    });
    test('D60 solo el monto: ya bajaba, ahora también lo dice', () => {
        const r = proponer({ monto: 35700, pagador: 'nadie@x.cl', fecha: '2026-09-01' },
            { cobros: [pend('p1', 'A', '2001', 35700)], correos: correosAntes });
        assert.equal(r.confianza, 'baja');
        yaAvisa(r);
        // 27-11-2026: ya no se aplica sola; queda como candidata para elegir.
        assert.deepEqual(r.aplicaciones, []);
        assert.deepEqual(r.candidatas, ['p1']);
    });
    test('D60b caso real 27-11: botón de la web, $238.000 el 21-10 vs MAESTRANZA 1672 emitida el 28-10', () => {
        const r = proponer({ monto: 238000, pagador: 'franyersonoviedo@gmail.com', fecha: '2026-10-21', texto: '1 unidad de SERVICIOS SIMPLE PYME' },
            { cobros: [pend('m1672', 'M', '1672', 238000, '2026-10-28')], correos: correosAntes });
        assert.deepEqual(r.aplicaciones, [], 'no debe proponerse como «encontrada»');
        assert.deepEqual(r.candidatas, ['m1672']);
        yaAvisa(r);
    });
    test('D60c solo el monto y el pago es POSTERIOR a la factura: se sigue sugiriendo (media)', () => {
        const r = proponer({ monto: 35700, pagador: 'nadie@x.cl', fecha: '2026-11-01' },
            { cobros: [pend('p1', 'A', '2001', 35700)], correos: correosAntes });
        assert.equal(r.confianza, 'media');
        assert.deepEqual(ids(r), ['p1']);
    });
    test('D61 la glosa menciona el folio de una factura que aún no existía: avisa y baja', () => {
        const r = proponer({ monto: 35700, fecha: '2026-09-01', texto: 'pago factura 2001' },
            { cobros: [pend('p1', 'A', '2001', 35700)], correos: correosAntes });
        assert.equal(r.confianza, 'media');
        yaAvisa(r);
    });
    test('D62 la orden de Flow nombra la factura: sigue exacta (la orden es la prueba)', () => {
        const r = proponer({ monto: 35700, cobroOrdenId: 'p1', fecha: '2026-09-01' },
            { cobros: [pend('p1', 'A', '2001', 35700)], correos: correosAntes });
        assert.equal(r.confianza, 'exacta');
    });
    test('D63 sin fecha de pago no se inventa el aviso', () => {
        const r = proponer({ monto: 71400, pagador: 'a@a.cl' },
            { cobros: [pend('p1', 'A', '2001', 35700), pend('p2', 'A', '2002', 35700)], correos: correosAntes });
        assert.equal(r.confianza, 'alta');
        assert.doesNotMatch(r.motivo, /anterior a la factura/);
    });
    test('D64 emitida el mismo día del pago no es anterior', () => {
        const r = proponer({ monto: 11000, pagador: 'a@a.cl', fecha: OCT },
            { cobros: [pend('p1', 'A', '2001', 35700)], correos: correosAntes });
        assert.equal(r.confianza, 'media');
        assert.doesNotMatch(r.motivo, /anterior a la factura/);
    });

    // APRENDIZAJE ACTIVO: el enlace era de la 1380, que se marcó pagada a mano dos
    // días después; el motor proponía dar por pagada la 1586, que sigue debiendo.
    describe('la orden de Flow nombra una factura ya pagada a mano', () => {
        const yaPagadas = [pagada('ord', 'A', '1380', 11900, '2026-08-28', '2026-10-13')];
        const cobrosA = [pend('p1', 'A', '1586', 11900, '2026-09-30')];
        test('D73 se liga a esa factura y no toca la pendiente', () => {
            const r = proponer({ monto: 11900, cobroOrdenId: 'ord', pagador: 'a@a.cl', fecha: '2026-10-11' },
                { cobros: cobrosA, correos: correosAntes, yaPagadas });
            assert.equal(r.confianza, 'registrado');
            assert.deepEqual(r.aplicaciones, [{ cobroId: 'ord', monto: 11900 }]);
            assert.match(r.motivo, /1380/);
        });
        test('D74 con otro monto no se liga sola: sigue el camino de siempre', () => {
            const r = proponer({ monto: 5000, cobroOrdenId: 'ord', pagador: 'a@a.cl', fecha: '2026-10-11' },
                { cobros: cobrosA, correos: correosAntes, yaPagadas });
            assert.notEqual(r.confianza, 'registrado');
            assert.match(r.motivo, /ya no está pendiente/);
        });
        test('D75 la orden de una factura pendiente sigue siendo exacta', () => {
            const r = proponer({ monto: 11900, cobroOrdenId: 'p1', pagador: 'a@a.cl', fecha: '2026-10-11' },
                { cobros: cobrosA, correos: correosAntes, yaPagadas });
            assert.equal(r.confianza, 'exacta');
        });
    });

    // Flow no deja anular una orden por API: un enlace sigue abierto después de
    // marcar pagada su factura. Si el cliente lo paga, «registrado» escondía el
    // cobro doble en «Vincular en bloque». Medido el 04-11: en 24 de 26 el pago
    // es anterior a la marca o del mismo día; las otras 2 son de Loreto.
    describe('un pago posterior a la marca no es el que pagó esa factura', () => {
        const noSeLigaSolo = (r, id) => {
            assert.notEqual(r.confianza, 'registrado');
            assert.ok(!EN_BLOQUE.has(r.confianza), `«${r.confianza}» entraría en la aprobación en bloque`);
            assert.deepEqual(r.aplicaciones, []);
            assert.ok(r.candidatas.includes(id), 'la factura pagada tiene que poder elegirse');
            assert.match(r.motivo, /posible pago doble/);
        };
        const ord = pagada('ord', 'A', '1646', 142800, '2026-10-01', '2026-11-03');

        test('D76 la orden nombra una factura marcada 9 días antes: avisa y no se liga sola', () => {
            noSeLigaSolo(proponer({ monto: 142800, cobroOrdenId: 'ord', pagador: 'a@a.cl', fecha: '2026-11-12' },
                { cobros: [], correos: correosAntes, yaPagadas: [ord] }), 'ord');
        });
        test('D77 aunque deba otra factura del mismo monto, no se la aplica sola', () => {
            const r = proponer({ monto: 142800, cobroOrdenId: 'ord', pagador: 'a@a.cl', fecha: '2026-11-12' },
                { cobros: [pend('p1', 'A', '1700', 142800, '2026-11-01')], correos: correosAntes, yaPagadas: [ord] });
            noSeLigaSolo(r, 'ord');
        });
        test('D78 un día después de la marca es la misma plata: sigue «registrado»', () => {
            const r = proponer({ monto: 142800, cobroOrdenId: 'ord', pagador: 'a@a.cl', fecha: '2026-11-04' },
                { cobros: [], correos: correosAntes, yaPagadas: [ord] });
            assert.equal(r.confianza, 'registrado');
        });
        test('D79 el mismo día de la marca: sigue «registrado»', () => {
            const r = proponer({ monto: 142800, cobroOrdenId: 'ord', pagador: 'a@a.cl', fecha: '2026-11-03' },
                { cobros: [], correos: correosAntes, yaPagadas: [ord] });
            assert.equal(r.confianza, 'registrado');
        });
        test('D80 caso Loreto: sin orden ni deuda, marcada 31 días antes: no se liga sola', () => {
            noSeLigaSolo(proponer({ monto: 35700, pagador: 'a@a.cl', fecha: '2026-10-29' },
                { cobros: [], correos: correosAntes, yaPagadas: [pagada('sep', 'A', '1433', 35700, '2026-09-01', '2026-09-28')] }), 'sep');
        });
        test('D81 debe otra cosa y la pagada del monto es anterior: no se liga a ella', () => {
            const r = proponer({ monto: 35700, pagador: 'a@a.cl', fecha: '2026-10-29' }, {
                cobros: [pend('p1', 'A', '1700', 59500, '2026-10-01')], correos: correosAntes,
                yaPagadas: [pagada('sep', 'A', '1433', 35700, '2026-09-01', '2026-09-28')],
            });
            assert.notEqual(r.confianza, 'registrado');
        });
        test('D82 correo en dos empresas y una sola pagada, anterior: no se liga sola', () => {
            noSeLigaSolo(proponer({ monto: 35700, pagador: 'dos@ab.cl', fecha: '2026-10-29' }, {
                cobros: [], correos: correosAntes,
                yaPagadas: [pagada('sep', 'B', '1433', 35700, '2026-09-01', '2026-09-28')],
            }), 'sep');
        });
        test('D83 la pendiente futura no cede ante una pagada marcada antes del pago', () => {
            const r = proponer({ monto: 35700, pagador: 'a@a.cl', fecha: '2026-10-20' }, {
                cobros: [pend('p1', 'A', '1675', 35700, '2026-10-28')], correos: correosAntes,
                yaPagadas: [pagada('sep', 'A', '1433', 35700, '2026-09-01', '2026-10-10')],
            });
            assert.notEqual(r.confianza, 'registrado');
            yaAvisa(r);
        });
        test('D84 sin fecha del pago no se puede comparar: sigue «registrado»', () => {
            const r = proponer({ monto: 142800, cobroOrdenId: 'ord', pagador: 'a@a.cl' },
                { cobros: [], correos: correosAntes, yaPagadas: [ord] });
            assert.equal(r.confianza, 'registrado');
        });
    });

    describe('la factura del mes ya pagada a mano le gana a la pendiente futura', () => {
        const cobrosMiarte = [pend('p1', 'A', '1675', 35700)];
        const fila = (o) => pagada(o.id, 'A', o.folio, o.monto ?? 35700, o.emision, o.fechaPago);

        test('D65 el caso MIARTE: se liga a la pagada a 3 días, no a la del 28-10', () => {
            const r = proponer({ monto: 35700, pagador: 'a@a.cl', fecha: '2026-09-04' }, {
                cobros: cobrosMiarte, correos: correosAntes,
                yaPagadas: [
                    fila({ id: 'jul', folio: '1328', emision: '2026-07-28', fechaPago: '2026-08-06' }),
                    fila({ id: 'ago', folio: '1439', emision: '2026-08-28', fechaPago: '2026-09-07' }),
                    fila({ id: 'sep', folio: '1555', emision: '2026-09-30', fechaPago: '2026-10-14' }),
                ],
            });
            assert.equal(r.confianza, 'registrado');
            assert.deepEqual(ids(r), ['ago']);
            assert.ok(r.candidatas.includes('p1'), 'la pendiente sigue a mano para elegirla');
            assert.match(r.motivo, /1439/);
            assert.match(r.motivo, /1675/);
        });
        test('D66 la pendiente ya existía al pagar: sigue primero la pendiente', () => {
            const r = proponer({ monto: 35700, pagador: 'a@a.cl', fecha: '2026-10-29' }, {
                cobros: cobrosMiarte, correos: correosAntes,
                yaPagadas: [fila({ id: 'sep', folio: '1555', emision: '2026-09-30', fechaPago: '2026-10-27' })],
            });
            assert.notEqual(r.confianza, 'registrado');
            assert.deepEqual(ids(r), ['p1']);
        });
        test('D67 la pagada es de otro mes, lejos del pago: no gana, sigue el aviso', () => {
            const r = proponer({ monto: 35700, pagador: 'a@a.cl', fecha: '2026-09-04' }, {
                cobros: cobrosMiarte, correos: correosAntes,
                yaPagadas: [fila({ id: 'jun', folio: '1153', emision: '2026-06-29', fechaPago: '2026-07-28' })],
            });
            assert.deepEqual(ids(r), ['p1']);
            yaAvisa(r);
        });
        test('D68 la pagada se emitió después del pago: tampoco lo explica', () => {
            const r = proponer({ monto: 35700, pagador: 'a@a.cl', fecha: '2026-09-04' }, {
                cobros: cobrosMiarte, correos: correosAntes,
                yaPagadas: [fila({ id: 'sep', folio: '1555', emision: '2026-09-10', fechaPago: '2026-09-12' })],
            });
            assert.deepEqual(ids(r), ['p1']);
            yaAvisa(r);
        });
        test('D69 la pagada es por otro monto: no gana', () => {
            const r = proponer({ monto: 35700, pagador: 'a@a.cl', fecha: '2026-09-04' }, {
                cobros: cobrosMiarte, correos: correosAntes,
                yaPagadas: [fila({ id: 'ago', folio: '1439', monto: 11900, emision: '2026-08-28', fechaPago: '2026-09-07' })],
            });
            assert.deepEqual(ids(r), ['p1']);
            yaAvisa(r);
        });
        test('D70 la pagada es de otra empresa: no gana', () => {
            const r = proponer({ monto: 35700, pagador: 'a@a.cl', fecha: '2026-09-04' }, {
                cobros: cobrosMiarte, correos: correosAntes,
                yaPagadas: [pagada('otra', 'B', '1439', 35700, '2026-08-28', '2026-09-07')],
            });
            assert.deepEqual(ids(r), ['p1']);
        });
        test('D71 el caso J. JARA: correo en dos empresas, se liga a la pagada de la semana', () => {
            const r = proponer({ monto: 119000, pagador: 'dos@ab.cl', fecha: '2026-08-30' }, {
                cobros: [pend('tel', 'A', '1698', 119000)], correos: correosAntes,
                yaPagadas: [
                    pagada('ago', 'A', '1463', 119000, '2026-08-28', '2026-08-31'),
                    pagada('sep', 'A', '1580', 119000, '2026-09-30', '2026-10-05'),
                ],
            });
            assert.equal(r.confianza, 'registrado');
            assert.deepEqual(ids(r), ['ago']);
            assert.match(r.motivo, /está en 2 empresas/);
        });
        test('D72 correo en dos empresas y dos pagadas posibles: no adivina, avisa', () => {
            const r = proponer({ monto: 119000, pagador: 'dos@ab.cl', fecha: '2026-08-30' }, {
                cobros: [pend('tel', 'A', '1698', 119000)], correos: correosAntes,
                yaPagadas: [
                    pagada('a', 'A', '1463', 119000, '2026-08-28', '2026-08-31'),
                    pagada('b', 'B', '1464', 119000, '2026-08-28', '2026-08-31'),
                ],
            });
            assert.notEqual(r.confianza, 'registrado');
            yaAvisa(r);
        });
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
