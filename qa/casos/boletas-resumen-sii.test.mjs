// ============================================================================
// BOLETAS Y COMPROBANTES DE PAGO · el total del mes que el SII no lista
// ----------------------------------------------------------------------------
// Reportado por Felipe el 19-09-2026 con MR PASTA SPA (77944164-4), agosto:
//
//     Factura Electrónica (33)                     2 docs ·    $38.815 neto
//     Total Oper. del mes Boleta Electr. (39)    223 docs · $1.917.646 neto
//     Total mes Comprobantes Pago Electr. (48) 3.993 docs · $32.123.571 neto
//
// De $34.080.032 netos del mes el sistema veía $38.815, y MR PASTA tenía CERO
// ventas cargadas en la base. De ahí salen el F29 y el estado de resultados.
//
// LA CAUSA: el extractor abre cada tipo de documento y espera una TABLA de
// detalle. Para 39, 41 y 48 el SII no la muestra —esos documentos se declaran
// por total del mes— sino la pantalla «RESUMEN EN REGISTRO DE VENTA», un
// formulario. No había filas que leer, así que no se extraía nada Y NADIE
// AVISABA: la extracción terminaba en verde porque las facturas sí llegaban.
//
// CÓMO SE PRUEBA SIN EL SII: el portal no tiene ambiente de prueba, así que la
// lectura se ejerce contra una copia guardada de la pantalla
// (qa/casos/fixtures/), abierta en el mismo navegador que usa el robot. Lo que
// se prueba es el código de verdad, no un doble de él.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer';
import { pool, cerrar } from '../arnes.mjs';
import {
    esPantallaResumen, esTipoResumen, leerResumenDelDom, normalizarResumen,
    resumenTieneDatos, etiquetaResumen, periodoTributario, fechaDelPeriodo, tipoDteDeNombre, libroDeResumen,
} from '../../src/lib/resumenRcv.js';
import { guardarResumenDelMes } from '../../src/components/contabilidad/scripts/subir_documentos_db.mjs';
import { cuadrarContraElPortal, escanearTablaDetalle } from '../../src/components/contabilidad/scripts/sincronizador_sii.mjs';
import { mapearColumnas, columnasQueFaltan, libroDeEncabezados } from '../../src/lib/columnasRcv.js';

const FIXTURES = path.join(process.cwd(), 'qa', 'casos', 'fixtures');
const urlDe = (archivo) => pathToFileURL(path.join(FIXTURES, archivo)).href;

let navegador;
let pagina;

before(async () => {
    navegador = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--disable-setuid-sandbox'] });
    pagina = await navegador.newPage();
});

after(async () => {
    if (navegador) await navegador.close();
    await cerrar();
});

/** Abre una copia de la pantalla y devuelve {texto, datos}, como en el robot. */
async function abrirPantalla(archivo) {
    await pagina.goto(urlDe(archivo), { waitUntil: 'domcontentloaded' });
    const texto = await pagina.evaluate(() => document.body.innerText);
    const datos = await pagina.evaluate(leerResumenDelDom);
    return { texto, datos };
}

describe('Reconocer en qué pantalla quedó el robot', () => {
    test('la pantalla de boletas se reconoce como resumen del mes', async () => {
        const { texto } = await abrirPantalla('sii-resumen-boleta-39.html');
        assert.equal(esPantallaResumen(texto), true,
            'El robot no reconoció el resumen: volvería a buscar filas que no existen y se iría en blanco.');
    });

    test('el detalle de facturas NO se confunde con el resumen', async () => {
        const { texto } = await abrirPantalla('sii-detalle-factura-33.html');
        assert.equal(esPantallaResumen(texto), false,
            'Confundir el detalle con el resumen dejaría de extraer las facturas: peor que el bug original.');
    });

    test('39, 41 y 48 son los tipos que vienen por total del mes; 33 no', () => {
        assert.equal(esTipoResumen(39), true);
        assert.equal(esTipoResumen(41), true);
        assert.equal(esTipoResumen(48), true);
        assert.equal(esTipoResumen(33), false);
    });
});

