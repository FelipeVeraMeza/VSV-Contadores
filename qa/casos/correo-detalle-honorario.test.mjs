// ============================================================================
// EL CORREO DE LA FACTURA EXPLICA EL HONORARIO · 29-09-2026
// ----------------------------------------------------------------------------
// La planilla mensual dice por cliente si el honorario sube, baja o se
// mantiene y por qué. Eso ahora llega al cliente en el correo de la factura,
// redactado para él (no la nota interna) y nunca contradiciendo el monto.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { cerrar } from '../arnes.mjs';
import { motivoParaCliente } from '../../src/lib/motivoPrecio.js';

after(cerrar);

const NOTA_SUBE = 'SUBE de $50.000 a $100.000 + IVA. Facturación: $23.924.718 ($10.000.000 a $50.000.000). Contabilidad Executive: $100.000 + IVA. RRHH: sin trabajadores informados; sin cargo adicional.';

describe('Qué se le dice al cliente', () => {
  test('sube: de cuánto a cuánto y por qué tramo', () => {
    const r = motivoParaCliente(NOTA_SUBE, 100000, 'EXECUTIVE');
    assert.equal(r.sentido, 'sube');
    assert.match(r.texto, /nuestros honorarios suben de \$50\.000 a \$100\.000 \+ IVA/);
    assert.match(r.texto, /Este valor depende del movimiento/);
    assert.match(r.texto, /\$23\.924\.718/);
    assert.match(r.texto, /tramo de \$10\.000\.000 a \$50\.000\.000/);
  });

  test('baja por corrección del cálculo lo dice así, sin inventar un tramo', () => {
    const r = motivoParaCliente('BAJA de $295.000 a $290.000 + IVA por corrección del cálculo. Se mantiene en el mismo tramo…', 290000, 'FULL EMPRENDEDOR');
    assert.equal(r.sentido, 'baja');
    assert.match(r.texto, /corrección en el cálculo/);
  });

  test('se mantiene con el tramo, y las remuneraciones cobradas aparte', () => {
    const r = motivoParaCliente('SE MANTIENE en $100.000 + IVA. Facturación: $9.460.440 ($3.000.000 a $10.000.000). Contabilidad Executive: $70.000 + IVA. RRHH: 3; 3 cobrables x $10.000.', 100000, 'EXECUTIVE');
    assert.equal(r.sentido, 'mantiene');
    assert.match(r.texto, /sigue en el tramo de \$3\.000\.000 a \$10\.000\.000/);
    assert.match(r.texto, /remuneraciones de 3 trabajadores \(\$10\.000 c\/u\)\./);
  });

  test('contrato pendiente: se mantiene, movimiento como referencia y SIN tramo', () => {
    const r = motivoParaCliente('SE MANTIENE el cobro actual de $30.000 + IVA porque el contrato está PENDIENTE. No se aplica subida ni bajada. Facturación: $15.414.262 ($10.000.000 a $50.000.000). Valor de referencia según reglas actuales: $60.000 + IVA. RRHH: 1; 1 cobrables x $10.000.', 30000, 'GO');
    assert.equal(r.sentido, 'mantiene');
    assert.match(r.texto, /Como referencia/);
    assert.doesNotMatch(r.texto, /tramo|60\.000|PENDIENTE|remuneraciones/,
      'le cuenta al cliente algo interno o un precio que no se le cobra');
  });

  test('plan de tarifa plana: no habla de movimiento', () => {
    const r = motivoParaCliente('SE MANTIENE el cobro actual de $10.000 + IVA porque el contrato está PENDIENTE. Facturación: $10.000 ($0 a $3.000.000).', 10000, 'EMPRENDEDOR');
    assert.equal(r.texto, 'Nuestros honorarios de este mes se mantienen en $10.000 + IVA.');
  });

  test('empieza a facturarse (de $0) no se presenta como una subida', () => {
    const r = motivoParaCliente('SUBE de $0 a $50.000 + IVA. Facturación: $1.036.586 ($0 a $3.000.000).', 50000, 'EXECUTIVE');
    assert.equal(r.sentido, 'nuevo');
    assert.match(r.texto, /Desde este mes/);
    assert.match(r.texto, /tramo hasta \$3\.000\.000/);
  });

  test('NUNCA contradice el monto: nota «sube a $100.000» con neto $50.000', () => {
    const r = motivoParaCliente(NOTA_SUBE, 50000, 'EXECUTIVE');
    assert.equal(r.sentido, 'mantiene');
    assert.doesNotMatch(r.texto, /suben|100\.000/);
  });

  test('un redondeo ($60.504 → $60.500) no se anuncia como baja', () => {
    assert.equal(motivoParaCliente('BAJA de $60.504 a $60.500 + IVA. Facturación: $1.499.455 ($0 a $3.000.000).', 60500, 'FULL EMPRENDEDOR').sentido, 'mantiene');
  });

  test('habla de NUESTROS honorarios, nunca de «su honorario»', () => {
    for (const [nota, neto, plan] of [
      [NOTA_SUBE, 100000, 'EXECUTIVE'],
      ['BAJA de $40.000 a $30.000 + IVA. Facturación: $1.326.469 ($0 a $3.000.000).', 30000, 'GO'],
      ['SE MANTIENE en $50.000 + IVA. Facturación: $333.106 ($0 a $3.000.000).', 50000, 'EXECUTIVE'],
      ['SUBE de $0 a $50.000 + IVA. Facturación: $1.036.586 ($0 a $3.000.000).', 50000, 'EXECUTIVE'],
    ]) {
      const t = motivoParaCliente(nota, neto, plan).texto;
      assert.doesNotMatch(t, /su honorario/i, t);
    }
  });

  test('neto $0 o sin nota: no hay nada que decir', () => {
    assert.equal(motivoParaCliente('', 30000), null);
    assert.equal(motivoParaCliente(NOTA_SUBE, 0), null);
  });
});

describe('El correo', () => {
  test('lleva el detalle junto al valor, y sin detalle queda igual que antes', async () => {
    const { armarCorreoFactura } = await import('../../src/components/facturacion/scripts/revisar para envios/mensajes_facturador_masivo.mjs');
    const base = { folio: '9999', razonSocial: 'CLIENTE QA', planContable: 'EXECUTIVE', neto: '100000' };
    const con = armarCorreoFactura({ ...base, motivoPrecio: 'Este mes nuestros honorarios suben de $50.000 a $100.000 + IVA.' });
    assert.match(con.textoCorreo, /VALOR: \$100\.000[^\n]*\n\n📊 Detalle de nuestros honorarios\nEste mes nuestros honorarios suben/);
    assert.match(con.textoCorreo, /Mecanismos de pago/, 'se perdieron los datos de pago');
    const sin = armarCorreoFactura(base);
    assert.doesNotMatch(sin.textoCorreo, /Detalle de nuestros honorarios/);
  });

  test('el detalle viaja del cobro al robot y del robot al correo', async () => {
    const { readFile } = await import('node:fs/promises');
    const leer = (r) => readFile(new URL(`../../src/${r}`, import.meta.url), 'utf8');
    assert.match(await leer('controllers/cobros.controllers.js'), /motivoPrecio =\s*previo\?\.nota_precio && antes === ahora/);
    assert.match(await leer('components/facturacion/scripts/factura_masiva.mjs'), /motivoPrecio: dc\.motivoPrecio/);
    assert.match(await leer('components/facturacion/scripts/revisar para envios/mensajes_facturador_masivo.mjs'), /docInfo\.motivoPrecio = datos\.motivoPrecio/);
  });
});
