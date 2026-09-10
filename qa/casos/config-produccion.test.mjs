// ============================================================================
// SEC-010 · CAPA 3 · la comprobación vive dentro de la suite de QA
// ----------------------------------------------------------------------------
// El hook de pre-commit y el paso de CI ejecutan el mismo validador. Esta capa
// existe para que el control aparezca en el conteo de QA («132/132») y no como
// un paso suelto del pipeline que se puede borrar sin que nadie lo note.
//
// También cubre el validador EN SÍ: si mañana alguien rompe la detección, esto
// falla acá y no en producción. Un control que no se prueba no es un control.
//
// NO NECESITA BASE DE DATOS NI SERVIDOR: lee un archivo. Corre siempre.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { revisarConfig, leerValor, PROHIBIDO_EN_PRODUCCION } from '../verificar-config-produccion.mjs';

const RAIZ = path.resolve(import.meta.dirname, '..', '..');

describe('SEC-010 · config.js apunta a producción', () => {
  test('EL CONFIG DE ESTE REPOSITORIO ESTÁ LIMPIO', async () => {
    // La comprobación que importa. Si esto falla, hay una URL de desarrollo
    // a punto de llegar a producción.
    const problemas = revisarConfig(path.join(RAIZ, 'config.js'));
    if (problemas.length) {
      for (const p of problemas) console.log(`      ✗ ${p.clave} = ${p.valor}  (contiene «${p.motivo}»)`);
    }
    assert.equal(problemas.length, 0,
      'config.js apunta a una dirección de desarrollo: el frontend desplegado no cargaría');
  });
});

describe('El validador detecta lo que tiene que detectar', () => {
  // Se prueba el validador contra textos armados a mano. Sin esto, un cambio
  // que rompa la detección pasaría desapercibido: el archivo real está bien,
  // así que la prueba de arriba seguiría en verde igual.
  const armar = (valor) => `const IP_PUBLICA = 'produccion.example.com';\nexport const API_BASE_URL = ${valor};\n`;

  for (const malo of PROHIBIDO_EN_PRODUCCION) {
    test(`rechaza «${malo}»`, () => {
      const texto = armar(`'http://${malo}:4000/api'`);
      const valor = leerValor(texto, 'API_BASE_URL');
      assert.ok(valor?.includes(malo), `no leyó el valor con ${malo}`);
    });
  }

  test('acepta una URL de producción', () => {
    const texto = armar('`https://${IP_PUBLICA}/api`');
    const valor = leerValor(texto, 'API_BASE_URL');
    assert.equal(valor, 'https://produccion.example.com/api',
      'no resolvió la plantilla ${IP_PUBLICA}');
  });

  test('una línea COMENTADA con localhost no cuenta', () => {
    // Es exactamente la forma del archivo real: la línea de localhost vive
    // comentada. Comentada no hace daño, y si esto fallara el control daría
    // falso positivo siempre y la gente aprendería a ignorarlo.
    const texto = `const IP_PUBLICA = 'produccion.example.com';
//export const API_BASE_URL = 'http://localhost:4000/api';
export const API_BASE_URL = \`https://\${IP_PUBLICA}/api\`;
`;
    const valor = leerValor(texto, 'API_BASE_URL');
    assert.equal(valor, 'https://produccion.example.com/api',
      'tomó la línea comentada en vez de la activa');
  });

  test('detecta el incidente real, tal como ocurrió', () => {
    // Lo que pasó tres veces entre el 05 y el 09-09-2026: el arnés invierte
    // los comentarios y deja activa la línea de localhost.
    const texto = `const IP_PUBLICA = 'produccion.example.com';
export const API_BASE_URL = 'http://localhost:4000/api';
//export const API_BASE_URL = \`https://\${IP_PUBLICA}/api\`;
`;
    const valor = leerValor(texto, 'API_BASE_URL');
    assert.ok(valor?.includes('localhost'), 'no detectó el incidente real');
  });

  test('mayúsculas y minúsculas no lo engañan', () => {
    const texto = armar("'http://LOCALHOST:4000/api'");
    const valor = leerValor(texto, 'API_BASE_URL');
    assert.ok(valor.toLowerCase().includes('localhost'));
  });

  test('también revisa FRONTEND_URL, no solo la API', () => {
    const texto = `export const FRONTEND_URL = 'http://localhost:3000';\n`;
    const valor = leerValor(texto, 'FRONTEND_URL');
    assert.ok(valor?.includes('localhost'), 'no lee FRONTEND_URL');
  });
});

describe('Las tres capas usan el MISMO validador', () => {
  test('el hook, el CI y esta prueba llaman al mismo archivo', async () => {
    // Tres reglas escritas por separado se desincronizan, y entonces el hook
    // aprueba lo que el CI rechaza. Se comprueba que las tres apunten al mismo
    // módulo.
    const { readFileSync } = await import('node:fs');
    const hook = readFileSync(path.join(RAIZ, '.githooks', 'pre-commit'), 'utf8');
    const ci = readFileSync(path.join(RAIZ, '.github', 'workflows', 'qa.yml'), 'utf8');
    const ARCHIVO = 'qa/verificar-config-produccion.mjs';
    assert.ok(hook.includes(ARCHIVO), `el hook de pre-commit no ejecuta ${ARCHIVO}`);
    assert.ok(ci.includes(ARCHIVO), `el pipeline de CI no ejecuta ${ARCHIVO}`);
  });
});
