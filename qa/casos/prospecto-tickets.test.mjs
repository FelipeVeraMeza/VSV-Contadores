// ============================================================================
// CRM-003 · LOS TICKETS DE UN PROSPECTO, EN SU FICHA
// ----------------------------------------------------------------------------
// EL CASO MIGUEL (09-09-2026)
// «pasó de prospecto a cliente, que es lo que pasó con Miguel, que contrató y
// no aparece específico».
//
// Miguel existe como persona, existe un ticket con su nombre, y las dos cosas
// vivían separadas: `tarea.persona_id` estaba en NULL en las 589 tareas de la
// organización.
//
// LO CURIOSO ES QUE LA MITAD YA ESTABA HECHA.
// El formulario de tarea SÍ permite elegir un prospecto —tiene buscador y
// todo—, y el backend SÍ acepta `personaId`. Lo que faltaba era el otro lado:
// la ficha del prospecto no mostraba sus tickets. Vincular no servía de nada
// porque el resultado no se veía en ninguna parte, así que nadie vinculaba.
//
// AISLAMIENTO: crea su propio prospecto y su propia tarea dentro de una
// transacción que SIEMPRE se revierte. No toca datos reales.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pedir, pool, cerrar } from '../arnes.mjs';

let org = null;
let usuario = null;
let listo = false;

before(async () => {
    const { rows } = await pool.query(
        `SELECT s.usuario_id, u.organizacion_id
           FROM sessions s JOIN usuario u ON u.id = s.usuario_id
          WHERE s.expires_at > NOW() AND u.activo AND u.rol::text = 'Administrador'
          ORDER BY s.expires_at DESC LIMIT 1`);
    if (!rows.length) return;
    usuario = rows[0].usuario_id;
    org = rows[0].organizacion_id;
    listo = true;
});

after(cerrar);

/** Monta prospecto + tarea vinculada, ejecuta y revierte SIEMPRE. */
async function conProspectoYTarea(fn) {
    const c = await pool.connect();
    try {
        await c.query('BEGIN');
        const { rows: [p] } = await c.query(
            `INSERT INTO persona (id, organizacion_id, nombre, apellidos, estado,
                                  origen, creado_por, ejecutivo_id, activo)
             VALUES (gen_random_uuid(), $1, '[PRUEBA] Prospecto', 'CRM-003',
                     'prospecto', 'manual', $2, $2, true)
             RETURNING id`, [org, usuario]);

        const { rows: [t] } = await c.query(
            `INSERT INTO tarea (id, organizacion_id, titulo, estado, prioridad,
                                persona_id, creado_por, responsable_id)
             VALUES (gen_random_uuid(), $1, '[PRUEBA] Crear empresa del prospecto',
                     'pendiente', 'alta', $2, $3, $3)
             RETURNING id`, [org, p.id, usuario]);

        // Una segunda tarea NO vinculada, para comprobar que no se cuela.
        await c.query(
            `INSERT INTO tarea (id, organizacion_id, titulo, estado, prioridad, creado_por)
             VALUES (gen_random_uuid(), $1, '[PRUEBA] Tarea sin prospecto',
                     'pendiente', 'media', $2)`, [org, usuario]);

        return await fn(c, p.id, t.id);
    } finally {
        await c.query('ROLLBACK').catch(() => {});
        c.release();
    }
}

// El SELECT que agregó CRM-003 a la ficha, tal como corre en el controlador.
const TICKETS_DE = `
  SELECT t.id, t.titulo, t.estado, t.prioridad, t.vence_at,
         pr.nombre AS proyecto_nombre, u.nombre AS responsable_nombre,
         (SELECT COUNT(*)::int FROM tarea h
           WHERE h.parent_id = t.id AND h.archivada_at IS NULL
             AND h.estado <> 'cancelada') AS subtareas,
         (SELECT COUNT(*)::int FROM tarea h
           WHERE h.parent_id = t.id AND h.archivada_at IS NULL
             AND h.estado = 'completada') AS subtareas_hechas
    FROM tarea t
    LEFT JOIN proyecto pr ON pr.id = t.proyecto_id
    LEFT JOIN usuario  u  ON u.id  = t.responsable_id
   WHERE t.persona_id = $1 AND t.archivada_at IS NULL
   ORDER BY t.estado = 'completada' ASC, t.vence_at ASC NULLS LAST, t.created_at DESC
   LIMIT 20`;

