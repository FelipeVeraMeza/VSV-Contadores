// ============================================================================
// CLASIFICACIÓN DE DOCUMENTOS DEL SII
// ----------------------------------------------------------------------------
// EL BUG (reportado el 25-08-2026, investigado el 10-09-2026)
// «MÓDULO DE CONTABILIDAD NO EXTRAE BOLETAS NI BOLETAS VOUCHER · probar con
// MR PASTA».
//
// Al medirlo: 0 boletas en toda la base. 1.172 facturas emitidas, 119 notas de
// crédito, 1 exenta, y ninguna boleta ni en emitidos ni en recibidos.
//
// LA CAUSA, EN UNA LÍNEA
//     const tipoDte = MAPEO_DTE[doc.documento] || 33;
//
// El mapeo compara TEXTO EXACTO contra lo que devuelve el SII. Cualquier
// diferencia —una tilde, un espacio de más, mayúsculas— no encuentra nada, y
// entonces ese `|| 33` guardaba el documento COMO FACTURA.
//
// Eso es peor que perderlo. Un documento perdido se nota; uno guardado con el
// tipo equivocado se arrastra en el libro de compras con un IVA que no le
// corresponde hasta que no cuadra el F29.
//
// LO QUE SE PRUEBA ACÁ
//   1. que la normalización reconozca las variantes del mismo nombre
//   2. QUE NUNCA SE ADIVINE un tipo desconocido
//   3. que una boleta no se trate como exenta: SÍ lleva IVA
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, cerrar } from '../arnes.mjs';

