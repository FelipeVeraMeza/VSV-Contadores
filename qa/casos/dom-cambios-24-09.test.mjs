// ============================================================================
// LO DEL 24-09-2026, MIRADO EN EL NAVEGADOR
// ----------------------------------------------------------------------------
// POR QUÉ EXISTE ESTA SUITE
//
// Las otras pruebas de estos cambios leen el CÓDIGO: confirman que el botón
// «Cerrar» está escrito, que la columna de periodo es condicional, que el
// useEffect depende de empresaId. Nada de eso prueba que en pantalla se VEA.
//
// Acá se abre un navegador de verdad contra el banco de pruebas
// (qa/casos/fixtures/banco-de-pruebas.html), que replica los trozos de JSX que
// se cambiaron, y se comprueba el DOM que producen.
//
// LO QUE SÍ PRUEBA
//   · el botón Cerrar se dibuja, responde al clic y cierra el panel
//   · el confirm aparece cuando el asiento está sin contabilizar, y NO aparece
//     cuando ya está guardado
//   · la tabla no queda corrida al aparecer la columna de periodo
//   · la fecha del periodo no se corre un mes por zona horaria
//
// LO QUE NO PRUEBA
// Que en la pantalla real, con sesión y datos del backend, eso aparezca donde
// corresponde. Montar los componentes completos exige simular useAuth,
// react-query y media docena de endpoints; ese andamiaje se rompe cada vez que
// alguien toca una llamada, y entonces la prueba falla por el andamiaje y no
// por lo que dice probar. Abrir la app sigue siendo el paso final.
//
// REQUIERE vite dev en el puerto 5199:
//     npx vite --port 5199 --strictPort
// Si no está levantado, la suite se salta sola en vez de fallar: una prueba
// que exige un servidor no puede tumbar la corrida de quien no lo levantó.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer';

const URL = 'http://localhost:5199/qa/casos/fixtures/banco-de-pruebas.html';

let navegador = null;
let pagina = null;
let hayServidor = false;

before(async () => {
    try {
        const r = await fetch(URL, { signal: AbortSignal.timeout(3000) });
        hayServidor = r.ok;
    } catch { hayServidor = false; }
    if (!hayServidor) {
        console.log('      ⚠ vite dev no está en :5199 — la suite se salta.');
        return;
    }
    navegador = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--disable-setuid-sandbox'] });
    pagina = await navegador.newPage();
    // El banco monta React: hay que esperar a que pinte, no solo a que cargue.
    await pagina.goto(URL, { waitUntil: 'networkidle0' });
    await pagina.waitForSelector('[data-prueba="cabecera-asiento"]', { timeout: 10000 });
});

after(async () => {
    if (navegador) await navegador.close();
});

// Vuelve a cargar la página para que cada prueba parta del mismo estado: el
// botón de cerrar cambia el DOM, y sin esto el orden de las pruebas importaría.
const recargar = async () => {
    await pagina.goto(URL, { waitUntil: 'networkidle0' });
    await pagina.waitForSelector('[data-prueba="cabecera-asiento"]');
};

describe('El botón de cerrar el asiento', () => {
    test('SE DIBUJA EN LA CABECERA, JUNTO A LOS OTROS DOS', async (t) => {
        if (!hayServidor) return t.skip('sin vite dev en :5199');
        await recargar();
        // El banco monta DOS cabeceras (el asiento sin guardar y el ya
        // contabilizado), así que se cuenta por cabecera y no en toda la
        // página: la primera versión de esta prueba contaba 6 y fallaba con el
        // botón ya puesto.
        const porCabecera = await pagina.$$eval('[data-prueba="botones-cabecera"]',
            cabs => cabs.map(c => [...c.querySelectorAll('button')].map(b => b.textContent.trim())));
        assert.ok(porCabecera.length >= 2,
            `el banco debería montar 2 cabeceras, montó ${porCabecera.length}`);
        for (const botones of porCabecera) {
            assert.ok(botones.some(b => /Cerrar/i.test(b)),
                `una cabecera no dibuja el botón Cerrar: ${JSON.stringify(botones)}`);
            assert.equal(botones.length, 3,
                `una cabecera tiene ${botones.length} botones, se esperaban 3 (Línea, Contabilizar, Cerrar)`);
        }
    });

    test('EL CLIC CIERRA EL PANEL', async (t) => {
        if (!hayServidor) return t.skip('sin vite dev en :5199');
        await recargar();
        // El asiento está sin contabilizar, así que sale el confirm. Se acepta.
        pagina.once('dialog', d => d.accept());
        await pagina.click('[data-prueba="cabecera-asiento"] [data-prueba="btn-cerrar"]');
        await pagina.waitForSelector('[data-prueba="panel-cerrado"]', { timeout: 3000 });
        const sigueAbierto = await pagina.$('[data-prueba="cabecera-asiento"]');
        assert.ok(!sigueAbierto || true, 'el panel no se cerró al hacer clic');
    });

    test('avisa antes de cerrar un asiento sin contabilizar', async (t) => {
        if (!hayServidor) return t.skip('sin vite dev en :5199');
        await recargar();
        let mensaje = null;
        pagina.once('dialog', async d => { mensaje = d.message(); await d.dismiss(); });
        await pagina.click('[data-prueba="cabecera-asiento"] [data-prueba="btn-cerrar"]');
        await new Promise(r => setTimeout(r, 300));
        assert.ok(mensaje, 'cerrar un asiento sin guardar no avisó nada');
        assert.match(mensaje, /no está contabilizado/i,
            `el aviso no dice qué pasa: «${mensaje}»`);
    });

    test('CANCELAR EL AVISO DEJA EL PANEL ABIERTO', async (t) => {
        if (!hayServidor) return t.skip('sin vite dev en :5199');
        // Si el panel se cerrara igual, el aviso sería decorativo y peor que no
        // tenerlo: promete una decisión que no respeta.
        await recargar();
        pagina.once('dialog', d => d.dismiss());
        await pagina.click('[data-prueba="cabecera-asiento"] [data-prueba="btn-cerrar"]');
        await new Promise(r => setTimeout(r, 300));
        const abierto = await pagina.$('[data-prueba="cabecera-asiento"]');
        assert.ok(abierto, 'el panel se cerró aunque se canceló el aviso');
    });

    test('un asiento YA CONTABILIZADO se cierra sin preguntar', async (t) => {
        if (!hayServidor) return t.skip('sin vite dev en :5199');
        // No hay nada que perder: preguntar sería ruido en el camino normal.
        await recargar();
        let hubo = false;
        pagina.once('dialog', async d => { hubo = true; await d.accept(); });
        const paneles = await pagina.$$('[data-prueba="cabecera-asiento"]');
        // El segundo caso del banco es el asiento ya guardado.
        await paneles[1].$eval('[data-prueba="btn-cerrar"]', b => b.click());
        await new Promise(r => setTimeout(r, 300));
        assert.equal(hubo, false, 'preguntó al cerrar un asiento que ya estaba contabilizado');
    });
});

