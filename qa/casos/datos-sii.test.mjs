// ============================================================================
// DATOS DEL CLIENTE DESDE EL SII · 50 casos (punto G del plan)
// ----------------------------------------------------------------------------
// src/services/sii/datosEmpresaSii.js. Puras: no entran al SII. El «crudo» imita
// lo que devolvió la lectura real de RYG SPA el 06-10-2026.
// G01–G25 a favor, G26–G50 en contra.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { normalizarDatosSii, cambiosPropuestos, CAMPOS_SII } from '../../src/services/sii/datosEmpresaSii.js';

const crudo = {
    razonSocial: 'RYG SPA', rut: '78511019-6', comuna: 'FREIRE', correo: 'Ryg.Contacto@Gmail.com', telefono: '933700533',
    direcciones: ['MATRIZ | 01-01-2025 | ALMTE LYNCH 77 COMUNA FREIRE REGION DE LA ARAUCANIA'],
    actividades: ['VENTA AL POR MENOR DE MUEBLES Y COLCHONES EN COMERCIOS ESPECIALIZADOS | 475901 | 1 | SI | 01-01-2025', 'No registra información'],
    apoderados: ['JUAN PÉREZ SOTO | 12.345.678-5 | REPRESENTANTE'], sociedades: ['ANA GÓMEZ | 11.111.111-1 | 50%'],
    inicioActividades: 'Fecha de inicio de actividades: 02-01-2025',
};
const d = normalizarDatosSii(crudo);
const ficha = (extra = {}) => ({ razon_social: 'RYG SPA', giro: null, email_corporativo: null, telefono_corporativo: null, nombre_rep: null, direccion: null, comuna: null, ...extra });
const campos = (cambios) => cambios.map((c) => c.campo).sort();

