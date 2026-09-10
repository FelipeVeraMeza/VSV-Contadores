#!/usr/bin/env node
// ============================================================================
// SEC-010 · QUE UNA URL DE DESARROLLO NO LLEGUE A PRODUCCIÓN
// ----------------------------------------------------------------------------
// EL INCIDENTE
// `config.js` tiene dos líneas: una apunta al backend de producción y la otra a
// localhost, y se alterna comentando una u otra. Durante las sesiones del
// 05 al 09-09-2026 quedó apuntando a localhost TRES veces sin que nadie lo
// hiciera a propósito: lo cambia el arnés de pruebas para hablar con el
// servidor local y no lo revierte.
//
// Ninguna de esas veces llegó a subirse, pero fue por revisarlo a mano. Si se
// sube, el frontend desplegado en Vercel pide datos a `localhost:4000` —el
// computador de quien abra la página— y la aplicación entera deja de cargar.
// No es un error visible en el build ni en las pruebas: compila perfecto y
// falla solo en producción.
//
// POR QUÉ ESTE ARCHIVO EXISTE EN VEZ DE «ACORDARSE DE MIRAR»
// Ya se probó acordarse. Falló tres veces en cinco días.
//
// DÓNDE SE USA (las tres capas, mismo validador)
//   1. .husky/pre-commit  → rechaza el commit
//   2. .github/workflows  → rechaza el pipeline aunque alguien salte el hook
//   3. qa/casos/config-produccion.test.mjs → queda dentro de la suite
//
// Se comparte el código a propósito: tres reglas escritas por separado se
// desincronizan, y entonces el hook aprueba lo que el CI rechaza.
// ============================================================================
import { readFileSync } from 'node:fs';
import path from 'node:path';

// Lo que NO puede aparecer en una URL de producción. Se buscan como texto
// dentro del valor, no como igualdad: `http://localhost:4000/api` y
// `https://127.0.0.1/api` tienen que caer los dos.
export const PROHIBIDO_EN_PRODUCCION = [
    'localhost',
    '127.0.0.1',
    '0.0.0.0',
    '::1',
    // Túneles de desarrollo. Funcionan, y por eso son peligrosos: el sitio
    // carga y deja de andar cuando se cierra el túnel, horas después.
    'ngrok.io',
    'ngrok-free.app',
    'loca.lt',
    'trycloudflare.com',
];

// Las constantes de `config.js` que apuntan a algún servicio. Si mañana se
// agrega otra, va acá.
const CLAVES_DE_URL = ['API_BASE_URL', 'FRONTEND_URL'];

/**
 * Saca el valor de una constante exportada, ya resuelto.
 *
 * NO se importa el módulo: `config.js` se importa desde el frontend y arrastra
 * cosas que no existen en Node. Se lee como texto y se resuelven a mano las dos
 * formas que usa el archivo: cadena literal y plantilla con `${IP_PUBLICA}`.
 *
 * Las líneas COMENTADAS se ignoran. Es justo el caso de este archivo: la línea
 * de localhost vive comentada, y comentada no hace daño.
 */
export function leerValor(texto, clave) {
    const lineas = texto.replace(/\r\n?/g, '\n').split('\n');

    // Primero las constantes auxiliares, para poder resolver las plantillas.
    const auxiliares = {};
    for (const linea of lineas) {
        if (linea.trim().startsWith('//')) continue;
        const m = /^\s*const\s+([A-Z_][A-Z0-9_]*)\s*=\s*['"`]([^'"`]*)['"`]/.exec(linea);
        if (m) auxiliares[m[1]] = m[2];
    }

    for (const linea of lineas) {
        if (linea.trim().startsWith('//')) continue;   // comentada = no cuenta
        const m = new RegExp(`^\\s*export\\s+const\\s+${clave}\\s*=\\s*['"\`]([^'"\`]*)['"\`]`).exec(linea);
        if (!m) continue;
        // Resuelve ${LO_QUE_SEA} con las constantes de arriba.
        return m[1].replace(/\$\{([A-Z_][A-Z0-9_]*)\}/g, (_, k) => auxiliares[k] ?? `\${${k}}`);
    }
    return null;
}

/**
 * Revisa `config.js` y devuelve los problemas encontrados.
 * Lista vacía = aprobado.
 */
export function revisarConfig(rutaConfig = path.resolve(process.cwd(), 'config.js')) {
    const problemas = [];
    let texto;
    try {
        texto = readFileSync(rutaConfig, 'utf8');
    } catch {
        // Que falte config.js no es asunto de esta comprobación.
        return problemas;
    }

    for (const clave of CLAVES_DE_URL) {
        const valor = leerValor(texto, clave);
        if (!valor) continue;
        const malo = PROHIBIDO_EN_PRODUCCION.find(p => valor.toLowerCase().includes(p));
        if (malo) {
            problemas.push({
                clave,
                valor,
                motivo: malo,
                arreglo: `${clave} apunta a «${malo}». En producción tiene que ser la URL pública.`,
            });
        }
    }
    return problemas;
}

// ── Cuando se ejecuta directo (hook y CI) ────────────────────────────────────
// `import.meta.url` contra argv[1]: así el archivo sirve de módulo importable y
// de programa, sin duplicarlo.
const ejecutadoDirecto = process.argv[1] &&
    import.meta.url === new URL(`file://${path.resolve(process.argv[1])}`).href.replace(/\\/g, '/');

if (ejecutadoDirecto || process.argv.includes('--verificar')) {
    const problemas = revisarConfig();
    if (problemas.length === 0) {
        console.log('✅ SEC-010 · config.js apunta a producción.');
        process.exit(0);
    }
    console.error('');
    console.error('❌ SEC-010 · config.js apunta a una dirección de desarrollo.');
    console.error('');
    for (const p of problemas) {
        console.error(`   ${p.clave} = ${p.valor}`);
        console.error(`   → contiene «${p.motivo}», que no puede llegar a producción.`);
        console.error('');
    }
    console.error('   Si el frontend desplegado sale con esto, pide los datos al');
    console.error('   computador de quien abra la página y la aplicación no carga.');
    console.error('');
    console.error('   Para arreglarlo:  git checkout -- config.js');
    console.error('');
    process.exit(1);
}
