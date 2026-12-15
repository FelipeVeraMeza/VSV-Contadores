// ============================================================================
// F29 · «INICIAR EN EL SII» EN MASA · 15-12-2026
// ----------------------------------------------------------------------------
//   node --test qa/casos/f29-proceso-masivo.test.mjs
//
// Sin entrar al SII: los pasos (extraer, propuesta) se reemplazan por falsos
// que esperan un rato y anotan quién corrió con qué. Se revisa:
//   · nunca más de N empresas a la vez, y todas terminan;
//   · cada empresa usa SU clave y SU declaración (nada se cruza entre pantallas);
//   · los honorarios se piden siempre;
//   · si la extracción falla, no se entra a la propuesta;
//   · una falla en una empresa no frena a las demás;
//   · el resultado de cada una (guardado, ya declarado, no guardado y por qué);
//   · flujo completo: si el robot guardó en el SII, el F29 queda «Guardado» en
//     la app (contra la base, con una empresa de prueba que se borra al final).
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, cerrar, alTerminar, sesionDe } from '../arnes.mjs';
import { enParalelo, crearCupo } from '../../src/lib/enParalelo.js';
import { tipoFallaExtraccion, resumirFallaNavegador, SIN_RECURSOS_NAVEGADOR, FALLA_EXTRACCION } from '../../src/lib/declaraciones.js';
import { explicar as explicarFallaSii } from '../../src/services/extraccionSii.js';
import { procesarLoteF29, paraleloF29, marcarGuardadoPorRobot, motivoSinInformacion, soloCredencialesF29, debeReintentarPropuesta, aplicarEstadoF29, marcarDeclaradoSinMovimiento, recalcularDeclaracion } from '../../src/controllers/iva.controllers.js';

after(cerrar);
const pausa = (ms) => new Promise(r => setTimeout(r, ms));

describe('enParalelo', () => {
    test('respeta el tope, mantiene el orden y aísla los errores', async () => {
        let ahora = 0, maximo = 0;
        const r = await enParalelo([1, 2, 3, 4, 5, 6, 7, 8, 9], 4, async (x) => {
            ahora++; maximo = Math.max(maximo, ahora);
            await pausa(20 + (x % 3) * 15);
            ahora--;
            if (x === 5) throw new Error('cinco');
            return x * 10;
        });
        assert.equal(maximo, 4);
        assert.deepEqual(r.map(x => x.ok ? x.valor : x.error.message), [10, 20, 30, 40, 'cinco', 60, 70, 80, 90]);
    });
    test('lista vacía y tope raro', async () => {
        assert.deepEqual(await enParalelo([], 4, async () => 1), []);
        assert.equal((await enParalelo([1, 2], 0, async (x) => x)).length, 2, 'tope 0 se toma como 1');
    });
});

