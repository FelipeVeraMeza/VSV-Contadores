// ============================================================================
// BOLETAS DE HONORARIOS RECIBIDAS · LECTOR DEL INFORME MENSUAL · 14-12-2026
// ----------------------------------------------------------------------------
// Sin entrar al SII: HTML inventado con la misma forma que el real
// (arreglo arr_informe_mensual y xml_values). El lector se probó también contra
// las páginas reales de ENTRE PLANCHAS (dic: 35 vig + 1 anul, $2.395.051 bruto;
// nov: 101 en dos páginas) y cuadró al peso.
// `node --test qa/casos/sii-bhe-recibidas.test.mjs`
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { leerPaginaMensual, esInformeMensual, urlInformeMensual } from '../../src/sii_core/sii_boleta_honorarios/bheRecibidas.mjs';

const fila = (i, { folio, rut, dv, nombre, fecha, bruto, ret, liq, estado = 'N', anul = ' ', soc = 'NO' }) => `
arr_informe_mensual['nroboleta_${i}']            =       "${folio}";
arr_informe_mensual['rutemisor_${i}']            =       "${rut}";
arr_informe_mensual['dvemisor_${i}']             =       "${dv}";
arr_informe_mensual['nombre_emisor_${i}']                =       "${nombre} ";
arr_informe_mensual['fecha_boleta_${i}']         =       "${fecha}";
arr_informe_mensual['totalhonorarios_${i}']      =       formatMiles("${bruto}",'.');
arr_informe_mensual['honorariosliquidos_${i}']   =       formatMiles("${liq}",'.');
arr_informe_mensual['es_soc_profesional_${i}']   =       "${soc}";
xml_values['suma_honorarios']                   +=      ${bruto};
arr_informe_mensual['retencion_receptor_${i}']   =       formatMiles("${ret}",'.');
arr_informe_mensual['estado_${i}']               =       "${estado}";
arr_informe_mensual['fechaanulacion_${i}']               =       "${anul}";`;

const pagina = ({ total, actual = 1, filas }) => `<html><script>
xml_values['cant_boletas']              = "${filas.length}";
xml_values['total_boletas']             = "${total}";
xml_values['pagina_actual']         = "${actual}";
var arr_informe_mensual = new Array();
${filas.map((f, i) => fila(i + 1, f)).join('\n')}
// la plantilla que dibuja la tabla también nombra los campos, sin valor:
document.write(arr_informe_mensual['nroboleta_'+i]);
</script></html>`;

const A = { folio: 45, rut: '11111111', dv: '1', nombre: 'PERSONA UNO  DE PRUEBA', fecha: '01/12/2026', bruto: 80811, ret: 12324, liq: 68487 };
const B = { folio: 98, rut: '22222222', dv: 'K', nombre: 'PERSONA DOS', fecha: '02/12/2026', bruto: 68997, ret: 10522, liq: 58475, estado: 'S', anul: '03/12/2026' };

describe('Lector del informe mensual de BHE recibidas', () => {
    test('lee cada boleta con montos exactos, RUT limpio y fecha ISO', () => {
        const r = leerPaginaMensual(pagina({ total: 2, filas: [A, B] }));
        assert.equal(r.totalBoletas, 2);
        assert.equal(r.boletas.length, 2);
        assert.deepEqual(r.boletas[0], {
            folio: 45, rut: '111111111', nombre: 'PERSONA UNO DE PRUEBA', fecha: '2026-12-01',
            bruto: 80811, retencion: 12324, liquido: 68487, anulada: false, fechaAnulacion: null, socProfesional: false,
        });
    });

    test('estado «S» es anulada, con su fecha de anulación; el DV K se conserva', () => {
        const [, b] = leerPaginaMensual(pagina({ total: 2, filas: [A, B] })).boletas;
        assert.equal(b.anulada, true);
        assert.equal(b.fechaAnulacion, '2026-12-03');
        assert.equal(b.rut, '22222222K');
    });

    test('bruto = retención + líquido en cada boleta (el asiento cuadra)', () => {
        for (const b of leerPaginaMensual(pagina({ total: 2, filas: [A, B] })).boletas) {
            assert.equal(b.bruto, b.retencion + b.liquido);
        }
    });

    test('una página de 100 con 101 en total: avisa que hay más (paginación por listar(n))', () => {
        const cien = Array.from({ length: 100 }, (_, i) => ({ ...A, folio: i + 1 }));
        const r = leerPaginaMensual(pagina({ total: 101, filas: cien }));
        assert.equal(r.boletas.length, 100);
        assert.equal(r.totalBoletas, 101);
        const r2 = leerPaginaMensual(pagina({ total: 101, actual: 2, filas: [{ ...A, folio: 101 }] }));
        assert.equal(r2.paginaActual, 2);
        assert.equal(r2.boletas[0].folio, 101);
    });

    test('un mes sin boletas', () => {
        const r = leerPaginaMensual(pagina({ total: 0, filas: [] }));
        assert.equal(r.totalBoletas, 0);
        assert.deepEqual(r.boletas, []);
    });

    test('reconoce el informe y no confunde el login con él', () => {
        assert.equal(esInformeMensual(pagina({ total: 0, filas: [] })), true);
        assert.equal(esInformeMensual('<form><input id="rutcntr"><input id="clave"></form>'), false);
    });

    test('URL del mes con el RUT de la empresa partido en cuerpo y DV', () => {
        const u = urlInformeMensual('78.109.295-9', 2026, 3);
        assert.match(u, /cbanoinformemensual=2026&cbmesinformemensual=03/);
        assert.match(u, /rut_arrastre=78109295/);
        assert.match(u, /dv_arrastre=9/);
    });
});
