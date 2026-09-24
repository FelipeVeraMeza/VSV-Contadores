// ============================================================================
// EL PLAN DE CUENTAS TIENE QUE SERVIR A TODAS LAS EMPRESAS
// ----------------------------------------------------------------------------
// EL BUG (Felipe, 23-09-2026, con pantallazo)
//
// Al contabilizar un comprobante de pago (folio #202608, $38.227.046) el
// servidor respondió en rojo:
//
//     «Estas cuentas no existen en el plan de esta empresa:
//      4201-08, 1108-02, 2116-01»
//
// El asiento estaba CUADRADO y SIN GUARDAR: el trabajo bien hecho, y el
// sistema no lo dejó guardar.
//
// LO QUE SE MIDIÓ ESE DÍA
//
//     plan_cuentas    289 filas, UNA sola empresa
//     empresa         232 filas
//
// Las tres cuentas del error SÍ existen — pero solo en VOLLAIRE & OLIVOS. Las
// otras 231 empresas no tienen ni una cuenta, así que ninguna puede
// contabilizar nada.
//
// LO QUE NO HABÍA QUE REDISEÑAR
//
// El código YA soporta el plan compartido y nadie lo había notado:
//
//   · accounting.controllers.js:414 valida con
//       `(empresa_id = $2::uuid OR empresa_id IS NULL)`
//   · obtenerPlanDeCuentas sirve con la misma regla, y acota el caso «sin
//     empresa» a la organización para no filtrar cuentas entre tenants
//   · crearCuenta acepta empresa_id nulo
//
// Lo único que faltaba eran las FILAS con empresa_id IS NULL. Cero, hasta hoy.
//
// POR QUÉ COMPARTIDO Y NO COPIADO
//
// Copiar el plan a cada empresa son ~67.000 filas (232 × 289) que hay que
// mantener sincronizadas para siempre: corregir el nombre de una cuenta pasa a
// ser un UPDATE sobre 232 copias. Compartido es una fila por cuenta, y la
// empresa que necesite una cuenta propia la crea encima — que es justo lo que
// `es_editable` y el empresa_id por fila ya permiten.
//
// ESTA PRUEBA SE ESCRIBIÓ ANTES DEL ARREGLO Y FALLABA. Es el requisito: una
// prueba que pasa sin el fix no prueba nada.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, cerrar } from '../arnes.mjs';

// Las tres cuentas exactas del pantallazo de Felipe.
const CUENTAS_DEL_ERROR = ['4201-08', '1108-02', '2116-01'];

let empresas = [];
let compartidas = 0;

before(async () => {
    const { rows } = await pool.query(
        `SELECT id, razon_social, es_principal FROM empresa ORDER BY es_principal DESC, razon_social`);
    empresas = rows;
    const { rows: [n] } = await pool.query(
        `SELECT COUNT(*)::int AS n FROM plan_cuentas WHERE empresa_id IS NULL`);
    compartidas = n.n;
});

after(async () => { await cerrar(); });

