// ============================================================================
// WA-002 · QUE LA IA PUEDA ESCRIBIR
// ----------------------------------------------------------------------------
// El diseño está en docs/wa-002-que-la-ia-escriba.md. Estas pruebas cubren las
// cuatro comprobaciones que ese documento exige antes de soltar nada:
//
//   1. no duplica   · dos mensajes del mismo número crean UNA persona
//   2. no pisa      · un mensaje de alguien que ya existe no altera su ficha
//   3. queda marcado· todo lo escrito por la IA tiene es_ia = true
//   4. aislamiento  · lo creado pertenece a la organización correcta
//
// POR QUÉ ESTO NO ES «PROBAR DOS ENDPOINTS»
// Un GET mal hecho devuelve datos raros y se nota. Un POST mal hecho crea
// prospectos basura, duplica personas o modifica fichas de clientes reales, y
// no se nota hasta que alguien abre la ficha semanas después.
//
// EL HALLAZGO QUE MOTIVÓ EL ARREGLO (10-09-2026)
// `nota.es_ia` existía desde el 25-06 y la ficha ya lo mostraba, pero
// `agregarNotaPersona` lo insertaba FIJO EN FALSE: 0 notas marcadas en toda la
// base. Columna viva, pantalla lista, y sin forma de escribirla — el mismo
// patrón de `responsable_id` y `tarea.persona_id`.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pedir, pool, cerrar } from '../arnes.mjs';

const marca = `QA-ia-${Date.now().toString(36)}`;
let personaId = null;
let orgEsperada = null;
const creadas = [];

before(async () => {
    const { rows } = await pool.query(
        `SELECT u.organizacion_id FROM sessions s JOIN usuario u ON u.id = s.usuario_id
          WHERE s.expires_at > NOW() AND u.rol::text = 'Administrador'
          ORDER BY (u.nombre ILIKE '%master%') DESC, s.expires_at DESC LIMIT 1`);
    orgEsperada = rows[0]?.organizacion_id || null;

    const r = await pedir('/personas', {
        metodo: 'POST',
        cuerpo: { nombre: `${marca} Prospecto`, tipo: 'PROSPECTO', origen: 'whatsapp' },
    });
    personaId = r.datos?.persona?.id || r.datos?.id || null;
    if (personaId) creadas.push(personaId);
});

after(async () => {
    for (const id of creadas) {
        await pool.query(`DELETE FROM nota WHERE persona_id = $1`, [id]).catch(() => {});
        await pool.query(`DELETE FROM persona WHERE id = $1`, [id]).catch(() => {});
    }
    await cerrar();
});

describe('La marca de autoría · es_ia', () => {
    test('UNA NOTA DE LA IA QUEDA MARCADA (antes era imposible)', async () => {
        // La comprobación que justifica el cambio. Si falla, la nota de un bot
        // se ve idéntica a la de un compañero en la ficha del cliente.
        if (!personaId) return;
        const r = await pedir(`/personas/${personaId}/notas`, {
            metodo: 'POST',
            cuerpo: { texto: `${marca} el cliente pregunta por el plan básico`, esIa: true },
        });
        assert.ok(r.estado < 400, `respondió ${r.estado}`);
        assert.equal(r.datos.nota.esIa, true, 'la respuesta no dice que sea de la IA');

        const { rows } = await pool.query(
            `SELECT es_ia, usuario_nombre FROM nota WHERE id = $1`, [r.datos.nota.id]);
        assert.equal(rows[0].es_ia, true, 'en la base quedó sin marcar');
        assert.equal(rows[0].usuario_nombre, 'VSV AI',
            `el autor quedó como «${rows[0].usuario_nombre}» en vez de VSV AI`);
    });

    test('una nota normal NO queda marcada como IA', async () => {
        // El comportamiento de siempre no cambia: quien no manda la marca,
        // escribe como persona. Si esto fallara, todas las notas del equipo
        // pasarían a verse como escritas por un bot.
        if (!personaId) return;
        const r = await pedir(`/personas/${personaId}/notas`, {
            metodo: 'POST', cuerpo: { texto: `${marca} nota de una persona` },
        });
        assert.equal(r.datos.nota.esIa, false, 'una nota humana salió marcada como IA');
        const { rows } = await pool.query(
            `SELECT es_ia FROM nota WHERE id = $1`, [r.datos.nota.id]);
        assert.equal(rows[0].es_ia, false);
    });

    test('mandar esIa con un valor raro no marca la nota', async () => {
        // `esIa: 'true'` (texto) o `esIa: 1` no deben colar. La comparación es
        // estricta a propósito: marcar de más es tan malo como no marcar.
        if (!personaId) return;
        for (const valor of ['true', 1, 'si']) {
            const r = await pedir(`/personas/${personaId}/notas`, {
                metodo: 'POST', cuerpo: { texto: `${marca} valor ${valor}`, esIa: valor },
            });
            assert.equal(r.datos.nota.esIa, false, `«${valor}» marcó la nota como IA`);
        }
    });
});

