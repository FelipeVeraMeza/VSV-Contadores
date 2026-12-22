// ============================================================================
// SEC-008 · QUE PRODUCCIÓN Y EL REPOSITORIO NO SE SEPAREN OTRA VEZ
// ----------------------------------------------------------------------------
// EL HALLAZGO (09-09-2026)
// Auditando el esquema real contra el repositorio aparecieron ONCE tablas en
// producción que no las creaba ningún .sql del repo, y que el código usa a
// diario: documentos_emitidos (1.292 filas), movimientos_bancarios (555),
// plan_cuentas (289), correos_facturas (275)…
//
// Una base creada desde cero con lo que había en Git NO servía para correr el
// sistema. Se reconcilió con
// `2026-09-09_sec008_reconciliar_tablas_sin_versionar.sql`.
//
// POR QUÉ ESTA PRUEBA Y NO SOLO LA MIGRACIÓN
// La migración arregla el desfase de HOY. Esta prueba impide que vuelva: si
// alguien crea una tabla a mano en producción y no la versiona, acá se ve.
//
// NO ES UNA PRUEBA DE ESTILO. Es la que responde «¿puedo levantar este sistema
// desde cero?», y hasta hoy la respuesta era no.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pool, cerrar } from '../arnes.mjs';

after(cerrar);

const RAIZ = path.resolve(import.meta.dirname, '..', '..');
const DIR_MIG = path.join(RAIZ, 'src', 'DatabaseThings', 'migrations');