describe('Leer el formulario del resumen', () => {
    test('boletas (39) de MR PASTA, agosto 2026: los cinco números del portal', async () => {
        const { datos } = await abrirPantalla('sii-resumen-boleta-39.html');

        assert.equal(datos['numero de documentos'], '223');
        assert.equal(datos['montos netos'], '1917646');
        assert.equal(datos['total monto iva'], '364334');
        assert.equal(datos['montos exentos'], '0');
        assert.equal(datos['total de los montos totales'], '2281980');
    });

    test('«Total Monto IVA Propio» no se cuela como si fuera el IVA', async () => {
        // En el portal ese campo viene vacío y ANTES en el documento. Si la
        // lectura tomara la primera etiqueta que empieza parecido, el IVA del
        // mes se guardaría en cero y el F29 saldría mal.
        const { datos } = await abrirPantalla('sii-resumen-boleta-39.html');
        assert.equal(datos['total monto iva'], '364334');
        assert.equal(datos['total monto iva propio'], '');
    });

    test('comprobantes de pago (48): se lee la columna «Ambos(Total)»', async () => {
        const { datos } = await abrirPantalla('sii-resumen-comprobante-48.html');

        assert.equal(datos['numero de documentos'], '4078');
        assert.equal(datos['montos netos'], '32409108');
        assert.equal(datos['total monto iva'], '6157731');
        assert.equal(datos['total de los montos totales'], '38566838');
    });
});

describe('Convertir el formulario en la fila que se guarda', () => {
    test('la fila de boletas queda marcada como total del mes, no como factura', async () => {
        const { datos } = await abrirPantalla('sii-resumen-boleta-39.html');
        const fila = normalizarResumen(datos, {
            periodo: '8/2026', categoria: 'Venta',
            documentoOrigen: 'Total Oper. del mes Boleta Electr. (39)',
        });

        assert.equal(fila.Es_Resumen, true, 'Sin esta marca la fila entra como un documento normal.');
        assert.equal(fila.Tipo, '39');
        assert.equal(fila.Numero_Documentos, 223);
        assert.equal(fila.Monto_Neto, '1917646');
        assert.equal(fila.IVA_Recuperable, '364334');
        assert.equal(fila.Monto_Total, '2281980');
        assert.equal(fila.Folio, '', 'El total del mes no tiene folio: son 223 boletas distintas.');
        assert.equal(fila.RUT_Proveedor, '', 'Tampoco tiene contraparte: son 223 clientes distintos.');
    });

    test('si el portal no trae el total, se arma sumando y no se inventa', () => {
        const fila = normalizarResumen(
            { 'numero de documentos': '10', 'montos netos': '100.000', 'total monto iva': '19.000', 'montos exentos': '0' },
            { periodo: '8/2026', documentoOrigen: 'Total Oper. del mes Boleta Electr. (39)' });
        assert.equal(fila.Monto_Total, '119000');
    });

    test('un mes sin boletas no ensucia el libro', () => {
        const vacio = normalizarResumen(
            { 'numero de documentos': '0', 'montos netos': '0', 'total monto iva': '0', 'total de los montos totales': '0' },
            { periodo: '8/2026', documentoOrigen: 'Total Oper. del mes Boleta Electr. (39)' });
        assert.equal(resumenTieneDatos(vacio), false);
    });

    test('el periodo se vuelve folio y fecha del último día del mes', () => {
        assert.equal(periodoTributario('8/2026'), 202608);
        assert.equal(fechaDelPeriodo('8/2026'), '2026-08-31');
        assert.equal(fechaDelPeriodo('2/2024'), '2024-02-29', 'Febrero bisiesto.');
        assert.equal(periodoTributario('cualquier cosa'), null);
    });

    test('el tipo se saca del nombre que usa el SII, con tilde y todo', () => {
        assert.equal(tipoDteDeNombre('Total Oper. del mes Boleta Electr. (39)'), 39);
        assert.equal(tipoDteDeNombre('Total mes Comprobantes Pago Electrónico (48)'), 48);
        assert.equal(tipoDteDeNombre('Factura Electrónica (33)'), 33);
        assert.equal(tipoDteDeNombre('sin paréntesis'), null);
    });

    test('la fila se lee en el libro como lo que es', () => {
        assert.equal(etiquetaResumen(39, 223), 'Boletas del mes · 223 documentos');
        assert.equal(etiquetaResumen(48, 3993), 'Comprobantes de pago electrónico del mes · 3.993 documentos');
    });
});

