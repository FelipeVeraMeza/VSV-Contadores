// ============================================================================
// ASIGNAR RESPONSABLE A UNA EMPRESA
// ----------------------------------------------------------------------------
// EL HALLAZGO (10-09-2026)
// 101 de 103 empresas activas no tenían responsable. No era desidia: el
// responsable solo se podía elegir AL CREAR la empresa. `updateClienteCRM` ni
// siquiera tocaba la columna `responsable_id`, así que las que ya existían no
// tenían por dónde asignarse.
//
// Es el mismo patrón que apareció con `tarea.persona_id`: la columna existe, la
// pantalla la muestra, y no hay forma de escribirla. La funcionalidad estaba a
// medias, y por eso el dato estaba vacío.
//
// LO QUE MÁS SE CUIDA ACÁ ES EL AISLAMIENTO POR ORGANIZACIÓN.
// El responsable llega como un id por el cuerpo de la petición. Sin validar,
// se podría poner de responsable a alguien de otro despacho mandando su id a
// mano — y ese usuario aparecería en la ficha de un cliente que no es suyo.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pedir, pool, cerrar } from '../arnes.mjs';

let empresaId = null;
let usuarioId = null;
let responsableOriginal = null;
let giroOriginal = null;
let ajeno = null;

before(async () => {
    const { rows: e } = await pool.query(
        `SELECT id, responsable_id, giro, organizacion_id FROM empresa
          WHERE organizacion_id = (
              SELECT u.organizacion_id FROM sessions s JOIN usuario u ON u.id = s.usuario_id
               WHERE s.expires_at > NOW() AND u.rol::text = 'Administrador'
               ORDER BY s.expires_at DESC LIMIT 1)
          LIMIT 1`);
    if (!e.length) return;
    empresaId = e[0].id;
    responsableOriginal = e[0].responsable_id;
    giroOriginal = e[0].giro;

    const { rows: u } = await pool.query(
        `SELECT id FROM usuario WHERE activo
          AND organizacion_id IS NOT DISTINCT FROM $1::uuid LIMIT 1`, [e[0].organizacion_id]);
    usuarioId = u[0]?.id || null;

    // Un usuario de OTRA organización, para la prueba de aislamiento.
    const { rows: a } = await pool.query(
        `SELECT id FROM usuario WHERE activo
          AND organizacion_id IS DISTINCT FROM $1::uuid
          AND organizacion_id IS NOT NULL LIMIT 1`, [e[0].organizacion_id]);
    ajeno = a[0]?.id || null;
});

after(async () => {
    // Se devuelve la empresa a como estaba: es un dato real de producción.
    // 19-10-2026: el giro no se restauraba. La prueba de «edición parcial» le
    // dejaba «Prueba de edición parcial» como giro a una empresa real; así
    // quedaron A&L SOLUCIONES Y SERVICIOS y BZF CAMBIOS (visto en Administración).
    if (empresaId) {
        await pool.query(`UPDATE empresa SET responsable_id = $1, giro = $2 WHERE id = $3`,
            [responsableOriginal, giroOriginal, empresaId]).catch(() => {});
    }
    await cerrar();
});

const responsableDe = async (id) => (await pool.query(
    `SELECT responsable_id FROM empresa WHERE id = $1`, [id])).rows[0]?.responsable_id;

describe('Cambiar el responsable de una empresa existente', () => {
    test('SE PUEDE ASIGNAR (antes no había forma)', async () => {
        // La comprobación que justifica el cambio. Si falla, las 101 empresas
        // sin responsable siguen sin poder asignarse.
        if (!empresaId || !usuarioId) return;
        const r = await pedir(`/clientes/crm/${empresaId}`, {
            metodo: 'PUT', cuerpo: { responsableId: usuarioId },
        });
        assert.ok(r.estado < 400, `respondió ${r.estado}`);
        assert.equal(await responsableDe(empresaId), usuarioId,
            'el responsable no quedó guardado');
    });

    test('se puede dejar SIN responsable', async () => {
        // Hace falta cuando alguien deja el equipo: si no se pudiera vaciar,
        // la ficha quedaría con el nombre de quien ya no está.
        if (!empresaId) return;
        const r = await pedir(`/clientes/crm/${empresaId}`, {
            metodo: 'PUT', cuerpo: { responsableId: null },
        });
        assert.ok(r.estado < 400, `respondió ${r.estado}`);
        assert.equal(await responsableDe(empresaId), null,
            'no se pudo quitar el responsable');
    });

    test('no mandar el campo NO borra el responsable', async () => {
        // El controlador solo actualiza las claves presentes en el cuerpo.
        // Si esto fallara, cualquier edición de la ficha —cambiar el teléfono,
        // por ejemplo— dejaría al cliente sin responsable en silencio.
        if (!empresaId || !usuarioId) return;
        await pedir(`/clientes/crm/${empresaId}`, {
            metodo: 'PUT', cuerpo: { responsableId: usuarioId },
        });
        await pedir(`/clientes/crm/${empresaId}`, {
            metodo: 'PUT', cuerpo: { giro: 'Prueba de edición parcial' },
        });
        assert.equal(await responsableDe(empresaId), usuarioId,
            'editar otro campo borró el responsable');
    });
});

describe('Aislamiento por organización', () => {
    test('NO SE PUEDE PONER A ALGUIEN DE OTRA ORGANIZACIÓN', async () => {
        // El candado que importa. El id llega por el cuerpo de la petición;
        // sin validar, un usuario de otro despacho aparecería como responsable
        // de un cliente ajeno.
        if (!empresaId || !ajeno) {
            console.log('      ℹ no hay usuarios de otra organización para comprobarlo');
            return;
        }
        const antes = await responsableDe(empresaId);
        const r = await pedir(`/clientes/crm/${empresaId}`, {
            metodo: 'PUT', cuerpo: { responsableId: ajeno },
        });
        assert.equal(r.estado, 400, `respondió ${r.estado} con un usuario ajeno`);
        assert.equal(await responsableDe(empresaId), antes,
            'se asignó un responsable de otra organización');
    });

    test('un id inventado se rechaza', async () => {
        if (!empresaId) return;
        const antes = await responsableDe(empresaId);
        const r = await pedir(`/clientes/crm/${empresaId}`, {
            metodo: 'PUT', cuerpo: { responsableId: '00000000-0000-0000-0000-000000000000' },
        });
        assert.equal(r.estado, 400, `respondió ${r.estado} con un usuario que no existe`);
        assert.equal(await responsableDe(empresaId), antes);
    });
});

describe('El estado real de la cartera', () => {
    test('cuántas empresas tienen responsable', async () => {
        // Informa, no falla. Al 10-09-2026 eran 2 de 103; el número debería
        // subir ahora que se puede asignar en bloque desde la lista.
        const { rows: [n] } = await pool.query(
            `SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (WHERE responsable_id IS NOT NULL)::int AS con
               FROM empresa WHERE activo`);
        console.log(`      ℹ ${n.con} de ${n.total} empresas activas tienen responsable.`);
    });
});
