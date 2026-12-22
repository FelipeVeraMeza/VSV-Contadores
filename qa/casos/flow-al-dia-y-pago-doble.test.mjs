// ============================================================================
// FLOW AL DÍA Y PAGO DOBLE · 11-11-2026
// ----------------------------------------------------------------------------
// Simple Pyme, 13:50: «estoy revisando flow, busco y no sale». El cliente
// (claudioponce.l@gmail.com) pagó $11.900 por el botón de la web a las 10:03 y
// otra vez a las 10:07. En «Marcar pagada» no aparecía ninguno: el botón de la
// web no avisa y la pasada automática era solo a las 07:00. Y nada advertía que
// eran DOS pagos iguales por una factura de $11.900.
//
// Arreglo:
//   · pasada rápida cada 30 min (ayer y hoy) además de la de las 07:00;
//   · «Marcar pagada» le pregunta a Flow en el momento si nada calza;
//   · aviso de posible pago doble en el diálogo y en la bandeja.
// Todo con dependencias falsas: ni Flow ni la base se tocan.
// D = esta mejora. P = a favor · C = en contra.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import cron from 'node-cron';
import {
    pasadaFlow, estadoSincronizacionFlow, anotarPasada, DIAS_RAPIDA, HORARIO_RAPIDO, HORARIO, CADA,
} from '../../src/utils/sincronizacionFlow.js';
import { pagosGemelos, textoPagoDoble, HORAS_PAGO_DOBLE } from '../../src/lib/pagoDeCobro.js';
import { avisosDelPago, textoAutomatico } from '../../src/lib/bandejaPagos.js';

const leer = (ruta) => readFileSync(new URL(`../../${ruta}`, import.meta.url), 'utf8');
const ORG = 'e5815fad-7ecb-4903-a28c-0c2188583e24';

const pago = (id, extra = {}) => ({
    id, pagador: 'claudioponce.l@gmail.com', monto: 11900, at: '2026-11-11T13:03:00Z', orden: `ORD-${id}`, ligado: false, ...extra,
});

describe('D · pago doble: cuándo se avisa', () => {
    test('D01 P · el caso real: mismo correo, mismo monto, 4 minutos → los dos se marcan', () => {
        const g = pagosGemelos([pago('a'), pago('b', { at: '2026-11-11T13:07:00Z' })]);
        assert.equal(g.size, 2);
        assert.equal(g.get('a').orden, 'ORD-b');
        assert.equal(g.get('b').orden, 'ORD-a');
        assert.equal(g.get('a').minutos, 4);
    });
    test('D02 P · el correo no distingue mayúsculas ni espacios', () => {
        const g = pagosGemelos([pago('a'), pago('b', { pagador: '  ClaudioPonce.L@Gmail.com ', at: '2026-11-11T13:30:00Z' })]);
        assert.equal(g.size, 2);
    });
    test('D03 P · el monto como texto de la base («11900.00») cuenta igual', () => {
        assert.equal(pagosGemelos([pago('a', { monto: '11900.00' }), pago('b', { monto: 11900 })]).size, 2);
    });
    test('D04 P · justo en el límite de 48 h todavía avisa', () => {
        assert.equal(pagosGemelos([pago('a'), pago('b', { at: '2026-11-13T13:03:00Z' })]).size, 2);
    });
    test('D05 C · un minuto pasado el límite ya no (el pago del mes siguiente no es doble)', () => {
        assert.equal(pagosGemelos([pago('a'), pago('b', { at: '2026-11-13T13:04:00Z' })]).size, 0);
    });
    test('D06 C · el mismo cliente pagando mes a mes NO es pago doble', () => {
        assert.equal(pagosGemelos([pago('a', { at: '2026-10-11T13:00:00Z' }), pago('b')]).size, 0);
    });
    test('D07 C · mismo correo, otro monto → no', () => {
        assert.equal(pagosGemelos([pago('a'), pago('b', { monto: 35700 })]).size, 0);
    });
    test('D08 C · mismo monto, otra persona → no', () => {
        assert.equal(pagosGemelos([pago('a'), pago('b', { pagador: 'otra@persona.cl' })]).size, 0);
    });
    test('D09 C · sin correo no se juzga («sin datos» no es la misma persona)', () => {
        assert.equal(pagosGemelos([pago('a', { pagador: null }), pago('b', { pagador: '' })]).size, 0);
    });
    test('D10 C · fecha ilegible o monto cero → se ignora, no revienta', () => {
        assert.equal(pagosGemelos([pago('a', { at: 'nunca' }), pago('b'), pago('c', { monto: 0 })]).size, 0);
    });
    test('D11 C · lista vacía, null o un solo pago → nada', () => {
        assert.equal(pagosGemelos([]).size, 0);
        assert.equal(pagosGemelos(undefined).size, 0);
        assert.equal(pagosGemelos([pago('a')]).size, 0);
    });
    test('D12 P · con tres pagos iguales, cada uno apunta al más cercano', () => {
        const g = pagosGemelos([
            pago('a', { at: '2026-11-11T10:00:00Z' }), pago('b', { at: '2026-11-11T10:05:00Z' }), pago('c', { at: '2026-11-11T18:00:00Z' }),
        ]);
        assert.equal(g.get('a').orden, 'ORD-b');
        assert.equal(g.get('c').orden, 'ORD-b');
    });
    test('D13 P · dice si el gemelo ya está ligado a una factura', () => {
        const g = pagosGemelos([pago('a', { ligado: true }), pago('b', { at: '2026-11-11T13:07:00Z' })]);
        assert.equal(g.get('b').ligado, true);
        assert.equal(g.get('a').ligado, false);
    });
    test('D14 P · la ventana es de 48 h', () => assert.equal(HORAS_PAGO_DOBLE, 48));
});

