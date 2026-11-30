// ============================================================================
// A QUIÉN SE LE FACTURÓ · 30-11-2026
// ----------------------------------------------------------------------------
// La 1717 (Sánchez y Lepin) y la 1722 (Bosque y Tierra) quedaron con el correo
// «fallido: el cliente no tiene correo cargado» teniendo la ficha con correo.
// El envío buscaba la ficha solo por `datos.rut`, y el Facturador guarda el RUT
// en dos partes (rutReceptor + dvReceptor) y deja `rut` vacío.
//
// Los datos de abajo son los que quedaron guardados en correos_facturas.
// ============================================================================
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rutDelReceptor, empresaDelReceptor } from '../../src/lib/receptorDeFactura.js';

const F1717 = { rut: '', rutReceptor: '78292389', dvReceptor: '7', empresa_id: '862b1dac-477f-436d-a531-ca68ea2096d8' };
const F1722 = { rutReceptor: '77464081', dvReceptor: '9', empresa_id: 'b293fc85-7fd3-4b35-b028-3b8b2da3e315' };

test('RUT en dos partes (como lo guarda el Facturador): se arma', () => {
    assert.equal(rutDelReceptor(F1717), '78292389-7');
    assert.equal(rutDelReceptor(F1722), '77464081-9');
});

test('RUT armado: manda, y queda en el formato de rut_hash', () => {
    assert.equal(rutDelReceptor({ rut: '78292389-7' }), '78292389-7');
    assert.equal(rutDelReceptor({ rut: '76.832.793-9' }), '76832793-9');
    assert.equal(rutDelReceptor({ rut: '77787781-k' }), '77787781-K');
    assert.equal(rutDelReceptor({ rut: '78292389-7', rutReceptor: '1', dvReceptor: '9' }), '78292389-7');
});

test('DV K en dos partes', () => {
    assert.equal(rutDelReceptor({ rutReceptor: '77787781', dvReceptor: 'k' }), '77787781-K');
});

test('sin datos suficientes: vacío, no un RUT inventado', () => {
    assert.equal(rutDelReceptor({}), '');
    assert.equal(rutDelReceptor({ rut: '' }), '');
    assert.equal(rutDelReceptor({ rutReceptor: '78292389' }), '');
    assert.equal(rutDelReceptor({ dvReceptor: '7' }), '');
});

test('empresa_id: solo si es un uuid válido', () => {
    assert.equal(empresaDelReceptor(F1717), '862b1dac-477f-436d-a531-ca68ea2096d8');
    assert.equal(empresaDelReceptor({ empresaId: 'b293fc85-7fd3-4b35-b028-3b8b2da3e315' }), 'b293fc85-7fd3-4b35-b028-3b8b2da3e315');
    assert.equal(empresaDelReceptor({ empresa_id: 'abc' }), null);
    assert.equal(empresaDelReceptor({ empresa_id: "1' OR '1'='1" }), null);
    assert.equal(empresaDelReceptor({}), null);
});
