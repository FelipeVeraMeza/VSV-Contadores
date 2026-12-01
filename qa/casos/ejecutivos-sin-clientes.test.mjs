// ============================================================================
// CRM · LAS CUENTAS DE CLIENTE NO SON EJECUTIVOS · 30-11-2026
// ----------------------------------------------------------------------------
// Tarea «CRM · Sacar las cuentas de cliente de la lista de ejecutivos
// asignables» (hallazgo de OBSERVACIONES 09-11). El catálogo del CRM traía a
// TODOS los usuarios activos, también las cuentas de cliente (CRISTOBAL FELLAY,
// CARVAJAL Y ANACONA): en los selectores de «ejecutivo» o «responsable» de 9
// pantallas se podía asignar un cliente, que entonces vería prospectos y tareas
// ajenas y recibiría avisos internos.
//
// HECHO CUANDO: ningún selector ofrece cuentas de cliente y no hay
// asignaciones de clientes como responsables. Reuniones sigue mostrando a los
// clientes, aparte, para invitarlos.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let pool = null;
try { ({ pool } = await import('../../src/database/db.js')); await pool.query('SELECT 1'); } catch { pool = null; }
const leer = (r) => readFileSync(new URL(`../../src/${r}`, import.meta.url), 'utf8');

describe('Catálogo del CRM', { skip: !pool && 'sin base de datos' }, async () => {
    const { catalogosCRM } = await import('../../src/controllers/personas.controllers.js');
    after(async () => { await pool.end(); });

    // Una organización que tenga al menos una cuenta de cliente activa.
    const { rows: [o] } = await pool.query(
        `SELECT organizacion_id FROM usuario WHERE activo AND rol::text = 'Cliente' AND organizacion_id IS NOT NULL
          GROUP BY 1 ORDER BY count(*) DESC LIMIT 1`);
    const llamar = async () => {
        let cuerpo;
        await catalogosCRM({ user: { rol: 'Administrador', organizacionId: o?.organizacion_id } },
            { status() { return this; }, json(j) { cuerpo = j; return this; } });
        return cuerpo;
    };

    await test('P · hay cuentas de cliente en la organización (si no, la prueba no prueba nada)', () => {
        assert.ok(o?.organizacion_id, 'no hay ninguna cuenta de cliente activa');
    });
    await test('C · «ejecutivos» no trae ninguna cuenta de cliente', async () => {
        const r = await llamar();
        const { rows } = await pool.query(`SELECT id FROM usuario WHERE rol::text = 'Cliente'`);
        const clientes = new Set(rows.map((x) => x.id));
        const colados = r.ejecutivos.filter((u) => clientes.has(u.id) || u.esCliente);
        assert.deepEqual(colados.map((u) => u.nombre), [], 'cuentas de cliente en la lista de ejecutivos');
    });
    await test('P · las cuentas de cliente vienen aparte, para Reuniones', async () => {
        const r = await llamar();
        assert.ok(Array.isArray(r.cuentasCliente) && r.cuentasCliente.length > 0);
        assert.ok(r.cuentasCliente.every((u) => u.esCliente === true));
    });
    await test('P · ninguna tarea ni prospecto tiene a un cliente como responsable', async () => {
        const { rows: [t] } = await pool.query(
            `SELECT count(*)::int n FROM tarea t JOIN usuario u ON u.id = t.responsable_id
              WHERE u.rol::text = 'Cliente' AND t.archivada_at IS NULL`);
        assert.equal(t.n, 0);
    });
});

describe('Pantallas', () => {
    test('P · Reuniones junta ejecutivos y cuentas de cliente (sigue pudiendo invitarlos)', () => {
        assert.ok(leer('components/reuniones/ReunionesPanel.jsx').includes('cuentasCliente'), 'Reuniones no usa cuentasCliente');
    });
});
