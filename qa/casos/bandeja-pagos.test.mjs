// ============================================================================
// LA BANDEJA «PAGOS POR APROBAR», ORDENADA POR LO QUE HAY QUE HACER · 07-10-2026
// ----------------------------------------------------------------------------
// Felipe: «no se entiende nada, está desordenado». Eran 38 filas mezcladas,
// ordenadas por confianza, con un párrafo de motivo cada una. Ahora:
//   · cada pago cae en UN grupo según lo que hay que hacer (grupoDe):
//       aprobar · elegir la factura · sin factura · ya pagadas a mano;
//   · el motivo se resume en avisos cortos (avisosDe), sacados de los textos
//     REALES del motor —si el motor cambia una frase, esto avisa—;
//   · «está en 2 empresas: elige» nunca llega sin facturas que elegir.
// K = casos de la bandeja. P = a favor · C = en contra.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { grupoDe, avisosDe, resumenSinFactura, candidatasPorEmpresa } from '../../src/lib/bandejaPagos.js';
import { proponer } from '../../src/services/conciliacion/motor.js';

const item = (propuesta, extra = {}) => ({
    origen: 'flow', id: 'x', monto: 35700,
    propuesta: { confianza: null, motivo: '', aplicaciones: [], candidatas: [], ...propuesta }, ...extra,
});
const textos = (m) => avisosDe(m).map((a) => a.texto);

// Una cartera chica para sacar motivos reales del motor.
const C = (id, empresaId, folio, periodo, saldo, emision = `${periodo}-05`) =>
    ({ id, empresaId, empresa: `EMPRESA ${empresaId}`, folio, periodo, emision, saldo });
const cobros = [
    C('a1', 'A', '1001', '2026-07', 59500), C('a2', 'A', '1101', '2026-08', 59500),
    C('b1', 'B', '1002', '2026-08', 35700), C('c1', 'C', '1003', '2026-08', 11900),
    C('d1', 'D', '1004', '2026-08', 11900), C('e1', 'E', '1005', '2026-06', 47600),
    C('e2', 'E', '1105', '2026-07', 47600), C('e3', 'E', '1205', '2026-08', 35700),
    C('f1', 'F', '1006', '2026-08', 83300),
];
const correos = new Map([
    ['a@a.cl', new Set(['A'])], ['b@b.cl', new Set(['B'])], ['e@e.cl', new Set(['E'])],
    ['dos@cd.cl', new Set(['C', 'D'])], ['f@f.cl', new Set(['F'])], ['z@z.cl', new Set(['Z'])],
]);
const datos = { cobros, correos, yaPagadas: [] };
const motor = (pago) => proponer(pago, datos);