describe('Guardar la fila del mes en el libro de ventas', () => {
    // Todo ocurre dentro de una transacción que termina en ROLLBACK: la prueba
    // escribe en las tablas de verdad y no deja nada.
    let empresaId;

    before(async () => {
        const { rows } = await pool.query(
            "SELECT id FROM empresa WHERE rut_hash = encode(sha256('77944164-4'::bytea),'hex')");
        empresaId = rows[0]?.id || null;
    });

    const docDe = (neto, iva, total, documentos) => ({
        Periodo: '8/2026', Categoria: 'Venta', Es_Resumen: true,
        Documento_Origen: 'Total Oper. del mes Boleta Electr. (39)',
        Numero_Documentos: documentos, Monto_Neto: String(neto),
        IVA_Recuperable: String(iva), Monto_Total: String(total), Monto_Exento: '0',
    });

    test('se guarda una sola fila por empresa, tipo y mes, y volver a extraer ACTUALIZA', async (t) => {
        if (!empresaId) return t.skip('MR PASTA no está en esta base.');

        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            // La prueba no puede depender de si MR PASTA ya tiene la fila de
            // agosto: desde la extracción real del 20-09-2026 la tiene. Se
            // parte de cero DENTRO de la transacción, que termina en ROLLBACK.
            await client.query(
                `DELETE FROM documentos_emitidos_empresa
                  WHERE empresa_id = $1 AND tipo_dte = 39 AND folio = 202608`, [empresaId]);

            const primera = await guardarResumenDelMes(
                client, docDe(1917646, 364334, 2281980, 223), empresaId, 'documentos_emitidos_empresa', true);
            assert.equal(primera.accion, 'insertado');

            // El mes sigue abierto y el cliente emitió más boletas.
            const segunda = await guardarResumenDelMes(
                client, docDe(2100000, 399000, 2499000, 245), empresaId, 'documentos_emitidos_empresa', true);
            assert.equal(segunda.accion, 'actualizado',
                'Si omite en vez de actualizar, el libro queda congelado en el primer número que se vio.');

            const { rows } = await client.query(
                `SELECT folio, rut_cliente, razon_social_cliente, monto_neto, monto_iva, monto_total, fecha_emision
                   FROM documentos_emitidos_empresa
                  WHERE empresa_id = $1 AND tipo_dte = 39 AND folio = 202608`, [empresaId]);

            assert.equal(rows.length, 1, 'Volver a extraer el mismo mes NO puede duplicar la fila.');
            assert.equal(Number(rows[0].monto_neto), 2100000, 'Quedó el número viejo.');
            assert.equal(Number(rows[0].monto_total), 2499000);
            assert.equal(rows[0].razon_social_cliente, 'Boletas del mes · 245 documentos');
            assert.equal(rows[0].rut_cliente, '');
            assert.equal(new Date(rows[0].fecha_emision).toISOString().slice(0, 10), '2026-08-31');
        } finally {
            await client.query('ROLLBACK');
            client.release();
        }
    });

    test('un resumen sin periodo legible falla fuerte, no se guarda a medias', async (t) => {
        if (!empresaId) return t.skip('MR PASTA no está en esta base.');

        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const roto = { ...docDe(1, 1, 1, 1), Periodo: '' };
            await assert.rejects(
                () => guardarResumenDelMes(client, roto, empresaId, 'documentos_emitidos_empresa', true),
                /resumen ilegible/,
                'Sin periodo no hay folio: guardarlo igual pondría la fila en un mes cualquiera.');
        } finally {
            await client.query('ROLLBACK');
            client.release();
        }
    });
});