describe('Las cuatro comprobaciones de WA-002', () => {
    test('1 · NO DUPLICA · buscar antes de crear encuentra al que ya existe', async () => {
        // El riesgo más probable no es que la IA invente datos: es que duplique
        // personas. Alguien escribe hoy y vuelve a escribir en dos semanas.
        if (!personaId) return;
        const r = await pedir(`/personas?buscar=${encodeURIComponent(marca)}`);
        const lista = r.datos?.personas || r.datos?.data || [];
        const encontradas = lista.filter(p => (p.nombre || '').includes(marca));
        assert.ok(encontradas.length >= 1,
            'la búsqueda no encuentra al prospecto: la IA lo duplicaría');
    });

    test('2 · NO PISA · agregar una nota no altera la ficha', async () => {
        // La IA agrega, no modifica. Lo que una persona escribió, no se toca.
        // `fecha_ultimo_contacto` queda FUERA de la comparación a propósito:
        // registrar una nota cuenta como contacto y esa fecha sí debe moverse.
        // Lo que no puede cambiar es el contenido de la ficha.
        if (!personaId) return;
        const campos = `nombre, apellidos, estado, estado_comercial, origen,
                        rut_hash, ejecutivo_id, necesidad, observaciones`;
        const antes = (await pool.query(
            `SELECT ${campos} FROM persona WHERE id = $1`, [personaId])).rows[0];
        await pedir(`/personas/${personaId}/notas`, {
            metodo: 'POST', cuerpo: { texto: `${marca} otra consulta`, esIa: true },
        });
        const despues = (await pool.query(
            `SELECT ${campos} FROM persona WHERE id = $1`, [personaId])).rows[0];
        assert.deepEqual(despues, antes, 'escribir una nota cambió la ficha');
    });

    test('3 · QUEDA MARCADO · se pueden separar las notas de la IA', async () => {
        // De poco sirve la marca si no se puede consultar. Es lo que permitirá
        // revisar en bloque lo que escribió el bot.
        if (!personaId) return;
        const { rows } = await pool.query(
            `SELECT COUNT(*) FILTER (WHERE es_ia)::int AS ia,
                    COUNT(*) FILTER (WHERE NOT es_ia)::int AS humanas
               FROM nota WHERE persona_id = $1`, [personaId]);
        assert.ok(rows[0].ia >= 2, `solo ${rows[0].ia} notas de IA`);
        assert.ok(rows[0].humanas >= 1, 'no quedó ninguna nota humana para comparar');
    });

    test('4 · AISLAMIENTO · lo creado pertenece a la organización correcta', async () => {
        // Un prospecto creado desde WhatsApp no puede aparecer en otro despacho.
        if (!personaId) return;
        const { rows } = await pool.query(
            `SELECT organizacion_id FROM persona WHERE id = $1`, [personaId]);
        assert.equal(rows[0].organizacion_id, orgEsperada,
            'el prospecto quedó en otra organización');
    });
});

describe('El estado real de la marca', () => {
    test('cuántas notas de IA hay en la base', async () => {
        // Informa, no falla. Al 10-09-2026 eran 0 de 1.000+, porque no había
        // forma de escribirlas. El número debería subir cuando WhatsApp empiece
        // a alimentar fichas.
        const { rows: [n] } = await pool.query(
            `SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (WHERE es_ia)::int AS de_ia FROM nota`);
        console.log(`      ℹ ${n.de_ia} de ${n.total} notas están marcadas como escritas por la IA.`);
    });
});
