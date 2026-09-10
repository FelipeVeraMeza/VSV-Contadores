// ============================================================================
// EL HISTORIAL DEL EMBUDO NO SE DUPLICA
// ----------------------------------------------------------------------------
// EL HALLAZGO (10-09-2026)
// 127 de 135 personas tenían el MISMO cambio de estado anotado DOS VECES,
// separadas por 8 a 21 milisegundos. Una fila decía «Cambio manual» y la otra
// el motivo real («dejaron de contestar»), y el orden variaba entre casos:
//
//     Cambio manual        -> dejaron de contestar    71 casos
//     dejaron de contestar -> Cambio manual           55 casos
//
// Ese orden invertido es la firma de dos peticiones en paralelo. Nadie pulsa
// dos veces en 15 ms: era el mismo envío llegando duplicado.
//
// POR QUÉ IMPORTA MÁS DE LO QUE PARECE
// `persona_estado_historial` es lo único que permite auditar y revertir el
// embudo comercial. La tabla `tarea` no tiene nada parecido —por eso no
// automatizamos cierres de tareas— y este historial era la razón por la que sí
// se podía dejar que la IA tocara etapas comerciales.
//
// Un historial con cada cambio duplicado y motivos contradictorios no sirve
// para auditar ni para revertir. Justo la pieza en la que se apoyaba WA-002.
//
// La comprobación de «ya está en ese estado» no bastaba: las dos peticiones
// consultan antes de que cualquiera escriba. Hace falta que la segunda ESPERE
// a la primera, y eso solo lo puede hacer la base.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pedir, pool, cerrar } from '../arnes.mjs';

let personaId = null;
let estadoOriginal = null;

before(async () => {
    const r = await pedir('/personas', {
        metodo: 'POST',
        cuerpo: { nombre: `QA-estado-${Date.now().toString(36)}`, tipo: 'PROSPECTO' },
    });
    personaId = r.datos?.persona?.id || r.datos?.id || null;
    if (personaId) {
        const { rows } = await pool.query(
            `SELECT estado::text AS e FROM persona WHERE id = $1`, [personaId]);
        estadoOriginal = rows[0]?.e || null;
    }
});

after(async () => {
    if (personaId) {
        await pool.query(`DELETE FROM persona_estado_historial WHERE persona_id = $1`, [personaId]).catch(() => {});
        await pool.query(`DELETE FROM nota WHERE persona_id = $1`, [personaId]).catch(() => {});
        await pool.query(`DELETE FROM persona WHERE id = $1`, [personaId]).catch(() => {});
    }
    await cerrar();
});

const filasDe = async (id, estado) => (await pool.query(
    `SELECT COUNT(*)::int AS n FROM persona_estado_historial
      WHERE persona_id = $1 AND estado_nuevo::text = $2`, [id, estado])).rows[0].n;

describe('Cambiar el estado de una persona', () => {
    test('el cambio se registra una vez', async () => {
        if (!personaId) return;
        const r = await pedir(`/personas/${personaId}/estado`, {
            metodo: 'PUT', cuerpo: { estado: 'perdido', motivo: 'prueba' },
        });
        assert.ok(r.estado < 400, `respondió ${r.estado}`);
        assert.equal(await filasDe(personaId, 'perdido'), 1,
            'el cambio no quedó anotado exactamente una vez');
    });

    test('DOS PETICIONES A LA VEZ DEJAN UNA SOLA FILA', async () => {
        // LA PRUEBA QUE JUSTIFICA EL ARREGLO.
        //
        // Se mandan las dos EN PARALELO, sin esperar a la primera: es
        // exactamente lo que pasaba en producción. Sin el candado, ambas
        // consultan «¿ya está en ese estado?», las dos ven que no, y las dos
        // escriben.
        if (!personaId) return;
        await pedir(`/personas/${personaId}/estado`, {
            metodo: 'PUT', cuerpo: { estado: 'prospecto', motivo: 'volver' },
        });
        const antes = await filasDe(personaId, 'inactivo');

        await Promise.all([
            pedir(`/personas/${personaId}/estado`, {
                metodo: 'PUT', cuerpo: { estado: 'inactivo', motivo: 'primero' } }),
            pedir(`/personas/${personaId}/estado`, {
                metodo: 'PUT', cuerpo: { estado: 'inactivo', motivo: 'segundo' } }),
        ]);

        assert.equal(await filasDe(personaId, 'inactivo') - antes, 1,
            'dos peticiones simultáneas dejaron más de una fila en el historial');
    });

    test('cambiar de verdad a otro estado sí se anota', async () => {
        // El candado no puede impedir el trabajo real: dos cambios distintos
        // son dos filas, como debe ser.
        if (!personaId) return;
        const antes = await filasDe(personaId, 'activo');
        const r = await pedir(`/personas/${personaId}/estado`, {
            metodo: 'PUT', cuerpo: { estado: 'activo', motivo: 'cerró' },
        });
        assert.ok(r.estado < 400, `respondió ${r.estado}`);
        assert.equal(await filasDe(personaId, 'activo') - antes, 1,
            'un cambio legítimo no quedó anotado');
    });

    test('el motivo que se escribe es el que queda', async () => {
        // Si se pierde el motivo, el historial dice QUÉ pasó pero no POR QUÉ,
        // que es justo lo que hace falta para revisar una cartera.
        if (!personaId) return;
        await pedir(`/personas/${personaId}/estado`, {
            metodo: 'PUT', cuerpo: { estado: 'perdido', motivo: 'no contestó nunca' },
        });
        const { rows } = await pool.query(
            `SELECT motivo FROM persona_estado_historial
              WHERE persona_id = $1 AND estado_nuevo::text = 'perdido'
              ORDER BY created_at DESC LIMIT 1`, [personaId]);
        assert.equal(rows[0]?.motivo, 'no contestó nunca');
    });
});

describe('Lo que quedó de la depuración del 08-09', () => {
    test('cuántas personas arrastran historial duplicado', async () => {
        // Informa, no falla: son datos ya escritos y no se corrigen solos.
        // Al 10-09-2026 eran 127 de 135. El arreglo impide que crezca; limpiar
        // lo viejo es una decisión aparte, porque borrar historial de verdad
        // no es reversible.
        const { rows: [n] } = await pool.query(
            `SELECT COUNT(*)::int AS personas FROM (
               SELECT persona_id FROM persona_estado_historial
                GROUP BY persona_id, estado_nuevo, created_at::date
               HAVING COUNT(*) > 1) x`);
        console.log(`      ℹ ${n.personas} persona(s) con el mismo cambio anotado más de una vez el mismo día.`);
    });
});
