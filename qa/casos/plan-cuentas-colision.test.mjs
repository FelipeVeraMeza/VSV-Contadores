// ============================================================================
// UN CÓDIGO REPETIDO DUPLICA EL BALANCE
// ----------------------------------------------------------------------------
// HALLAZGO DEL 24-09-2026, al revisar el modelo de mundos y submundos.
//
// El plan de cuentas pasó a compartido el 23-09 (289 cuentas con empresa_id
// NULL) para que las 232 empresas pudieran contabilizar. Eso funciona. Lo que
// quedó abierto es lo de al lado:
//
//     uq_plan_cuentas_empresa_codigo ON plan_cuentas (empresa_id, codigo)
//
// El índice es por (empresa_id, codigo). Una empresa PUEDE crear la cuenta
// 1101-01 aunque ya exista la compartida 1101-01 «CUENTA CAJA»: son filas con
// empresa_id distinto, así que para el índice no colisionan.
//
// Y las consultas de contabilidad hacen:
//
//     LEFT JOIN plan_cuentas pc ON pc.codigo = cd.cuenta_codigo
//
// sin filtrar por empresa (accounting.controllers.js:610 en getComprobantes, y
// otra vez dentro de calcularBalanceData). Con el código repetido el JOIN
// devuelve DOS filas por partida, y el GROUP BY las separa por descripción.
//
// LO QUE SE MIDIÓ, CONTRA LA BASE, CON ROLLBACK
//
// Un asiento de $100.000 al debe en 1101-01, en A&L SOLUCIONES:
//
//     ANTES      1101-01  CUENTA CAJA                 100.000
//     DESPUÉS    1101-01  CUENTA CAJA                 100.000
//                1101-01  MI VERSIÓN DE LA CUENTA     100.000
//                                             suma =  200.000
//
// El balance se infla al doble. NO es un problema de selector: es el balance.
//
// POR QUÉ NO ALCANZA LA PRUEBA QUE YA EXISTE
//
// plan-cuentas-compartido.test.mjs:156 comprueba que hoy NO haya duplicados, y
// pasa porque nadie creó ninguno. Esta suite comprueba algo distinto: que no se
// PUEDAN crear, y qué se rompe si se crean. Una mide el estado, la otra la
// regla. El comentario de esa prueba dice «no rompe la validación, pero el
// selector muestra la cuenta repetida»: eso subestima el daño, y acá queda
// medido que descuadra el balance.
//
// POR QUÉ AHORA
//
// Hoy no muerde: las 289 cuentas son compartidas, es_editable = false en todas,
// y comprobantes está en 0 filas. Muerde el día que una empresa personalice su
// plan — que es justamente el «submundo con su propia contabilidad» que se está
// construyendo. Con 0 asientos encima, cerrarlo no arrastra nada; después sí.
//
// ESTA PRUEBA SE ESCRIBIÓ ANTES DEL ARREGLO Y FALLABA.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pool, cerrar } from '../arnes.mjs';

const CONTROLADOR = 'src/controllers/accounting.controllers.js';

let empresa = null;
let subcompartida = null;
let controlador = '';

before(async () => {
    controlador = readFileSync(CONTROLADOR, 'utf8');
    const { rows: [e] } = await pool.query(
        `SELECT id, razon_social FROM empresa ORDER BY razon_social LIMIT 1`);
    empresa = e;
    const { rows: [s] } = await pool.query(
        `SELECT codigo, descripcion FROM plan_cuentas
          WHERE empresa_id IS NULL AND tipo_cuenta = 'SUBCUENTA'
          ORDER BY codigo LIMIT 1`);
    subcompartida = s;
});

after(async () => { await cerrar(); });

describe('La base no deja repetir un código del plan compartido', () => {
    test('UNA EMPRESA NO PUEDE CREAR UN CÓDIGO QUE YA EXISTE COMPARTIDO', async () => {
        assert.ok(empresa, 'sin empresas esta prueba no aplica');
        assert.ok(subcompartida, 'sin subcuentas compartidas esta prueba no aplica');

        // Todo dentro de una transacción que se revierte: la prueba puede
        // correrse mil veces contra producción sin dejar nada.
        const c = await pool.connect();
        let acepto = false;
        let mensaje = '';
        try {
            await c.query('BEGIN');
            await c.query(
                `INSERT INTO plan_cuentas
                     (id, empresa_id, codigo, tipo_cuenta, descripcion, grupo, es_editable)
                 VALUES (gen_random_uuid(), $1, $2, 'SUBCUENTA', 'QA COLISION', 'X', true)`,
                [empresa.id, subcompartida.codigo]);
            acepto = true;
        } catch (err) {
            mensaje = err.message;
        } finally {
            await c.query('ROLLBACK');
            c.release();
        }

        assert.equal(acepto, false,
            `la base aceptó ${subcompartida.codigo} propia de ${empresa.razon_social} `
          + `existiendo ya la compartida «${subcompartida.descripcion}»: `
          + `el balance de esa empresa contaría la partida dos veces`);
        // El rechazo puede venir del índice (mensaje de Postgres, en inglés) o
        // del trigger sin_pisar_codigo_compartido, que explica el motivo en
        // castellano. Las dos son la misma defensa; lo que no vale es que la
        // fila se rechace por otra razón, como un NOT NULL o un tipo mal puesto.
        assert.match(mensaje, /duplicate key|unique|única|duplicada|plan compartido/i,
            `fue rechazada, pero no por el código repetido: ${mensaje}`);
    });

    test('el índice de unicidad cubre los códigos compartidos', async () => {
        // (empresa_id, codigo) NULLS NOT DISTINCT no alcanza: empresa_id
        // distinto hace que dos filas con el mismo código no colisionen. Hace
        // falta un índice que mire el código a secas cuando hay una compartida.
        const { rows } = await pool.query(
            `SELECT indexname, indexdef FROM pg_indexes
              WHERE tablename = 'plan_cuentas'`);
        const cubre = rows.some(r =>
            /UNIQUE/i.test(r.indexdef) && /\(codigo\)/i.test(r.indexdef));
        assert.ok(cubre,
            'ningún índice UNIQUE mira el código solo; los que hay: '
          + rows.map(r => r.indexname).join(', '));
    });
});