describe('K · grupoDe: cada pago en el grupo de lo que hay que hacer', () => {
    test('K01 P · con factura propuesta → aprobar', () => assert.equal(grupoDe(item({ confianza: 'alta', aplicaciones: [{ cobroId: 'a' }] })), 'aprobar'));
    test('K02 P · confianza media con factura propuesta → aprobar (se revisa en la fila)', () => assert.equal(grupoDe(item({ confianza: 'media', aplicaciones: [{ cobroId: 'a' }] })), 'aprobar'));
    test('K03 P · baja pero con UNA factura propuesta → aprobar', () => assert.equal(grupoDe(item({ confianza: 'baja', aplicaciones: [{ cobroId: 'a' }] })), 'aprobar'));
    test('K04 P · venta nueva por WhatsApp sin factura → aprobar', () => assert.equal(grupoDe(item({}, { ventaNueva: true })), 'aprobar'));
    test('K05 P · sin propuesta pero con candidatas → elegir', () => assert.equal(grupoDe(item({ confianza: 'baja', candidatas: [{ id: 'a' }, { id: 'b' }] })), 'elegir'));
    test('K06 P · ya registrado con su factura → ligar', () => assert.equal(grupoDe(item({ confianza: 'registrado', aplicaciones: [{ cobroId: 'a' }] })), 'ligar'));
    test('K07 C · registrado SIN factura no puede ligarse → no va a «ligar»', () => assert.notEqual(grupoDe(item({ confianza: 'registrado' })), 'ligar'));
    test('K08 P · nada que proponer → sin factura', () => assert.equal(grupoDe(item({})), 'sinFactura'));
    test('K09 C · propuesta incompleta (sin listas) no revienta', () => assert.equal(grupoDe({ propuesta: { confianza: 'media' } }), 'sinFactura'));
    test('K10 C · item sin propuesta no revienta', () => assert.equal(grupoDe({}), 'sinFactura'));
    test('K11 C · item null no revienta', () => assert.equal(grupoDe(null), 'sinFactura'));
    test('K12 P · aplicaciones mandan sobre candidatas', () => assert.equal(grupoDe(item({ aplicaciones: [{ cobroId: 'a' }], candidatas: [{ id: 'a' }, { id: 'b' }] })), 'aprobar'));
    test('K13 P · cada grupo es uno de los cuatro', () => {
        const grupos = new Set(['aprobar', 'elegir', 'sinFactura', 'ligar']);
        for (const c of ['exacta', 'alta', 'media', 'baja', 'registrado', null]) {
            for (const apl of [[], [{ cobroId: 'a' }]]) for (const cand of [[], [{ id: 'a' }]]) {
                assert.ok(grupos.has(grupoDe(item({ confianza: c, aplicaciones: apl, candidatas: cand }))));
            }
        }
    });
});

describe('K · grupoDe con propuestas REALES del motor', () => {
    test('K14 P · correo de una empresa y saldo exacto → aprobar', () => assert.equal(grupoDe(item(motor({ monto: 83300, pagador: 'f@f.cl', fecha: '2026-09-01' }))), 'aprobar'));
    test('K15 P · orden de Flow exacta → aprobar', () => assert.equal(grupoDe(item(motor({ monto: 35700, cobroOrdenId: 'b1' }))), 'aprobar'));
    test('K16 P · no se sabe quién pagó y 2 facturas con ese saldo → elegir', () => assert.equal(grupoDe(item(motor({ monto: 11900 }))), 'elegir'));
    test('K17 P · correo en 2 empresas, ambas con ese saldo → elegir', () => assert.equal(grupoDe(item(motor({ monto: 11900, pagador: 'dos@cd.cl' }))), 'elegir'));
    test('K18 P · ninguna factura calza → sin factura', () => assert.equal(grupoDe(item(motor({ monto: 999999 }))), 'sinFactura'));
    test('K19 P · empresa sin deuda → sin factura', () => assert.equal(grupoDe(item(motor({ monto: 35700, pagador: 'z@z.cl' }))), 'sinFactura'));
    test('K20 P · abono parcial de una empresa → aprobar', () => assert.equal(grupoDe(item(motor({ monto: 20000, pagador: 'b@b.cl' }))), 'aprobar'));
    test('K21 P · paga de más → aprobar con aviso de excedente', () => {
        const p = motor({ monto: 100000, pagador: 'b@b.cl' });
        assert.equal(grupoDe(item(p)), 'aprobar');
        assert.ok(textos(p.motivo).some((t) => t.startsWith('Sobran')));
    });
    test('K22 P · dos empresas con facturas ya pagadas → elegir (no «elige» vacío)', () => {
        const P = (id, e, folio) => ({ id, empresaId: e, empresa: `EMPRESA ${e}`, folio, periodo: '2026-09', monto: 83300, fechaPago: '2026-10-02' });
        const p = proponer({ monto: 83300, pagador: 'dos@cd.cl' }, { cobros: [], correos, yaPagadas: [P('x', 'C', '1'), P('y', 'D', '2')] });
        assert.equal(grupoDe(item(p)), 'elegir');
    });
    test('K23 C · ningún «elige» del motor cae en «sin factura»', () => {
        const pagos = [{ monto: 11900 }, { monto: 11900, pagador: 'dos@cd.cl' }, { monto: 59500 }, { monto: 47600 }, { monto: 12345, pagador: 'e@e.cl' }];
        for (const pago of pagos) {
            const p = motor(pago);
            if (/elige/.test(p.motivo)) assert.notEqual(grupoDe(item(p)), 'sinFactura', p.motivo);
        }
    });
});

