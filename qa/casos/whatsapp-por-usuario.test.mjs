// ============================================================================
// CADA WHATSAPP ES DE SU DUEÑO
// ----------------------------------------------------------------------------
// EL PEDIDO (Felipe, 05-10-2026): «en wsp cada usuario debería tener su wsp, no
// como organización. A mí como admin se me ve el wsp de Mati vinculado».
//
// LO QUE PASABA: un Administrador veía TODAS las sesiones de su organización.
// En VSV los tres del equipo son Administradores, así que cuando Mati vinculó su
// número, Felipe y Víctor pasaron a ver —y a poder contestar— sus chats.
//
// LA REGLA: la sesión es de quien la creó (`creado_por`). Ni otro Administrador
// de la misma oficina la ve, ni la puede abrir pidiéndola por su id.
//
// ESTA PRUEBA SE CORRIÓ CONTRA LA REGLA VIEJA Y FALLABA.
// ============================================================================
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { pool, cerrar, alTerminar } from '../arnes.mjs';
import * as repo from '../../src/services/whatsapp/whatsappRepo.js';

const MARCA = `QA-wa-dueno-${Date.now().toString(36)}`;
let duenio, otro, sesionId;

before(async () => {
    // Dos Administradores de la MISMA organización: el caso real de VSV.
    const { rows } = await pool.query(
        `SELECT u.id, u.organizacion_id FROM usuario u
          WHERE u.activo AND u.rol::text = 'Administrador' AND u.organizacion_id IN (
                SELECT organizacion_id FROM usuario WHERE activo AND rol::text = 'Administrador'
                 GROUP BY 1 HAVING count(*) >= 2 LIMIT 1)
          ORDER BY u.created_at LIMIT 2`);
    assert.equal(rows.length, 2, 'hace falta una organización con dos Administradores');
    [duenio, otro] = rows;
    const { rows: [s] } = await pool.query(
        `INSERT INTO whatsapp_sesion (organizacion_id, nombre, activo, estado, creado_por)
         VALUES ($1, $2, true, 'desconectado', $3) RETURNING id`,
        [duenio.organizacion_id, MARCA, duenio.id]);
    sesionId = s.id;
    alTerminar(() => pool.query('DELETE FROM whatsapp_sesion WHERE id = $1', [sesionId]));
});

const scopeDe = (u) => repo.resolverScope({ rol: 'Administrador', organizacionId: u.organizacion_id, usuarioId: u.id });

describe('Quién ve una sesión de WhatsApp', () => {
    test('el dueño la ve en su lista y puede abrirla', async () => {
        const scope = await scopeDe(duenio);
        const lista = await repo.listarSesiones(scope);
        assert.ok(lista.some(s => s.id === sesionId), 'el dueño no ve su propia sesión');
        assert.equal(await repo.puedeAcceder(scope, sesionId), true);
    });

    test('otro Administrador de la misma oficina NO la ve en su lista', async () => {
        const lista = await repo.listarSesiones(await scopeDe(otro));
        assert.ok(!lista.some(s => s.id === sesionId), 'otro Administrador ve la sesión ajena');
    });

    test('otro Administrador NO puede abrirla pidiéndola por su id', async () => {
        assert.equal(await repo.puedeAcceder(await scopeDe(otro), sesionId), false);
    });

    test('un Administrador sin usuario identificado no ve ninguna', async () => {
        const scope = { rol: 'Administrador', organizacionId: duenio.organizacion_id, empresaId: null, usuarioId: null };
        assert.equal((await repo.listarSesiones(scope)).length, 0);
        assert.equal(await repo.puedeAcceder(scope, sesionId), false);
    });
});

test('cierre', async () => { await cerrar(); });
