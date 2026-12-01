// ============================================================================
// CREAR CLIENTES DESDE LA FACTURACIÓN · 01-12-2026
// ----------------------------------------------------------------------------
// Tarea «FACTURADOR · Crear clientes desde la facturación». HECHO CUANDO: el
// cliente queda creado con su precio y entra solo al Cobro del Mes.
// El camino ya existía desde el cobro por plan (28-10): «Cliente nuevo» en el
// buscador → el robot crea la empresa por RUT → el plan elegido queda en su
// ficha con el precio de la factura. Lo que faltaba:
//   · que la pantalla dijera qué pasa (con plan entra al cobro; sin plan, puntual);
//   · que el correo con que salió la factura quedara en la ficha (la cobranza
//     lee email_corporativo y estos clientes quedaban sin alcance).
// P = a favor · C = en contra.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const leer = (r) => readFileSync(new URL(`../../src/${r}`, import.meta.url), 'utf8');
const modal = leer('components/facturacion/modals/dte/FacturaElectronicaModal.jsx');
const selector = leer('components/facturacion/modals/dte/SelectorPlanFactura.jsx');
const robot = leer('components/facturacion/scripts/factura_manual.mjs');
const dte = leer('controllers/dte.controllers.js');

describe('El camino', () => {
    test('P · el buscador ofrece «Cliente nuevo: facturar a este RUT»', () => {
        assert.match(modal, /Cliente nuevo: facturar a este RUT/);
    });
    test('P · la pantalla dice qué pasa con y sin plan', () => {
        assert.match(selector, /data-testid="aviso-cliente-nuevo"/);
        assert.match(selector, /entra solo al Cobro del Mes/);
        assert.match(selector, /no entra al cobro mensual/);
    });
    test('P · el robot crea la empresa activa y con su organización', () => {
        assert.match(robot, /INSERT INTO empresa \(razon_social, rut_encrypted, rut_hash, giro, regimen_tributario, activo, organizacion_id\)/);
    });
    test('P · tras emitir, el plan elegido queda en la ficha de la empresa creada', () => {
        assert.match(dte, /await empresaPorRut\(orgDe\(req\)/);
        assert.match(dte, /aplicarPlanDeFactura\(\{/);
    });
    test('P · el correo con que salió la factura queda en la ficha vacía', () => {
        assert.match(robot, /UPDATE empresa SET email_corporativo = \$2, updated_at = NOW\(\)\s+WHERE id = \$1 AND coalesce\(trim\(email_corporativo\), ''\) = ''/);
    });
    test('C · un correo puesto a mano no se pisa', () => {
        assert.match(robot, /AND coalesce\(trim\(email_corporativo\), ''\) = ''/);
    });
});

describe('Contra la base', () => {
    let pool;
    after(async () => { await pool?.end?.(); });
    test('P · los clientes creados al facturar con plan tienen su plan y su cobro', async () => {
        ({ pool } = await import('../../src/database/db.js'));
        const { rows } = await pool.query(`
            SELECT e.razon_social,
                   EXISTS (SELECT 1 FROM empresa_plan ep WHERE ep.empresa_id = e.id AND ep.fecha_termino IS NULL) AS con_plan,
                   EXISTS (SELECT 1 FROM cobro_mensual cm WHERE cm.empresa_id = e.id) AS con_cobro
              FROM empresa e
             WHERE e.giro = 'Por definir' AND e.activo AND e.es_prueba IS NOT TRUE
               AND e.created_at > '2026-10-15'
               AND EXISTS (SELECT 1 FROM empresa_plan ep WHERE ep.empresa_id = e.id)`);
        for (const r of rows) assert.ok(r.con_cobro, `${r.razon_social} tiene plan pero ningún cobro`);
        console.log(`      ℹ ${rows.length} cliente(s) creados al facturar con plan; todos con cobro.`);
    });
});