describe('K · avisosDe: el motivo en dos o tres palabras', () => {
    test('K24 P · «sobran $47.600.» → «Sobran $47.600» sin el punto final', () => assert.deepEqual(textos('paga $83.300, más que todo lo que debe ($35.700): sobran $47.600.'), ['Sobran $47.600']));
    test('K25 P · monto con millones', () => assert.ok(textos('sobran $1.250.000 por revisar').includes('Sobran $1.250.000')));
    test('K26 P · abono parcial', () => assert.ok(textos('paga $20.000 y su factura más antigua es de $35.700: abono parcial.').includes('Abono parcial')));
    test('K27 P · pago anterior a la factura', () => assert.ok(textos('tiene ese saldo · ojo: el pago es anterior a la factura.').includes('Pagó antes de la factura')));
    test('K28 P · no es la más antigua', () => assert.ok(textos('tiene ese saldo (no es la más antigua: revisa)').includes('No es la más antigua')));
    test('K29 P · no son las más antiguas (combinación)', () => assert.ok(textos('suma exacto las facturas 1, 2 (no son las más antiguas: revisa).').includes('No es la más antigua')));
    test('K30 P · correo en 2 empresas', () => assert.ok(textos('El correo x@y.cl está en 2 empresas: elige.').includes('Correo en 2 empresas')));
    test('K31 P · correo en 3 empresas dice 3', () => assert.ok(textos('El correo x@y.cl está en 3 empresas: elige.').includes('Correo en 3 empresas')));
    test('K32 P · no se sabe quién pagó', () => assert.ok(textos('No se sabe quién pagó y 13 facturas tienen ese saldo ($11.900): elige.').includes('No se sabe quién pagó')));
    test('K33 P · pago adelantado', () => assert.ok(textos('pero no tiene facturas pendientes ni pagadas por ese monto (¿pago adelantado?).').includes('¿Pago adelantado?')));
    test('K34 P · ninguna factura calza', () => assert.ok(textos('Ninguna factura pendiente calza con $83.300 ni con el correo x@y.cl.').includes('Ninguna factura calza')));
    test('K35 P · orden de Flow', () => assert.ok(textos('La orden de Flow es de la factura 1002 y el monto es su saldo.').includes('Orden de Flow')));
    test('K36 P · menciona el folio', () => assert.ok(textos('El pago menciona el N° 1003 y el monto es el saldo de esa factura.').includes('Menciona el folio')));
    test('K37 C · motivo vacío → sin avisos', () => assert.deepEqual(avisosDe(''), []));
    test('K38 C · motivo null o undefined → sin avisos, sin reventar', () => { assert.deepEqual(avisosDe(null), []); assert.deepEqual(avisosDe(undefined), []); });
    test('K39 C · un motivo limpio (alta, sin peros) no inventa avisos', () => assert.deepEqual(textos('El correo f@f.cl es de EMPRESA F y su factura 1006 tiene ese saldo.'), []));
    test('K40 C · «sobran» sin monto no inventa uno', () => assert.ok(!textos('sobran algunos pesos').some((t) => t.startsWith('Sobran'))));
    test('K41 C · no repite un aviso', () => {
        const t = textos('no es la más antigua y no son las más antiguas');
        assert.equal(t.filter((x) => x === 'No es la más antigua').length, 1);
    });
    test('K42 P · cada aviso trae un tono conocido', () => {
        const todos = avisosDe('sobran $1.000 abono parcial anterior a la factura no es la más antigua está en 2 empresas No se sabe quién pagó pago adelantado ninguna factura pendiente calza La orden es menciona el N°');
        assert.equal(todos.length, 10);
        for (const a of todos) assert.ok(['amber', 'slate', 'emerald'].includes(a.tono), a.texto);
    });
});

