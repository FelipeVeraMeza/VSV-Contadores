// ============================================================================
// UN SOLO ROBOT POR CLAVE DEL SII · 10-12-2026
// ----------------------------------------------------------------------------
// El caso real: A&L, «Extraer del SII» de Contabilidad y la extracción del F29
// lanzadas con un minuto de diferencia, con la clave del mismo representante.
// La segunda botó la sesión de la primera → «#tabCompra». Sin SII ni base:
// `node --test qa/casos/sii-candado.test.mjs`
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
    conCandadoSii, quienUsaLaClave, claveDeLogin, MENSAJE_ESPERA_AGOTADA,
    claveDeCuenta, tomarCuenta, soltarCuenta,
} from '../../src/utils/candadoSii.js';
import { sinReintento, explicar } from '../../src/services/extraccionSii.js';

const dormir = (ms) => new Promise(r => setTimeout(r, ms));

describe('Candado por clave del SII', () => {
    test('dos trabajos con la misma clave NO se pisan: el segundo espera y avisa', async () => {
        const linea = [];
        const avisos = [];
        const a = conCandadoSii('12.345.678-9', 'la extracción de Contabilidad de A&L', async () => {
            linea.push('A entra'); await dormir(60); linea.push('A sale');
        });
        await dormir(5);
        const b = conCandadoSii('12345678-9', 'el F29 de A&L', async () => {
            linea.push('B entra'); linea.push('B sale');
        }, { onEspera: (o) => avisos.push(o.etiqueta), sondeoMs: 10 });
        await Promise.all([a, b]);
        assert.deepEqual(linea, ['A entra', 'A sale', 'B entra', 'B sale']);
        assert.ok(avisos.length >= 1);
        assert.equal(avisos[0], 'la extracción de Contabilidad de A&L');
        assert.equal(quienUsaLaClave('12345678-9'), null, 'al terminar la clave queda libre');
    });

    test('claves distintas corren a la vez', async () => {
        const linea = [];
        await Promise.all([
            conCandadoSii('1-9', 'x', async () => { linea.push('1 entra'); await dormir(30); linea.push('1 sale'); }),
            conCandadoSii('2-7', 'y', async () => { linea.push('2 entra'); await dormir(5); linea.push('2 sale'); }),
        ]);
        assert.deepEqual(linea.slice(0, 2).sort(), ['1 entra', '2 entra']);
    });

    test('si el primero falla, la clave se libera igual', async () => {
        await assert.rejects(conCandadoSii('3-5', 'falla', async () => { throw new Error('se cayó'); }), /se cayó/);
        assert.equal(quienUsaLaClave('3-5'), null);
        assert.equal(await conCandadoSii('3-5', 'ok', async () => 'listo'), 'listo');
    });

    test('tres en cola entran de a uno', async () => {
        let dentro = 0, maximo = 0;
        const trabajo = async () => { dentro++; maximo = Math.max(maximo, dentro); await dormir(15); dentro--; };
        await Promise.all([1, 2, 3].map(() => conCandadoSii('4-3', 'cola', trabajo, { sondeoMs: 5 })));
        assert.equal(maximo, 1);
    });

    test('la espera tiene tope: no se entra a botar la sesión, se avisa', async () => {
        const largo = conCandadoSii('5-1', 'una extracción eterna', () => dormir(80));
        await dormir(5);
        await assert.rejects(
            conCandadoSii('5-1', 'el F29', async () => 'no debería entrar', { esperaMaximaMs: 30, sondeoMs: 10 }),
            (e) => e.message.includes(MENSAJE_ESPERA_AGOTADA) && e.message.includes('una extracción eterna'),
        );
        await largo;
    });

    test('el RUT se compara sin puntos, guion ni mayúsculas', () => {
        assert.equal(claveDeLogin('7.654.321-k'), claveDeLogin('7654321K'));
    });

    test('la extracción también espera al facturador si usa la misma cuenta', async () => {
        const cuenta = claveDeCuenta({ DTE_RUT: '6543210', DTE_DV: 'k' });
        assert.equal(tomarCuenta(cuenta, 'emisión de facturas'), true);
        const avisos = [];
        const extraccion = conCandadoSii('6.543.210-K', 'el F29', async () => 'extraído', {
            onEspera: (o) => avisos.push(o.etiqueta), sondeoMs: 10,
        });
        await dormir(30);
        assert.deepEqual([...new Set(avisos)], ['emisión de facturas']);
        soltarCuenta(cuenta);
        assert.equal(await extraccion, 'extraído');
        // Y al revés: mientras extrae, el facturador ve la cuenta ocupada.
        const larga = conCandadoSii('6543210-k', 'la extracción de A&L', () => dormir(40));
        await dormir(5);
        assert.equal(tomarCuenta(cuenta, 'emisión'), false);
        await larga;
        assert.equal(tomarCuenta(cuenta, 'emisión'), true);
        soltarCuenta(cuenta);
    });
});

describe('Mensajes y reintentos de la extracción', () => {
    test('el error de Puppeteer de A&L ya no llega en inglés', () => {
        assert.match(explicar('No element found for selector: #tabCompra'), /El SII dejó de responder o no terminó de cargar/);
    });
    test('la espera agotada no se reintenta (entrar igual botaría la otra sesión)', () => {
        assert.equal(sinReintento(`${MENSAJE_ESPERA_AGOTADA} (x, más de 20 minutos).`), true);
    });
    test('una sesión cortada sí se reintenta', () => {
        assert.equal(sinReintento('El SII cerró la sesión mientras se consultaba 11/2026.'), false);
    });
});