describe('CRM-003 · la ficha del prospecto trae sus tickets', () => {
    test('UN TICKET VINCULADO APARECE EN LA FICHA', async () => {
        // El caso Miguel. Si esto falla, contratar sigue sin quedar registrado
        // en ninguna parte que se pueda consultar.
        if (!listo) return;
        await conProspectoYTarea(async (c, personaId) => {
            const { rows } = await c.query(TICKETS_DE, [personaId]);
            assert.equal(rows.length, 1, `la ficha trajo ${rows.length} tickets, se esperaba 1`);
            assert.equal(rows[0].titulo, '[PRUEBA] Crear empresa del prospecto');
        });
    });

    test('una tarea SIN prospecto no se cuela en la ficha', async () => {
        if (!listo) return;
        await conProspectoYTarea(async (c, personaId) => {
            const { rows } = await c.query(TICKETS_DE, [personaId]);
            assert.ok(!rows.some(r => r.titulo.includes('sin prospecto')),
                'apareció una tarea que no pertenece a este prospecto');
        });
    });

    test('el ticket trae lo necesario para pintarlo sin abrirlo', async () => {
        if (!listo) return;
        await conProspectoYTarea(async (c, personaId) => {
            const { rows: [t] } = await c.query(TICKETS_DE, [personaId]);
            for (const campo of ['titulo', 'estado', 'prioridad', 'responsable_nombre']) {
                assert.ok(t[campo] !== undefined, `falta «${campo}» en el ticket`);
            }
            assert.equal(typeof t.subtareas, 'number', 'no trae el avance de subtareas');
        });
    });

    test('las archivadas no aparecen', async () => {
        // Archivar es para sacar de en medio; si igual salieran acá, archivar
        // no serviría de nada.
        if (!listo) return;
        await conProspectoYTarea(async (c, personaId, tareaId) => {
            await c.query(`UPDATE tarea SET archivada_at = NOW() WHERE id = $1`, [tareaId]);
            const { rows } = await c.query(TICKETS_DE, [personaId]);
            assert.equal(rows.length, 0, 'un ticket archivado sigue apareciendo en la ficha');
        });
    });

    test('lo cerrado va abajo, lo urgente arriba', async () => {
        if (!listo) return;
        await conProspectoYTarea(async (c, personaId) => {
            await c.query(
                `INSERT INTO tarea (id, organizacion_id, titulo, estado, prioridad, persona_id, creado_por)
                 VALUES (gen_random_uuid(), $1, '[PRUEBA] Ya terminada', 'completada', 'alta', $2, $3)`,
                [org, personaId, usuario]);
            const { rows } = await c.query(TICKETS_DE, [personaId]);
            assert.equal(rows.length, 2);
            assert.equal(rows[rows.length - 1].estado, 'completada',
                'la completada debería quedar al final');
        });
    });
});

describe('El endpoint de la ficha lo devuelve', () => {
    test('la API incluye el campo «tareas»', async () => {
        // Comprueba el controlador de verdad, no solo el SQL. Si el campo no
        // llega, la pantalla no tiene qué pintar.
        const { rows } = await pool.query(
            `SELECT id FROM persona WHERE organizacion_id = $1 AND activo LIMIT 1`, [org]);
        if (!rows.length) {
            console.log('      ℹ no hay prospectos para comprobarlo');
            return;
        }
        const r = await pedir(`/personas/${rows[0].id}`);
        assert.equal(r.estado, 200, `respondió ${r.estado}`);
        assert.ok(Array.isArray(r.datos.persona?.tareas),
            'la ficha no devuelve «tareas»: el bloque de tickets quedaría siempre vacío');
    });
});

describe('El estado real del vínculo', () => {
    test('cuántas tareas están enlazadas a un prospecto', async () => {
        // Informa, no falla. Al 10-09-2026 eran 0 de 589: la funcionalidad
        // existía a medias y por eso no se usaba. Este número debería subir.
        const { rows: [n] } = await pool.query(
            `SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (WHERE persona_id IS NOT NULL)::int AS con_persona,
                    COUNT(*) FILTER (WHERE empresa_id IS NOT NULL)::int AS con_empresa
               FROM tarea WHERE organizacion_id = $1 AND archivada_at IS NULL`, [org]);
        console.log(`      ℹ ${n.con_persona} de ${n.total} tareas enlazadas a un prospecto, ` +
                    `${n.con_empresa} a una empresa.`);
    });
});