describe('K · avisosDe con los textos REALES del motor', () => {
    test('K43 P · abono parcial del motor', () => assert.ok(textos(motor({ monto: 20000, pagador: 'b@b.cl' }).motivo).includes('Abono parcial')));
    test('K44 P · no es la más antigua, del motor', () => assert.ok(textos(motor({ monto: 35700, pagador: 'e@e.cl', fecha: '2026-09-01' }).motivo).includes('No es la más antigua')));
    test('K45 P · pagó antes de la factura, del motor', () => assert.ok(textos(motor({ monto: 83300, pagador: 'f@f.cl', fecha: '2026-07-01' }).motivo).includes('Pagó antes de la factura')));
    test('K46 P · correo en 2 empresas, del motor', () => assert.ok(textos(motor({ monto: 11900, pagador: 'dos@cd.cl' }).motivo).includes('Correo en 2 empresas')));
    test('K47 P · no se sabe quién pagó, del motor', () => assert.ok(textos(motor({ monto: 11900 }).motivo).includes('No se sabe quién pagó')));
    test('K48 P · ninguna factura calza, del motor', () => assert.ok(textos(motor({ monto: 999999 }).motivo).includes('Ninguna factura calza')));
    test('K49 P · orden de Flow, del motor', () => assert.ok(textos(motor({ monto: 35700, cobroOrdenId: 'b1' }).motivo).includes('Orden de Flow')));
});