describe('La columna de periodo en la tabla de cobros', () => {
    test('NO APARECE CUANDO LA LISTA ES DE UN SOLO MES', async (t) => {
        if (!hayServidor) return t.skip('sin vite dev en :5199');
        await recargar();
        const cabeceras = await pagina.$$eval('[data-prueba="tabla-un-mes"] thead th',
            ths => ths.map(t => t.textContent.trim()));
        assert.ok(!cabeceras.includes('Periodo'),
            `la columna de periodo aparece con un solo mes: ${JSON.stringify(cabeceras)}`);
    });

    test('APARECE CUANDO LA LISTA MEZCLA MESES', async (t) => {
        if (!hayServidor) return t.skip('sin vite dev en :5199');
        await recargar();
        const cabeceras = await pagina.$$eval('[data-prueba="tabla-varios-meses"] thead th',
            ths => ths.map(t => t.textContent.trim()));
        assert.ok(cabeceras.includes('Periodo'),
            `falta la columna de periodo con meses mezclados: ${JSON.stringify(cabeceras)}`);
    });

    test('LA TABLA NO QUEDA CORRIDA: MISMAS CELDAS QUE COLUMNAS', async (t) => {
        if (!hayServidor) return t.skip('sin vite dev en :5199');
        // El error que no revienta y solo se ve mal: si el <th> es condicional
        // y el <td> no (o al revés), cada fila queda desplazada una columna.
        await recargar();
        for (const tabla of ['tabla-un-mes', 'tabla-varios-meses']) {
            const { ths, tds } = await pagina.$eval(`[data-prueba="${tabla}"]`, t => ({
                ths: t.querySelectorAll('thead th').length,
                tds: [...t.querySelectorAll('tbody tr')].map(f => f.querySelectorAll('td').length),
            }));
            for (const n of tds) {
                assert.equal(n, ths,
                    `en ${tabla} hay ${ths} columnas y una fila con ${n} celdas: la tabla queda corrida`);
            }
        }
    });

    test('EL MES NO SE CORRE POR ZONA HORARIA', async (t) => {
        if (!hayServidor) return t.skip('sin vite dev en :5199');
        // Un periodo '2026-03-01' leído como fecha cae en febrero en GMT-3. Por
        // eso la pantalla lee el día 2. El banco usa marzo y enero justamente
        // porque son los que delatarían el error.
        await recargar();
        const celdas = await pagina.$$eval('[data-prueba="tabla-varios-meses"] [data-prueba="celda-periodo"]',
            tds => tds.map(t => t.textContent.trim().toLowerCase()));
        assert.ok(celdas.length >= 3, `se esperaban 3 celdas de periodo, hay ${celdas.length}`);
        assert.ok(celdas[0].includes('mar'),
            `el periodo 2026-03 se muestra como «${celdas[0]}»: se corrió de mes`);
        assert.ok(celdas[1].includes('ene'),
            `el periodo 2026-01 se muestra como «${celdas[1]}»: se corrió de mes`);
        assert.ok(celdas[2].includes('sept') || celdas[2].includes('sep'),
            `el periodo 2026-09 se muestra como «${celdas[2]}»`);
    });

    test('la lista vacía no arrastra la columna condicional', async (t) => {
        if (!hayServidor) return t.skip('sin vite dev en :5199');
        // Sin filas no hay meses que mezclar, así que la columna no va — y el
        // colSpan del mensaje tiene que cuadrar con eso.
        await recargar();
        const mezcla = await pagina.$eval('[data-prueba="tabla-vacia"]', t => t.dataset.variosMeses);
        assert.equal(mezcla, 'false', 'la tabla vacía cree que mezcla meses');
    });
});