describe('D · el texto del aviso', () => {
    test('D15 P · minutos', () => assert.match(textoPagoDoble({ minutos: 4, orden: 'X1' }), /4 min de diferencia \(orden X1\): posible pago doble$/));
    test('D16 P · horas', () => assert.match(textoPagoDoble({ minutos: 360 }), /6 h de diferencia/));
    test('D17 P · si el otro ya está ligado, lo dice', () => assert.match(textoPagoDoble({ minutos: 4, ligado: true }), /ese ya está ligado a una factura/));
    test('D18 C · sin gemelo → texto vacío', () => assert.equal(textoPagoDoble(null), ''));
});

describe('D · la etiqueta en la bandeja', () => {
    test('D19 P · un pago con gemelo lleva «Posible pago doble» con el detalle al pasar el mouse', () => {
        const a = avisosDelPago({ propuesta: { motivo: '' }, posibleDoble: { minutos: 4, orden: 'X1' } });
        assert.equal(a[0].texto, 'Posible pago doble');
        assert.equal(a[0].tono, 'amber');
        assert.match(a[0].titulo, /orden X1/);
    });
    test('D20 C · si el motor ya lo dijo, no sale dos veces', () => {
        const a = avisosDelPago({ propuesta: { motivo: 'ya figuraba pagada el 2026-11-11, antes de este pago: posible pago doble.' }, posibleDoble: { minutos: 4 } });
        assert.equal(a.filter((x) => x.texto === 'Posible pago doble').length, 1);
    });
    test('D21 C · sin gemelo, igual que antes', () => {
        assert.deepEqual(avisosDelPago({ propuesta: { motivo: 'sobran $1.000.' } }).map((x) => x.texto), ['Sobran $1.000']);
    });
    test('D22 C · un ítem sin propuesta no revienta', () => assert.deepEqual(avisosDelPago({}), []));
});