describe('Avisar cuando el portal declara algo que no se trajo', () => {
    // La cuarta pieza del arreglo, y la que evita que esto vuelva a pasar
    // callado: el robot compara lo que trajo contra la propia tabla del SII.
    const declaradoPorElSii = [
        { nombre: 'Factura Electrónica (33)', documentos: 2 },
        { nombre: 'Total Oper. del mes Boleta Electr. (39)', documentos: 223 },
        { nombre: 'Total mes Comprobantes Pago Electrónico (48)', documentos: 3993 },
    ];

    const factura = (folio) => ({
        Periodo: '8/2026', Categoria: 'Venta',
        Documento_Origen: 'Factura Electrónica (33)', Folio: String(folio),
    });

    test('el comportamiento viejo —solo facturas— ahora grita', () => {
        const avisos = [];
        cuadrarContraElPortal(declaradoPorElSii, [factura(1), factura(2)], 2026, 8, 'Venta', avisos);

        assert.equal(avisos.length, 2, 'Faltan las boletas y los comprobantes: tienen que salir DOS avisos.');
        assert.ok(avisos.some((a) => a.includes('(39)') && a.includes('223')),
            'El aviso tiene que decir qué falta y cuánto: ' + avisos.join(' | '));
        assert.ok(avisos.some((a) => a.includes('(48)') && a.includes('3993')));
    });

    test('con las filas del mes, la extracción cuadra y no avisa nada', () => {
        const resumen = (nombre, documentos) => ({
            Periodo: '8/2026', Categoria: 'Venta', Documento_Origen: nombre,
            Es_Resumen: true, Numero_Documentos: documentos,
        });

        const avisos = [];
        cuadrarContraElPortal(declaradoPorElSii, [
            factura(1), factura(2),
            resumen('Total Oper. del mes Boleta Electr. (39)', 223),
            resumen('Total mes Comprobantes Pago Electrónico (48)', 3993),
        ], 2026, 8, 'Venta', avisos);

        assert.deepEqual(avisos, [], 'La extracción completa no puede generar avisos: ' + avisos.join(' | '));
    });

    test('una fila del mes vale por los documentos que representa, no por una', () => {
        // Si contara 1, toda extracción correcta avisaría «faltan 222» y el
        // aviso se volvería ruido que nadie mira.
        const avisos = [];
        cuadrarContraElPortal(
            [{ nombre: 'Total Oper. del mes Boleta Electr. (39)', documentos: 223 }],
            [{ Periodo: '8/2026', Categoria: 'Venta', Es_Resumen: true, Numero_Documentos: 223,
               Documento_Origen: 'Total Oper. del mes Boleta Electr. (39)' }],
            2026, 8, 'Venta', avisos);
        assert.deepEqual(avisos, []);
    });

    test('si la fila del mes no cuadra con la tabla del portal, también avisa', () => {
        // El número de documentos del formulario y el de la tabla salen del
        // mismo lugar. Si no coinciden, el formulario se leyó mal y los MONTOS
        // tampoco son confiables: no puede pasar como una diferencia menor.
        const avisos = [];
        cuadrarContraElPortal(
            [{ nombre: 'Total Oper. del mes Boleta Electr. (39)', documentos: 223 }],
            [{ Periodo: '8/2026', Categoria: 'Venta', Es_Resumen: true, Numero_Documentos: 1,
               Documento_Origen: 'Total Oper. del mes Boleta Electr. (39)' }],
            2026, 8, 'Venta', avisos);

        assert.equal(avisos.length, 1, 'Leer 1 donde el portal declara 223 tiene que avisar.');
        assert.ok(avisos[0].includes('223'), avisos[0]);
    });

    test('un detalle incompleto también avisa: faltar documentos no es un detalle', () => {
        // 21-09-2026 · ESTA PRUEBA CAMBIÓ DE CRITERIO, a propósito.
        //
        // Antes decía que un detalle corto NO debía avisar: se daba por hecho
        // que el portal actualiza el resumen antes que el listado y que el
        // desfase se arregla solo. Agosto de MR PASTA demostró que no: salió
        // «se trajeron 100» de 137 por un bug de paginación, el ⚠️ se perdió
        // entre el resto del log y quedaron 37 facturas —$1.929.905 de crédito
        // fiscal— fuera del libro, sin que nadie las echara de menos.
        //
        // El desfase inocente existe, pero se ve igual al mirar: lo que no se
        // puede es que un mes incompleto pase callado. Si el portal declara
        // más de lo que se trajo, se dice.
        const avisos = [];
        cuadrarContraElPortal(
            [{ nombre: 'Factura Electrónica (33)', documentos: 3 }],
            [factura(1), factura(2)],
            2026, 8, 'Venta', avisos);
        assert.equal(avisos.length, 1);
        assert.match(avisos[0], /declara 3 documento\(s\) y se trajeron 2/);
    });

    test('no se mezclan los meses ni compras con ventas', () => {
        const avisos = [];
        cuadrarContraElPortal(declaradoPorElSii, [
            { ...factura(1), Periodo: '7/2026' },                 // otro mes
            { ...factura(2), Categoria: 'Compra' },               // otro libro
        ], 2026, 8, 'Venta', avisos);
        assert.equal(avisos.length, 3, 'Nada de lo de arriba es de agosto/ventas: los tres tipos faltan.');
    });
});

