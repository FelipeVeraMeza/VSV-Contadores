// ============================================================================
// MEJORAS DE LA AUDITORÍA DE UNIONES · 01-12-2026
// ----------------------------------------------------------------------------
// Documento «Octopus · Auditoría de uniones entre módulos». Aquí van las que se
// hicieron en el acto:
//   · T3 · Una madre no se completa con subtareas abiertas (había 7 así). Con
//          `cerrarHijas: true` se cierran todas junto con ella.
//   · S5 · Crear, editar o borrar movimientos en /api/dte-consulta exige el
//          módulo de contabilidad (antes bastaba la sesión). Leer, no: el
//          historial lo usa también Facturación y el acceso de clientes.
//   · Jerga visible (búnker, bóveda, purgada) fuera de los textos.
// Contra el backend local (QA_SOLO_API=1). P = a favor · C = en contra.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pedir, pool, cerrar, alTerminar } from '../arnes.mjs';

const leer = (r) => readFileSync(new URL(`../../src/${r}`, import.meta.url), 'utf8');
const MARCA = `QA-T3-${Date.now()}`;

after(async () => { await cerrar(); });

describe('T3 · madre con subtareas abiertas', () => {
    let madre, hija, nieta;

    test('se prepara una madre con una hija y una nieta abiertas', async () => {
        alTerminar(async () => { await pool.query('DELETE FROM tarea WHERE titulo LIKE $1', [`${MARCA}%`]); });
        const crear = async (titulo, parentId) => {
            const r = await pedir('/crm/tareas', { metodo: 'POST', cuerpo: { titulo: `${MARCA} ${titulo}`, ...(parentId ? { parentId } : {}) } });
            assert.ok([200, 201].includes(r.estado), `crear ${titulo} respondió ${r.estado} ${JSON.stringify(r.datos)}`);
            return r.datos?.tarea?.id || r.datos?.id;
        };
        madre = await crear('madre');
        hija = await crear('hija', madre);
        nieta = await crear('nieta', hija);
        assert.ok(madre && hija && nieta);
    });

    test('C · completar la madre sin confirmar se rechaza con 409 y la cuenta (hija + nieta)', async () => {
        const r = await pedir(`/crm/tareas/${madre}`, { metodo: 'PUT', cuerpo: { estado: 'completada' } });
        assert.equal(r.estado, 409, JSON.stringify(r.datos));
        assert.equal(r.datos.hijasAbiertas, 2);
        assert.match(r.datos.message, /2 subtareas abiertas/);
        const { rows: [m] } = await pool.query('SELECT estado, completed_at FROM tarea WHERE id = $1', [madre]);
        assert.notEqual(m.estado, 'completada', 'la madre no debe quedar completada');
        assert.equal(m.completed_at, null);
    });

    test('P · con cerrarHijas se cierran madre, hija y nieta', async () => {
        const r = await pedir(`/crm/tareas/${madre}`, { metodo: 'PUT', cuerpo: { estado: 'completada', cerrarHijas: true } });
        assert.equal(r.estado, 200, JSON.stringify(r.datos));
        const { rows } = await pool.query('SELECT id, estado, completed_at FROM tarea WHERE id = ANY($1::uuid[])', [[madre, hija, nieta]]);
        assert.equal(rows.length, 3);
        for (const t of rows) {
            assert.equal(t.estado, 'completada', `${t.id} quedó ${t.estado}`);
            assert.ok(t.completed_at, `${t.id} sin fecha de cierre`);
        }
    });

    test('P · una madre sin hijas abiertas se completa como siempre (re-completar no pide nada)', async () => {
        const r = await pedir(`/crm/tareas/${madre}`, { metodo: 'PUT', cuerpo: { estado: 'completada' } });
        assert.equal(r.estado, 200, JSON.stringify(r.datos));
    });

    test('P · la pantalla pregunta y reintenta con cerrarHijas (lista y tablero)', () => {
        const panel = leer('components/crm/views/TareasPanel.jsx');
        assert.match(panel, /if \(r\.status !== 409\) return r;/);
        assert.match(panel, /cerrarHijas: true/);
        assert.match(panel, /const cambiarEstadoTarea = async \(id, estado\)/);
        assert.equal((panel.match(/cambiarEstadoTarea\(/g) || []).length, 2, 'los 2 usos: ficha y tablero');
    });
});

describe('S5 · escribir movimientos exige contabilidad', () => {
    const rutas = leer('routes/dteConsulta.routes.js');
    test('P · las 4 rutas de escritura llevan soloContabilidad', () => {
        for (const r of [`post\\('/movimiento'`, `put\\('/movimiento/:id'`, `delete\\('/movimiento/:id'`, `delete\\('/movimiento/:id/asiento'`]) {
            assert.match(rutas, new RegExp(`${r}, requireSession, soloContabilidad,`), r);
        }
    });
    test('C · las lecturas no la exigen (las usa Facturación y el acceso de clientes)', () => {
        assert.match(rutas, /get\('\/historial', requireSession, consultarHistorialBunkerController\)/);
        assert.match(rutas, /get\('\/compras', requireSession, consultarComprasBunkerController\)/);
    });
    test('P · sin sesión, escribir sigue en 401', async () => {
        const r = await pedir('/dte-consulta/movimiento', { metodo: 'POST', cuerpo: {}, sinSesion: true });
        assert.equal(r.estado, 401);
    });
});

describe('Jerga visible', () => {
    test('C · ningún texto visible dice búnker, bóveda o purgada', () => {
        const archivos = ['components/contabilidad/RegistroComprasVentas.jsx', 'components/facturacion/tabs/DocumentosDTE.jsx',
                          'controllers/accounting.controllers.js', 'controllers/companies.controllers.js'];
        for (const a of archivos) {
            const sinComentarios = leer(a).replace(/^\s*\/\/.*$/gm, '');
            assert.doesNotMatch(sinComentarios, /BUNKER\.\.\.|SINCRONIZAR CON EL BUNKER|[Bb]óveda|BÓVEDA|purgada/, a);
        }
    });
});
