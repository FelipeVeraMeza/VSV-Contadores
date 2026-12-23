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
import {
    grupoDe, avisosDe, resumenSinFactura, candidatasPorEmpresa, nombrePropio, accionDe, pistaDe, conceptoDe,
    facturasDe, debeDe, cuadre, mesesDe, vaEnBloque,
} from '../../src/lib/bandejaPagos.js';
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
    // 04-11-2026: el aviso debe verse también en las ramas que no son saldo exacto.
    test('K49b P · abono parcial anterior a la factura: las dos etiquetas y «revisar»', () => {
        const prop = motor({ monto: 20000, pagador: 'b@b.cl', fecha: '2026-01-01' });
        const t = textos(prop.motivo);
        assert.ok(t.includes('Abono parcial') && t.includes('Pagó antes de la factura'), t.join(' | '));
        assert.equal(accionDe({ propuesta: prop }), 'revisar');
    });
    test('K49c P · solo el monto y anterior a la factura: se ve la etiqueta', () => {
        const t = textos(motor({ monto: 83300, fecha: '2026-01-01' }).motivo);
        assert.ok(t.includes('Pagó antes de la factura'), t.join(' | '));
    });
    // 27-11-2026 (tarea «REVISAR CONCILIACIÓN FLOW»): franyerson aparecía en
    // «Sugeridos» para MAESTRANZA solo por el monto y pagando antes de la factura.
    test('K49e P · solo el monto y anterior a la factura → «elegir», no «Sugeridos»', () => {
        const prop = motor({ monto: 83300, fecha: '2026-01-01' });
        assert.equal(grupoDe({ propuesta: prop }), 'elegir');
        assert.ok(textos(prop.motivo).includes('Pagó antes de la factura'));
    });
    test('K49f P · solo el monto y posterior a la factura → sigue en «Sugeridos» con «revisar»', () => {
        const prop = motor({ monto: 83300, fecha: '2026-12-01' });
        assert.equal(grupoDe({ propuesta: prop }), 'aprobar');
        assert.equal(accionDe({ propuesta: prop }), 'revisar');
    });
    test('K49d P · posible pago doble: etiqueta en ámbar y va a «elegir», no a vincular', () => {
        const prop = proponer({ monto: 35700, cobroOrdenId: 'yp', fecha: '2026-11-12' }, {
            cobros: [], correos: new Map(),
            yaPagadas: [{ id: 'yp', empresaId: 'Z', empresa: 'Z', folio: '1646', periodo: '2026-10', emision: '2026-10-01', monto: 35700, fechaPago: '2026-11-03' }],
        });
        const aviso = avisosDe(prop.motivo).find((a) => a.texto === 'Posible pago doble');
        assert.equal(aviso?.tono, 'amber');
        assert.equal(grupoDe({ propuesta: prop }), 'elegir');
    });
});