// ============================================================================
// SEGUNDA PARTE · LAS COLUMNAS DE LA TABLA DE DETALLE
// ----------------------------------------------------------------------------
// La corrida real de MR PASTA del 20-09-2026 dejó a la vista un bug distinto y
// más viejo: el detalle se leía por POSICIÓN fija de columna, y las posiciones
// estaban corridas desde la novena en adelante.
//
//     índice 9  = «Total Otros Impuestos», que se guardaba como monto total
//     índice 12 = «Monto Total», que se guardaba como «Código I»
//
// Efecto medido: 18 de 107 compras con el total mal (una de $921.992 quedó en
// $8.110, $3.570.012 de diferencia) y las 2 facturas de venta con el IVA
// guardado en el campo del neto. Los encabezados de esta prueba son los 24 que
// Felipe copió del portal.
// ============================================================================
describe('Encontrar cada columna por su nombre', () => {
    const ENCABEZADOS_REALES = [
        'Tipo Compra', 'RUT Proveedor', 'Folio', 'Fecha Docto.', 'Fecha Recepción', 'Fecha Acuse Recibo',
        'Monto Exento', 'Monto Neto', 'Monto IVA Recuperable', 'Total Otros Impuestos',
        'Monto Iva No Recuperable', 'Código Iva No Recuperable', 'Monto Total',
        'Monto Neto Activo Fijo', 'IVA Activo Fijo', 'IVA uso Común', 'Impto. Sin Derecho a Crédito',
        'IVA No Retenido', 'Tipo Docto. Referencia', 'Folio Docto. Referencia',
        'Tabacos Puros', 'Tabacos Cigarrillos', 'Tabacos Elaborados', 'NCE o NDE sobre Fact. de Compra',
    ];

    test('el monto total es la columna 12, no la 9', () => {
        const cols = mapearColumnas(ENCABEZADOS_REALES);
        assert.equal(cols.total, 12, 'La 9 es «Total Otros Impuestos»: ahí estaba el bug.');
        assert.notEqual(cols.total, 9);
    });

    test('«Monto Neto Activo Fijo» no le roba el puesto a «Monto Neto»', () => {
        const cols = mapearColumnas(ENCABEZADOS_REALES);
        assert.equal(cols.neto, 7);
        assert.equal(cols.exento, 6);
    });

    test('«Monto Iva No Recuperable» no le roba el puesto al IVA recuperable', () => {
        assert.equal(mapearColumnas(ENCABEZADOS_REALES).iva, 8);
    });

    test('sirve igual si el SII cambia el orden o las palabras (ventas)', () => {
        // En ventas el de enfrente es el cliente, no el proveedor, y el IVA se
        // llama distinto. Leer por nombre es lo que hace que no importe.
        const cols = mapearColumnas([
            'Tipo Doc', 'Tipo Venta', 'Rut cliente', 'Razon Social', 'Folio',
            'Fecha Docto.', 'Fecha Recepcion', 'Monto Exento', 'Monto Neto', 'Monto IVA', 'Monto Total',
        ]);
        assert.equal(cols.rut, 2);
        assert.equal(cols.razon, 3);
        assert.equal(cols.folio, 4);
        assert.equal(cols.neto, 8);
        assert.equal(cols.iva, 9);
        assert.equal(cols.total, 10);
        assert.deepEqual(columnasQueFaltan(cols), []);
    });

    test('la coincidencia es exacta, no «la que se parezca»', () => {
        // Hoy el SII pone «Monto Neto» antes que «Monto Neto Activo Fijo», así
        // que buscar por parecido funcionaría de casualidad. Esta lista es la
        // misma al revés: si algún día el portal cambia el orden, la búsqueda
        // por parecido se lleva la columna equivocada y nadie se entera.
        const cols = mapearColumnas([
            'Folio', 'Monto Neto Activo Fijo', 'Monto Neto',
            'Total Otros Impuestos', 'Monto Total', 'Monto Iva No Recuperable', 'Monto IVA Recuperable',
        ]);
        assert.equal(cols.neto, 2, 'Se llevó «Monto Neto Activo Fijo».');
        assert.equal(cols.total, 4, 'Se llevó «Total Otros Impuestos»: el bug original.');
        assert.equal(cols.iva, 6, 'Se llevó «Monto Iva No Recuperable».');
    });

    test('si falta una columna obligatoria, se dice cuál', () => {
        const cols = mapearColumnas(['Folio', 'Monto Neto', 'Monto Exento']);
        assert.deepEqual(columnasQueFaltan(cols).sort(), ['iva', 'total']);
    });
});

