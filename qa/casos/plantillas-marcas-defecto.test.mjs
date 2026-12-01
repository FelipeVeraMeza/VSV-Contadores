// ============================================================================
// PLANTILLAS · VALOR POR DEFECTO Y MARCAS NUEVAS · 30-11-2026
// ----------------------------------------------------------------------------
// Tarea «COM · Plantillas: valor por defecto y más marcas». Una marca sin dato
// quedaba en blanco («su plan  tiene un valor de…»). Ahora:
//   · {{marca|texto}} → si el dato está vacío, sale «texto».
//   · Marcas nuevas: {{direccion}}, {{comuna}}, {{telefono}} ({{vencimiento}} ya existía).
// P = a favor · C = en contra.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { combinar, CAMPOS, marcasDesconocidas } from '../../src/controllers/correos.controllers.js';

const empresa = {
    razon_social: 'GÓMEZ & CÍA SPA', giro: '', plan_nombre: 'GO', honorario_neto: 50000,
    direccion: 'Av. Providencia 1234', comuna: 'Sin especificar', telefono: '+56 9 1111 2222',
};

describe('Valor por defecto', () => {
    test('P · dato vacío → sale el texto por defecto', () => {
        assert.equal(combinar('Giro: {{giro|sin giro}}', empresa), 'Giro: sin giro');
    });
    test('C · con dato, el texto por defecto no se usa', () => {
        assert.equal(combinar('Empresa: {{empresa|sin nombre}}', empresa), 'Empresa: GÓMEZ & CÍA SPA');
    });
    test('C · sin barra, se comporta como antes (vacío queda vacío)', () => {
        assert.equal(combinar('Giro: {{giro}}.', empresa), 'Giro: .');
    });
    test('P · tolera espacios: {{ giro | sin giro }}', () => {
        assert.equal(combinar('{{ giro | sin giro }}', empresa), 'sin giro');
    });
    test('P · en HTML, el texto por defecto también se escapa', () => {
        assert.equal(combinar('{{giro|<b>x</b>}}', empresa, true), '&lt;b&gt;x&lt;/b&gt;');
        assert.equal(combinar('{{empresa}}', empresa, true), 'GÓMEZ &amp; CÍA SPA');
    });
    test('C · una marca inventada con barra sigue siendo desconocida (salta en la previa)', () => {
        assert.deepEqual(marcasDesconocidas('{{numero_factura|x}}'), ['numero_factura']);
        assert.deepEqual(marcasDesconocidas('{{giro|sin giro}} {{empresa}}'), []);
    });
});

describe('Marcas nuevas', () => {
    test('P · dirección, comuna y teléfono existen y se ofrecen en la lista', () => {
        for (const m of ['direccion', 'comuna', 'telefono', 'vencimiento']) assert.ok(CAMPOS.some((c) => c.marca === m), m);
    });
    test('P · se rellenan con el dato de la empresa', () => {
        assert.equal(combinar('{{direccion}} · {{telefono}}', empresa), 'Av. Providencia 1234 · +56 9 1111 2222');
    });
    test('P · el relleno de la ficha («Sin especificar») cuenta como vacío → entra el texto por defecto', () => {
        assert.equal(combinar('{{comuna|comuna por confirmar}}', empresa), 'comuna por confirmar');
    });
});

describe('La vista previa de las pantallas usa la misma regla', () => {
    test('P · Plantilla rápida (CRM) acepta {{marca|texto}}', () => {
        assert.match(readFileSync(new URL('../../src/components/crm/PlantillaRapida.jsx', import.meta.url), 'utf8'), /porDefecto/);
    });
    test('P · Plantillas de correo reconoce marcas con valor por defecto', () => {
        assert.match(readFileSync(new URL('../../src/components/comunicaciones/PlantillasCorreo.jsx', import.meta.url), 'utf8'), /\(\?:\\\|\[\^\{\}\]\*\)\?/);
    });
});