describe('K · la pantalla', () => {
    test('K50 · la bandeja usa la lógica de src/lib y recuerda la vista elegida', () => {
        const src = readFileSync(new URL('../../src/components/bancos/BandejaPagos.jsx', import.meta.url), 'utf8');
        assert.match(src, /import \{ grupoDe, avisosDe, resumenSinFactura, candidatasPorEmpresa \} from '@\/lib\/bandejaPagos'/);
        assert.doesNotMatch(src, /export const grupoDe/);                     // una sola copia de la regla
        assert.match(src, /bancos\.bandeja\.vista/);                           // la vista queda guardada
        assert.doesNotMatch(src, /window\.prompt/);                            // descartar ya no usa prompt()
        assert.match(src, /title=\{p\.motivo\}/);                              // el motivo entero sigue a mano
        assert.doesNotMatch(src, /Confianza \{/);                            // sin el badge «Confianza media» en cada fila
    });
});

// ============================================================================
// SEGUNDA VUELTA · 07-10-2026 · «no se entiende, hazlo más limpio»
// «TELEX SPA» salía cinco veces en la misma fila y «Sin factura» era un
// párrafo por fila. Ahora: las candidatas juntas por empresa, y «sin factura»
// en un título y un detalle.
// ============================================================================
describe('K · resumenSinFactura', () => {
    test('K51 P · cliente sin facturas por ese monto → su nombre y «¿pago adelantado?»', () => {
        const r = resumenSinFactura('El correo cfellay@forsend.cl es de MR. PASTA SPA, pero no tiene facturas pendientes ni pagadas por ese monto (¿pago adelantado?).');
        assert.equal(r.titulo, 'MR. PASTA SPA');
        assert.match(r.detalle, /pago adelantado/i);
    });
    test('K52 P · razón social con comas y puntos se respeta', () => {
        const r = resumenSinFactura('El correo x@y.cl es de COMPAÑÍA DE SOLUCIONES, SERVICIOS Y ARQUITECTURA SPA, pero no tiene facturas pendientes ni pagadas por ese monto (¿pago adelantado?).');
        assert.equal(r.titulo, 'COMPAÑÍA DE SOLUCIONES, SERVICIOS Y ARQUITECTURA SPA');
    });
    test('K53 P · correo en 2 empresas sin facturas → «Correo en 2 empresas»', () => {
        const r = resumenSinFactura('El correo j.jarakern@gmail.com está en 2 empresas y ninguna tiene facturas pendientes ni pagadas por $83.300 (¿pago adelantado o de otra cosa?).');
        assert.equal(r.titulo, 'Correo en 2 empresas');
    });
    test('K54 P · nadie conocido → «Pagador desconocido»', () => {
        assert.equal(resumenSinFactura('Ninguna factura pendiente calza con $83.300 ni con el correo canquen.707@gmail.com.').titulo, 'Pagador desconocido');
    });
    test('K55 P · los textos reales del motor tienen resumen propio (no el genérico)', () => {
        for (const pago of [{ monto: 999999 }, { monto: 35700, pagador: 'z@z.cl' }]) {
            const r = resumenSinFactura(motor(pago).motivo);
            assert.notEqual(r.titulo, 'Sin factura propuesta', motor(pago).motivo);
        }
    });
    test('K56 C · motivo desconocido → genérico con el texto entero, sin perder nada', () => {
        const r = resumenSinFactura('algo nuevo que dice el motor');
        assert.equal(r.titulo, 'Sin factura propuesta');
        assert.equal(r.detalle, 'algo nuevo que dice el motor');
    });
    test('K57 C · null no revienta', () => assert.equal(resumenSinFactura(null).titulo, 'Sin factura propuesta'));
});

describe('K · candidatasPorEmpresa', () => {
    const c = (id, empresaId, empresa, folio) => ({ id, empresaId, empresa, folio });
    test('K58 P · cinco facturas de TELEX → una empresa con cinco facturas', () => {
        const g = candidatasPorEmpresa(['1580', '1463', '1357', '1202', '1083'].map((f, i) => c(`t${i}`, 'T', 'TELEX SPA', f)));
        assert.equal(g.length, 1);
        assert.equal(g[0].empresa, 'TELEX SPA');
        assert.deepEqual(g[0].facturas.map((x) => x.folio), ['1580', '1463', '1357', '1202', '1083']);
    });
    test('K59 P · respeta el orden del motor (la más probable primero)', () => {
        const g = candidatasPorEmpresa([c('1', 'B', 'CASA RITUAL', '1500'), c('2', 'P', 'PARTY CARS', '1338'), c('3', 'B', 'CASA RITUAL', '1387')]);
        assert.deepEqual(g.map((x) => x.empresa), ['CASA RITUAL', 'PARTY CARS']);
        assert.deepEqual(g[0].facturas.map((x) => x.folio), ['1500', '1387']);
    });
    test('K60 P · ocho empresas distintas → ocho grupos de una', () => {
        const g = candidatasPorEmpresa(Array.from({ length: 8 }, (_, i) => c(`${i}`, `E${i}`, `EMPRESA ${i}`, `${1000 + i}`)));
        assert.equal(g.length, 8);
        assert.ok(g.every((x) => x.facturas.length === 1));
    });
    test('K61 C · dos empresas con el MISMO nombre y distinto id no se mezclan', () => {
        const g = candidatasPorEmpresa([c('1', 'A', 'COMERCIAL SPA', '1'), c('2', 'B', 'COMERCIAL SPA', '2')]);
        assert.equal(g.length, 2);
    });
    test('K62 C · lista vacía, null o sin nombre no revientan', () => {
        assert.deepEqual(candidatasPorEmpresa([]), []);
        assert.deepEqual(candidatasPorEmpresa(null), []);
        assert.equal(candidatasPorEmpresa([{ id: 'x' }])[0].empresa, 'Sin nombre');
    });
});
