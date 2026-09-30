// ============================================================================
// CERRAR LA SESIÓN DEL SII DE VERDAD · 29-09-2026
// ----------------------------------------------------------------------------
// El lote de septiembre se detuvo en la 58 de 101 con «Usted ha superado el
// máximo de sesiones autenticadas» (01.01.116.500.720.27): los robots cerraban
// solo Mi SII (cgi_misii_logout) y la autenticación quedaba viva.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { esMaximoSesionesSii, SII_LOGOUT_AUTENTICACION } from '../../src/utils/siiSesion.js';

const MENSAJE = 'Usted ha superado el máximo de sesiones autenticadas en el sitio web del SII, sin haber cerrado ninguna de estas sesiones. '
  + 'El código de este mensaje es 01.01.116.500.720.27';

describe('Sesión del SII', () => {
  test('reconoce el rechazo por máximo de sesiones, y nada más', () => {
    assert.equal(esMaximoSesionesSii(MENSAJE), true);
    assert.equal(esMaximoSesionesSii('El código de este mensaje es 01.01.116.500.720.27'), true);
    assert.equal(esMaximoSesionesSii('Ingrese su RUT y clave'), false);
    assert.equal(esMaximoSesionesSii(''), false);
  });

  test('el cierre usa el «Cerrar Sesión» de la autenticación del SII', () => {
    assert.equal(SII_LOGOUT_AUTENTICACION, 'https://zeusr.sii.cl/cgi_AUT2000/autTermino.cgi');
  });

  test('ningún robot cierra solo Mi SII por su cuenta', async () => {
    const carpetas = ['../../src/components/facturacion/scripts/', '../../src/components/facturacion/scripts/revisar para envios/',
                      '../../src/components/contabilidad/scripts/'];
    for (const c of carpetas) {
      const dir = new URL(c, import.meta.url);
      for (const f of (await readdir(dir)).filter(f => f.endsWith('.mjs'))) {
        const src = await readFile(new URL(f, dir), 'utf8');
        assert.doesNotMatch(src, /goto\([^)]*cgi_misii_logout/, `${f} cierra solo Mi SII: usa cerrarSesionSii`);
      }
    }
  });

  test('el robot masivo se detiene sin reintentar si el SII dice «máximo de sesiones»', async () => {
    const robot = await readFile(new URL('../../src/components/facturacion/scripts/factura_masiva.mjs', import.meta.url), 'utf8');
    assert.match(robot, /esMaximoSesionesSii\(textoIngreso\)\) \{ maximoSesiones = true; break; \}/);
    assert.match(robot, /if \(maximoSesiones\) \{[\s\S]{0,200}estadoRobot\.cancelar = true;/);
  });
});