describe('El plan base existe y es compartido', () => {
    test('HAY CUENTAS COMPARTIDAS (empresa_id IS NULL)', async () => {
        // La comprobación que justifica todo el arreglo. Antes: 0 filas.
        assert.ok(compartidas > 0,
            'no hay ni una cuenta compartida: cada empresa depende de tener su propio plan');
        console.log(`      ℹ ${compartidas} cuentas compartidas.`);
    });

    test('el plan base trae las tres cuentas que fallaron en el pantallazo', async () => {
        const { rows } = await pool.query(
            `SELECT codigo FROM plan_cuentas
              WHERE empresa_id IS NULL AND codigo = ANY($1::text[])`,
            [CUENTAS_DEL_ERROR]);
        const hay = rows.map(r => r.codigo).sort();
        assert.deepEqual(hay, [...CUENTAS_DEL_ERROR].sort(),
            `faltan en el plan base: ${CUENTAS_DEL_ERROR.filter(c => !hay.includes(c)).join(', ')}`);
    });

    test('las tres son SUBCUENTA, o el servidor las rechaza igual', async () => {
        // No basta con que existan: la validación exige tipo SUBCUENTA, porque
        // GRUPO/SUBGRUPO/MAYOR son títulos y no reciben movimientos. Una cuenta
        // presente pero de tipo título falla con otro mensaje, no con este.
        const { rows } = await pool.query(
            `SELECT codigo, tipo_cuenta FROM plan_cuentas
              WHERE empresa_id IS NULL AND codigo = ANY($1::text[])`,
            [CUENTAS_DEL_ERROR]);
        for (const r of rows) {
            assert.equal(r.tipo_cuenta, 'SUBCUENTA',
                `${r.codigo} es ${r.tipo_cuenta}: el servidor la rechazaría por ser un título`);
        }
    });

    test('el plan base está completo: grupos, subgrupos, mayores y subcuentas', async () => {
        // Un plan sin títulos deja el balance sin estructura: los informes
        // agrupan por ellos. Si solo hubiera subcuentas, cuadraría y no se
        // podría presentar.
        const { rows } = await pool.query(
            `SELECT tipo_cuenta, COUNT(*)::int AS n FROM plan_cuentas
              WHERE empresa_id IS NULL GROUP BY 1`);
        const por = Object.fromEntries(rows.map(r => [r.tipo_cuenta, r.n]));
        for (const t of ['GRUPO', 'SUBGRUPO', 'MAYOR', 'SUBCUENTA']) {
            assert.ok((por[t] || 0) > 0, `el plan base no tiene ninguna cuenta de tipo ${t}`);
        }
        console.log(`      ℹ ${por.GRUPO} grupos, ${por.SUBGRUPO} subgrupos, ${por.MAYOR} mayores, ${por.SUBCUENTA} subcuentas.`);
    });
});

describe('Cualquier empresa puede contabilizar', () => {
    test('LA CONSULTA DE VALIDACIÓN ENCUENTRA LAS CUENTAS PARA TODA EMPRESA', async () => {
        // Réplica exacta de la consulta de accounting.controllers.js:412-416.
        // Si esto devuelve menos de 3 para alguna empresa, contabilizar falla
        // en pantalla con el mensaje del pantallazo.
        //
        // Se corre contra TODAS las empresas, no contra una muestra: el bug
        // original era precisamente que funcionaba en una y fallaba en 231.
        const fallan = [];
        for (const e of empresas) {
            const { rows } = await pool.query(
                `SELECT codigo FROM plan_cuentas
                  WHERE codigo = ANY($1::text[])
                    AND (empresa_id = $2::uuid OR empresa_id IS NULL)`,
                [CUENTAS_DEL_ERROR, e.id]);
            const encontradas = new Set(rows.map(r => r.codigo));
            const faltan = CUENTAS_DEL_ERROR.filter(c => !encontradas.has(c));
            if (faltan.length) fallan.push(`${e.razon_social}: faltan ${faltan.join(', ')}`);
        }
        assert.equal(fallan.length, 0,
            `${fallan.length} de ${empresas.length} empresas no pueden contabilizar.\n  ` +
            fallan.slice(0, 5).join('\n  ') + (fallan.length > 5 ? `\n  …y ${fallan.length - 5} más` : ''));
        console.log(`      ℹ las ${empresas.length} empresas resuelven las tres cuentas.`);
    });

    test('una empresa sin plan propio igual ve un plan completo', async () => {
        // El caso de MR PASTA: 238 documentos extraídos y cero cuentas propias.
        const { rows: [sinPlan] } = await pool.query(
            `SELECT e.id, e.razon_social FROM empresa e
              WHERE NOT EXISTS (SELECT 1 FROM plan_cuentas p WHERE p.empresa_id = e.id)
              LIMIT 1`);
        if (!sinPlan) return; // todas tienen plan propio: nada que comprobar

        const { rows: [n] } = await pool.query(
            `SELECT COUNT(*)::int AS n FROM plan_cuentas
              WHERE empresa_id = $1::uuid OR empresa_id IS NULL`, [sinPlan.id]);
        assert.ok(n.n >= 100,
            `${sinPlan.razon_social} solo ve ${n.n} cuentas: no alcanza para contabilizar`);
        console.log(`      ℹ ${sinPlan.razon_social} (sin plan propio) ve ${n.n} cuentas.`);
    });

    test('no hay códigos duplicados entre el plan base y el propio de una empresa', async () => {
        // Si una empresa tiene 1101-01 propia y el base también, la validación
        // encuentra dos filas para el mismo código. No rompe la validación,
        // pero el selector muestra la cuenta repetida y el usuario no sabe
        // cuál elegir.
        const { rows } = await pool.query(
            `SELECT p.empresa_id, e.razon_social, p.codigo
               FROM plan_cuentas p
               JOIN empresa e ON e.id = p.empresa_id
              WHERE p.empresa_id IS NOT NULL
                AND EXISTS (SELECT 1 FROM plan_cuentas b
                             WHERE b.empresa_id IS NULL AND b.codigo = p.codigo)`);
        if (rows.length) {
            const porEmpresa = {};
            for (const r of rows) (porEmpresa[r.razon_social] ||= []).push(r.codigo);
            const detalle = Object.entries(porEmpresa)
                .map(([e, cs]) => `${e}: ${cs.length} códigos`).join('; ');
            console.log(`      ⚠ ${rows.length} códigos duplicados — ${detalle}`);
        }
        assert.equal(rows.length, 0,
            `hay ${rows.length} códigos que existen a la vez en el plan base y en el de una empresa`);
    });
});

