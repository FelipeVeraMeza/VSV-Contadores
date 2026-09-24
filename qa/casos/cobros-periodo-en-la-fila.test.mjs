// ============================================================================
// EN LOS VENCIDOS, CADA FILA TIENE QUE DECIR DE QUÉ MES ES
// ----------------------------------------------------------------------------
// EL PEDIDO (Felipe, 23-09-2026)
// «que me salgan todos los pendientes de pago, me va a salir el periodo, los
//  folios; ejemplo ROVIRA no me sale la información de pago»
//
// LO QUE SE ENCONTRÓ AL LEER EL CÓDIGO
//
// La tabla YA muestra folio, «Emitida · vence» y «Pagado · falta»: se agregaron
// el 16 y el 17-09-2026. Lo que falta es EL PERIODO, y solo se nota en un
// filtro concreto.
//
// El periodo se muestra una vez, arriba, en el selector de mes. Eso alcanza
// mientras la lista sea de un mes. Pero con el filtro VENCIDOS la carga cambia:
//
//     getCobrosApi(sesion, filtro === 'VENCIDOS' ? { vencidos: true } : { periodo })
//
// «vencidos: true» trae la mora COMPLETA, de todos los meses. Entonces el
// encabezado dice «septiembre de 2026» y abajo conviven cobros de junio, julio
// y agosto, sin nada que los distinga. Dos filas de la misma empresa por dos
// meses distintos se ven idénticas salvo por el folio.
//
// EL CASO DE ROVIRA
// Tiene cinco cobros: abr, may, jun, jul y sep. Cuatro pagados y el de
// septiembre pendiente. En la vista de vencidos aparecen los que están en mora
// y no hay forma de saber cuál es cuál sin abrir cada uno.
//
// LO QUE SE ARREGLA
// Una columna «Periodo» que se muestra cuando la lista puede traer varios
// meses. En la vista de un mes solo sería ruido: ahí el periodo ya está en el
// encabezado, y la tabla tiene seis columnas en cien filas.
//
// ESTA PRUEBA SE ESCRIBIÓ ANTES DEL ARREGLO Y FALLABA.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pool, cerrar } from '../arnes.mjs';

const PANTALLA = 'src/components/facturacion/tabs/CobrosMensuales.jsx';
let src = '';

before(() => { src = readFileSync(PANTALLA, 'utf8'); });
after(async () => { await cerrar(); });

// El <thead> de la tabla principal de cobros, que es la primera del archivo.
const encabezado = () => {
    const i = src.indexOf('<thead');
    assert.ok(i > 0, 'no se encontró el encabezado de la tabla');
    return src.slice(i, src.indexOf('</thead>', i));
};

describe('La fila dice de qué mes es', () => {
    test('LA TABLA TIENE COLUMNA DE PERIODO', async () => {
        // La comprobación que justifica el arreglo. Antes: Empresa, Plan,
        // Monto, Folio, Emitida·vence, Pagado·falta, Estado. Ninguna decía el
        // mes al que pertenece el cobro.
        assert.ok(/>\s*Periodo\s*</.test(encabezado()),
            'la tabla no tiene columna de periodo: en la vista de vencidos conviven meses distintos sin distinguirse');
    });

    test('el periodo solo aparece cuando la lista mezcla meses', async () => {
        // En la vista de un mes el periodo ya está en el encabezado de la
        // pantalla. Repetirlo en cien filas es ruido, y la tabla ya tiene
        // seis columnas.
        const cab = encabezado();
        const i = cab.search(/>\s*Periodo\s*</);
        const bloque = cab.slice(Math.max(0, i - 300), i);
        assert.ok(/VENCIDOS|variosMeses|mezclaMeses/.test(bloque),
            'la columna de periodo se muestra siempre, también cuando la lista es de un solo mes');
    });

    test('la celda del periodo se pinta condicionada igual que su encabezado', async () => {
        // Si el <th> es condicional y el <td> no (o al revés), las columnas se
        // desalinean y la tabla queda corrida. Es el tipo de error que no
        // revienta: solo se ve mal.
        const ths = (src.match(/\{\s*(variosMeses|filtro === 'VENCIDOS')[^}]*<th/gs) || []).length;
        const tds = (src.match(/\{\s*(variosMeses|filtro === 'VENCIDOS')[^}]*<td/gs) || []).length;
        assert.ok(ths > 0 && tds > 0,
            'el encabezado y la celda del periodo no están condicionados por la misma bandera');
        assert.equal(ths, tds,
            `hay ${ths} encabezados condicionales y ${tds} celdas: la tabla quedaría corrida`);
    });
});