describe('Proceso masivo (pasos falsos)', () => {
    const empresas = ['A', 'B', 'C', 'D', 'E', 'F'];
    const decls = empresas.map((e, i) => ({ id: `d${i}`, empresa_id: `emp-${e}`, estado: 'datos_listos' }));
    const estadoNuevo = () => ({ total: decls.length, terminadas: 0, fallidas: 0, guardadas: 0,
        filas: decls.map(d => ({ id: d.id, empresaId: d.empresa_id, razonSocial: d.empresa_id, etapa: 'en_cola' })) });

    test('4 a la vez, cada una con su clave, honorarios siempre, y el resultado de cada una', async () => {
        let ahora = 0, maximo = 0;
        const llamadas = [];
        const extraer = async (d, _req, op) => {
            ahora++; maximo = Math.max(maximo, ahora);
            llamadas.push({ paso: 'extraer', id: d.id, honorariosSiempre: op.honorariosSiempre });
            op.avisar(`Extrayendo ${d.empresa_id}`, `EMPRESA ${d.empresa_id}`);
            await pausa(30);
            ahora--;
            if (d.id === 'd2') return { ok: false, nombre: `EMPRESA ${d.empresa_id}`, motivo: 'La clave del SII no es correcta.', tipo: 'clave' };
            return { ok: true, nombre: `EMPRESA ${d.empresa_id}`, reutilizada: d.id === 'd1', cred: { rutLogin: `rut-${d.empresa_id}`, empresa: d.empresa_id } };
        };
        const propuesta = async (fila, _req, cred, lectura) => {
            ahora++; maximo = Math.max(maximo, ahora);
            llamadas.push({ paso: 'sii', id: fila.id, empresa: fila.empresa_id, cred: cred.empresa, fresca: fila.fresca });
            lectura.detalle = 'Leyendo la propuesta…';
            await pausa(40);
            ahora--;
            if (fila.id === 'd3') { lectura.error = 'El SII no terminó de cargar la página.'; lectura.falla = 'otro'; return; }
            if (fila.id === 'd4') { lectura.yaDeclarado = true; return; }
            if (fila.id === 'd5') { lectura.total = 3836; lectura.guardadoSii = { guardado: false, bloqueado: true, mensaje: 'el PPM no se aceptó: la base no coincide.' }; return; }
            lectura.total = 1183;
            lectura.guardadoSii = { guardado: true, mensaje: 'Guardado' };
        };
        const leerFila = async (id) => ({ ...decls.find(d => d.id === id), fresca: true });
        const marcadas = [];
        const marcarGuardado = async (id) => { marcadas.push(id); if (id === 'd1') throw new Error('Alguien cambió esta declaración recién.'); return 'guardado'; };
        const estado = estadoNuevo();
        const avances = [];
        await procesarLoteF29(decls, { user: {} }, estado, { extraer, propuesta, leerFila, marcarGuardado, paralelo: 4, alAvanzar: (e) => avances.push(e.terminadas) });

        assert.ok(maximo <= 4, `nunca más de 4 a la vez (fueron ${maximo})`);
        assert.equal(estado.terminadas, 6);
        assert.equal(estado.fallidas, 2, 'd2 (clave) y d3 (SII)');
        assert.equal(estado.guardadas, 2, 'd0 y d1');
        // Honorarios siempre; la propuesta, solo de las que se extrajeron bien.
        assert.ok(llamadas.filter(l => l.paso === 'extraer').every(l => l.honorariosSiempre === true));
        assert.deepEqual(llamadas.filter(l => l.paso === 'sii').map(l => l.id).sort(), ['d0', 'd1', 'd3', 'd4', 'd5']);
        // Nada se cruza: cada propuesta con SU declaración (leída de nuevo) y SU clave.
        for (const l of llamadas.filter(x => x.paso === 'sii')) {
            assert.equal(l.cred, decls.find(d => d.id === l.id).empresa_id.replace('emp-', 'emp-'), 'la clave es la de su empresa');
            assert.equal(l.cred, l.empresa);
            assert.equal(l.fresca, true, 'la propuesta usa la fila recién leída, con lo extraído');
        }
        const f = Object.fromEntries(estado.filas.map(x => [x.id, x]));
        assert.deepEqual([f.d0.etapa, f.d0.guardado, f.d0.total], ['listo', true, 1183]);
        assert.equal(f.d1.reutilizada, true, 'd1 ya estaba descargada: no se volvió a bajar el RCV');
        assert.deepEqual([f.d2.etapa, f.d2.paso, f.d2.tipo], ['error', 'extraer', 'clave']);
        assert.deepEqual([f.d3.etapa, f.d3.paso], ['error', 'sii']);
        assert.deepEqual([f.d4.etapa, f.d4.yaDeclarado, f.d4.motivo], ['listo', true, 'El SII ya tiene este mes declarado.']);
        assert.deepEqual([f.d5.etapa, f.d5.guardado], ['listo', false]);
        assert.match(f.d5.motivo, /PPM no se aceptó/);
        assert.equal(f.d0.razonSocial, 'EMPRESA emp-A', 'el nombre que dio la extracción');
        // Flujo completo: solo las que el robot guardó en el SII se marcan en la app.
        assert.deepEqual(marcadas.sort(), ['d0', 'd1']);
        assert.equal(f.d0.estadoApp, 'guardado');
        assert.equal(f.d0.avisoApp, null);
        assert.match(f.d1.avisoApp, /guardado en el SII, pero no se pudo marcar en la app/);
        assert.equal(f.d5.estadoApp, null, 'no guardada en el SII: la app no se toca');
        assert.equal(avances.at(-1), 6);
    });

    test('la extracción falla por el SII: igual entra al F29 y guarda si coincide; sin clave o clave mala, no (SEMBRANDO UN SUEÑO 11-2026)', async () => {
        const extraer = async (d) => {
            if (d.id === 'd0') return { ok: false, nombre: 'SEMBRANDO', motivo: 'El SII no dejó elegir el período 11/2026.', tipo: 'otro' };
            if (d.id === 'd1') return { ok: false, nombre: 'SUHOUSE', motivo: 'No se puede extraer de SUHOUSE: falta la clave del SII.', tipo: 'sin_clave' };
            if (d.id === 'd2') return { ok: false, nombre: 'APRENDIZAJE', motivo: 'El SII respondió: la clave no es correcta.', tipo: 'clave' };
            if (d.id === 'd3') return { ok: false, nombre: 'OTRA', motivo: 'El SII se cortó.', tipo: 'otro' };
            return { ok: true, nombre: d.empresa_id, cred: { empresa: d.empresa_id } };
        };
        const entraron = [];
        const propuesta = async (fila, _r, cred, lectura) => { entraron.push([fila.id, cred.empresa]); lectura.total = 0; lectura.guardadoSii = { guardado: true }; };
        const credencialesParaSeguir = async (d) => (d.id === 'd3'
            ? { ok: false, motivo: 'Falta la clave del SII.', tipo: 'sin_clave' }
            : { ok: true, cred: { empresa: d.empresa_id }, nombre: `NOMBRE ${d.empresa_id}`, reutilizada: true });
        const estado = estadoNuevo();
        await procesarLoteF29(decls, { user: {} }, estado, { extraer, propuesta, credencialesParaSeguir,
            leerFila: async (id) => decls.find(d => d.id === id), marcarGuardado: async () => 'guardado', paralelo: 2 });
        const f = Object.fromEntries(estado.filas.map(x => [x.id, x]));
        // SEMBRANDO: falló la extracción, entró igual con SU clave, guardó y lo avisa.
        assert.deepEqual([f.d0.etapa, f.d0.guardado, f.d0.estadoApp], ['listo', true, 'guardado']);
        assert.match(f.d0.avisoApp, /No se pudo extraer \(El SII no dejó elegir el período 11\/2026\.\); se entró igual al SII/);
        assert.equal(f.d0.razonSocial, 'SEMBRANDO');
        assert.ok(entraron.some(([id, emp]) => id === 'd0' && emp === 'emp-A'), 'con la clave de su empresa');
        // Sin clave o con la clave mala: no se entra.
        assert.deepEqual([f.d1.etapa, f.d1.tipo], ['error', 'sin_clave']);
        assert.deepEqual([f.d2.etapa, f.d2.tipo], ['error', 'clave']);
        // Si tampoco hay credenciales para seguir, queda el error original de la extracción.
        assert.deepEqual([f.d3.etapa, f.d3.paso, f.d3.motivo], ['error', 'extraer', 'El SII se cortó.']);
        assert.deepEqual(entraron.map(([id]) => id).sort(), ['d0', 'd4', 'd5']);
        assert.equal(f.d4.avisoApp, null, 'sin falla de extracción no hay aviso');
    });

    test('sin movimiento presentada por el robot: «listo», declarada, sin marcar «Guardado» (ANITA MARIA 11-2026)', async () => {
        const extraer = async (d) => ({ ok: true, nombre: d.empresa_id, cred: {} });
        const propuesta = async (fila, _r, _c, lectura) => {
            lectura.sinInformacion = true;
            if (fila.id === 'd0') { lectura.sinMovimiento = { declarado: true, mensaje: 'La declaración sin movimiento ha sido generada en forma exitosa.' }; lectura.estadoApp = 'declarado'; }
            if (fila.id === 'd1') lectura.sinMovimiento = { declarado: false, incierto: true, mensaje: 'Se apretó «Enviar» (sin movimiento) y el SII no confirmó. NO la vuelvas a enviar.' };
        };
        const marcadas = [];
        const estado = { ...estadoNuevo(), total: 3, filas: estadoNuevo().filas.slice(0, 3) };
        await procesarLoteF29(decls.slice(0, 3), { user: {} }, estado, { extraer, propuesta, leerFila: async (id) => decls.find(d => d.id === id),
            marcarGuardado: async (id) => { marcadas.push(id); return 'guardado'; }, paralelo: 3 });
        const f = Object.fromEntries(estado.filas.map(x => [x.id, x]));
        assert.deepEqual([f.d0.etapa, f.d0.declaradoSinMovimiento, f.d0.estadoApp, f.d0.guardado], ['listo', true, 'declarado', false]);
        assert.match(f.d0.motivo, /^Declarada SIN MOVIMIENTO en el SII \(recibida con éxito\) y «Declarado» en la app/);
        assert.match(f.d1.motivo, /NO la vuelvas a enviar/);
        assert.equal(f.d1.declaradoSinMovimiento, false);
        assert.match(f.d2.motivo, /^Hacer a mano: sin movimientos/);
        assert.equal(estado.declaradas, 1);
        assert.deepEqual(marcadas, [], '«Guardado» no se toca: la declarada ya está cerrada');
    });

    test('si un paso lanza, esa empresa queda con error y las demás siguen', async () => {
        const extraer = async (d) => { if (d.id === 'd0') throw new Error('se cayó la base'); return { ok: true, cred: {} }; };
        const propuesta = async (_f, _r, _c, lectura) => { lectura.guardadoSii = { guardado: true }; };
        const estado = estadoNuevo();
        await procesarLoteF29(decls, { user: {} }, estado, { extraer, propuesta, leerFila: async (id) => decls.find(d => d.id === id), marcarGuardado: async () => 'guardado', paralelo: 3 });
        assert.equal(estado.terminadas, 6);
        assert.equal(estado.fallidas, 1);
        assert.equal(estado.guardadas, 5);
        assert.match(estado.filas[0].motivo, /se cayó la base/);
    });

    test('el SII sin información del mes: queda «listo» con qué hacer, sin marcar nada', async () => {
        const extraer = async () => ({ ok: true, cred: {} });
        const propuesta = async (_f, _r, _c, lectura) => { lectura.sinInformacion = true; };
        const marcadas = [];
        const sinCifras = decls.slice(0, 1);
        const estado = { ...estadoNuevo(), total: 1, filas: estadoNuevo().filas.slice(0, 1) };
        await procesarLoteF29(sinCifras, { user: {} }, estado, { extraer, propuesta, leerFila: async (id) => ({ ...decls.find(d => d.id === id), total_pagar: 0 }),
            marcarGuardado: async (id) => { marcadas.push(id); }, paralelo: 1 });
        const f = estado.filas[0];
        assert.deepEqual([f.etapa, f.sinInformacion, f.guardado], ['listo', true, false]);
        assert.match(f.motivo, /^Hacer a mano: sin movimientos/);
        assert.equal(estado.fallidas, 0);
        assert.deepEqual(marcadas, [], 'no se marca guardado');
        // Con cifras en el cálculo NO se sugiere declarar sin movimiento.
        assert.match(motivoSinInformacion({ ventas_netas: 1000 }), /No la declares sin movimiento/);
        assert.match(motivoSinInformacion({ ventas_netas: 0, total_pagar: 0 }), /Declárala con «Declarar sin movimiento» en el SII.*el robot la presenta solo cuando todo el F29 está en \$0/);
    });

    test('«Solo F29 en el SII»: no extrae; sin clave legible, esa empresa queda con error y no entra al SII', async () => {
        const r = await soloCredencialesF29({ empresa_id: '00000000-0000-0000-0000-000000000000' }, { user: {} });
        assert.equal(r.ok, false);
        assert.match(r.motivo, /no existe/);
        const entradas = [];
        const estado = { ...estadoNuevo(), total: 1, filas: estadoNuevo().filas.slice(0, 1) };
        await procesarLoteF29(decls.slice(0, 1), { user: {} }, estado, {
            extraer: async () => ({ ok: true, cred: { empresa: 'A' }, reutilizada: true }),
            propuesta: async (_f, _r, cred, lectura) => { entradas.push(cred.empresa); lectura.guardadoSii = { guardado: true }; },
            leerFila: async (id) => decls.find(d => d.id === id), marcarGuardado: async () => 'guardado', paralelo: 1 });
        assert.deepEqual(entradas, ['A']);
        assert.equal(estado.filas[0].reutilizada, true, 'no se bajó nada');
        assert.equal(estado.guardadas, 1);
    });

    test('cuántas a la vez: 4 por defecto (10 ahogó a Railway, 15-12-2026), F29_PARALELO entre 1 y 10', () => {
        const antes = process.env.F29_PARALELO;
        delete process.env.F29_PARALELO; assert.equal(paraleloF29(), 4);
        process.env.F29_PARALELO = '2'; assert.equal(paraleloF29(), 2);
        process.env.F29_PARALELO = '20'; assert.equal(paraleloF29(), 10);
        process.env.F29_PARALELO = 'x'; assert.equal(paraleloF29(), 4);
        if (antes === undefined) delete process.env.F29_PARALELO; else process.env.F29_PARALELO = antes;
    });
});

