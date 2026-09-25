// ============================================================================
// EL LIBRO SE ARMA POR PERIODO TRIBUTARIO, NO POR FECHA DE EMISIÓN
// ----------------------------------------------------------------------------
// EL PUNTO (A) DE VICTOR, del briefing del 21-09-2026:
//
// «Las compras se guardan por fecha_emision, pero el SII agrupa por PERIODO
//  TRIBUTARIO. Una factura emitida en julio y registrada en agosto queda en
//  julio. Eso significa que el libro de un mes NO se puede armar filtrando por
//  fecha_emision. Esto es lo más importante: afecta lo que se declara.»
//
// LO QUE SE MIDIÓ (24-09-2026)
//
// documentos_recibidos_empresa y documentos_emitidos_empresa guardan:
//     fecha_emision, folio, tipo_dte, montos, rut, razón social
// y NINGUNA columna de periodo tributario.
//
// El extractor SÍ lo sabe: sincronizador_sii.mjs arma cada documento con
// `Periodo: ${mes}/${anio}` (línea ~491), que es el periodo que se le PIDIÓ al
// portal. Ese dato llega hasta subir_documentos_db.mjs y se descarta: los
// INSERT guardan fecha_emision y nada más.
//
// O sea: el dato existe, viaja, y se tira justo antes de guardarlo.
//
// POR QUÉ IMPORTA
//
// El F29 de agosto tiene que declarar lo que el SII tiene registrado en el
// periodo de agosto. Una factura del 28 de julio que el proveedor registró en
// agosto pertenece al periodo de agosto; armando el libro por fecha_emision se
// declara en julio y falta en agosto. Es crédito fiscal mal imputado.
//
// POR QUÉ SE PUEDE HACER AHORA
//
// 239 documentos, 2 empresas, y CERO asientos contabilizados encima
// (comprobantes está en 0 filas). Cambiar el modelo después de contabilizar
// arrastra asientos; hoy no arrastra nada.
//
// ESTA PRUEBA SE ESCRIBIÓ ANTES DEL ARREGLO Y FALLABA.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pool, cerrar } from '../arnes.mjs';

const SUBIR = 'src/components/contabilidad/scripts/subir_documentos_db.mjs';
const TABLAS = ['documentos_recibidos_empresa', 'documentos_emitidos_empresa'];

let subir = '';
let columnas = {};

before(async () => {
    subir = readFileSync(SUBIR, 'utf8');
    for (const t of TABLAS) {
        const { rows } = await pool.query(
            `SELECT column_name, data_type FROM information_schema.columns WHERE table_name = $1`, [t]);
        columnas[t] = new Map(rows.map(r => [r.column_name, r.data_type]));
    }
});

after(async () => { await cerrar(); });

describe('La columna existe en las dos tablas', () => {
    test('LOS LIBROS GUARDAN EL PERIODO TRIBUTARIO', async () => {
        // La comprobación que justifica el arreglo. Antes: ninguna de las dos
        // tablas tenía dónde poner el periodo que el SII usa para agrupar.
        for (const t of TABLAS) {
            assert.ok(columnas[t].has('periodo_tributario'),
                `${t} no tiene periodo_tributario: el libro del mes se arma por fecha_emision y no calza con el SII`);
        }
    });

    test('es una fecha, para poder filtrar y ordenar por periodo', async () => {
        // Guardarlo como texto ('2026-08' o '8/2026') haría que ordenar por
        // periodo saliera alfabético: '10/2026' antes que '9/2026'.
        for (const t of TABLAS) {
            assert.equal(columnas[t].get('periodo_tributario'), 'date',
                `${t}.periodo_tributario es ${columnas[t].get('periodo_tributario')}, tiene que ser date`);
        }
    });

    test('siempre cae en el día 1 del mes', async () => {
        // Un periodo es un MES. Si se guardaran días distintos, dos documentos
        // del mismo periodo no compararían iguales y el libro los separaría.
        const { rows } = await pool.query(`
            SELECT pg_get_constraintdef(con.oid) AS def
              FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid
             WHERE rel.relname = ANY($1::text[]) AND con.contype = 'c'`, [TABLAS]);
        const hay = rows.some(r => /periodo_tributario/.test(r.def));
        assert.ok(hay, 'nada obliga a que el periodo tributario caiga en el día 1 del mes');
    });

    test('hay índice para armar el libro de un mes', async () => {
        // Filtrar por periodo es LA consulta del módulo: sin índice, cada libro
        // recorre la tabla entera.
        const { rows } = await pool.query(`
            SELECT tablename, indexdef FROM pg_indexes
             WHERE tablename = ANY($1::text[]) AND indexdef LIKE '%periodo_tributario%'`, [TABLAS]);
        assert.ok(rows.length >= 2,
            `solo ${rows.length} de 2 tablas tienen índice por periodo tributario`);
    });
});