describe('El balance no cuenta una partida dos veces', () => {
    test('EL JOIN DEL PLAN DE CUENTAS FILTRA POR EMPRESA', () => {
        // El JOIN por código a secas es lo que convierte un código repetido en
        // una fila repetida del balance. Tiene que acotar la cuenta a la
        // empresa del asiento o a las compartidas.
        // La condición del JOIN puede ocupar varias líneas, así que se lee
        // hasta el WHERE: cortar en el primer salto dejaba fuera el AND del
        // filtro por empresa y la prueba daba un falso negativo.
        const joins = [...controlador.matchAll(
            /LEFT JOIN plan_cuentas\s+(\w+)\s+ON\s+([\s\S]*?)(?=\n\s*(?:WHERE|LEFT JOIN|JOIN|GROUP BY)\b)/gi)];
        assert.ok(joins.length > 0, 'no se encontró el JOIN con plan_cuentas');

        const sinFiltro = joins.filter(m => {
            const cond = m[2];
            const alias = m[1];
            return !new RegExp(`${alias}\\.empresa_id`, 'i').test(cond);
        });
        assert.equal(sinFiltro.length, 0,
            `${sinFiltro.length} de ${joins.length} JOIN con plan_cuentas no filtran por `
          + `empresa_id: una cuenta repetida duplica la fila del balance. `
          + `Condiciones: ${sinFiltro.map(m => m[2].trim()).join(' · ')}`);
    });

    test('un código repetido no infla el debe del balance', async () => {
        assert.ok(empresa && subcompartida, 'faltan datos base');

        // Se arma un asiento real de $100.000, se crea el código repetido y se
        // corre el mismo SQL del balance. Todo en una transacción revertida.
        const c = await pool.connect();
        let antes = 0, despues = 0, pudoDuplicar = false;
        try {
            await c.query('BEGIN');
            const { rows: [cmp] } = await c.query(
                `INSERT INTO comprobantes
                     (id, empresa_id, numero_comprobante, fecha, tipo, glosa, estado)
                 VALUES (gen_random_uuid(), $1, 999999, CURRENT_DATE,
                         'EGRESO', 'QA colision plan de cuentas', 'Contabilizado')
                 RETURNING id`, [empresa.id]);
            await c.query(
                `INSERT INTO comprobantes_detalle
                     (id, comprobante_id, cuenta_codigo, debe, haber)
                 VALUES (gen_random_uuid(), $1, $2, 100000, 0)`,
                [cmp.id, subcompartida.codigo]);

            // El mismo SQL que calcularBalanceData.
            const balance = `
                SELECT SUM(cd.debe)::bigint AS debe
                  FROM comprobantes c
                  JOIN comprobantes_detalle cd ON cd.comprobante_id = c.id
                  LEFT JOIN plan_cuentas pc ON pc.codigo = cd.cuenta_codigo
                 WHERE c.empresa_id = $1`;

            ({ rows: [{ debe: antes }] } = await c.query(balance, [empresa.id]));

            // El INSERT va en su propio SAVEPOINT: si la base lo rechaza —que
            // es lo que se espera desde 2026-09-24_plan_cuentas_sin_colision—
            // el error aborta la transacción y todo lo que viene después falla
            // por arrastre, tapando la medición que interesa.
            await c.query('SAVEPOINT intento_duplicar');
            try {
                await c.query(
                    `INSERT INTO plan_cuentas
                         (id, empresa_id, codigo, tipo_cuenta, descripcion, grupo, es_editable)
                     VALUES (gen_random_uuid(), $1, $2, 'SUBCUENTA', 'QA COLISION', 'X', true)`,
                    [empresa.id, subcompartida.codigo]);
                pudoDuplicar = true;
                await c.query('RELEASE SAVEPOINT intento_duplicar');
            } catch {
                // La base lo impide: el balance no puede cambiar.
                await c.query('ROLLBACK TO SAVEPOINT intento_duplicar');
            }

            ({ rows: [{ debe: despues }] } = await c.query(balance, [empresa.id]));
        } finally {
            await c.query('ROLLBACK');
            c.release();
        }

        assert.equal(Number(despues), Number(antes),
            `el debe pasó de ${antes} a ${despues} por un código repetido`
          + (pudoDuplicar ? ' (la base dejó crearlo)' : '')
          + `: la partida se cuenta dos veces en el balance`);
    });
});
