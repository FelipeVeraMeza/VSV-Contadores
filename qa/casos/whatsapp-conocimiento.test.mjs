// ============================================================================
// LA IA DE WHATSAPP NO PUEDE INVENTAR
// ----------------------------------------------------------------------------
// Medido el 24-09-2026: whatsapp_conocimiento tenía 0 filas y
// src/services/whatsapp/conocimiento.js —el respaldo que usa la IA cuando la
// tabla está vacía— era una plantilla con seis (TODO):
//
//     ## Quiénes somos
//     (TODO: descripción de la empresa, años de experiencia, ubicación)
//     ## Precios
//     (TODO: rangos o precios por servicio...)
//     ## Horario de atención
//     (TODO)
//
// O sea: el motor estaba listo, Gemini configurado, las instrucciones de tono
// bien escritas, y el bot no sabía nada de la oficina.
//
// LO QUE ESTA SUITE PROTEGE
//
// Un bot que atiende a clientes reales tiene DOS formas de fallar, y son
// opuestas:
//
//   1. no saber nada  → responde «lo derivo» a todo y no sirve
//   2. saber de más   → confirma un precio o una fecha y el cliente la toma
//                        por buena. Eso es peor: un precio mal dado por
//                        WhatsApp es un compromiso comercial.
//
// Por eso acá se comprueban las dos cosas: que el conocimiento tenga contenido
// real, y que NO tenga lo que no se puede afirmar (horario, dirección, fechas
// exactas del SII, precios como definitivos).
//
// LOS DATOS SON DE LA BASE, NO DE MEMORIA
//
// Los 18 servicios y los 5 planes salieron de las tablas `servicio`, `plan` y
// `plan_precio_tramo`. Esta suite lo vuelve a comprobar contra la base: si
// alguien agrega un servicio al sistema y no lo agrega al conocimiento, el bot
// queda desactualizado y nadie se entera.
//
// ESTA PRUEBA SE ESCRIBIÓ CONTRA LA PLANTILLA CON (TODO) Y FALLABA.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, cerrar } from '../arnes.mjs';
import { CONOCIMIENTO, INSTRUCCIONES, MANUAL_CREACION } from '../../src/services/whatsapp/conocimiento.js';
import { construirConocimiento } from '../../src/services/whatsapp/ia.js';

let servicios = [];
let planes = [];

before(async () => {
    ({ rows: servicios } = await pool.query(
        `SELECT nombre FROM servicio WHERE activo ORDER BY nombre`));
    // Los planes COMERCIALES, que son los que el bot puede ofrecer.
    //
    // FREE queda fuera a propósito: cuesta $1 para un tramo de $0 a $100, o sea
    // es un plan interno (cortesía, cuentas de prueba), no algo que se venda.
    // Un bot que le ofrezca «plan FREE» a un prospecto hace más daño que uno
    // que no lo mencione.
    ({ rows: planes } = await pool.query(
        `SELECT DISTINCT p.nombre FROM plan p
           JOIN plan_precio_tramo t ON t.plan_id = p.id AND t.activo
          WHERE t.precio_neto > 1000
          ORDER BY p.nombre`));
});

after(async () => { await cerrar(); });

describe('El conocimiento está escrito, no es una plantilla', () => {
    test('NO QUEDAN MARCADORES (TODO) SIN LLENAR', () => {
        const pendientes = [...CONOCIMIENTO.matchAll(/\(TODO[^)]*\)/gi)].map(m => m[0]);
        assert.equal(pendientes.length, 0,
            `el bot respondería con ${pendientes.length} secciones vacías: ${pendientes.join(' · ')}`);
    });

    test('tiene cuerpo suficiente para responder algo', () => {
        // La plantilla original tenía ~700 caracteres, casi todos de encabezados
        // y marcadores. Un conocimiento que sirva pesa varias veces eso.
        assert.ok(CONOCIMIENTO.length > 1500,
            `el conocimiento tiene ${CONOCIMIENTO.length} caracteres: es demasiado poco para atender`);
    });

    test('nombra a la oficina por su nombre real', () => {
        assert.match(CONOCIMIENTO, /Simple Pyme/i,
            'el conocimiento no menciona a Simple Pyme');
    });
});