const casos = [
    // ---------------------------------------------------------------- a favor
    ['G01', 'razón social', () => assert.equal(d.razonSocial, 'RYG SPA')],
    ['G02', 'RUT', () => assert.equal(d.rut, '78511019-6')],
    ['G03', 'giro = primera actividad', () => assert.equal(d.giro, 'VENTA AL POR MENOR DE MUEBLES Y COLCHONES EN COMERCIOS ESPECIALIZADOS')],
    ['G04', 'código de la actividad', () => assert.equal(d.actividades[0].codigo, '475901')],
    ['G05', '«No registra información» no es una actividad', () => assert.equal(d.actividades.length, 1)],
    ['G06', 'la dirección queda sin comuna ni región', () => assert.equal(d.direccion, 'ALMTE LYNCH 77')],
    ['G07', 'comuna', () => assert.equal(d.comuna, 'FREIRE')],
    ['G08', 'correo en minúsculas', () => assert.equal(d.correo, 'ryg.contacto@gmail.com')],
    ['G09', 'teléfono', () => assert.equal(d.telefono, '933700533')],
    ['G10', 'inicio de actividades', () => assert.equal(d.inicioActividades, '02-01-2025')],
    ['G11', 'representante desde apoderados', () => assert.deepEqual(d.representantes[0], { nombre: 'JUAN PÉREZ SOTO', rut: '12.345.678-5' })],
    ['G12', 'socios desde sociedades', () => assert.equal(d.socios[0].nombre, 'ANA GÓMEZ')],
    ['G13', 'propone completar lo vacío', () => assert.deepEqual(campos(cambiosPropuestos(ficha(), d)), ['comuna', 'direccion', 'email_corporativo', 'giro', 'nombre_rep', 'rut_rep', 'telefono_corporativo'])],
    ['G14', 'no propone lo que ya coincide', () => assert.ok(!cambiosPropuestos(ficha(), d).some((c) => c.campo === 'razon_social'))],
    ['G15', 'coincide sin importar mayúsculas ni tildes', () => assert.ok(!cambiosPropuestos(ficha({ nombre_rep: 'Juan Perez Soto' }), d).some((c) => c.campo === 'nombre_rep'))],
    ['G16', 'propone corregir un valor distinto (manual)', () => assert.ok(cambiosPropuestos(ficha({ giro: 'OTRO GIRO' }), d).some((c) => c.campo === 'giro'))],
    ['G17', 'cada cambio dice lo actual y lo del SII', () => {
        const c = cambiosPropuestos(ficha({ giro: 'OTRO GIRO' }), d).find((x) => x.campo === 'giro');
        assert.equal(c.actual, 'OTRO GIRO'); assert.match(c.sii, /MUEBLES/);
    }],
    ['G18', 'al crear (soloVacios) no pisa lo escrito', () => assert.ok(!cambiosPropuestos(ficha({ giro: 'OTRO GIRO' }), d, { soloVacios: true }).some((c) => c.campo === 'giro'))],
    ['G19', 'al crear sí completa lo vacío', () => assert.ok(cambiosPropuestos(ficha(), d, { soloVacios: true }).some((c) => c.campo === 'telefono_corporativo'))],
    ['G20', 'los cambios llevan etiqueta legible', () => assert.equal(cambiosPropuestos(ficha(), d).find((c) => c.campo === 'telefono_corporativo').etiqueta, 'Teléfono')],
    ['G21', 'la dirección de respaldo (domicilio) también se limpia', () =>
        assert.equal(normalizarDatosSii({ direccion: 'AV SIEMPRE VIVA 742 COMUNA SANTIAGO CIUDAD SANTIAGO' }).direccion, 'AV SIEMPRE VIVA 742')],
    ['G22', 'varias actividades se conservan', () => assert.equal(normalizarDatosSii({ actividades: ['A | 1', 'B | 2'] }).actividades.length, 2)],
    ['G23', 'ocho campos completables (07-10: también el RUT del representante)', () => assert.equal(CAMPOS_SII.length, 8)],
    ['G24', 'un correo con espacios se normaliza', () => assert.equal(normalizarDatosSii({ correo: '  X@Y.CL ' }).correo, 'x@y.cl')],
    ['G25', 'sin apoderados no inventa representante', () => assert.equal(normalizarDatosSii({ ...crudo, apoderados: [] }).representantes.length, 0)],
    // -------------------------------------------------------------- en contra
    ['G26', 'crudo vacío no revienta', () => assert.equal(normalizarDatosSii({}).razonSocial, null)],
    ['G27', 'sin argumento no revienta', () => assert.equal(normalizarDatosSii().giro, null)],
    ['G28', '«No registra» es null', () => assert.equal(normalizarDatosSii({ razonSocial: 'No registra' }).razonSocial, null)],
    ['G29', '«Sin giro registrado» es null', () => assert.equal(normalizarDatosSii({ actividades: ['Sin giro registrado'] }).giro, null)],
    ['G30', 'un correo sin @ no se acepta', () => assert.equal(normalizarDatosSii({ correo: 'sin-correo' }).correo, null)],
    ['G31', 'teléfono «No registra» es null', () => assert.equal(normalizarDatosSii({ telefono: 'No registra' }).telefono, null)],
    ['G32', 'dirección que solo trae la comuna queda null', () => assert.equal(normalizarDatosSii({ direccion: 'COMUNA FREIRE' }).direccion, null)],
    ['G33', 'apoderado «No registra» no es representante', () => assert.equal(normalizarDatosSii({ apoderados: ['No registra'] }).representantes.length, 0)],
    ['G34', 'fila de actividad vacía se ignora', () => assert.equal(normalizarDatosSii({ actividades: [''] }).actividades.length, 0)],
    ['G35', 'inicio sin fecha queda null', () => assert.equal(normalizarDatosSii({ inicioActividades: 'No registra' }).inicioActividades, null)],
    ['G36', 'el SII sin datos no propone nada', () => assert.deepEqual(cambiosPropuestos(ficha(), normalizarDatosSii({})), [])],
    ['G37', 'ficha vacía y SII vacío: nada', () => assert.deepEqual(cambiosPropuestos({}, normalizarDatosSii({})), [])],
    ['G38', 'no propone borrar un dato (SII vacío, ficha llena)', () =>
        assert.deepEqual(cambiosPropuestos(ficha({ giro: 'X' }), normalizarDatosSii({ razonSocial: 'RYG SPA' })), [])],
    ['G39', 'soloVacios con ficha llena: nada', () =>
        assert.deepEqual(cambiosPropuestos(ficha({ giro: 'a', email_corporativo: 'b@c.cl', telefono_corporativo: '1', nombre_rep: 'n', rut_rep: '1-9', direccion: 'd', comuna: 'c' }), d, { soloVacios: true }), [])],
    ['G40', 'soloVacios trata «No registra» guardado como vacío', () =>
        assert.ok(cambiosPropuestos(ficha({ giro: 'No registra' }), d, { soloVacios: true }).some((c) => c.campo === 'giro'))],
    ['G41', 'la puntuación no cuenta como diferencia', () => assert.ok(!cambiosPropuestos(ficha({ razon_social: 'R.Y.G. SpA' }), d).some((c) => c.campo === 'razon_social'))],
    ['G42', 'campo desconocido en la ficha se ignora', () => assert.ok(!cambiosPropuestos({ otro: 'x' }, d).some((c) => c.campo === 'otro'))],
    ['G43', 'actividad sin código conserva la descripción', () => assert.equal(normalizarDatosSii({ actividades: ['SOLO DESCRIPCIÓN'] }).actividades[0].codigo, null)],
    ['G44', 'espacios repetidos se colapsan', () => assert.equal(normalizarDatosSii({ razonSocial: 'RYG    SPA' }).razonSocial, 'RYG SPA')],
    ['G45', 'la región sola no se toma como calle', () => assert.equal(normalizarDatosSii({ direccion: 'CALLE 1 REGION METROPOLITANA' }).direccion, 'CALLE 1')],
    ['G46', 'RUT «No registra» es null (no se valida contra nada)', () => assert.equal(normalizarDatosSii({ rut: 'No registra' }).rut, null)],
    ['G47', 'null en tablas no revienta', () => assert.equal(normalizarDatosSii({ actividades: null, apoderados: null }).actividades.length, 0)],
    ['G48', 'los cambios nunca traen un valor del SII vacío', () => assert.ok(cambiosPropuestos(ficha(), d).every((c) => c.sii))],
    ['G49', 'nunca se propone cambiar el RUT de la EMPRESA', () => assert.ok(!cambiosPropuestos(ficha(), d).some((c) => c.campo === 'rut' || c.campo === 'rut_encrypted'))],
    ['G50', 'no se propone la clave (nunca sale del SII)', () => assert.ok(!CAMPOS_SII.some((c) => /clave|password/.test(c.campo)))],
];

describe('G · datos del cliente desde el SII (50 casos)', () => {
    test('son 50, sin números repetidos', () => {
        assert.equal(casos.length, 50);
        assert.equal(new Set(casos.map(([id]) => id)).size, 50);
    });
    for (const [id, nombre, comprobar] of casos) test(`${id} ${nombre}`, comprobar);
});
