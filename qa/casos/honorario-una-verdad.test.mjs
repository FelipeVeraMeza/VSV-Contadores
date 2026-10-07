// ============================================================================
// EL HONORARIO TIENE UNA SOLA VERDAD · 07-10-2026
// ----------------------------------------------------------------------------
// LO QUE SE ENCONTRÓ
//   El Cobro del Mes factura empresa.precio_mensual. El CRM, la factura manual
//   y la marca «Valor del plan» del correo masivo leían empresa.honorario_neto.
//   La planilla de agosto movió precio_mensual y no honorario_neto: en 9
//   clientes el CRM decía un monto y se facturaba otro (BZF CAMBIOS: CRM
//   $60.000, facturado $100.000). Y editar el honorario en la ficha escribía
//   solo honorario_neto: se veía el cambio y se seguía facturando lo de antes.
//
// LA REGLA
//   Lo que se muestra como honorario = lo que factura el Cobro del Mes:
//   precio_mensual, y si está vacío, el precio del plan. Editar el honorario
//   escribe las dos columnas y mueve el cobro aún no emitido del mes.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pool, cerrar } from '../arnes.mjs';
import { getClientesCRM } from '../../src/controllers/clientes.controllers.js';
import { CAMPOS } from '../../src/controllers/correos.controllers.js';

after(cerrar);

const leer = (r) => readFile(new URL(`../../src/${r}`, import.meta.url), 'utf8');
const llamar = async (fn, req) => {
    let status = 200, cuerpo;
    await fn(req, { status: (s) => { status = s; return { json: (d) => { cuerpo = d; } }; }, json: (d) => { cuerpo = d; } });
    return { status, cuerpo };
};
const org = async () => (await pool.query(
    `SELECT organizacion_id, COUNT(*) n FROM empresa WHERE organizacion_id IS NOT NULL
      GROUP BY 1 ORDER BY 2 DESC LIMIT 1`)).rows[0].organizacion_id;

let lista = null;
const clientesDelCrm = async () => {
    if (lista) return lista;
    const { status, cuerpo } = await llamar(getClientesCRM, {
        user: { rol: 'Administrador', organizacionId: await org() }, query: { enCartera: 'todas' },
    });
    assert.equal(status, 200, JSON.stringify(cuerpo)?.slice(0, 200));
    lista = cuerpo.clients || cuerpo.clientes || [];
    return lista;
};

describe('J · lo que el CRM muestra es lo que se factura', () => {
    test('J01 · el CRM entrega clientes', async () => {
        assert.ok((await clientesDelCrm()).length > 0);
    });

    test('J02 · honorarioNeto es precio_mensual, con null y todo', async () => {
        const crm = await clientesDelCrm();
        const { rows } = await pool.query(`SELECT id, precio_mensual FROM empresa WHERE id = ANY($1)`, [crm.map(c => c.id)]);
        const base = new Map(rows.map(r => [r.id, r.precio_mensual === null ? null : Number(r.precio_mensual)]));
        const distintos = crm.filter(c => base.get(c.id) !== c.honorarioNeto);
        assert.deepEqual(distintos.map(c => `${c.razonSocial}: ${c.honorarioNeto} vs ${base.get(c.id)}`), []);
    });

    test('J03 · un honorario vacío llega como null, no como $0', async () => {
        const crm = await clientesDelCrm();
        const { rows } = await pool.query(`SELECT id FROM empresa WHERE precio_mensual IS NULL AND id = ANY($1)`, [crm.map(c => c.id)]);
        const vacios = new Set(rows.map(r => r.id));
        for (const c of crm.filter(x => vacios.has(x.id))) assert.equal(c.honorarioNeto, null, c.razonSocial);
    });

    test('J04 · el neto de la lista (honorario o plan) es el monto del Cobro del Mes', async () => {
        const crm = await clientesDelCrm();
        const { rows } = await pool.query(
            `SELECT e.id, COALESCE(e.precio_mensual, p.precio_base, 0)::float8 AS cobra,
                    COALESCE(to_jsonb(p)->>'periodicidad', 'mensual') AS per
               FROM empresa e LEFT JOIN plan p ON p.id = e.plan_id WHERE e.id = ANY($1)`, [crm.map(c => c.id)]);
        const base = new Map(rows.map(r => [r.id, r]));
        const distintos = crm.filter(c => {
            const b = base.get(c.id);
            if (b.per !== 'mensual' && c.honorarioNeto === null) return false;   // plan anual: va aparte
            const neto = c.honorarioNeto ?? c.precioMensual;
            return Math.round(neto) !== Math.round(b.cobra);
        });
        assert.deepEqual(distintos.map(c => c.razonSocial), []);
    });

    test('J05 · BZF CAMBIOS se ve con los $100.000 que se le facturan, no con $60.000', async () => {
        const crm = await clientesDelCrm();
        const bzf = crm.find(c => /BZF CAMBIOS/i.test(c.razonSocial));
        if (!bzf) return;
        const { rows: [b] } = await pool.query(`SELECT precio_mensual::float8 AS p FROM empresa WHERE id = $1`, [bzf.id]);
        assert.equal(bzf.honorarioNeto, b.p);
    });
});