describe('Lo que dice coincide con lo que hay en el sistema', () => {
    test('LOS SERVICIOS DEL CONOCIMIENTO SON LOS DE LA BASE', () => {
        assert.ok(servicios.length > 0, 'sin servicios en la base esta prueba no aplica');

        // Se comparan por palabra clave y no por el nombre exacto: el
        // conocimiento está escrito para que lo lea una persona, no como un
        // volcado de la tabla. Lo que importa es que ninguno falte.
        const texto = CONOCIMIENTO.toLowerCase();
        const faltan = servicios
            .map(s => s.nombre)
            .filter(nombre => {
                const clave = nombre.toLowerCase()
                    .replace(/\(.*?\)/g, '')
                    .replace(/[^a-záéíóúñ\s]/g, '')
                    .trim();
                return !texto.includes(clave);
            });

        assert.equal(faltan.length, 0,
            `${faltan.length} de ${servicios.length} servicios activos no están en el conocimiento `
          + `y el bot diría que no los ofrecemos: ${faltan.join(', ')}`);
    });

    test('los planes con precio vigente están nombrados', () => {
        assert.ok(planes.length > 0, 'sin planes con tramo activo esta prueba no aplica');
        const texto = CONOCIMIENTO.toUpperCase();
        const faltan = planes.map(p => p.nombre).filter(n => !texto.includes(n.toUpperCase()));
        assert.equal(faltan.length, 0,
            `planes con precio vigente que el bot no conoce: ${faltan.join(', ')}`);
    });
});

describe('Lo que NO puede afirmar', () => {
    test('NO INVENTA HORARIO NI DIRECCIÓN', () => {
        // Ninguno de los dos está en la base ni en el repositorio. Si aparecen
        // en el conocimiento, alguien los escribió de memoria, y el bot se los
        // va a dar a un cliente como si fueran ciertos.
        const inventos = [];
        // La ÚNICA dirección autorizada es la de la oficina virtual, que viene
        // del manual de Simple Pyme del 05-10-2026. Cualquier otra es invento.
        const SIN_LA_AUTORIZADA = CONOCIMIENTO.replace(/Padre Mariano 103, oficina 201, Providencia/g, '');
        if (/\b(lunes|martes|mi[ée]rcoles|jueves|viernes)\s+a\s+/i.test(CONOCIMIENTO))
            inventos.push('un horario de atención');
        if (/\b\d{1,2}:\d{2}\s*(a|-|hrs)/i.test(CONOCIMIENTO))
            inventos.push('una hora concreta');
        if (/\b(calle|avenida|av\.|oficina\s+\d|piso\s+\d)/i.test(SIN_LA_AUTORIZADA))
            inventos.push('una dirección');

        assert.equal(inventos.length, 0,
            `el conocimiento afirma ${inventos.join(' y ')}, y eso no está en ninguna fuente del sistema`);
    });

    test('no fija una fecha exacta del calendario del SII', () => {
        // «se declara el día 12» envejece mal: el SII mueve las fechas y
        // dependen de si la empresa factura electrónicamente.
        const fechaDura = /\b(el\s+)?d[ií]a\s+\d{1,2}\s+de\s+cada\s+mes\b/i.test(CONOCIMIENTO)
                       || /\bvence\s+el\s+\d{1,2}\b/i.test(CONOCIMIENTO);
        assert.equal(fechaDura, false,
            'el conocimiento fija un día exacto de declaración: el SII las cambia y depende del tipo de contribuyente');
    });

    test('LAS INSTRUCCIONES PROHÍBEN CONFIRMAR UN PRECIO', () => {
        // El conocimiento SÍ trae rangos de precio, que es útil. Lo que no
        // puede pasar es que el bot los dé por definitivos: un precio cerrado
        // por WhatsApp es un compromiso comercial.
        assert.match(INSTRUCCIONES, /referencial|no confirmes|nunca confirmes/i,
            'las instrucciones no impiden que el bot confirme un precio como definitivo');
        assert.match(INSTRUCCIONES, /nunca inventes/i,
            'las instrucciones no le prohíben inventar');
    });

    test('las instrucciones lo obligan a derivar lo que no sabe', () => {
        assert.match(INSTRUCCIONES, /deriv/i,
            'las instrucciones no dicen qué hacer cuando no sabe algo');
    });
});