/** Todo lo que el repositorio declara crear: esquema base + migraciones. */
function tablasDeclaradas() {
    const fuentes = [];
    try {
        fuentes.push(readFileSync(path.join(RAIZ, 'src', 'DatabaseThings', 'schema_master.sql'), 'utf8'));
    } catch { /* si no está, se trabaja solo con las migraciones */ }
    for (const f of readdirSync(DIR_MIG)) {
        // Los ROLLBACK deshacen; lo que crean ahí no cuenta como declaración.
        if (!f.endsWith('.sql') || f.startsWith('ROLLBACK')) continue;
        fuentes.push(readFileSync(path.join(DIR_MIG, f), 'utf8'));
    }
    const set = new Set();
    for (const sql of fuentes) {
        for (const m of sql.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["']?(?:public\.)?["']?(\w+)/gi)) {
            set.add(m[1].toLowerCase());
        }
    }
    return set;
}

async function tablasEnProduccion() {
    const { rows } = await pool.query(
        `SELECT table_name FROM information_schema.tables
          WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`);
    return new Set(rows.map(r => r.table_name.toLowerCase()));
}

describe('SEC-008 · el repositorio describe la base de producción', () => {
    test('NINGUNA TABLA DE PRODUCCIÓN QUEDA SIN VERSIONAR', async () => {
        // La comprobación central. Si falla, alguien creó una tabla a mano y el
        // repositorio ya no alcanza para levantar el sistema.
        const declaradas = tablasDeclaradas();
        const enProd = await tablasEnProduccion();
        // Un respaldo puntual (tabla_dup_AAAAMMDD) no es parte del esquema: una base
        // nueva no lo necesita. El 21-12-2026 había uno, de la cartola del 07-10.
        const huerfanas = [...enProd].filter(t => !declaradas.has(t) && !/_dup_\d{8}$/.test(t)).sort();

        if (huerfanas.length) {
            console.log(`      ✗ ${huerfanas.length} tabla(s) en producción sin ningún CREATE TABLE en el repo:`);
            for (const t of huerfanas) {
                const { rows } = await pool.query(`SELECT COUNT(*)::int c FROM "${t}"`);
                console.log(`         - ${t} (${rows[0].c} filas)`);
            }
        }
        assert.equal(huerfanas.length, 0,
            'hay tablas en producción que el repositorio no sabe crear: una base nueva no serviría');
    });

    test('las migraciones que crean tablas están aplicadas', async () => {
        // El caso inverso: una migración en el repo cuya tabla no existe en la
        // base. Puede ser que falte aplicarla, o que sea de una función que se
        // descartó. En cualquiera de los dos casos conviene saberlo.
        const declaradas = tablasDeclaradas();
        const enProd = await tablasEnProduccion();
        const sinAplicar = [...declaradas].filter(t => !enProd.has(t)).sort();
        if (sinAplicar.length) {
            console.log(`      ℹ ${sinAplicar.length} tabla(s) declarada(s) en el repo que no existen en producción: ` +
                        sinAplicar.join(', '));
        }
        // Informa, no falla: una migración descartada es una decisión, no un bug.
    });
});

describe('Las migraciones están ordenadas y son legibles', () => {
    test('cada migración empieza con una fecha AAAA-MM-DD', async () => {
        // El orden de aplicación se lee del nombre: no hay tabla de control que
        // lo diga (ver el siguiente bloque). Sin fecha al principio, no hay
        // forma de saber qué va antes.
        const malos = readdirSync(DIR_MIG)
            .filter(f => f.endsWith('.sql'))
            .filter(f => !/^(ROLLBACK_)?\d{4}-\d{2}-\d{2}_/.test(f));
        assert.deepEqual(malos, [],
            `estas migraciones no empiezan por fecha: ${malos.join(', ')}`);
    });

    test('ninguna migración destruye datos sin decirlo', async () => {
        // DROP TABLE y TRUNCATE sin un comentario que lo explique es la forma
        // más rápida de perder datos de producción. No se prohíben: se exige
        // que estén declarados.
        const peligrosas = [];
        for (const f of readdirSync(DIR_MIG)) {
            if (!f.endsWith('.sql') || f.startsWith('ROLLBACK')) continue;
            const sql = readFileSync(path.join(DIR_MIG, f), 'utf8');
            const sinComentarios = sql.split('\n').filter(l => !l.trim().startsWith('--')).join('\n');
            if (/\b(DROP\s+TABLE|TRUNCATE)\b/i.test(sinComentarios)) {
                // ¿Hay un comentario JUSTO ANTES que lo explique? Se mira la
                // línea anterior, no el archivo entero.
                //
                // La primera versión de esta prueba buscaba las palabras
                // «borra/elimina/destruye» en todo el archivo, y marcaba
                // 2026-07-06_credencial_global.sql, que SÍ está explicado:
                // «-- Ya no se usa la tabla por organización». Ninguna de esas
                // palabras aparece ahí, y la explicación es perfectamente
                // clara. El criterio correcto no es qué palabras usa, sino si
                // se molestó en explicarlo donde corresponde.
                const lineas = sql.replace(/\r\n?/g, '\n').split('\n');
                let explicado = false;
                for (let i = 0; i < lineas.length; i++) {
                    if (!/\b(DROP\s+TABLE|TRUNCATE)\b/i.test(lineas[i])) continue;
                    // Se busca hacia arriba, saltando líneas en blanco.
                    for (let j = i - 1; j >= 0 && j >= i - 4; j--) {
                        if (!lineas[j].trim()) continue;
                        if (lineas[j].trim().startsWith('--')) { explicado = true; }
                        break;
                    }
                    if (!explicado) break;   // este DROP no está explicado
                }
                if (!explicado) peligrosas.push(f);
            }
        }
        assert.deepEqual(peligrosas, [],
            `estas migraciones borran datos sin explicarlo en un comentario: ${peligrosas.join(', ')}`);
    });
});

describe('El hallazgo que queda abierto', () => {
    test('no hay tabla de control de migraciones', async () => {
        // Informa a propósito: crear esa tabla es una decisión de proceso, no
        // algo que una prueba deba imponer. Pero conviene que quede a la vista
        // en cada corrida.
        const { rows } = await pool.query(
            `SELECT table_name FROM information_schema.tables
              WHERE table_schema='public'
                AND (table_name ILIKE '%migra%' OR table_name ILIKE '%schema_version%')`);
        if (!rows.length) {
            console.log('      ℹ SEC-008: no existe tabla de control de migraciones. ' +
                        'Hoy qué se aplicó se deduce mirando el esquema, no consultando un registro.');
        }
    });
});