describe('K · la pantalla', () => {
    test('K49e · la bandeja muestra los enlaces por anular y dice cómo hacerlo en Flow', () => {
        const src = readFileSync(new URL('../../src/components/bancos/BandejaPagos.jsx', import.meta.url), 'utf8');
        // 30-11-2026: ahora es un chip de «Orden de la cuenta» que abre la lista.
        assert.match(src, /datos\?\.enlacesPorAnular\?\.length/);
        assert.match(src, /Tus ventas/);
        assert.match(src, /Anular/);
    });
    test('K50 · la bandeja usa la lógica de src/lib y recuerda la vista elegida', () => {
        const src = readFileSync(new URL('../../src/components/bancos/BandejaPagos.jsx', import.meta.url), 'utf8');
        assert.match(src, /from '@\/lib\/bandejaPagos'/);
        // avisosDelPago (11-11-2026) envuelve avisosDe y le suma el aviso de pago doble.
        assert.match(src, /grupoDe, avisosDelPago, resumenSinFactura/);
        assert.doesNotMatch(src, /export const grupoDe/);                     // una sola copia de la regla
        assert.match(src, /bancos\.bandeja\.vista/);                           // la vista queda guardada
        assert.doesNotMatch(src, /window\.prompt/);                            // descartar ya no usa prompt()
        assert.match(src, /\{p\.motivo \|\|/);                                  // el motivo entero sigue a mano (en el detalle)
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

// ============================================================================
// TERCERA VUELTA · 19-10-2026 · «necesito entender a qué corresponde cada plata»
// Felipe: «que periodo, que factura, que correo, que persona viene». Cada fila
// se lee como un recorrido: quién pagó (nombre + correo) → qué decía el pago →
// cómo se supo de quién era → a qué factura y mes de servicio va. Solo lo
// seguro lleva «Aprobar» en verde; lo dudoso dice «Revisar».
// L = casos de esta vuelta. P = a favor · C = en contra.
// ============================================================================
const cobro = (id, extra = {}) => ({ id, empresaId: 'A', empresa: 'EMPRESA A', folio: '1586', periodo: '2026-09', emision: '2026-09-30', vence: '2026-10-05', saldo: 11900, ...extra });

describe('L · nombrePropio', () => {
    test('L01 P · mayúsculas y espacios dobles del CRM → nombre propio', () => assert.equal(nombrePropio('CAMILA XIMENA  SOLEDAD REYES SERRANO'), 'Camila Ximena Soledad Reyes Serrano'));
    test('L02 P · «del», «de la» y «y» quedan en minúscula', () => assert.equal(nombrePropio('LORETO DEL CARMEN DE LA FUENTE Y VARGAS'), 'Loreto del Carmen de la Fuente y Vargas'));
    test('L03 P · tildes y eñes se respetan', () => assert.equal(nombrePropio('JOSÉ MUÑOZ ÁLVAREZ'), 'José Muñoz Álvarez'));
    test('L04 C · una partícula al comienzo va con mayúscula', () => assert.equal(nombrePropio('DE LA CRUZ'), 'De la Cruz'));
    test('L05 C · null, vacío o solo espacios → vacío, sin reventar', () => {
        assert.equal(nombrePropio(null), '');
        assert.equal(nombrePropio(''), '');
        assert.equal(nombrePropio('   '), '');
    });
});

describe('L · accionDe: el botón de cada fila', () => {
    test('L06 P · orden de Flow exacta, sin avisos → Aprobar', () => assert.equal(accionDe(item(motor({ monto: 35700, cobroOrdenId: 'b1' }))), 'aprobar'));
    test('L07 P · cliente identificado y su factura más antigua → Aprobar', () => assert.equal(accionDe(item(motor({ monto: 83300, pagador: 'f@f.cl', fecha: '2026-09-01' }))), 'aprobar'));
    test('L08 C · pagó antes de la factura → Revisar, no Aprobar', () => assert.equal(accionDe(item(motor({ monto: 83300, pagador: 'f@f.cl', fecha: '2026-07-01' }))), 'revisar'));
    test('L09 C · abono parcial → Revisar', () => assert.equal(accionDe(item(motor({ monto: 20000, pagador: 'b@b.cl' }))), 'revisar'));
    test('L10 C · sobra plata → Revisar', () => assert.equal(accionDe(item(motor({ monto: 100000, pagador: 'b@b.cl' }))), 'revisar'));
    test('L11 C · no es la más antigua → Revisar', () => assert.equal(accionDe(item(motor({ monto: 35700, pagador: 'e@e.cl', fecha: '2026-09-01' }))), 'revisar'));
    test('L12 C · solo calza el monto (una factura) → Revisar', () => assert.equal(accionDe(item(motor({ monto: 83300 }))), 'revisar'));
    test('L13 P · varias facturas posibles → Elegir factura', () => assert.equal(accionDe(item(motor({ monto: 11900 }))), 'elegir'));
    test('L14 P · nada calza → Buscar', () => assert.equal(accionDe(item(motor({ monto: 999999 }))), 'buscar'));
    test('L15 P · ya pagada a mano → Vincular', () => assert.equal(accionDe(item({ confianza: 'registrado', aplicaciones: [{ cobroId: 'a' }] })), 'vincular'));
    test('L16 P · venta nueva por WhatsApp → Aprobar (verificar)', () => assert.equal(accionDe(item({}, { ventaNueva: true })), 'aprobar'));
    test('L17 C · «alta» pero con excedente → Revisar', () => assert.equal(accionDe(item({ confianza: 'alta', aplicaciones: [{ cobroId: 'a' }], excedente: 500 })), 'revisar'));
    test('L18 C · item vacío o null → Buscar, sin reventar', () => { assert.equal(accionDe({}), 'buscar'); assert.equal(accionDe(null), 'buscar'); });
    test('L19 P · ninguna propuesta del motor queda sin acción conocida', () => {
        const validas = new Set(['aprobar', 'revisar', 'elegir', 'buscar', 'vincular']);
        for (const pago of [{ monto: 11900 }, { monto: 83300 }, { monto: 999999 }, { monto: 20000, pagador: 'b@b.cl' }, { monto: 35700, cobroOrdenId: 'b1' }, { monto: 11900, pagador: 'dos@cd.cl' }]) {
            assert.ok(validas.has(accionDe(item(motor(pago)))), JSON.stringify(pago));
        }
    });
});

describe('L · pistaDe: cómo se supo de quién era', () => {
    test('L20 P · orden de Flow', () => assert.equal(pistaDe(item(motor({ monto: 35700, cobroOrdenId: 'b1' }))).clave, 'orden'));
    test('L21 P · correo del cliente', () => assert.equal(pistaDe(item(motor({ monto: 83300, pagador: 'f@f.cl' }))).clave, 'correo'));
    test('L22 P · correo en 2 empresas también es «correo»', () => assert.equal(pistaDe(item(motor({ monto: 11900, pagador: 'dos@cd.cl' }))).clave, 'correo'));
    test('L23 P · solo el monto', () => assert.equal(pistaDe(item(motor({ monto: 11900 }))).clave, 'monto'));
    test('L24 P · número de factura en la glosa', () => assert.equal(pistaDe(item(motor({ monto: 35700, texto: 'pago factura 1002' }))).clave, 'folio'));
    test('L25 P · enlace de una factura ya pagada + correo → lo dice (caso APRENDIZAJE ACTIVO 11-10)', () => {
        const pi = pistaDe(item(motor({ monto: 83300, pagador: 'f@f.cl', cobroOrdenId: 'ya-no-esta' })));
        assert.equal(pi.clave, 'correo');
        assert.match(pi.texto, /ya pagada/);
    });
    test('L26 P · venta por WhatsApp', () => assert.equal(pistaDe(item({}, { ventaNueva: true })).clave, 'whatsapp'));
    test('L27 C · nada lo identifica', () => assert.equal(pistaDe(item(motor({ monto: 999999 }))).clave, 'ninguna'));
    test('L28 C · null no revienta', () => assert.equal(pistaDe(null).clave, 'ninguna'));
});

describe('L · conceptoDe: qué decía el pago', () => {
    test('L29 P · enlace de cobro → número de factura y mes', () => {
        const c = conceptoDe({ origen: 'flow', tipo: 'cobro', detalle: 'Factura N° 1380 · agosto de 2026 · APRENDIZAJE ACTIVO SPA' });
        assert.equal(c.titulo, 'Enlace de la factura 1380');
        assert.equal(c.detalle, 'agosto de 2026');
        assert.equal(c.folio, '1380');
    });
    test('L30 P · botón de la web → dice que no indica la factura', () => {
        const c = conceptoDe({ origen: 'flow', tipo: 'historico', detalle: '1 unidad de SERVICIOS SIMPLE PYME' });
        assert.equal(c.titulo, 'Botón de pago de la web');
        assert.match(c.detalle, /No dice qué factura/);
    });
    test('L31 P · venta por WhatsApp', () => assert.equal(conceptoDe({ origen: 'flow', tipo: 'whatsapp', detalle: 'Plan GO' }).titulo, 'Venta por WhatsApp'));
    test('L32 P · enlace creado a mano', () => assert.equal(conceptoDe({ origen: 'flow', tipo: 'manual', detalle: 'Renta 2026' }).titulo, 'Enlace creado a mano'));
    test('L33 P · transferencia → glosa y documento', () => {
        const c = conceptoDe({ origen: 'banco', detalle: 'Abono Cuenta BCI', documento: '123' });
        assert.equal(c.titulo, 'Transferencia');
        assert.equal(c.detalle, 'Abono Cuenta BCI · doc. 123');
    });
    test('L34 C · transferencia sin glosa → «Sin glosa»', () => assert.equal(conceptoDe({ origen: 'banco' }).detalle, 'Sin glosa'));
    test('L35 C · pago histórico sin tipo pero con el texto del botón → igual se reconoce', () => assert.equal(conceptoDe({ origen: 'flow', detalle: '1 unidad de SERVICIOS SIMPLE PYME' }).titulo, 'Botón de pago de la web'));
    test('L36 C · Flow sin nada → «Pago por Flow»', () => assert.equal(conceptoDe({ origen: 'flow' }).titulo, 'Pago por Flow'));
    test('L37 C · el asunto que generamos (enlaceDeCobro) sigue calzando con la regla', () => {
        const src = readFileSync(new URL('../../src/services/flow/pagosFlow.js', import.meta.url), 'utf8');
        assert.match(src, /asunto: `Factura N° \$\{c\.folio\}/);
    });
});

describe('L · facturasDe, debeDe, cuadre y mesesDe', () => {
    test('L38 P · la propuesta va primero y marcada; las otras candidatas después', () => {
        const a = cobro('a'); const b = cobro('b', { folio: '1600' });
        const f = facturasDe(item({ aplicaciones: [{ cobroId: 'a', monto: 11900, cobro: a }], candidatas: [b, a] }));
        assert.deepEqual(f.map((x) => [x.id, x.propuesta]), [['a', true], ['b', false]]);
    });
    test('L39 C · no repite la propuesta aunque también venga en candidatas', () => {
        const a = cobro('a');
        assert.equal(facturasDe(item({ aplicaciones: [{ cobroId: 'a', monto: 1, cobro: a }], candidatas: [a, a] })).length, 1);
    });
    test('L40 C · aplicación sin datos de la factura se omite, sin reventar', () => assert.deepEqual(facturasDe(item({ aplicaciones: [{ cobroId: 'x', monto: 1, cobro: null }] })), []));
    test('L41 P · debe: saldo si está pendiente, total si ya se pagó', () => {
        assert.equal(debeDe(cobro('a', { saldo: 5000 })), 5000);
        assert.equal(debeDe({ pagada: true, saldo: 0, monto: 35700 }), 35700);
    });
    test('L42 P · cuadre exacto, con tolerancia de $1 del IVA', () => {
        assert.equal(cuadre(11900, [cobro('a')]).tipo, 'exacto');
        assert.equal(cuadre(59499, [cobro('a', { saldo: 59500 })]).tipo, 'exacto');
    });
    test('L43 P · paga menos → abono parcial con lo que falta', () => assert.deepEqual(cuadre(10000, [cobro('a')]), { tipo: 'parcial', dif: 1900, debe: 11900 }));
    test('L44 P · paga más → sobra', () => assert.deepEqual(cuadre(107100, [cobro('a', { saldo: 35700 }), cobro('b', { saldo: 35700 })]), { tipo: 'sobra', dif: 35700, debe: 71400 }));
    test('L45 C · sin facturas elegidas → «nada»', () => assert.equal(cuadre(11900, []).tipo, 'nada'));
    test('L46 P · meses de servicio de las facturas involucradas, sin repetir', () => {
        const it = item({ aplicaciones: [{ cobroId: 'a', monto: 1, cobro: cobro('a') }], candidatas: [cobro('b', { periodo: '2026-08' }), cobro('c')] });
        assert.deepEqual(mesesDe(it).sort(), ['2026-08', '2026-09']);
    });
});

describe('L · la pantalla y el servidor', () => {
    const pantalla = readFileSync(new URL('../../src/components/bancos/BandejaPagos.jsx', import.meta.url), 'utf8');
    const servidor = readFileSync(new URL('../../src/services/flow/pagosFlow.js', import.meta.url), 'utf8');
    // 30-11-2026: «Qué decía el pago» pasó al detalle (en las transferencias repetía
    // la glosa tres veces); la fila muestra quién pagó, la factura y el mes de servicio.
    test('L47 P · cada fila muestra quién pagó, a qué factura va y el mes de servicio', () => {
        for (const t of ['Quién pagó', 'Factura', 'servicio ', 'pagadorDeGlosa']) assert.ok(pantalla.includes(t), t);
    });
    test('L48 P · el detalle explica el pago, quién es y por qué esa factura, con su vencimiento', () => {
        for (const t of ['1 · El pago', '2 · Quién pagó', '3 · Por qué esta factura', 'Vence', 'Emitida', 'Servicio']) assert.ok(pantalla.includes(t), t);
    });
    test('L49 C · el verde lleno solo para lo seguro: lo dudoso abre el detalle («Revisar»)', () => {
        assert.match(pantalla, /revisar: <button[^>]*onClick=\{abrir\}/);
        assert.doesNotMatch(pantalla, /revisar: <button[^>]*BTN\.primario/);
    });
    test('L50 P · el servidor manda nombre, empresas del correo y tipo de pago', () => {
        assert.match(servidor, /export async function nombresPorCorreo/);
        for (const t of ['pagadorNombre', 'empresasPagador', 'tipo: p.origen']) assert.ok(servidor.includes(t), t);
    });
});

// 22-12-2026 · Con el filtro en Flow, «Aprobar los 3 seguros» contaba 3
// transferencias del banco que no se veían, y esas eran las que aprobaba.
describe('K · en bloque: solo lo seguro y solo lo que se ve', () => {
    const alta = (extra = {}) => item({ confianza: 'alta', motivo: 'ok', aplicaciones: [{ cobroId: 'a', monto: 35700 }] }, extra);
    test('P · alta sin avisos entra', () => assert.equal(vaEnBloque(alta()), true));
    test('C · un posible pago doble de Flow no entra aunque la confianza sea alta', () =>
        assert.equal(vaEnBloque(alta({ posibleDoble: { minutos: 376, orden: 'X' } })), false));
    test('C · media, con aviso del banco, de contratos o sin factura: no entra', () => {
        assert.equal(vaEnBloque(item({ confianza: 'media', aplicaciones: [{ cobroId: 'a' }] })), false);
        assert.equal(vaEnBloque(alta({ avisosBanco: [{ texto: 'Cliente de baja', tono: 'amber' }] })), false);
        assert.equal(vaEnBloque(alta({ contratos: { ids: ['1'] } })), false);
        assert.equal(vaEnBloque(item({}, { ventaNueva: true })), false);
    });
    test('P · los botones en bloque de las pantallas mandan los pagos que muestran', () => {
        const leer = (r) => readFileSync(new URL(`../../${r}`, import.meta.url), 'utf8');
        const b = leer('src/components/bancos/BandejaPagos.jsx');
        assert.match(b, /aprobarEnBloqueApi\(sid, 'aprobables', idsDe\(seguros\)\)/);
        assert.match(b, /aprobarEnBloqueApi\(sid, 'registrados', idsDe\(lista\)\)/);
        assert.match(leer('src/components/facturacion/cobranza/CobranzaControl.jsx'), /aprobarEnBloqueApi\(sessionId, 'aprobables', sug\)/);
    });
    test('P · El pago anterior a la factura ofrece las pagadas a mano sin pago asociado', () => {
        const Y = (id, folio, periodo, emision, fechaPago) => ({ id, empresaId: 'L', empresa: 'CLIENTE QA', folio, periodo, emision, fechaPago, monto: 35700 });
        const p = proponer({ monto: 35700, pagador: 'l@l.cl', fecha: '2026-10-29' }, {
            cobros: [{ id: 'n', empresaId: 'L', empresa: 'CLIENTE QA', folio: '1786', periodo: '2026-11', emision: '2026-11-28', saldo: 35700 }],
            correos: new Map([['l@l.cl', new Set(['L'])]]),
            yaPagadas: [Y('s', '1433', '2026-08', '2026-08-28', '2026-09-28'), Y('j', '1320', '2026-07', '2026-07-29', '2026-08-17'), Y('d', '1900', '2026-12', '2026-12-01', '2026-12-02')],
        });
        assert.equal(p.confianza, 'media');
        assert.deepEqual(p.candidatas, ['j', 's', 'n'], 'la emitida después del pago no se ofrece');
        assert.match(p.motivo, /sin pago asociado: 1320, 1433/);
        assert.ok(textos(p.motivo).includes('Pagó antes de la factura'));
    });
});