// ---------------------------------------------------------------------------
// EL SERVIDOR NO PUDO ABRIR EL NAVEGADOR · 15-12-2026
// Con 10 a la vez, Chrome murió al arrancar en Railway (textos reales del panel
// de noviembre): 55 F29 con error sin haber entrado al SII.
// ---------------------------------------------------------------------------
const EAGAIN = 'Failed to launch the browser process: spawn /root/.cache/puppeteer/chrome/linux-148.0.7778.97/chrome-linux64/chrome EAGAIN stderr: TROUBLESHOOTING: https://pptr.dev/troubleshooting';
const PTHREAD = 'Failed to launch the browser process: Code: null stderr: [1856:1856:1215/185143.191946:ERROR:base/threading/platform_thread_posix.cc:162] pthread_create: Resource temporarily unavailable (11) [1856:1856:1215/185143.192088:FATAL:content/browser/scheduler/browser_task_executor.cc:305] Failed to start BrowserThread:IO Received signal 6 #0 0x556eb6890593 (/root/.cache/puppeteer/chrome/linux-148.0.7778.97/chrome-linux64/chrome+0x6404592) r8: 00000b180040967c [end of stack trace] TROUBLESHOOTING: https://pptr.dev/troubleshooting';
const FORK = 'Failed to launch the browser process: Code: null stderr: [5204:5204:1215/185316.666604:ERROR:third_party/crashpad/crashpad/util/posix/spawn_subprocess.cc:145] fork: Resource temporarily unavailable (11) TROUBLESHOOTING: https://pptr.dev/troubleshooting';

