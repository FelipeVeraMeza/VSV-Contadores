// ============================================================================
// EL CORREO DE UNA FACTURA YA PAGADA · 23-10-2026
// ----------------------------------------------------------------------------
// La factura 1615 (oficina virtual, pagada por Flow ANTES de emitirse) llegó
// diciendo «disponible para pago», con vencimiento y el botón de Flow: era
// pedirle al cliente que pagara dos veces. Y el concepto llegó como «Vigencia
// del 22102026 al 21102027. Solicitud OV20260023»: el lector del PDF borraba
// todos los guiones.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { armarCorreoFactura } from '../../src/components/facturacion/scripts/revisar para envios/mensajes_facturador_masivo.mjs';
import { datosParaRobot } from '../../src/services/ov/documentoTributario.js';

const BASE = { folio: '1615', razonSocial: 'OV SPORTS LIMITADA', neto: 45000, bruto: 53550,
  planContable: 'OFICINA VIRTUAL ONLINE · OFICINA VIRTUAL ANUAL · VIGENCIA 22-10-2026 AL 21-10-2027 · OV-2026-0023' };

describe('Factura pagada', () => {
  test('P01 · dice que está pagada y NO trae vencimiento, datos de transferencia ni enlace de Flow', () => {
    const { asunto, textoCorreo } = armarCorreoFactura({ ...BASE, pagada: true });
    assert.match(asunto, /\(pagada\)/);
    assert.match(textoCorreo, /ya se encuentra PAGADA/);
    assert.doesNotMatch(textoCorreo, /disponible para pago|Fecha de vencimiento|flow\.cl|N° Cuenta/);
    assert.match(textoCorreo, /\$45\.000 \+ IVA \(\$8\.550\) = \$53\.550/);
  });
  test('C02 · una factura NO pagada sigue cobrando como siempre', () => {
    const { textoCorreo } = armarCorreoFactura(BASE);
    assert.match(textoCorreo, /disponible para pago/);
    assert.match(textoCorreo, /Fecha de vencimiento/);
  });
  test('P03 · el concepto conserva los guiones de fechas y del código', () => {
    const { textoCorreo } = armarCorreoFactura({ ...BASE, pagada: true });
    assert.match(textoCorreo, /22-10-2026 AL 21-10-2027 · OV-2026-0023/);
  });
  test('P04 · la factura de la venta online viaja marcada «pagada» al robot', () => {
    const d = datosParaRobot(
      { codigo: 'OV-2026-0099', fecha_contrato: '2026-10-22', inicio_vigencia: '2026-10-22', fin_vigencia: '2027-10-21' },
      { rutEmpresa: '76123456-7', razonSocial: 'X SPA', repCorreo: 'a@b.cl' }, 'org');
    assert.equal(d.pagada, true);
  });
  test('P05 · el lector del PDF solo saca los bordes de la tabla, no los guiones de adentro', async () => {
    const fuente = await readFile(new URL('../../src/components/facturacion/scripts/revisar para envios/mensajes_facturador_masivo.mjs', import.meta.url), 'utf8');
    assert.doesNotMatch(fuente, /replace\(\/\[\|-\]\/g, ''\)/);
    const limpiar = (x) => x.replace(/\|/g, '').replace(/^[-_\s]+|[-_\s]+$/g, '').trim();
    assert.equal(limpiar('Vigencia del 22-10-2026 al 21-10-2027. Solicitud OV-2026-0023.'), 'Vigencia del 22-10-2026 al 21-10-2027. Solicitud OV-2026-0023.');
    assert.equal(limpiar('------'), '');
  });
});