describe('J · editar el honorario mueve lo que se factura', () => {
    test('J06 · la ficha escribe precio_mensual cuando cambia el honorario', async () => {
        const src = await leer('controllers/clientes.controllers.js');
        assert.match(src, /if \(b\.honorario !== undefined\) \{\s*sets\.push\(`precio_mensual = \$\$\{i\+\+\}`\); vals\.push\(parseNum\(b\.honorario\)\);/);
    });

    test('J07 · y mueve el cobro aún no emitido del mes, solo si venía del precio anterior', async () => {
        const src = await leer('controllers/clientes.controllers.js');
        const i = src.indexOf('El cobro del mes AÚN NO EMITIDO sigue al honorario nuevo');
        assert.ok(i > 0);
        const bloque = src.slice(i, i + 1200);
        assert.match(bloque, /cm\.estado = 'POR_EMITIR'/);
        assert.match(bloque, /cm\.monto_esperado = \$2/);
    });

    test('J08 · la consulta que mueve el cobro se prepara sin error', async () => {
        const c = await pool.connect();
        try {
            await c.query('BEGIN READ ONLY');
            await c.query(`PREPARE qa_honorario AS
                UPDATE cobro_mensual cm
                   SET monto_esperado = COALESCE(e.precio_mensual, p.precio_base, 0), updated_at = NOW()
                  FROM empresa e LEFT JOIN plan p ON p.id = e.plan_id
                 WHERE e.id = cm.empresa_id AND cm.empresa_id = $1
                   AND cm.periodo = date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)::date
                   AND cm.estado = 'POR_EMITIR' AND cm.monto_esperado = $2`);
        } finally { await c.query('ROLLBACK'); c.release(); }
    });

    test('J09 · la factura manual propone el honorario y, sin él, el precio del plan', async () => {
        for (const f of ['components/facturacion/modals/dte/FacturaElectronicaModal.jsx',
                         'components/facturacion/modals/dte/ExentaElectronicaModal.jsx']) {
            const src = await leer(f);
            // honorarioNeto primero (ahora = precio_mensual) y precioMensual antes que impuesto_pagar.
            assert.match(src, /honorarioNeto \|\| [a-zA-Z.]*honorario_neto \|\| [a-zA-Z.]*precioMensual \|\| [a-zA-Z.]*impuesto_pagar/, f);
        }
    });
});

describe('J · el correo masivo', () => {
    test('J10 · «Valor del plan» sale de lo que se factura', async () => {
        const src = await leer('controllers/correos.controllers.js');
        assert.match(src, /COALESCE\(e\.precio_mensual, p\.precio_base\) AS honorario_neto/);
        const valor = CAMPOS.find(c => c.marca === 'valor_plan');
        assert.ok(valor);
        assert.match(valor.valor({ honorario_neto: 100000 }), /100\.000/);
    });

    test('J11 · ℹ clientes con el honorario viejo guardado (ya no se muestra, queda de registro)', async () => {
        const { rows } = await pool.query(
            `SELECT e.razon_social, e.honorario_neto::int AS viejo, e.precio_mensual::int AS factura
               FROM empresa e
              WHERE e.activo IS NOT FALSE AND e.honorario_neto IS NOT NULL AND e.precio_mensual IS NOT NULL
                AND e.honorario_neto <> e.precio_mensual ORDER BY 1`);
        console.log(`      ℹ ${rows.length} cliente(s) con honorario_neto distinto de lo facturado:`);
        for (const r of rows) console.log(`         ${r.razon_social} · viejo $${r.viejo} · se factura $${r.factura}`);
    });
});