describe('Falla del servidor: el error en una línea y su propio tipo', () => {
    test('los tres textos reales se leen como «servidor» y quedan en una frase', () => {
        for (const t of [EAGAIN, PTHREAD, FORK]) {
            assert.equal(tipoFallaExtraccion(t), 'servidor');
            assert.equal(resumirFallaNavegador(t), SIN_RECURSOS_NAVEGADOR);
            assert.equal(tipoFallaExtraccion(resumirFallaNavegador(t)), 'servidor', 'la frase sigue siendo «servidor»');
        }
        assert.ok(FALLA_EXTRACCION.servidor.corto);
    });
    test('lo que rodea al bloque se conserva (el aviso de la extracción, «NO la vuelvas a enviar»)', () => {
        const doble = `${PTHREAD} (No se pudo extraer (${EAGAIN}); se entró igual al SII con las cifras que ya tenía la app.)`;
        assert.equal(resumirFallaNavegador(doble),
            `${SIN_RECURSOS_NAVEGADOR} (No se pudo extraer (${SIN_RECURSOS_NAVEGADOR}); se entró igual al SII con las cifras que ya tenía la app.)`);
        const envio = 'Se apretó «Enviar» (sin movimiento) y después falló: socket hang up. NO la vuelvas a enviar: revisa en el SII «Consulta de Estado» si quedó presentada.';
        assert.equal(resumirFallaNavegador(envio), envio);
        assert.equal(resumirFallaNavegador(null), null);
    });
    test('un Chrome que no abre por otra razón no se confunde con falta de recursos', () => {
        const otro = 'Failed to launch the browser process! /usr/bin/chrome: error while loading shared libraries: libnss3.so TROUBLESHOOTING: https://pptr.dev/troubleshooting';
        assert.equal(resumirFallaNavegador(otro), 'El navegador del robot no pudo abrir.');
        assert.equal(tipoFallaExtraccion(otro), 'otro');
    });
    test('las de siempre no cambian de grupo', () => {
        assert.equal(tipoFallaExtraccion('El SII respondió: "La Clave Tributaria ingresada no es correcta"'), 'clave');
        assert.equal(tipoFallaExtraccion('No se puede extraer de BAGI SpA: falta la clave del SII de la empresa.'), 'sin_clave');
        assert.equal(tipoFallaExtraccion('El SII no mostró la propuesta del período.'), 'otro');
    });
    test('la extracción explica la falla de Chrome en una línea, no como «el SII está lento»', () => {
        assert.equal(explicarFallaSii(EAGAIN), SIN_RECURSOS_NAVEGADOR);
        assert.match(explicarFallaSii('Navigation timeout of 30000 ms exceeded'), /El SII dejó de responder/);
    });
});