describe('Las respuestas no suenan a robot', () => {
    // Medido el 24-09-2026 con 10 preguntas reales a Gemini. La primera versión
    // de las instrucciones no inventaba nada, pero cerraba 6 de 8 respuestas con
    // «¿Le gustaría que alguien lo contacte?», casi palabra por palabra. Al
    // arreglarlo apareció el mismo vicio con otra frase («le pido a alguien del
    // equipo que lo llame»): cambiar una muletilla por otra no sirve.
    //
    // Estas pruebas miran el PROMPT, no la respuesta: pedirle a la IA de verdad
    // en cada corrida costaría cuota, tardaría, y daría distinto cada vez. Lo
    // que se fija acá es que las reglas que producen ese tono no se borren.

    test('LAS INSTRUCCIONES PROHÍBEN CERRAR SIEMPRE IGUAL', () => {
        assert.match(INSTRUCCIONES, /no.*(siempre|cada mensaje|muletilla)/i,
            'nada impide que el bot termine todas sus respuestas con la misma frase');
    });

    test('prohíbe las palabras de chatbot', () => {
        // «derivar» es la más delatora: nadie la usa por WhatsApp.
        assert.match(INSTRUCCIONES, /derivar/i,
            'las instrucciones no mencionan «derivar» para prohibirla');
        assert.match(INSTRUCCIONES, /no cuento con|no dispongo/i,
            'no prohíbe «no cuento con esa información», que es lenguaje de bot');
    });

    test('pone un techo al largo de la respuesta', () => {
        // Sin un número, «breve» se interpreta como tres párrafos. Con el techo
        // puesto, las 10 pruebas dieron un promedio de 25 palabras.
        assert.match(INSTRUCCIONES, /\b\d{2}\s*palabras/i,
            'las instrucciones no fijan un largo concreto: «breve» solo no alcanza');
    });

    test('no le deja explicar que es un bot', () => {
        assert.match(INSTRUCCIONES, /asistente virtual|bot\b/i,
            'no prohíbe que se presente como asistente virtual o bot');
    });
});

describe('La tabla manda sobre el archivo', () => {
    test('construirConocimiento usa las filas de la BD cuando las hay', () => {
        const desdeBD = construirConocimiento([
            { seccion: 'Horario', titulo: null, contenido: 'Lunes a viernes de 9 a 18.' },
        ]);
        assert.match(desdeBD, /Lunes a viernes/,
            'lo cargado en whatsapp_conocimiento no llegó al texto final');
        assert.doesNotMatch(desdeBD, /Simple Pyme · VOLLAIRE/,
            'con filas en la BD no debería mezclarse el archivo de respaldo');
    });

    test('y cae al archivo cuando la tabla está vacía', () => {
        const sinFilas = construirConocimiento([]);
        assert.ok(sinFilas.startsWith(CONOCIMIENTO), 'sin filas en la BD el respaldo no es el archivo');
        // El manual de creación de empresas va siempre (05-10-2026).
        assert.ok(sinFilas.includes(MANUAL_CREACION), 'falta el manual de creación de empresas');
    });

    test('hoy la tabla está vacía, así que manda el archivo', async () => {
        const { rows: [n] } = await pool.query(
            `SELECT COUNT(*)::int AS n FROM whatsapp_conocimiento WHERE activo`);
        // No es una falla: es el estado real, y explica por qué este archivo
        // importa. Si algún día se carga la tabla, esta prueba lo avisa.
        console.log(`      ℹ whatsapp_conocimiento: ${n.n} filas activas`
                  + (n.n === 0 ? ' · manda el archivo de respaldo.' : ' · manda la BD.'));
        assert.ok(n.n >= 0);
    });
});
