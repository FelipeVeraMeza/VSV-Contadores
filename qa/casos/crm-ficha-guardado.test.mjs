// ============================================================================
// LA FICHA DEL CRM GUARDA DE VERDAD · 30-09-2026
// ----------------------------------------------------------------------------
// A INTER PACKING FRUITS se le cargó el correo, la pantalla dijo «Cliente
// actualizado» y el correo nunca llegó a la base. Tres fallas juntas:
//   · el servidor validaba `repRut: null` como el texto «null» → 400;
//   · CRM.jsx no leía la respuesta (`if (res.success || res)`) → éxito falso;
//   · la ficha mandaba el cliente entero, con los rellenos de la lista
//     ('PENDIENTE', 'FREE', 0) → reescribía datos que nadie tocó.
// Afectaba a las 23 empresas activas sin RUT de representante.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const leer = (p) => readFile(new URL(p, import.meta.url), 'utf8');

describe('Ficha del CRM · guardado', () => {
  test('el servidor trata null como vacío al validar RUT, RUT del representante y correo', async () => {
    const src = await leer('../../src/controllers/clientes.controllers.js');
    assert.match(src, /const vacio = \(v\) => v === undefined \|\| v === null \|\| String\(v\)\.trim\(\) === ''/);
    assert.match(src, /if \(!vacio\(repRut\) && !validarRutDV\(repRut\)\)/);
    assert.match(src, /if \(!vacio\(b\.correo\) && !validarCorreoFmt\(b\.correo\)\)/);
    assert.doesNotMatch(src, /repRut !== undefined && String\(repRut\)\.trim\(\) !== ''/);
  });

  test('el CRM lee la respuesta antes de decir «Cliente actualizado»', async () => {
    const src = await leer('../../src/components/CRM.jsx');
    assert.doesNotMatch(src, /if\s*\(\s*res\.success\s*\|\|\s*res\s*\)\s*\{/);
    assert.match(src, /if \(!res\.ok \|\| !d\.success\) throw new Error/);
  });

  test('la ficha manda solo lo que cambió y no se cierra si el servidor rechaza', async () => {
    const src = await leer('../../src/components/crm/modals/ClientDetailDrawer.jsx');
    assert.match(src, /if \(v !== client\[k\]\) cambios\[k\] = v;/);
    assert.match(src, /\(await onUpdateClient\(formData, cambios\)\) === false\) return;/);
  });

  test('los montos se leen en formato chileno: 12.500.000 no es 12,5', async () => {
    const src = await leer('../../src/controllers/clientes.controllers.js');
    assert.match(src, /\/\^-\?\\d\{1,3\}\(\\\.\\d\{3\}\)\+\$\/\.test\(s\)/);
  });

  test('dirección y claves se crean si la empresa no tenía fila, en una sola transacción', async () => {
    const src = await leer('../../src/controllers/clientes.controllers.js');
    assert.match(src, /if \(upd\.rowCount === 0\) \{\s*await tx\.query\(\s*`INSERT INTO sucursal/);
    assert.match(src, /INSERT INTO empresa_credenciales[\s\S]{0,400}ON CONFLICT \(empresa_id\) DO UPDATE/);
    assert.doesNotMatch(src, /UPDATE empresa_credenciales\s+SET \$\{credUpdates/);
  });

  test('el período del F29 no se re-sella si el estado no cambió', async () => {
    const src = await leer('../../src/controllers/clientes.controllers.js');
    assert.match(src, /WHEN estado_f29 IS NOT DISTINCT FROM \$\$\{i \+ 1\}::text THEN COALESCE\(estado_f29_periodo/);
  });
});