describe('crearCupo', () => {
    test('respeta el límite y, al bajar, las que vienen esperan', async () => {
        const cupo = crearCupo(3);
        await cupo.tomar(); await cupo.tomar(); await cupo.tomar();
        let entro = false;
        const cuarta = cupo.tomar().then(() => { entro = true; });
        await pausa(5);
        assert.equal(entro, false, 'con 3 ocupados la cuarta espera');
        assert.equal(cupo.bajar(), true);
        assert.equal(cupo.limite, 2);
        cupo.soltar(); await pausa(5);
        assert.equal(entro, false, 'bajó a 2: con 2 ocupados todavía no entra');
        cupo.soltar(); await cuarta;
        assert.equal(entro, true);
        assert.equal(cupo.enUso, 2);
    });
    test('nunca baja del piso y no baja dos veces seguidas dentro de la pausa', () => {
        let t = 0;
        const cupo = crearCupo(4, { pausaBajarMs: 60000, ahora: () => t });
        assert.equal(cupo.bajar(), true);
        assert.equal(cupo.bajar(), false, '4 fallas juntas bajan uno, no tres');
        t = 60000; assert.equal(cupo.bajar(), true);
        t = 120000; assert.equal(cupo.bajar(), true);
        t = 180000; assert.equal(cupo.bajar(), false, 'piso 1');
        assert.equal(cupo.limite, 1);
    });
});

describe('Proceso masivo: sin recursos para abrir el navegador, la empresa vuelve a la cola', () => {
    const decls = ['A', 'B', 'C', 'D'].map((e, i) => ({ id: `s${i}`, empresa_id: `emp-${e}`, estado: 'pendiente' }));
    const estadoNuevo = (lista = decls) => ({ total: lista.length, terminadas: 0, fallidas: 0, guardadas: 0,
        filas: lista.map(d => ({ id: d.id, empresaId: d.empresa_id, razonSocial: d.empresa_id, etapa: 'en_cola' })) });
    const leerFila = async (id) => decls.find(d => d.id === id);
    const rapido = { esperaSinRecursosMs: 5, pausaBajarMs: 0, marcarGuardado: async () => 'guardado' };

    test('falla al extraer y al entrar al F29: se reintenta, baja el cupo y termina guardada, sin contar error', async () => {
        const intentos = {};
        const extraer = async (d) => {
            intentos[d.id] = (intentos[d.id] || 0) + 1;
            // s0: la extracción no abre Chrome la primera vez (lo que da explicar()).
            if (d.id === 's0' && intentos[d.id] === 1) return { ok: false, nombre: 'A', motivo: SIN_RECURSOS_NAVEGADOR, tipo: 'servidor' };
            return { ok: true, nombre: d.empresa_id, cred: { empresa: d.empresa_id } };
        };
        const enSii = {};
        const propuesta = async (fila, _r, _c, lectura) => {
            enSii[fila.id] = (enSii[fila.id] || 0) + 1;
            // s1: el robot del F29 no abre Chrome la primera vez (texto crudo de Puppeteer).
            if (fila.id === 's1' && enSii[fila.id] === 1) { lectura.error = EAGAIN; lectura.falla = 'otro'; return; }
            lectura.total = 100; lectura.guardadoSii = { guardado: true };
        };
        const vistos = [];
        const estado = estadoNuevo();
        await procesarLoteF29(decls, { user: {} }, estado, { ...rapido, extraer, propuesta, leerFila, paralelo: 4,
            alAvanzar: (e) => vistos.push(...e.filas.filter(f => f.etapa === 'en_cola' && /servidor no pudo abrir/.test(f.detalle || '')).map(f => f.id)) });
        const f = Object.fromEntries(estado.filas.map(x => [x.id, x]));
        assert.deepEqual(Object.values(f).map(x => x.etapa), ['listo', 'listo', 'listo', 'listo']);
        assert.equal(estado.fallidas, 0, 'la falla del servidor no cuenta como error');
        assert.equal(estado.terminadas, 4, 'cada empresa se cuenta una sola vez');
        assert.equal(estado.guardadas, 4);
        assert.equal(intentos.s0, 2);
        assert.equal(enSii.s0, 1, 's0 no entró al SII hasta que la extracción abrió');
        assert.equal(enSii.s1, 2);
        assert.equal(intentos.s1, 2, 'la vuelta a la cola repite la empresa completa');
        assert.equal(estado.reintentosServidor, 2);
        assert.ok(estado.paralelo < 4, `el cupo bajó (quedó en ${estado.paralelo})`);
        assert.match(estado.avisoParalelo, /bajó a \d a la vez/);
        assert.ok(vistos.includes('s0') && vistos.includes('s1'), 'el panel la muestra en cola con el motivo');
    });

    test('sin más intentos: error «servidor» en una línea, con cuántas veces se intentó', async () => {
        const uno = decls.slice(0, 1);
        const estado = estadoNuevo(uno);
        let veces = 0;
        await procesarLoteF29(uno, { user: {} }, estado, { ...rapido, intentosSinRecursos: 3, leerFila, paralelo: 2,
            extraer: async () => ({ ok: true, cred: {} }),
            propuesta: async (_f, _r, _c, lectura) => { veces++; lectura.error = PTHREAD; lectura.falla = 'servidor'; } });
        const f = estado.filas[0];
        assert.equal(veces, 3);
        assert.deepEqual([f.etapa, f.paso, f.tipo], ['error', 'sii', 'servidor']);
        assert.equal(f.motivo, `${SIN_RECURSOS_NAVEGADOR} Se intentó 3 veces.`);
        assert.doesNotMatch(f.motivo, /stderr|pthread|TROUBLESHOOTING/);
        assert.equal(estado.fallidas, 1);
    });

    test('si se apretó «Enviar» nunca se reintenta, aunque el texto hable de recursos', async () => {
        const uno = decls.slice(0, 1);
        const estado = estadoNuevo(uno);
        let veces = 0;
        await procesarLoteF29(uno, { user: {} }, estado, { ...rapido, leerFila, paralelo: 1,
            extraer: async () => ({ ok: true, cred: {} }),
            propuesta: async (_f, _r, _c, lectura) => {
                veces++;
                lectura.error = 'Se apretó «Enviar» (sin movimiento) y después falló: Resource temporarily unavailable. NO la vuelvas a enviar: revisa en el SII «Consulta de Estado» si quedó presentada.';
                lectura.falla = 'servidor';
            } });
        assert.equal(veces, 1);
        assert.equal(estado.filas[0].etapa, 'error');
        assert.match(estado.filas[0].motivo, /NO la vuelvas a enviar/);
    });

    test('si un paso lanza por falta de recursos, también vuelve a la cola', async () => {
        const uno = decls.slice(0, 1);
        const estado = estadoNuevo(uno);
        let veces = 0;
        await procesarLoteF29(uno, { user: {} }, estado, { ...rapido, leerFila, paralelo: 1,
            extraer: async () => { veces++; if (veces === 1) throw new Error(FORK); return { ok: true, cred: {} }; },
            propuesta: async (_f, _r, _c, lectura) => { lectura.guardadoSii = { guardado: true }; } });
        assert.equal(veces, 2);
        assert.equal(estado.filas[0].etapa, 'listo');
        assert.equal(estado.fallidas, 0);
    });

    test('las otras fallas no se reintentan: clave mala y SII caído quedan como antes', async () => {
        const dos = decls.slice(0, 2);
        const estado = estadoNuevo(dos);
        let entradas = 0;
        await procesarLoteF29(dos, { user: {} }, estado, { ...rapido, leerFila, paralelo: 2,
            extraer: async (d) => (d.id === 's0'
                ? { ok: false, motivo: 'El SII respondió: la clave no es correcta.', tipo: 'clave' }
                : { ok: true, cred: {} }),
            propuesta: async (_f, _r, _c, lectura) => { entradas++; lectura.error = 'El SII no mostró la propuesta del período.'; lectura.falla = 'otro'; } });
        assert.equal(entradas, 1);
        assert.deepEqual(estado.filas.map(f => [f.etapa, f.tipo]), [['error', 'clave'], ['error', 'otro']]);
        assert.equal(estado.reintentosServidor, undefined);
    });
});

