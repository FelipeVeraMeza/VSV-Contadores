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
    resumenTieneDatos, etiquetaResumen, periodoTributario, fechaDelPeriodo, tipoDteDeNombre,
} from '../../src/lib/resumenRcv.js';
import { guardarResumenDelMes } from '../../src/components/contabilidad/scripts/subir_documentos_db.mjs';
import { cuadrarContraElPortal } from '../../src/components/contabilidad/scripts/sincronizador_sii.mjs';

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

    test('un detalle incompleto se comenta, pero no se trata como fila del mes', () => {
        // Acá sí hay una explicación inocente —el portal actualiza el resumen
        // antes que el listado—, así que no se grita.
        const avisos = [];
        cuadrarContraElPortal(
            [{ nombre: 'Factura Electrónica (33)', documentos: 3 }],
            [factura(1), factura(2)],
            2026, 8, 'Venta', avisos);
        assert.deepEqual(avisos, []);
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