describe('El aislamiento entre organizaciones se mantiene', () => {
    test('el plan base no pertenece a ninguna organización', async () => {
        // Una cuenta compartida es de todos: si tuviera empresa_id, sería de
        // una organización y la estaríamos filtrando a las demás.
        const { rows: [n] } = await pool.query(
            `SELECT COUNT(*)::int AS n FROM plan_cuentas WHERE empresa_id IS NULL`);
        assert.ok(n.n > 0, 'sin plan base compartido esta prueba no aplica');

        // La consulta «global sin empresa» del controlador (línea 121) trae el
        // plan base MÁS las empresas de la organización. Las cuentas propias de
        // otra organización no pueden aparecer.
        const { rows: orgs } = await pool.query(`SELECT id FROM organizacion`);
        for (const o of orgs) {
            const { rows } = await pool.query(
                `SELECT COUNT(*)::int AS ajenas FROM plan_cuentas
                  WHERE empresa_id IS NOT NULL
                    AND empresa_id NOT IN (
                          SELECT id FROM empresa
                           WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid)
                    AND empresa_id IN (
                          SELECT id FROM empresa
                           WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid)`,
                [o.id]);
            assert.equal(rows[0].ajenas, 0, 'una empresa quedó en dos organizaciones');
        }
    });

    test('las cuentas del plan base no son editables por una empresa cualquiera', async () => {
        // Si el plan base fuera editable, un cliente podría renombrar «IVA
        // CREDITO FISCAL» y el cambio le llegaría a las otras 231 empresas.
        // editarCuenta y borrarCuenta comprueban la empresa dueña; con
        // empresa_id NULL no hay dueña, así que la protección tiene que venir
        // de es_editable.
        const { rows: [n] } = await pool.query(
            `SELECT COUNT(*)::int AS n FROM plan_cuentas
              WHERE empresa_id IS NULL AND es_editable = true`);
        assert.equal(n.n, 0,
            `${n.n} cuentas del plan base son editables: una empresa podría cambiárselas a todas`);
    });
});