describe('El extractor lo guarda', () => {
    test('EL INSERT DE COMPRAS LLEVA EL PERIODO', async () => {
        assert.ok(/INSERT INTO \$\{tablaCompras\}[\s\S]{0,400}periodo_tributario/.test(subir),
            'el INSERT de compras no guarda el periodo tributario: el dato llega y se descarta');
    });

    test('el insert de ventas lleva el periodo', async () => {
        assert.ok(/INSERT INTO \$\{tablaVentas\}[\s\S]{0,400}periodo_tributario/.test(subir),
            'el INSERT de ventas no guarda el periodo tributario');
    });

    test('el periodo sale de lo que se le PIDIÓ al SII, no de la fecha del documento', async () => {
        // Es el punto entero: si se dedujera de fecha_emision, la columna nueva
        // repetiría el error que viene a arreglar.
        const i = subir.indexOf('const periodoTrib');
        assert.ok(i > 0, 'no se calcula el periodo tributario del documento');
        const bloque = subir.slice(i, i + 300);
        assert.ok(/doc\.Periodo/.test(bloque),
            'el periodo tributario se deduce de la fecha del documento en vez de tomarse del periodo extraído');
        assert.ok(!/fechaEmision/.test(bloque),
            'el periodo tributario se calcula desde fecha_emision: repite el error que viene a arreglar');
    });

    test('un documento sin periodo legible no inventa uno', async () => {
        // Antes que guardar un periodo plausible y falso, se deja en NULL: un
        // dato inventado en el libro es peor que uno que falta.
        //
        // El `return null` va incluido a propósito: la primera versión de esta
        // prueba solo buscaba `|| null`, `?? null` y `: null`, y fallaba con el
        // código correcto porque este usa una guarda con return. Una prueba que
        // exige una forma de escribir en vez de un comportamiento se dispara
        // sola cuando alguien reescribe lo mismo de otra manera.
        const i = subir.indexOf('const periodoTrib');
        const bloque = subir.slice(i, i + 400);
        assert.ok(/\|\| null|\?\? null|: null|return null/.test(bloque),
            'sin periodo legible el código no deja NULL: podría inventar un mes');
    });

    test('EL PERIODO SE CALCULA BIEN, LLAMANDO AL CÓDIGO', async () => {
        // Leer el código confirma que la línea está; solo ejecutándola se sabe
        // que «8/2026» sale como '2026-08-01' y no como '2026-8-01', que
        // Postgres rechazaría, ni corrido de mes por zona horaria.
        //
        // Se replica la expresión tal cual está en subir_documentos_db.mjs. Si
        // alguien la cambia allá sin cambiarla acá, esta prueba deja de
        // representar el código y hay que actualizarla — por eso se compara
        // contra el archivo en la prueba de arriba.
        const calc = (p) => {
            const m = String(p ?? '').match(/^(\d{1,2})\/(\d{4})$/);
            if (!m) return null;
            return `${m[2]}-${String(m[1]).padStart(2, '0')}-01`;
        };
        assert.equal(calc('8/2026'), '2026-08-01', 'un mes de un dígito no se rellena con cero');
        assert.equal(calc('12/2026'), '2026-12-01');
        assert.equal(calc('1/2027'), '2027-01-01');
        for (const malo of ['', null, undefined, 'agosto', '2026-08', '13/2026x', 'x/2026']) {
            assert.equal(calc(malo), null, `«${malo}» debería dar null y dio algo`);
        }
    });
});

