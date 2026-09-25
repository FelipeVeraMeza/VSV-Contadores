// ============================================================================
// LA IA DE WHATSAPP NO PUEDE PREGUNTARLE LO MISMO A LA BASE EN CADA MENSAJE
// ----------------------------------------------------------------------------
// MEDIDO EL 24-09-2026, contando las consultas de un ciclo real de respuesta:
//
//     4 consultas por mensaje · 40 por diez mensajes
//
//       1. SELECT * FROM whatsapp_sesion WHERE id = $1
//       2. SELECT ... FROM whatsapp_mensaje  (el historial)
//       3. SELECT ... FROM whatsapp_conocimiento
//       4. SELECT * FROM whatsapp_ia_config
//
// De las cuatro, TRES piden datos que casi nunca cambian: la sesión, el
// conocimiento y la configuración del modelo. Solo el historial cambia en cada
// mensaje, porque acaba de llegar uno.
//
// Y el encabezado de conocimiento.js decía «se envía completo en cada consulta,
// CACHEADO». No había caché en ninguna parte del servicio: el comentario
// describía algo que no existía.
//
// POR QUÉ IMPORTA DE VERDAD
//
// No es solo latencia. El pool de Postgres es de 10 conexiones compartidas con
// TODA la aplicación (src/database/db.js). Una conversación activa con varios
// mensajes seguidos gasta conexiones en releer lo mismo, y eso compite con el
// resto del sistema: los cobros, la contabilidad, el CRM. Con varias
// conversaciones a la vez, el bot puede dejar sin conexiones al sistema entero.
//
// UN CACHÉ SIN INVALIDACIÓN ES PEOR QUE NINGUNO
//
// Si se cachea el conocimiento y alguien lo edita, el bot seguiría contestando
// con la versión vieja sin que nadie entienda por qué. Por eso el caché tiene
// que tener TTL corto y una forma explícita de limpiarlo, y esta suite lo
// comprueba: no alcanza con que sea rápido, tiene que poder olvidar.
//
// ESTA PRUEBA SE ESCRIBIÓ ANTES DEL CACHÉ Y FALLABA CON «4 consultas».
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, cerrar } from '../arnes.mjs';
import * as repo from '../../src/services/whatsapp/whatsappRepo.js';

let contexto = null;

// Cuenta las consultas que pasan por el pool mientras corre `fn`.
async function contando(fn) {
    const original = pool.query.bind(pool);
    const consultas = [];
    pool.query = (...args) => {
        consultas.push(String(args[0]?.text || args[0]).replace(/\s+/g, ' ').slice(0, 70));
        return original(...args);
    };
    try { await fn(); } finally { pool.query = original; }
    return consultas;
}

// Lo que el bot hace por CADA mensaje entrante (whatsappBot.js:291-315).
async function cicloDeRespuesta() {
    await repo.obtenerSesion(contexto.sesion_id);
    await Promise.all([
        repo.historialParaIA(contexto.conv_id),
        repo.obtenerConocimiento(contexto.organizacion_id, contexto.sesion_id),
        repo.obtenerIaConfig(contexto.organizacion_id),
    ]);
}

before(async () => {
    const { rows } = await pool.query(
        `SELECT c.id AS conv_id, s.id AS sesion_id, s.organizacion_id
           FROM whatsapp_conversacion c
           JOIN whatsapp_sesion s ON s.id = c.sesion_id
          LIMIT 1`);
    contexto = rows[0] || null;
});

after(async () => { await cerrar(); });

