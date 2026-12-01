// ============================================================================
// CORREO A CUALQUIER PERSONA Y CUERPO DESDE UN HTML · 30-11-2026
// ----------------------------------------------------------------------------
// Tarea «PODER SUBIR HTML PARA ENVIAR POR MAIL Y ENVIAR MAIL A CUALQUIER
// PERSONA, NO SOLO A CONTACTOS».
//   · Correos escritos a mano → una «planilla» de una columna: mismo camino que
//     un Excel (validación, cuota, registro, bajas, vista previa).
//   · «Subir HTML» carga el cuerpo desde un archivo; el servidor lo limpia igual
//     que lo escrito en el editor.
// P = a favor · C = en contra.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { separarCorreos } from '../../src/lib/correosEscritos.js';
import { sanitizarHtmlCorreo } from '../../src/utils/htmlCorreo.js';

const envio = readFileSync(new URL('../../src/components/crm/views/EnvioCorreos.jsx', import.meta.url), 'utf8');

describe('Correos escritos a mano', () => {
    test('P · separa por línea, coma y punto y coma', () => {
        assert.deepEqual(separarCorreos('a@x.cl, b@y.com;c@z.cl\nd@w.cl').validos, ['a@x.cl', 'b@y.com', 'c@z.cl', 'd@w.cl']);
    });
    test('P · quita repetidos sin importar mayúsculas', () => {
        assert.deepEqual(separarCorreos('Ana@X.cl\nana@x.cl').validos, ['Ana@X.cl']);
    });
    test('C · aparta lo que no es un correo', () => {
        const r = separarCorreos('bueno@x.cl juan@ @sinusuario.cl texto');
        assert.deepEqual(r.validos, ['bueno@x.cl']);
        assert.deepEqual(r.invalidos, ['juan@', '@sinusuario.cl', 'texto']);
    });
    test('P · acepta el formato <correo@x.cl>', () => {
        assert.deepEqual(separarCorreos('<pepe@x.cl>').validos, ['pepe@x.cl']);
    });
    test('P · la pantalla los convierte en una planilla de una columna «correo»', () => {
        assert.match(envio, /setColumnas\(\['correo'\]\); setColCorreo\('correo'\)/);
        assert.match(envio, /data-testid="correos-escritos"/);
    });
});

describe('Cuerpo desde un archivo HTML', () => {
    test('P · la pantalla ofrece «Subir HTML» y toma solo el <body>', () => {
        assert.match(envio, /data-testid="subir-html"/);
        assert.match(envio, /<body\[\^>\]\*>\(\[\\s\\S\]\*\)<\\\/body>/);
    });
    test('C · tope de 500 KB y confirma antes de reemplazar lo escrito', () => {
        assert.match(envio, /500 \* 1024/);
        assert.match(envio, /va a reemplazar el texto que ya escribiste/);
    });
    test('C · el servidor limpia el HTML subido: fuera scripts y eventos', () => {
        const limpio = sanitizarHtmlCorreo('<p onclick="alert(1)">Hola</p><script>alert(2)</script><img src=x onerror="alert(3)">');
        assert.doesNotMatch(limpio, /<script|onclick|onerror/i);
        assert.match(limpio, /Hola/);
    });
});