// Réplica exacta de lo que hace subir_facturas_recibidas.mjs. Se copia en vez
// de importarse porque ese archivo es un script que se conecta a la base al
// cargarlo; importarlo desde una prueba abriría una segunda conexión.
const MAPEO_DTE = {
    'Factura Electronica': 33,
    'Nota de Credito Electronica': 61,
    'Nota de Debito Electronica': 56,
    'Factura Exenta Electronica': 34,
    'Guia de Despacho Electronica': 52,
    'Boleta Electronica': 39,
    'Boleta Exenta Electronica': 41,
    'Factura de Compra Electronica': 46,
};
const normalizar = (t) => (t || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ').trim().toLowerCase();
const MAPEO_NORMALIZADO = Object.fromEntries(
    Object.entries(MAPEO_DTE).map(([k, v]) => [normalizar(k), v]));
const tipoDteDe = (t) => MAPEO_NORMALIZADO[normalizar(t)] ?? null;

describe('Reconocer el tipo que manda el SII', () => {
    test('UNA BOLETA SE RECONOCE ESCRITA COMO VENGA', () => {
        // La prueba que justifica el arreglo. Cualquiera de estas cuatro
        // formas terminaba en «factura» antes.
        for (const texto of [
            'Boleta Electronica',
            'Boleta Electrónica',      // con tilde: la forma del portal
            'BOLETA ELECTRONICA',
            'Boleta  Electronica',     // doble espacio
            '  Boleta Electrónica  ',  // con espacios alrededor
        ]) {
            assert.equal(tipoDteDe(texto), 39, `no reconoció «${texto}»`);
        }
    });

    test('la boleta exenta es 41, no 39', () => {
        // Son documentos distintos: la 39 lleva IVA incluido y la 41 no lleva.
        assert.equal(tipoDteDe('Boleta Exenta Electrónica'), 41);
    });

    test('los tipos que ya funcionaban siguen igual', () => {
        // El arreglo no puede romper lo que sí entraba: son 1.172 facturas.
        assert.equal(tipoDteDe('Factura Electronica'), 33);
        assert.equal(tipoDteDe('Factura Electrónica'), 33);
        assert.equal(tipoDteDe('Nota de Credito Electronica'), 61);
        assert.equal(tipoDteDe('Factura Exenta Electronica'), 34);
        assert.equal(tipoDteDe('Guia de Despacho Electronica'), 52);
    });
});

describe('Lo que NO se hace: adivinar', () => {
    test('UN TIPO DESCONOCIDO DEVUELVE NULL, NO 33', () => {
        // EL CORAZÓN DEL ARREGLO.
        //
        // Si esto volviera a devolver 33, cualquier documento nuevo que el SII
        // empiece a mandar entraría al libro de compras disfrazado de factura.
        for (const texto of [
            'Liquidacion Factura Electronica',
            'Documento que el SII invente el año que viene',
            '',
            null,
            undefined,
        ]) {
            assert.equal(tipoDteDe(texto), null,
                `adivinó un tipo para «${texto}»`);
        }
    });

    test('null es distinto de 0 y de vacío', () => {
        // `?? null` y no `|| null`: si algún tipo fuera 0, `||` lo descartaría.
        assert.strictEqual(tipoDteDe('nada de nada'), null);
        assert.notEqual(tipoDteDe('nada de nada'), 33);
    });
});

describe('Una boleta SÍ lleva IVA', () => {
    // El otro bug, en sii_emitidos_orquestador.mjs: la condición que ponía el
    // IVA en cero incluía BOLETA junto con EXENTA.
    //
    // Una boleta electrónica es un documento AFECTO: el IVA va incluido en el
    // total en lugar de mostrarse aparte, no es que no exista. Tratarla como
    // exenta subía el neto al total y dejaba el IVA fuera del F29.
    const calcular = (documento, montoTotal) => {
        let mNeto = Math.round(montoTotal / 1.19);
        let mIva = montoTotal - mNeto;
        if (documento.toUpperCase().includes('EXENTA')) { mNeto = montoTotal; mIva = 0; }
        return { mNeto, mIva };
    };

    test('UNA BOLETA DE $11.900 TIENE IVA, NO CERO', () => {
        const { mNeto, mIva } = calcular('Boleta Electronica', 11900);
        assert.equal(mNeto, 10000, `el neto salió ${mNeto}`);
        assert.equal(mIva, 1900, `el IVA salió ${mIva}: una boleta no es exenta`);
    });

    test('una exenta sí va sin IVA', () => {
        const { mNeto, mIva } = calcular('Factura Exenta Electronica', 11900);
        assert.equal(mNeto, 11900);
        assert.equal(mIva, 0);
    });

    test('la boleta EXENTA va sin IVA, y por su nombre', () => {
        // Cae bien en la condición porque su nombre contiene EXENTA.
        const { mIva } = calcular('Boleta Exenta Electronica', 11900);
        assert.equal(mIva, 0);
    });
});

describe('El estado real en la base', () => {
    test('cuántas boletas hay hoy', async () => {
        // Informa, no falla. Al 10-09-2026 eran 0 de 1.292 emitidos y 0 de 54
        // recibidos. Si el arreglo funciona y el SII las lista, este número
        // tiene que empezar a subir.
        const { rows: [e] } = await pool.query(
            `SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (WHERE tipo_dte IN (39,41))::int AS boletas
               FROM documentos_emitidos`);
        const { rows: [r] } = await pool.query(
            `SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (WHERE tipo_dte IN (39,41))::int AS boletas
               FROM documentos_recibidos`);
        console.log(`      ℹ emitidos: ${e.boletas} boletas de ${e.total} · recibidos: ${r.boletas} de ${r.total}`);
    });

    test('no hay tipos de documento fuera del catálogo', async () => {
        // Si aparece un tipo que el mapeo no conoce, es que el SII empezó a
        // mandar algo nuevo y hay que agregarlo antes de que se cuele.
        const conocidos = [...new Set(Object.values(MAPEO_DTE)), 110];
        const { rows } = await pool.query(
            `SELECT DISTINCT tipo_dte FROM documentos_emitidos
              UNION SELECT DISTINCT tipo_dte FROM documentos_recibidos`);
        const raros = rows.map(r => r.tipo_dte).filter(t => t !== null && !conocidos.includes(Number(t)));
        assert.deepEqual(raros, [], `tipos sin catalogar en la base: ${raros.join(', ')}`);
    });
});

// `after` y no `beforeExit`: con el pool manteniendo conexiones vivas,
// `beforeExit` no llega hasta que vencen (60 s) y la suite tardaba eso de más.
after(async () => { await cerrar(); });