describe('Flujo completo: lo guardado por el robot queda «Guardado» en la app (base real)', () => {
    const MARCA = `QA-flujo-${Date.now().toString(36)}`;
    let ctx = null;
    const nueva = async (estado, alertas = []) => (await pool.query(
        `INSERT INTO f29_declaracion (organizacion_id, empresa_id, periodo, estado, vencimiento, alertas)
         VALUES ($1, $2, $3::date, $4, '2026-11-20', $5::jsonb) RETURNING id`,
        [ctx.yo.organizacion_id, ctx.empresa, estado === 'pendiente' ? '2026-09-01' : '2026-10-01', estado, JSON.stringify(alertas)])).rows[0].id;
    const leer = async (id) => (await pool.query(`SELECT * FROM f29_declaracion WHERE id = $1`, [id])).rows[0];
    const req = () => ({ user: { usuarioId: ctx.yo.usuario_id, nombre: ctx.yo.nombre, rol: ctx.yo.rol, organizacionId: ctx.yo.organizacion_id } });

    test('pendiente → datos listos → guardado, a mi nombre y con el motivo del robot', async (t) => {
        const s = await sesionDe('Administrador');
        if (!s) { t.skip('sin sesión de administrador'); return; }
        // Fuera de cartera y sin ficha: el ciclo del mes nunca la toma.
        const { rows: [e] } = await pool.query(
            `INSERT INTO empresa (razon_social, organizacion_id, activo, en_cartera) VALUES ($1, $2, true, false) RETURNING id`,
            [`${MARCA} SPA`, s.organizacion_id]);
        ctx = { yo: s, empresa: e.id };
        alTerminar(async () => {
            await pool.query('DELETE FROM f29_declaracion WHERE empresa_id = $1', [e.id]);
            await pool.query('DELETE FROM empresa WHERE id = $1', [e.id]);
        });

        const id = await nueva('pendiente');
        assert.equal(await marcarGuardadoPorRobot(id, req()), 'guardado');
        const d = await leer(id);
        assert.equal(d.estado, 'guardado');
        assert.equal(d.responsable_id, s.usuario_id, 'sin responsable: queda a nombre de quien lanzó el flujo');
        assert.ok(d.guardado_at, 'con fecha de guardado');
        const { rows: ev } = await pool.query(
            `SELECT estado_desde, estado_hasta, motivo FROM f29_evento WHERE declaracion_id = $1 AND tipo = 'estado' ORDER BY created_at`, [id]);
        assert.deepEqual(ev.map(x => `${x.estado_desde}→${x.estado_hasta}`), ['pendiente→datos_listos', 'datos_listos→guardado']);
        assert.ok(ev.every(x => /robot guardó el borrador en el SII/.test(x.motivo)));
    });

    test('con alertas de error igual se marca: el robot solo guarda si el SII coincide', async (t) => {
        if (!ctx) { t.skip('sin sesión de administrador'); return; }
        const id = await nueva('datos_listos', [{ nivel: 'error', codigo: 'ppm_falta', texto: 'falta la tasa' }]);
        assert.equal(await marcarGuardadoPorRobot(id, req()), 'guardado');
    });

    test('«Marcar declarado» desde «Datos listos»: solo si el SII confirmó que está declarado o sin movimientos (AGUA YA)', async (t) => {
        if (!ctx) { t.skip('sin sesión de administrador'); return; }
        const id = (await pool.query(
            `INSERT INTO f29_declaracion (organizacion_id, empresa_id, periodo, estado, vencimiento)
             VALUES ($1, $2, '2026-08-01', 'datos_listos', '2026-09-20') RETURNING id`,
            [ctx.yo.organizacion_id, ctx.empresa])).rows[0].id;
        const lectura = (resultado, minutos) => pool.query(
            `INSERT INTO f29_propuesta_sii (declaracion_id, organizacion_id, empresa_id, periodo, resultado, created_at)
             VALUES ($1, $2, $3, '2026-08-01', $4, now() - ($5 || ' minutes')::interval)`,
            [id, ctx.yo.organizacion_id, ctx.empresa, resultado, String(minutos)]);
        // Sin lectura del SII: la regla de siempre, con un mensaje que dice qué hacer.
        await assert.rejects(aplicarEstadoF29(await leer(id), 'declarado', req()), (e) => e.status === 409 && /aprieta «Iniciar»/.test(e.message));
        // Una lectura de error no cuenta; una normal («leida») tampoco.
        await lectura('leida', 30);
        await lectura('error', 1);
        await assert.rejects(aplicarEstadoF29(await leer(id), 'declarado', req()), (e) => e.status === 409);
        // El SII dijo «declaración vigente»: se marca directo, con el motivo.
        await lectura('ya_declarado', 5);
        const act = await aplicarEstadoF29(await leer(id), 'declarado', req());
        assert.equal(act.estado, 'declarado');
        assert.ok(act.declarado_at);
        const { rows: [ev] } = await pool.query(
            `SELECT estado_desde, estado_hasta, motivo FROM f29_evento WHERE declaracion_id = $1 AND tipo = 'estado' ORDER BY created_at DESC LIMIT 1`, [id]);
        assert.equal(`${ev.estado_desde}→${ev.estado_hasta}`, 'datos_listos→declarado');
        assert.match(ev.motivo, /El SII ya tiene este mes declarado/);
        // Con impuesto a pagar igual pide la fecha de pago.
        const id2 = (await pool.query(
            `INSERT INTO f29_declaracion (organizacion_id, empresa_id, periodo, estado, vencimiento, total_pagar)
             VALUES ($1, $2, '2026-07-01', 'pendiente', '2026-08-20', 5000) RETURNING id`,
            [ctx.yo.organizacion_id, ctx.empresa])).rows[0].id;
        await pool.query(
            `INSERT INTO f29_propuesta_sii (declaracion_id, organizacion_id, empresa_id, periodo, resultado)
             VALUES ($1, $2, $3, '2026-07-01', 'sin_informacion')`, [id2, ctx.yo.organizacion_id, ctx.empresa]);
        await assert.rejects(aplicarEstadoF29(await leer(id2), 'declarado', req()), /fecha de pago/);
        assert.equal((await aplicarEstadoF29(await leer(id2), 'declarado', req(), { fechaPago: '2026-08-15' })).estado, 'declarado');
    });

    test('presentada sin movimiento por el robot → «Declarado» en la app, a mi nombre y con el motivo', async (t) => {
        if (!ctx) { t.skip('sin sesión de administrador'); return; }
        const id = (await pool.query(
            `INSERT INTO f29_declaracion (organizacion_id, empresa_id, periodo, estado, vencimiento, total_pagar)
             VALUES ($1, $2, '2026-06-01', 'pendiente', '2026-07-20', 0) RETURNING id`,
            [ctx.yo.organizacion_id, ctx.empresa])).rows[0].id;
        await pool.query(`INSERT INTO f29_propuesta_sii (declaracion_id, organizacion_id, empresa_id, periodo, resultado)
            VALUES ($1, $2, $3, '2026-06-01', 'sin_informacion')`, [id, ctx.yo.organizacion_id, ctx.empresa]);
        assert.equal(await marcarDeclaradoSinMovimiento(id, req(), 'Tu Declaración de F29 ha sido recibida con éxito'), 'declarado');
        const d = await leer(id);
        assert.equal(d.estado, 'declarado');
        assert.equal(d.responsable_id, ctx.yo.usuario_id);
        const { rows: [ev] } = await pool.query(
            `SELECT estado_desde, estado_hasta, motivo FROM f29_evento WHERE declaracion_id = $1 AND tipo = 'estado' ORDER BY created_at DESC LIMIT 1`, [id]);
        assert.equal(`${ev.estado_desde}→${ev.estado_hasta}`, 'pendiente→declarado');
        assert.match(ev.motivo, /El robot la declaró SIN MOVIMIENTO en el SII \(todo en \$0\): Tu Declaración de F29 ha sido recibida con éxito/);
        assert.equal(await marcarDeclaradoSinMovimiento(id, req()), 'declarado', 'otra vez no hace nada');
    });

    test('remanente: la propuesta del SII SIN 504 es $0 (no el de nuestro mes anterior); con 504, el del SII (ANGHELLS 11-2026)', async (t) => {
        if (!ctx) { t.skip('sin sesión de administrador'); return; }
        await pool.query(`INSERT INTO f29_declaracion (organizacion_id, empresa_id, periodo, estado, vencimiento, remanente_siguiente)
            VALUES ($1, $2, '2026-03-01', 'declarado', '2026-04-20', 37111)`, [ctx.yo.organizacion_id, ctx.empresa]);
        const id = (await pool.query(`INSERT INTO f29_declaracion (organizacion_id, empresa_id, periodo, estado, vencimiento)
            VALUES ($1, $2, '2026-04-01', 'datos_listos', '2026-05-20') RETURNING id`, [ctx.yo.organizacion_id, ctx.empresa])).rows[0].id;
        const lectura = async (lineas) => {
            const { rows: [u] } = await pool.query(`INSERT INTO f29_propuesta_sii (declaracion_id, organizacion_id, empresa_id, periodo, resultado)
                VALUES ($1, $2, $3, '2026-04-01', 'leida') RETURNING id`, [id, ctx.yo.organizacion_id, ctx.empresa]);
            for (const [codigo, valor] of Object.entries(lineas)) {
                await pool.query(`INSERT INTO f29_propuesta_linea (propuesta_id, codigo, valor_sii) VALUES ($1, $2, $3)`, [u.id, codigo, valor]);
            }
        };
        // Sin propuesta: el de nuestro mes anterior, como siempre.
        let r = await recalcularDeclaracion(await leer(id), req());
        assert.equal(Number(r.entrada.remanente_anterior), 37111);
        // La propuesta trae la línea 504 vacía: $0, del SII, con aviso de la diferencia.
        await lectura({ 115: 0.125, 504: null, 563: 743450, 91: 929 });
        r = await recalcularDeclaracion(await leer(id), req());
        assert.equal(Number(r.entrada.remanente_anterior), 0);
        assert.equal(r.origen.remanente_anterior.fuente, 'sii');
        assert.match(r.origen.remanente_anterior.de, /sin 504/);
        const aviso = r.alertas.find(a => a.codigo === 'remanente_sii');
        assert.ok(aviso, 'avisa que nuestro mes anterior dejó otro remanente');
        assert.match(aviso.texto, /\(\$0\) no es el de nuestro F29 .* \(\$37\.111\)/);
        // Con 504: manda el del SII.
        await new Promise(ok => setTimeout(ok, 20));
        await lectura({ 115: 0.125, 504: 120763, 91: 0 });
        r = await recalcularDeclaracion(await leer(id), req());
        assert.equal(Number(r.entrada.remanente_anterior), 120763);
        assert.match(r.origen.remanente_anterior.de, /propuesta F29 \(504\)/);
    });

    test('lo ya guardado o declarado no se toca', async (t) => {
        if (!ctx) { t.skip('sin sesión de administrador'); return; }
        await pool.query(`UPDATE f29_declaracion SET estado = 'declarado' WHERE empresa_id = $1 AND periodo = '2026-10-01'`, [ctx.empresa]);
        const id = (await pool.query(`SELECT id FROM f29_declaracion WHERE empresa_id = $1 AND periodo = '2026-10-01'`, [ctx.empresa])).rows[0].id;
        assert.equal(await marcarGuardadoPorRobot(id, req()), 'declarado');
        assert.equal(await marcarGuardadoPorRobot('00000000-0000-0000-0000-000000000000', req()), null);
    });
});