describe('El ciclo de respuesta no relee lo que no cambia', () => {
    test('DIEZ MENSAJES NO CUESTAN CUARENTA CONSULTAS', async (t) => {
        if (!contexto) return t.skip('sin conversaciones de WhatsApp en la base');

        repo.limpiarCacheIA?.();
        // El primer ciclo puebla el caché; se mide a partir del segundo, que es
        // el caso real: una conversación con varios mensajes seguidos.
        await cicloDeRespuesta();

        const consultas = await contando(async () => {
            for (let i = 0; i < 10; i++) await cicloDeRespuesta();
        });

        // El historial SÍ tiene que leerse cada vez: acaba de llegar un mensaje.
        // Diez mensajes son diez historiales y nada más.
        assert.ok(consultas.length <= 12,
            `10 mensajes costaron ${consultas.length} consultas (${(consultas.length / 10).toFixed(1)} por mensaje). `
          + `Solo el historial debería releerse. Consultas: ${[...new Set(consultas)].join(' | ')}`);
    });

    test('el historial SÍ se relee: es lo único que cambió', async (t) => {
        if (!contexto) return t.skip('sin conversaciones');

        const consultas = await contando(async () => { await cicloDeRespuesta(); });
        const leyoHistorial = consultas.some(c => /whatsapp_mensaje/i.test(c));
        assert.ok(leyoHistorial,
            'no se leyó el historial: la IA respondería sin el mensaje nuevo');
    });

    test('el conocimiento y la config NO se releen en el segundo mensaje', async (t) => {
        if (!contexto) return t.skip('sin conversaciones');

        repo.limpiarCacheIA?.();
        await cicloDeRespuesta();                       // puebla
        const consultas = await contando(cicloDeRespuesta); // segundo mensaje

        const releyo = consultas.filter(c =>
            /whatsapp_conocimiento|whatsapp_ia_config|whatsapp_sesion/i.test(c));
        assert.equal(releyo.length, 0,
            `se releyeron datos que no cambiaron: ${releyo.join(' | ')}`);
    });
});

describe('El caché puede olvidar', () => {
    test('EXISTE UNA FORMA EXPLÍCITA DE LIMPIARLO', () => {
        // Sin esto, editar el conocimiento no tiene efecto hasta que se
        // reinicie el servidor, y nadie entiende por qué el bot repite lo viejo.
        assert.equal(typeof repo.limpiarCacheIA, 'function',
            'whatsappRepo no exporta limpiarCacheIA(): un caché que no se puede invalidar deja al bot con datos viejos');
    });

    test('limpiarlo obliga a volver a leer la base', async (t) => {
        if (!contexto) return t.skip('sin conversaciones');

        await cicloDeRespuesta();          // deja todo cacheado
        repo.limpiarCacheIA();
        const consultas = await contando(cicloDeRespuesta);

        const volvioALeer = consultas.some(c => /whatsapp_conocimiento/i.test(c));
        assert.ok(volvioALeer,
            'tras limpiar el caché el conocimiento no se volvió a leer: el bot quedaría con la versión vieja para siempre');
    });

    test('el caché caduca solo, sin que nadie lo limpie', () => {
        // Un TTL acotado es la red de seguridad para cuando el conocimiento se
        // edita por fuera de la app (un UPDATE a mano en la base, por ejemplo).
        const ttl = repo.TTL_CACHE_IA_MS;
        assert.equal(typeof ttl, 'number', 'whatsappRepo no expone TTL_CACHE_IA_MS');
        assert.ok(ttl > 0 && ttl <= 5 * 60 * 1000,
            `el TTL del caché es ${ttl}ms: debe ser positivo y no pasar de 5 minutos, o un cambio en el conocimiento tarda demasiado en verse`);
    });
});

describe('El conocimiento se puede cargar desde la aplicación', () => {
    test('HAY UNA RUTA PARA ESCRIBIR EL CONOCIMIENTO', async () => {
        // Hallazgo del 24-09-2026: whatsapp_conocimiento y whatsapp_ia_config
        // tenían 0 filas y NINGÚN controlador ni ruta las escribía. El bot las
        // lee, pero no había forma de llenarlas desde la app: el conocimiento
        // solo se podía cambiar editando conocimiento.js y desplegando.
        const { readFileSync } = await import('node:fs');
        const rutas = readFileSync('src/routes/whatsapp.routes.js', 'utf8');
        assert.match(rutas, /conocimiento/i,
            'no hay ninguna ruta de conocimiento: la IA solo se puede editar tocando código y desplegando');
    });

    test('y una para la configuración del modelo', async () => {
        const { readFileSync } = await import('node:fs');
        const rutas = readFileSync('src/routes/whatsapp.routes.js', 'utf8');
        assert.match(rutas, /ia-config|ia_config|configuracion-ia/i,
            'no hay ruta para whatsapp_ia_config: las instrucciones y el modelo no se pueden cambiar sin desplegar');
    });
});