describe('Leer la tabla de detalle de verdad', () => {
    test('los montos salen de la columna correcta, incluida la fila con otros impuestos', async () => {
        await pagina.goto(urlDe('sii-detalle-compras-33.html'), { waitUntil: 'domcontentloaded' });

        const docs = [];
        const avisos = [];
        await escanearTablaDetalle(pagina, docs, 2026, 8, 'Compra', 'Factura Electrónica (33)', avisos);

        assert.deepEqual(avisos, [], 'Una tabla normal no puede generar avisos: ' + avisos.join(' | '));
        assert.equal(docs.length, 6);

        const trampa = docs.find((d) => d.Folio === '5733742');
        assert.equal(trampa.Monto_Neto, '774.781');
        assert.equal(trampa.IVA_Recuperable, '147.211');
        assert.equal(trampa.Monto_Total, '921.992',
            'Con el bug viejo acá quedaba «8.110», que es el «Total Otros Impuestos».');

        const primera = docs.find((d) => d.Folio === '6201440');
        assert.equal(primera.Monto_Neto, '758.037');
        assert.equal(primera.Monto_Total, '902.065');
        assert.equal(primera.RUT_Proveedor, '77190692-3');
        assert.equal(primera.Fecha_Docto, '31/08/2026');
    });

    test('se elige la tabla CON FILAS, no la primera que diga «Folio»', async () => {
        // 20-09-2026 · MR PASTA, en producción: «✅ Extraídos 0 documentos
        // reales» dos veces, y 137 compras de agosto más 93 de septiembre que
        // no llegaron nunca. Las columnas se reconocían bien —el log lo decía—
        // pero las filas se buscaban en la tabla equivocada: el portal monta
        // una tabla de encabezados fijos, sin datos, que aparece ANTES que la
        // de verdad. El fixture reproduce las dos, en el mismo orden.
        await pagina.goto(urlDe('sii-detalle-compras-33.html'), { waitUntil: 'domcontentloaded' });

        const docs = [];
        const avisos = [];
        await escanearTablaDetalle(pagina, docs, 2026, 8, 'Compra', 'Factura Electrónica (33)', avisos);

        assert.equal(docs.length, 6, 'Con la tabla vacía elegida, acá llegaban 0 documentos.');
        assert.deepEqual(avisos, []);
    });

    test('con el <tfoot> repetido, los montos siguen saliendo bien', async () => {
        // La tabla del SII repite los encabezados al pie: 48 <th> donde hay 24
        // columnas. Hoy eso no corre los índices —`indexOf` se queda con la
        // PRIMERA coincidencia, que es la de arriba— pero la tabla se lee con
        // el pie puesto y eso hay que dejarlo amarrado: si algún día se pasa a
        // buscar «la última» o a contar columnas, esta prueba lo agarra.
        await pagina.goto(urlDe('sii-detalle-compras-33.html'), { waitUntil: 'domcontentloaded' });

        const docs = [];
        await escanearTablaDetalle(pagina, docs, 2026, 8, 'Compra', 'Factura Electrónica (33)', []);

        const trampa = docs.find((d) => d.Folio === '5733742');
        assert.equal(trampa.Monto_Total, '921.992');
        assert.equal(trampa.Razon_Social, 'PROVEEDOR CON OTROS IMPUESTOS SPA');
    });

    test('recorre TODAS las páginas: 137 documentos no caben en una de 100', async () => {
        // 21-09-2026 · MR PASTA, agosto: «✅ Extraídos 100 documentos reales» y
        // el portal declaraba 137. Las 37 que faltaban estaban en la página 2 y
        // el bucle no fue a buscarlas: $10.157.407 de neto y ~$1.929.905 de
        // crédito fiscal fuera del libro.
        //
        // El fixture tiene 6 documentos en dos páginas y el selector tope en
        // 100, igual que el portal: no hay forma de traerlos todos sin paginar.
        await pagina.goto(urlDe('sii-detalle-compras-33-paginado.html'), { waitUntil: 'domcontentloaded' });

        const docs = [];
        const avisos = [];
        await escanearTablaDetalle(pagina, docs, 2026, 8, 'Compra', 'Factura Electrónica (33)', avisos);

        assert.equal(docs.length, 6, 'Sin paginar llegan solo los 3 de la primera página.');
        assert.deepEqual(avisos, [], 'Paginar es lo normal: no puede generar avisos.');

        // El de la página 2, que además es la trampa de «Total Otros Impuestos».
        const trampa = docs.find((d) => d.Folio === '5733742');
        assert.ok(trampa, 'El documento de la segunda página no llegó.');
        assert.equal(trampa.Monto_Total, '921.992');
        assert.equal(trampa.Razon_Social, 'IMPORTADORA Y ALIMENTOS ICB FOOD SERVICE SPA');

        // Ni uno repetido: recorrer no puede significar leer dos veces lo mismo.
        const folios = docs.map((d) => d.Folio);
        assert.equal(new Set(folios).size, folios.length, 'Hay documentos duplicados: ' + folios.join(', '));
    });

    test('si el clic no cambia la página, se corta y se avisa — nunca se duplica', async () => {
        // El riesgo simétrico de paginar: un «Página siguiente» que está,
        // responde al clic y deja la MISMA tabla. Creerle al clic haría que las
        // mismas filas entraran una y otra vez —en un libro contable, eso es
        // peor que quedarse corto—. Acá el enlace nunca se deshabilita y la
        // tabla no cambia nunca: el bucle tiene que cortar solo.
        await pagina.setContent(`
            <table>
              <thead><tr><th>Folio</th><th>Monto Neto</th><th>Monto IVA Recuperable</th><th>Monto Total</th></tr></thead>
              <tbody><tr><td>777</td><td>1.000</td><td>190</td><td>1.190</td></tr></tbody>
            </table>
            <ul class="pagination"><li><a href="#">Página siguiente</a></li></ul>`);

        const docs = [];
        const avisos = [];
        await escanearTablaDetalle(pagina, docs, 2026, 8, 'Compra', 'Factura Electrónica (33)', avisos);

        assert.equal(docs.length, 1, 'La misma fila entró más de una vez: ' + docs.map((d) => d.Folio).join(', '));
        assert.equal(avisos.length, 1);
        assert.match(avisos[0], /la tabla no cambió/);
    });

    test('si la tabla se abre y no da ni una fila, se avisa en el momento', async () => {
        // En Railway esto salió como «✅ Extraídos 0 documentos reales», en
        // verde, y el problema recién se supo al cuadrar contra el portal.
        await pagina.setContent(`<table>
            <thead><tr><th>Folio</th><th>Monto Neto</th><th>Monto IVA Recuperable</th><th>Monto Total</th></tr></thead>
            <tbody></tbody></table>`);

        const docs = [];
        const avisos = [];
        await escanearTablaDetalle(pagina, docs, 2026, 8, 'Compra', 'Factura Electrónica (33)', avisos);

        assert.equal(docs.length, 0);
        assert.equal(avisos.length, 1, 'Cero filas tiene que avisar, no pasar como éxito.');
        assert.match(avisos[0], /no se leyó ninguna fila/);
    });

    test('la razón social se saca del globito del RUT', async () => {
        await pagina.goto(urlDe('sii-detalle-compras-33.html'), { waitUntil: 'domcontentloaded' });

        const docs = [];
        await escanearTablaDetalle(pagina, docs, 2026, 8, 'Compra', 'Factura Electrónica (33)', []);

        const primera = docs.find((d) => d.Folio === '6201440');
        assert.equal(primera.Razon_Social, 'TARJETAS DE PAGO SANTANDER GETNET CHILE S.A.',
            'Sin esto quedan las 107 compras con «SIN RAZÓN SOCIAL», como pasó en MR PASTA.');
        assert.ok(docs.every((d) => d.Razon_Social && d.Razon_Social.length > 3));
    });

    test('si el SII cambia las columnas, NO se guarda nada y se avisa', async () => {
        // Lo más importante de todo el arreglo: antes, con las columnas movidas,
        // el robot guardaba números equivocados y terminaba con el visto verde.
        await pagina.setContent(`<table>
            <thead><tr><th>Folio</th><th>Monto Exento</th><th>Una columna nueva</th></tr></thead>
            <tbody><tr><td>123</td><td>0</td><td>999</td></tr></tbody></table>`);

        const docs = [];
        const avisos = [];
        await escanearTablaDetalle(pagina, docs, 2026, 8, 'Compra', 'Factura Electrónica (33)', avisos);

        assert.deepEqual(docs, [], 'Un número plausible y falso en el libro es peor que uno que falta.');
        assert.equal(avisos.length, 1);
        assert.ok(/cambi[óo] de columnas/.test(avisos[0]), avisos[0]);
        assert.ok(avisos[0].includes('neto') && avisos[0].includes('total'), avisos[0]);
    });
});