describe('El dato existe para poder mostrarlo', () => {
    test('el listado de cobros devuelve el periodo', async () => {
        const { rows } = await pool.query(
            `SELECT periodo FROM cobro_mensual WHERE periodo IS NOT NULL LIMIT 1`);
        assert.ok(rows.length, 'ningún cobro tiene periodo');
    });

    test('los vencidos abarcan varios meses de verdad', async () => {
        // Si todos los vencidos fueran del mismo mes, la columna sobraría y
        // esta tarea no tendría sentido. Se comprueba que el caso existe.
        const { rows } = await pool.query(`
            SELECT DISTINCT periodo FROM cobro_mensual
             WHERE estado IN ('PENDIENTE_PAGO', 'POR_EMITIR')
                OR (estado <> 'PAGADA' AND fecha_vencimiento < CURRENT_DATE)`);
        console.log(`      ℹ los cobros en mora abarcan ${rows.length} periodos distintos.`);
        assert.ok(rows.length >= 2,
            'los vencidos son de un solo periodo: la columna no haría falta');
    });

    test('el caso de ROVIRA sigue sirviendo de ejemplo', async () => {
        // Es el que reportó Felipe. Si cambia, conviene saberlo antes de que
        // alguien pruebe con él y no encuentre lo que espera.
        const { rows } = await pool.query(`
            SELECT c.periodo, c.folio, c.estado
              FROM cobro_mensual c JOIN empresa e ON e.id = c.empresa_id
             WHERE e.razon_social ILIKE '%ROVIRA%'
             ORDER BY c.periodo`);
        assert.ok(rows.length >= 2,
            'ROVIRA ya no tiene varios cobros: buscar otro caso de ejemplo');
        const meses = rows.map(r => String(r.periodo).slice(0, 7));
        console.log(`      ℹ ROVIRA tiene ${rows.length} cobros en ${new Set(meses).size} periodos.`);
    });
});

describe('El mensaje de lista vacía abarca toda la tabla', () => {
    test('EL COLSPAN COINCIDE CON EL NÚMERO REAL DE COLUMNAS', async () => {
        // Con un colSpan menor que las columnas, el mensaje queda corrido a la
        // izquierda en vez de centrado; con uno mayor, la tabla se ensancha.
        // El comentario original decía «las 8 columnas» y el número estaba
        // escrito a mano: cada columna nueva lo deja desactualizado en silencio.
        const cab = encabezado();
        const columnas = (cab.match(/<th[\s>]/g) || []).length;
        const condicionales = (cab.match(/variosMeses && <th/g) || []).length;
        const sinPeriodo = columnas - condicionales;

        const m = src.match(/colSpan=\{variosMeses \? (\d+) : (\d+)\}/);
        assert.ok(m, 'el colSpan del mensaje vacío no depende de si hay columna de periodo');
        assert.equal(Number(m[1]), columnas,
            `con periodo hay ${columnas} columnas y el colSpan dice ${m[1]}`);
        assert.equal(Number(m[2]), sinPeriodo,
            `sin periodo hay ${sinPeriodo} columnas y el colSpan dice ${m[2]}`);
        console.log(`      ℹ ${sinPeriodo} columnas, ${columnas} con la de periodo.`);
    });
});

describe('Lo que ya estaba y no hay que romper', () => {
    test('siguen las columnas que se agregaron en septiembre', async () => {
        const cab = encabezado();
        for (const col of ['Folio', 'Emitida', 'Pagado']) {
            assert.ok(cab.includes(col), `desapareció la columna ${col}`);
        }
    });

    test('el filtro de vencidos sigue pidiendo la mora completa', async () => {
        // Si alguien lo acotara al mes, la pantalla dejaría de mostrar la deuda
        // vieja, que es justo lo que se va a cobrar.
        assert.ok(/filtro === 'VENCIDOS' \? \{ vencidos: true \}/.test(src),
            'el filtro de vencidos dejó de pedir la mora de todos los meses');
    });
});