describe('D · Flow cada 30 minutos', () => {
    const falso = (extra = {}) => {
        const llamadas = [];
        return {
            llamadas,
            deps: {
                configurado: () => true, organizacion: async () => ORG, hoy: () => '2026-11-11',
                ahora: () => new Date('2026-11-11T16:30:00Z'), bitacora: () => async () => {},
                sincronizar: async (a) => { llamadas.push(a); return { dias: 2, leidos: 2, nuevos: 2, pagados: 2 }; },
                ...extra,
            },
        };
    };
    test('D23 P · la pasada rápida trae ayer y hoy', async () => {
        const { deps, llamadas } = falso();
        await pasadaFlow({ ...deps, dias: DIAS_RAPIDA });
        assert.deepEqual(llamadas, [{ organizacionId: ORG, desde: '2026-11-10', hasta: '2026-11-11' }]);
    });
    test('D24 P · sin decir días sigue siendo la de 7 (la de las 07:00)', async () => {
        const { deps, llamadas } = falso();
        await pasadaFlow(deps);
        assert.equal(llamadas[0].desde, '2026-11-05');
    });
    test('D25 P · cada 30 min de 08:00 a 21:30 y la expresión es válida', () => {
        assert.equal(HORARIO_RAPIDO, '*/30 8-21 * * *');
        assert.ok(cron.validate(HORARIO_RAPIDO));
        assert.equal(HORARIO, '0 7 * * *');
    });
    test('D26 P · se programa en hora de Chile y se detiene junto con la otra', () => {
        const f = leer('src/utils/sincronizacionFlow.js');
        assert.match(f, /cron\.schedule\(HORARIO_RAPIDO, \(\) => \{ pasadaFlow\(\{ dias: DIAS_RAPIDA \}\); \}, \{ timezone: 'America\/Santiago' \}\)/);
        assert.match(f, /tareaRapida\?\.stop\?\.\(\); tareaRapida = null;/);
    });
    test('D27 P · el estado lo cuenta y la bandeja lo dice', () => {
        assert.equal(estadoSincronizacionFlow().cada, CADA);
        const t = textoAutomatico({ activa: true, cada: CADA, ultima: { at: '2026-11-11T16:30:00Z', nuevos: 2 } }, '2026-11-11');
        assert.match(t.texto, /^Flow se trae solo cada 30 min de 08:00 a 22:00 \(y completo a las 07:00\) · última vez hoy 13:30: 2 pagos nuevos$/);
    });
    test('D28 C · un servidor viejo sin `cada` sigue mostrando «cada día a las 07:00»', () => {
        const t = textoAutomatico({ activa: true, horario: '07:00', ultima: { at: '2026-11-11T10:00:00Z', nuevos: 0 } }, '2026-11-11');
        assert.match(t.texto, /^Flow se trae solo cada día a las 07:00/);
    });
    test('D29 P · traer a mano también cuenta como «última vez»', () => {
        anotarPasada({ desde: '2026-11-09', hasta: '2026-11-11', leidos: 3, nuevos: 2, pagados: 2 }, new Date('2026-11-11T16:53:00Z'));
        const u = estadoSincronizacionFlow().ultima;
        assert.equal(u.at, '2026-11-11T16:53:00.000Z');
        assert.equal(u.nuevos, 2);
        assert.equal(u.error, null);
    });
});

describe('D · «Marcar pagada» le pregunta a Flow', () => {
    const modal = leer('src/components/facturacion/modals/RegistrarPagoCobro.jsx');
    const ctrl = leer('src/controllers/flow.controllers.js');
    test('D30 P · si eligió Flow y nada calza, consulta sola, una vez por diálogo', () => {
        assert.match(modal, /if \(!cargando && origen === 'flow' && !sugerencia && !yaPregunto\.current\) traerDeFlow\(true\)/);
        assert.match(modal, /yaPregunto\.current = true;/);
    });
    test('D31 P · hay botón para consultar a mano', () => assert.match(modal, /onClick=\{\(\) => traerDeFlow\(false\)\}/));
    test('D32 P · pide los últimos 3 días, marcado como «desde Marcar pagada»', () => {
        assert.match(modal, /const DIAS_FLOW_AHORA = 3;/);
        assert.match(modal, /sincronizarFlowApi\(sessionId, sumarDias\(hoy, -\(DIAS_FLOW_AHORA - 1\)\), hoy, \{ desdeMarcarPagada: true \}\)/);
    });
    test('D33 C · lo que la persona ya eligió no se pisa al recargar', () => assert.match(modal, /setElegido\(\(e\) => e \|\| d\.sugerido\.flow\)/));
    test('D34 C · la consulta automática sin novedades no llena la bitácora', () => {
        assert.match(ctrl, /if \(!req\.body\?\.desdeMarcarPagada \|\| r\.nuevos \|\| r\.pagados\)/);
    });
    test('D35 P · el botón actualiza la «última vez» de la bandeja', () => assert.match(ctrl, /anotarPasada\(\{ desde, hasta, \.\.\.r \}\)/));
    test('D36 P · cada fila de Flow muestra el aviso de pago doble', () => {
        // La fila se mudó a su propio archivo (FilaPago.jsx).
        assert.match(leer('src/components/facturacion/modals/FilaPago.jsx'), /c\.posibleDoble && \(/);
        assert.match(modal, /import FilaPago/);
    });
});