// ============================================================================
// ANGHELLS 11-2026 (15-12-2026): el robot leía «Ventas» con la tabla de
// COMPRAS a la vista y guardó 3 facturas de compra como ventas.
// ============================================================================
describe('Compras leídas como ventas (libro cruzado)', () => {
    test('los encabezados dicen de qué libro es la tabla', () => {
        assert.equal(libroDeEncabezados(['Tipo Compra', 'RUT Proveedor', 'Folio', 'Monto Neto', 'Monto IVA Recuperable', 'Monto Total']), 'Compra');
        assert.equal(libroDeEncabezados(['Tipo Doc', 'Tipo Venta', 'Rut cliente', 'Razon Social', 'Folio', 'Monto Neto', 'Monto IVA', 'Monto Total']), 'Venta');
        assert.equal(libroDeEncabezados(['Folio', 'Monto Neto', 'Monto Total']), null, 'sin pistas no se adivina');
        assert.equal(libroDeEncabezados([]), null);
    });
    test('la pantalla de resumen dice de qué libro es', () => {
        assert.equal(libroDeResumen('RESUMEN EN REGISTRO DE VENTA · Boleta exenta electrónica'), 'Venta');
        assert.equal(libroDeResumen('Resumen en Registro de Compra'), 'Compra');
        assert.equal(libroDeResumen('Detalle de documentos'), null);
    });
    test('la tabla de compras leída como «Venta»: no guarda NADA y pide leer el mes de nuevo', async () => {
        await pagina.goto(urlDe('sii-detalle-compras-33.html'), { waitUntil: 'domcontentloaded' });
        const docs = [];
        await assert.rejects(
            escanearTablaDetalle(pagina, docs, 2026, 11, 'Venta', 'Factura Electrónica (33)', []),
            (e) => e.libroCruzado === true && e.reintentable === true && /mostró el registro de compras cuando el robot leía ventas/.test(e.message));
        assert.equal(docs.length, 0, 'ni un documento de compra entra como venta');
    });
    test('con la tabla de compras ESCONDIDA en la página, lee la de ventas que se ve (la causa en ANGHELLS)', async () => {
        await pagina.setContent(`
            <div style="display:none"><table>
              <thead><tr><th>Tipo Compra</th><th>RUT Proveedor</th><th>Folio</th><th>Fecha Docto.</th><th>Monto Exento</th><th>Monto Neto</th><th>Monto IVA Recuperable</th><th>Monto Total</th></tr></thead>
              <tbody><tr><td>33</td><td>76.000.000-1</td><td>1733</td><td>27/11/2026</td><td>0</td><td>50.000</td><td>9.500</td><td>59.500</td></tr></tbody>
            </table></div>
            <table>
              <thead><tr><th>Tipo Doc</th><th>Tipo Venta</th><th>Rut cliente</th><th>Razon Social</th><th>Folio</th><th>Fecha Docto.</th><th>Monto Exento</th><th>Monto Neto</th><th>Monto IVA</th><th>Monto Total</th></tr></thead>
              <tbody><tr><td>34</td><td>Del Giro</td><td>77.111.111-1</td><td>CLIENTE SPA</td><td>88</td><td>10/11/2026</td><td>743.450</td><td>0</td><td>0</td><td>743.450</td></tr></tbody>
            </table>`);
        const docs = [];
        const avisos = [];
        await escanearTablaDetalle(pagina, docs, 2026, 11, 'Venta', 'Factura no Afecta o Exenta Electrónica (34)', avisos);
        assert.equal(docs.length, 1, avisos.join(' | '));
        assert.equal(docs[0].Folio, '88');
        assert.equal(docs[0].Monto_Exento, '743.450');
        assert.equal(docs[0].Categoria, 'Venta');
    });

    test('la misma tabla leída como «Compra» se lee como siempre', async () => {
        await pagina.goto(urlDe('sii-detalle-compras-33.html'), { waitUntil: 'domcontentloaded' });
        const docs = [];
        await escanearTablaDetalle(pagina, docs, 2026, 8, 'Compra', 'Factura Electrónica (33)', []);
        assert.equal(docs.length, 6);
        assert.ok(docs.every(d => d.Categoria === 'Compra'));
    });
});