describe('Reintento de la propuesta ante fallas pasajeras del SII (HM y MR. PASTA 11-2026)', () => {
    test('página en blanco, «Cargando la aplicación» o conexión cortada: se reintenta', () => {
        for (const error of [
            'El SII no generó la propuesta. El SII dice: Rut: 77280077-0 · Servicios online · Botones: Mi Sii | Contáctanos | Ayudas',
            'El SII volvió tres veces a pedir el período (se queda en «Cargando la aplicación»). Intenta de nuevo en unos minutos.',
            'El SII no terminó de cargar la página (se quedó en «Cargando la aplicación»). Intenta de nuevo en unos minutos.',
            'Navigation timeout of 60000 ms exceeded',
            'net::ERR_CONNECTION_RESET at https://www4.sii.cl/propuestaf29ui/internet/',
        ]) assert.ok(debeReintentarPropuesta({ ok: false, error }), error);
    });
    test('«Guardar Formulario» sin confirmación del SII: se reintenta', () => {
        const r = { ok: true, propuesta: { guardadoSii: { guardado: false, mensaje: 'Se apretó «Guardar Formulario» y el SII no confirmó que se guardó (mostró: «Cargando...»).' } } };
        assert.match(debeReintentarPropuesta(r), /no confirmó/);
    });
    test('clave rechazada, cifras que no cuadran, guardado o ya declarado: NO se reintenta', () => {
        assert.equal(debeReintentarPropuesta({ ok: false, error: 'El SII respondió: la clave no es correcta. Navigation timeout' }), null);
        assert.equal(debeReintentarPropuesta({ ok: true, propuesta: { guardadoSii: { guardado: false, bloqueado: true, mensaje: 'no coinciden los honorarios' } } }), null);
        assert.equal(debeReintentarPropuesta({ ok: true, propuesta: { guardadoSii: { guardado: true, mensaje: 'ok' } } }), null);
        assert.equal(debeReintentarPropuesta({ ok: true, yaDeclarado: true, noOfrecido: true, mensaje: 'El SII ya no ofrece noviembre 2026' }), null);
        assert.equal(debeReintentarPropuesta({ ok: true, sinInformacion: true }), null);
        assert.equal(debeReintentarPropuesta(null), null);
        // Después de apretar «Enviar» (sin movimiento) NUNCA se reintenta: podría presentarse dos veces.
        assert.equal(debeReintentarPropuesta({ ok: false, noReintentar: true, error: 'Se apretó «Enviar» (sin movimiento) y después falló: Navigation timeout' }), null);
        assert.equal(debeReintentarPropuesta({ ok: true, sinInformacion: true, sinMovimiento: { declarado: false, incierto: true, mensaje: 'no confirmó' } }), null);
    });
});
