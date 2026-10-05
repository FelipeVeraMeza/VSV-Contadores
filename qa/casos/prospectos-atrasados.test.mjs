// ============================================================================
// «ATRASADOS» EN PROSPECTOS: UN NÚMERO QUE NO MIENTA
// ----------------------------------------------------------------------------
// EL REPORTE (Felipe, 05-10-2026, con pantallazo): «prospectos está funcionando
// mal». Pestaña «Activo 2», botón «Atrasados 129» encendido, y la lista vacía.
//
// LO QUE PASABA, MEDIDO EN LA BASE
//
//     135 personas: 133 perdidas, 2 activas, 0 prospectos
//     el botón decía 129 atrasados ... y los 129 eran PERDIDOS
//
// La fila ya sabía que un perdido no está atrasado («no se le sigue»), pero el
// contador usaba otra regla: cualquiera con la fecha vencida. Y el filtro se
// sumaba a la pestaña, así que «Activo» + «Atrasados» daba una lista vacía sin
// decir por qué.
//
// Además comparaba el INSTANTE y no el DÍA: el próximo contacto se guarda a las
// 09:00 de Chile, así que a las 10 de la mañana una llamada agendada para hoy
// ya salía como atrasada mientras la fila decía «hoy».
//
// ESTA PRUEBA SE CORRIÓ CONTRA LA REGLA VIEJA Y FALLABA.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, cerrar } from '../arnes.mjs';
import { estaAtrasado, enCarrera } from '../../src/lib/prospectoAtrasado.js';

after(cerrar);

// 05-10-2026 a las 15:00 en Chile.
const HOY = new Date(2026, 9, 5, 15, 0, 0);

describe('Qué cuenta como atrasado', () => {
    test('un perdido con la fecha vencida NO está atrasado: no se le sigue', () => {
        assert.equal(estaAtrasado({ estado: 'perdido', proximoContacto: '2026-08-06T13:00:00.000Z' }, HOY), false);
    });

    test('un inactivo con la fecha vencida tampoco', () => {
        assert.equal(estaAtrasado({ estado: 'inactivo', proximoContacto: '2026-08-06T13:00:00.000Z' }, HOY), false);
    });

    test('un prospecto y un activo con la fecha vencida SÍ', () => {
        assert.equal(estaAtrasado({ estado: 'prospecto', proximoContacto: '2026-10-04T13:00:00.000Z' }, HOY), true);
        assert.equal(estaAtrasado({ estado: 'activo', proximoContacto: '2026-09-20T13:00:00.000Z' }, HOY), true);
    });

    test('agendado para HOY a las 09:00 no está atrasado a las 15:00 (se compara el día)', () => {
        assert.equal(estaAtrasado({ estado: 'prospecto', proximoContacto: '2026-10-05T13:00:00.000Z' }, HOY), false);
    });

    test('sin fecha no hay atraso', () => {
        assert.equal(estaAtrasado({ estado: 'prospecto', proximoContacto: null }, HOY), false);
    });
});

describe('Contra la base real', () => {
    test('ningún perdido ni inactivo entra en el número de «Atrasados»', async () => {
        const { rows } = await pool.query(
            `SELECT estado, proximo_contacto AS "proximoContacto" FROM persona WHERE proximo_contacto IS NOT NULL`);
        const contados = rows.filter(p => estaAtrasado(p));
        assert.ok(contados.every(p => enCarrera(p.estado)),
            `entraron estados que no se siguen: ${[...new Set(contados.map(p => p.estado))].join(', ')}`);

        // El número del botón nunca puede ser mayor que la gente en carrera:
        // es justo lo que hacía que «129» chocara con «Activo 2 / Prospecto 0».
        const enCarreraTotal = (await pool.query(
            `SELECT count(*)::int AS n FROM persona WHERE estado IN ('prospecto','activo')`)).rows[0].n;
        assert.ok(contados.length <= enCarreraTotal,
            `«Atrasados» = ${contados.length} pero en carrera hay ${enCarreraTotal}`);
    });
});