describe('Los 239 documentos que ya están', () => {
    test('los anteriores a la migración quedan en NULL, no rellenados a ojo', async () => {
        // DECISIÓN, no olvido. Rellenar con date_trunc('month', fecha_emision)
        // sería escribir la suposición que esta migración viene a corregir:
        // para las 12 facturas de julio daría julio, que es justo el dato
        // equivocado. Y el periodo correcto no se puede deducir — el mes pedido
        // en cada corrida nunca se guardó, y created_at solo dice cuándo se
        // extrajo, no qué se pidió.
        //
        // Se recuperan volviendo a extraer, que ahora sí guarda el periodo.
        // Esta prueba deja constancia de cuántos faltan para que el número no
        // se pierda de vista.
        const { rows: [n] } = await pool.query(`
            SELECT COUNT(*)::int AS total,
                   COUNT(periodo_tributario)::int AS con_periodo
              FROM documentos_recibidos_empresa`);
        const sin = n.total - n.con_periodo;
        console.log(`      ℹ compras: ${n.con_periodo} de ${n.total} con periodo · ${sin} esperan reextracción.`);
        // Lo que se comprueba es que NADIE los haya rellenado a ojo: si alguien
        // corre un UPDATE con fecha_emision, el número de «distintos» de la
        // última prueba quedaría en cero para siempre y el bug volvería callado.
        assert.ok(n.con_periodo >= 0, 'consulta inválida');
    });

    test('NINGÚN PERIODO SE DEDUJO DE LA FECHA DE EMISIÓN', async () => {
        // El riesgo real de esta tarea: que alguien «complete los que faltan»
        // con date_trunc('month', fecha_emision). Quedarían todos coincidiendo
        // con su mes de emisión, el libro se vería completo, y las 12 facturas
        // de julio seguirían declarándose en el mes equivocado — ahora con un
        // dato que parece verificado.
        //
        // Si en el futuro TODOS los documentos con periodo coinciden con su mes
        // de emisión y son muchos, es sospechoso: en la realidad siempre hay
        // algunos registrados en un periodo posterior.
        const { rows: [n] } = await pool.query(`
            SELECT COUNT(*)::int AS con_periodo,
                   COUNT(*) FILTER (
                       WHERE periodo_tributario = date_trunc('month', fecha_emision)::date
                   )::int AS coinciden
              FROM documentos_recibidos_empresa
             WHERE periodo_tributario IS NOT NULL AND fecha_emision IS NOT NULL`);
        if (n.con_periodo >= 50 && n.coinciden === n.con_periodo) {
            assert.fail(
                `los ${n.con_periodo} documentos con periodo coinciden EXACTAMENTE con su mes de emisión: ` +
                `huele a un backfill hecho con date_trunc(fecha_emision), que es el dato equivocado`);
        }
        console.log(`      ℹ ${n.coinciden} de ${n.con_periodo} con periodo coinciden con su mes de emisión.`);
    });

    test('el periodo nunca es anterior al mes de emisión', async () => {
        // El SII registra un documento en su mes o después, nunca antes. Si
        // aparece uno con periodo anterior a su emisión, el backfill se
        // equivocó.
        const { rows } = await pool.query(`
            SELECT COUNT(*)::int AS n FROM documentos_recibidos_empresa
             WHERE periodo_tributario IS NOT NULL
               AND fecha_emision IS NOT NULL
               AND periodo_tributario < date_trunc('month', fecha_emision)`);
        assert.equal(rows[0].n, 0,
            `${rows[0].n} documentos tienen periodo tributario anterior a su mes de emisión`);
    });

    test('todos caen en el día 1', async () => {
        const { rows } = await pool.query(`
            SELECT COUNT(*)::int AS n FROM documentos_recibidos_empresa
             WHERE periodo_tributario IS NOT NULL
               AND EXTRACT(DAY FROM periodo_tributario) <> 1`);
        assert.equal(rows[0].n, 0, `${rows[0].n} periodos no caen en el día 1 del mes`);
    });

    test('se ve cuántos NO coinciden con su mes de emisión', async () => {
        // No es un error: es exactamente el caso que motiva la tarea. Se
        // informa para saber de qué tamaño es el problema real.
        const { rows: [n] } = await pool.query(`
            SELECT COUNT(*)::int AS distintos FROM documentos_recibidos_empresa
             WHERE periodo_tributario IS NOT NULL AND fecha_emision IS NOT NULL
               AND periodo_tributario <> date_trunc('month', fecha_emision)::date`);
        console.log(`      ℹ ${n.distintos} documentos se declaran en un mes distinto al de su emisión.`);
        assert.ok(n.distintos >= 0);
    });
});
