// ============================================================================
// SEC-003 · QUE UNA CLAVE SECRETA NO TERMINE EN EL NAVEGADOR
// ----------------------------------------------------------------------------
// EL HALLAZGO (10-09-2026)
// `VITE_SUPABASE_KEY` contiene una clave `sb_secret_` —el equivalente de
// service_role: salta todas las políticas RLS— y está declarada con el prefijo
// `VITE_`, que le dice a Vite que la incruste en el paquete del navegador.
//
// Hoy no llega al navegador, pero POR CASUALIDAD: el único archivo que la lee
// con `import.meta.env` es `src/database/supabase.js`, y no lo importa nadie,
// así que Vite lo descarta.
//
// Basta con que alguien lo importe desde un componente para publicar la clave
// secreta en el JavaScript del sitio. Compila igual. Las pruebas pasan igual.
// Nadie se entera.
//
// ESTA PRUEBA MIRA EL PAQUETE COMPILADO, no el código fuente. Es el único
// lugar donde la pregunta «¿esto se lo descarga el visitante?» tiene una
// respuesta definitiva.
//
// NO NECESITA BASE DE DATOS. Necesita `dist/`, así que se salta sola si el
// proyecto no está compilado.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';

const RAIZ = path.resolve(import.meta.dirname, '..', '..');
// Desde el 06-11-2026 la app se compila en dist/octopus/ (simple-pyme.cl/octopus).
// Si no se mirara ahí, esta prueba se saltaría sola sin que nadie lo notara.
const DIST = [path.join(RAIZ, 'dist', 'octopus', 'assets'), path.join(RAIZ, 'dist', 'assets')]
    .find((d) => existsSync(d)) || path.join(RAIZ, 'dist', 'octopus', 'assets');

/** Los valores del .env, para buscarlos dentro del paquete compilado. */
function secretosDelEnv() {
    const ruta = path.join(RAIZ, '.env');
    if (!existsSync(ruta)) return {};
    const texto = readFileSync(ruta, 'utf8').replace(/\r\n?/g, '\n');
    const fuera = {};
    for (const linea of texto.split('\n')) {
        const m = /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(linea);
        if (!m) continue;
        const valor = m[2].trim().replace(/^["']|["']$/g, '');
        // Los valores muy cortos generan falsos positivos: un "3" o un "true"
        // aparecen en cualquier paquete de JavaScript.
        if (valor.length < 12) continue;
        fuera[m[1]] = valor;
    }
    return fuera;
}

/** Nombres cuyo valor NUNCA debe viajar al navegador. */
const JAMAS_EN_EL_NAVEGADOR = [
    /PASSWORD/i, /_PASS$/i, /SECRET/i, /ENCRYPTION_KEY/i, /ENCRYPTION_IV/i,
    /API_KEY/i, /_KEY$/i, /TOKEN/i,
];

/** Prefijos de clave que son secretas por definición. */
const PREFIJOS_SECRETOS = ['sb_secret_', 'sk-', 'sk_live_', 'rk_live_'];

const archivosDelPaquete = () => {
    if (!existsSync(DIST)) return [];
    return readdirSync(DIST)
        .filter(f => f.endsWith('.js') || f.endsWith('.css'))
        .map(f => path.join(DIST, f));
};

describe('SEC-003 · el paquete del navegador no lleva secretos', () => {
    test('NINGÚN VALOR SECRETO DEL .env APARECE EN dist/', async () => {
        // La comprobación que importa. Si falla, cualquiera que abra la página
        // puede leer la clave en el JavaScript descargado.
        const archivos = archivosDelPaquete();
        if (!archivos.length) {
            console.log('      ℹ no hay dist/ compilado: se salta (correr `npm run build` antes)');
            return;
        }

        const secretos = secretosDelEnv();
        const sospechosos = Object.entries(secretos)
            .filter(([nombre]) => JAMAS_EN_EL_NAVEGADOR.some(p => p.test(nombre)));

        const filtrados = [];
        for (const [nombre, valor] of sospechosos) {
            for (const archivo of archivos) {
                if (readFileSync(archivo, 'utf8').includes(valor)) {
                    filtrados.push(`${nombre} en ${path.basename(archivo)}`);
                    break;
                }
            }
        }

        if (filtrados.length) {
            console.log('      ✗ secretos encontrados en el paquete del navegador:');
            for (const f of filtrados) console.log(`         - ${f}`);
        }
        assert.deepEqual(filtrados, [],
            'hay secretos del .env dentro del JavaScript que descarga el visitante');
    });

    test('ninguna clave con prefijo secreto aparece en dist/', async () => {
        // Independiente del nombre de la variable: se buscan los prefijos que
        // identifican una clave secreta por sí mismos.
        const archivos = archivosDelPaquete();
        if (!archivos.length) return;

        const encontrados = [];
        for (const archivo of archivos) {
            const texto = readFileSync(archivo, 'utf8');
            for (const prefijo of PREFIJOS_SECRETOS) {
                if (texto.includes(prefijo)) {
                    encontrados.push(`«${prefijo}…» en ${path.basename(archivo)}`);
                }
            }
        }
        assert.deepEqual(encontrados, [],
            `el paquete contiene claves con prefijo secreto: ${encontrados.join(', ')}`);
    });
});

describe('La trampa de VITE_', () => {
    test('ninguna variable VITE_ contiene una clave secreta', async () => {
        // El prefijo VITE_ es una instrucción: «incrusta esto en el navegador».
        // Ponerle una clave secreta es un accidente esperando a que alguien
        // importe el módulo que la lee.
        //
        // Hoy `VITE_SUPABASE_KEY` es una `sb_secret_` y no llega al paquete
        // solo porque nadie importa `src/database/supabase.js`. Esta prueba
        // avisa del riesgo aunque todavía no se haya materializado.
        const secretos = secretosDelEnv();
        const malas = Object.entries(secretos)
            .filter(([n]) => n.startsWith('VITE_'))
            .filter(([, v]) => PREFIJOS_SECRETOS.some(p => v.startsWith(p)))
            .map(([n]) => n);

        if (malas.length) {
            console.log('      ✗ variables VITE_ con clave secreta: ' + malas.join(', '));
            console.log('        VITE_ significa «esto va al navegador». Renombrar sin ese prefijo.');
        }
        assert.deepEqual(malas, [],
            'hay claves secretas bajo el prefijo VITE_: basta un import para publicarlas');
    });
});
