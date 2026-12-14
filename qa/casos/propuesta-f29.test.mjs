// ============================================================================
// ROBOT DE LA PROPUESTA F29 · 14-12-2026
// ----------------------------------------------------------------------------
// Sin entrar al SII: el robot recorre una COPIA LOCAL de las pantallas de
// «Declarar y Pagar F29» armada con las capturas de Víctor (período → asistentes
// → «IMPORTANTE» → avisos → propuesta de HM SPA, 11-2026, $3.836).
//
// LO QUE SE PRUEBA
//   1. que lee el total, las líneas con su código y los asistentes
//   2. que acepta el PPM y GUARDA el formulario (confirmando la pregunta), y
//      que NUNCA aprieta «Enviar Declaración» (Felipe, 14-12-2026)
//   3. que si el SII dice que ya hay declaración, lo informa sin seguir
//   4. las funciones puras: montos, líneas, total del mensaje y la comparación
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer';
import { recorrerPropuesta, clicPorTexto } from '../../src/services/propuestaF29Sii.js';
import { montoSii, leerLineasPropuesta, totalDelMensaje, compararConPropuesta } from '../../src/lib/propuestaF29.js';

const pagina = ({ yaDeclarado = false, guardada = false } = {}) => `<!DOCTYPE html><html><body>
<div id="p1">
  <p>Para comenzar, selecciona el periodo a declarar:</p>
  <label>Mes</label><select id="mes">${['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre']
        .map((m, i) => `<option value="number:${i + 1}">${m}</option>`).join('')}</select>
  <label>Año</label><select id="anio"><option value="number:2025">2025</option><option value="number:2026">2026</option></select>
  <button id="aceptar">Aceptar</button>
  <p>¡RECUERDA! Los periodos tributarios se declaran a mes vencido.</p>
</div>
<div id="cargando" style="display:none">Cargando la aplicación. Por favor espere ...
  <p>RUT: {{rutCompleto}}</p><p>Tienes información guardada en el SII</p>
  <ul><li>Declara tu F29</li><li>Existe una declaración vigente para este periodo tributario.</li><li>Continuar desde declaración guardada</li></ul>
</div>
<div id="pg" style="display:none">
  <p>Tienes información guardada en el SII, para continuar selecciona una de las siguientes opciones:</p>
  <ul><li><a href="#" id="declaraTu">Declara tu F29</a><p>Esta opción te permite presentar tu declaración para este periodo tributario.</p></li>
      <li><a href="#">Continuar desde declaración guardada</a><p>Puedes continuar con los datos que guardaste.</p></li></ul>
  <button>Volver</button><button>Salir</button>
</div>
<div id="p2" style="display:none">
  <p>RUT: 77280077-0 Nombre: INVERSIONES Y REPRESENTACIONES HM SPA Periodo: 11-2026</p>
  <div>Asistente de Cálculo</div>
  <table>
    <tr><td><a href="#" id="aPpm">Asistente Pago Provisional Mensual(PPM)</a></td><td>+</td><td><strong style="display:none">No Realizado</strong><i class="ok"></i> <strong>Realizado</strong></td></tr>
    <tr><td><a href="#" id="aBol">Boletas de Ventas y<br>Servicios</a></td><td>+</td><td><i class="x"></i> <strong>No Realizado</strong></td></tr>
    <tr><td><a href="#" id="aHon">Boletas de Honorarios</a></td><td>+</td><td><strong>Realizado</strong></td></tr>
  </table>
  <button>Volver</button><button id="continuar">Continuar</button>
</div>
<div id="mPpm" class="modal-dialog" style="display:none">
  <h4>Asistente Pago Provisional Mensual (PPM)</h4>
  <table><tr><td>1ra Categoría Art. 84 a)</td><td>563</td><td><input value="20970100"></td><td>115</td><td><input value="0.125"></td><td>62</td><td><input value="26213"></td></tr></table>
  <button id="cerrarPpm">Cancelar</button><button disabled>Deshacer</button><button id="aceptarPpm">Aceptar PPMO Neto Determinado</button>
</div>
<div id="pHon" style="display:none">
  <h4>Boletas de Honorarios</h4><p>Retención del período: 45.000</p>
  <button onclick="window.__guardoHon = true">Guardar</button><button id="volverHon">Volver</button>
</div>
<div id="modal" style="display:none" role="dialog">
  <div>IMPORTANTE</div><p>Tu propuesta será generada con la información que has ingresado. Para continuar, verifica por última vez:</p>
  <label><input type="checkbox" id="conf"> Confirmar que no hay información adicional a incorporar.</label>
  <button>Volver y Modificar</button><button id="confirmar">Confirmar que no debo complementar</button>
</div>
<div id="p3" style="display:none">
  <div id="aviso1" role="dialog"><b>Atención</b> Puedes seleccionar la opción para postergar el pago del IVA <button onclick="this.parentElement.remove()">Cerrar</button></div>
  <div id="aviso2" role="dialog"><b>ADVERTENCIA</b> Desde octubre de 2021 las ventas… <button onclick="this.parentElement.remove()">Aceptar</button></div>
  <h3>PROPUESTA DE DECLARACIÓN FORMULARIO 29</h3>
  <div class="caja"><p>Estimado(a) <b>INVERSIONES Y REPRESENTACIONES HM SPA, 77.280.077-0</b>, tienes una declaración con pago de impuestos por <b>$3.836</b> correspondiente al periodo tributario <b>11-2026</b>.</p></div>
  <table>
    <tr><th colspan="3">VER DETALLE PROPUESTA FORMULARIO F29</th></tr>
    <tr><td>Facturas emitidas por ventas y servicios del giro, o por cuenta de terceros</td><td>502</td><td><input value="583.084"></td><td>+</td></tr>
    <tr><td>TOTAL DÉBITOS</td><td>538</td><td><input value="583.084"></td><td>=</td></tr>
    <tr><td>Con derecho a crédito</td><td>511</td><td><input value="574.725"></td></tr>
    <tr><td>Facturas recibidas del giro y Facturas de compra emitidas</td><td>520</td><td><input value="578.068"></td><td>+</td></tr>
    <tr><td>Notas de Crédito recibidas</td><td>528</td><td><input value="3.343"></td><td>-</td></tr>
    <tr><td>Remanente Crédito Fiscal mes anterior</td><td>504</td><td><input value="2.326.752"></td><td>+</td></tr>
    <tr><td>TOTAL CRÉDITOS</td><td>537</td><td><input value="2.901.477"></td><td>=</td></tr>
    <tr><td>Remanente de crédito fiscal para el periodo siguiente</td><td>77</td><td><input value="2.318.393"></td>
        <td>Postergación pago del IVA (2 meses)</td><td>755</td><td><input type="checkbox"></td>
        <td>IVA determinado</td><td>89</td><td><input value="0"></td></tr>
    <tr><td>PPM neto determinado</td><td>62</td><td><input value="3.836"></td><td>+</td></tr>
  </table>
  <p>Declaro bajo juramento que la información contenida en este documento es la expresión fiel de la verdad.</p>
  <button>Salir</button><button onclick="window.__enviada = true">Enviar Declaración</button><button id="guardarForm" class="gwt-Button">Guardar Formulario</button>
</div>
<div id="dlg" class="gwt-DialogBox" style="display:none"><p id="dlgTxt"></p><button id="dlgSi">Sí</button><button id="dlgNo">No</button><button id="dlgOk">Aceptar</button></div>
<script>
  const ver = (id, si) => { document.getElementById(id).style.display = si ? '' : 'none'; };
  document.getElementById('aceptar').onclick = () => {
    const m = document.getElementById('mes'), a = document.getElementById('anio');
    window.__periodo = m.options[m.selectedIndex].text + ' ' + a.options[a.selectedIndex].text;
    ver('p1', false);
    if (${yaDeclarado}) { document.body.insertAdjacentHTML('beforeend', '<p>Ya existe una declaración vigente para el período 11-2026 del contribuyente.</p>'); return; }
    // Como el SII (prueba en vivo 14-12-2026): la página del mes sigue un
    // momento, después la plantilla SIN llenar —con TODAS las opciones, también
    // «declaración vigente»— y recién ahí la pantalla de verdad.
    ver('p1', true);
    setTimeout(() => { ver('p1', false); ver('cargando', true); }, 400);
    setTimeout(() => { ver('cargando', false); ver(${guardada} ? 'pg' : 'p2', true); }, 1800);
  };
  document.getElementById('declaraTu').onclick = (e) => { e.preventDefault(); ver('pg', false); ver('p2', true); };
  document.getElementById('aPpm').onclick = (e) => { e.preventDefault(); ver('mPpm', true); };
  document.getElementById('cerrarPpm').onclick = () => ver('mPpm', false);
  document.getElementById('aceptarPpm').onclick = () => { window.__aceptoPpm = true; ver('mPpm', false); };
  // «Guardar Formulario» como un diálogo GWT: primero pregunta, después avisa.
  const dialogo = (txt, pregunta) => {
    document.getElementById('dlgTxt').textContent = txt;
    ver('dlgSi', pregunta); ver('dlgNo', pregunta); ver('dlgOk', !pregunta); ver('dlg', true);
  };
  document.getElementById('guardarForm').onclick = () => setTimeout(() => dialogo('¿Está seguro que desea guardar el formulario?', true), 300);
  document.getElementById('dlgSi').onclick = () => { ver('dlg', false); window.__guardada = true; setTimeout(() => dialogo('El formulario fue guardado exitosamente.', false), 500); };
  document.getElementById('dlgNo').onclick = () => ver('dlg', false);
  document.getElementById('dlgOk').onclick = () => ver('dlg', false);
  // Como el SII: Boletas de Ventas abre una VENTANA NUEVA con «Ingresa/Reemplaza» y «Elimina».
  document.getElementById('aBol').onclick = (e) => {
    e.preventDefault();
    const w = window.open('', '_blank');
    w.document.write('<h3>RESUMEN EN REGISTRO DE VENTA</h3><p>Rut empresa 78109295-9 · Periodo Tributario 202611 · Operación VENTA</p>'
      + '<button onclick="opener.__tocoVentana = true">Ingresa/Reemplaza</button><button onclick="opener.__tocoVentana = true">Elimina</button>');
    w.document.close();
  };
  document.getElementById('aHon').onclick = (e) => { e.preventDefault(); ver('p2', false); ver('pHon', true); };
  document.getElementById('volverHon').onclick = () => { ver('pHon', false); ver('p2', true); };
  document.getElementById('continuar').onclick = () => ver('modal', true);
  document.getElementById('confirmar').onclick = () => {
    if (!document.getElementById('conf').checked) { window.__sinCheck = true; return; }
    ver('modal', false); ver('p2', false); setTimeout(() => ver('p3', true), 300);
  };
</script></body></html>`;

let browser;
before(async () => { browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] }); });
after(async () => { await browser?.close(); });

const abrir = async (opciones) => {
    const page = await browser.newPage();
    await page.setContent(pagina(opciones));
    return page;
};

describe('Robot de la propuesta F29 (copia local del SII)', () => {
    test('lee el total, las líneas y los asistentes, acepta el PPM, guarda y no envía', async () => {
        const page = await abrir();
        const r = await recorrerPropuesta(page, { mes: 11, anio: 2026 });
        assert.equal(await page.evaluate(() => window.__periodo), 'Noviembre 2026');
        assert.equal(await page.evaluate(() => window.__sinCheck || false), false, 'marcó la confirmación antes de seguir');
        const p = r.propuesta;
        assert.equal(p.total, 3836);
        assert.equal(p.rut, '77.280.077-0');
        assert.match(p.mensaje, /pago de impuestos por \$3\.836/);
        assert.deepEqual(p.codigos['538'], { glosa: 'TOTAL DÉBITOS', valor: 583084 });
        assert.equal(p.codigos['528'].valor, 3343);
        assert.equal(p.codigos['77'].valor, 2318393);
        assert.equal(p.codigos['89'].valor, 0);
        assert.equal(p.codigos['62'].valor, 3836);
        assert.equal(p.codigos['755'].valor, null, 'la casilla de postergación no es un monto');
        assert.deepEqual(p.asistentes.map(a => [a.nombre, a.realizado]), [
            ['Asistente Pago Provisional Mensual(PPM)', true],
            ['Boletas de Ventas y Servicios', false],
            ['Boletas de Honorarios', true],
        ]);
        const [ppm, bol, hon] = p.asistentes;
        assert.equal(ppm.enVentana, true);
        assert.deepEqual([ppm.codigos['563'].valor, ppm.codigos['115'].valor, ppm.codigos['62'].valor], [20970100, 0.125, 26213], 'la tasa queda 0,125, no 125');
        assert.equal(bol.enVentanaNueva, true, 'vio la ventana nueva');
        assert.match(bol.texto, /RESUMEN EN REGISTRO DE VENTA/);
        assert.match(hon.texto, /Retención del período: 45\.000/);
        assert.equal(await page.evaluate(() => window.__aceptoPpm || false), true, 'aceptó el PPM');
        assert.equal(ppm.aceptado, 'Aceptar PPMO Neto Determinado');
        assert.equal(await page.evaluate(() => window.__tocoVentana || false), false, 'no tocó «Ingresa/Reemplaza» ni «Elimina»');
        assert.equal(await page.evaluate(() => window.__guardoHon || false), false, 'salió de Honorarios sin «Guardar»');
        assert.equal((await browser.pages()).length, 2, 'cerró la ventana nueva (quedan about:blank y la prueba)');
        assert.equal(await page.evaluate(() => window.__enviada || false), false, 'NUNCA envía la declaración');
        assert.equal(await page.evaluate(() => window.__guardada || false), true, 'guardó el formulario');
        assert.equal(p.guardadoSii.guardado, true);
        assert.match(p.guardadoSii.mensaje, /guardado exitosamente/);
        assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('dlg')).display), 'none', 'cerró el aviso de guardado');
        await page.close();
    });

    test('clicPorTexto se niega a apretar Enviar o Guardar aunque se lo pidan (guardar tiene su función)', async () => {
        const page = await abrir();
        await assert.rejects(clicPorTexto(page, ['Enviar Declaración']), /no aprieta/);
        await assert.rejects(clicPorTexto(page, ['Guardar Formulario']), /no aprieta/);
        await page.close();
    });

    test('si el SII dice que ya hay declaración, lo informa y no sigue', async () => {
        const page = await abrir({ yaDeclarado: true });
        const r = await recorrerPropuesta(page, { mes: 11, anio: 2026 });
        assert.equal(r.yaDeclarado, true);
        assert.match(r.mensaje, /Ya existe una declaración vigente/);
        await page.close();
    });

    test('si alguien ya guardó un F29 en el SII, elige «Declara tu F29» y sigue', async () => {
        const page = await abrir({ guardada: true });
        const r = await recorrerPropuesta(page, { mes: 11, anio: 2026 });
        assert.equal(r.yaDeclarado, undefined, '«Continuar…» no se confunde con «declaración vigente»');
        assert.equal(r.propuesta.habiaGuardada, true);
        assert.equal(r.propuesta.total, 3836);
        assert.equal(await page.evaluate(() => window.__enviada || false), false);
        await page.close();
    });

    test('con guardar: false se queda en leer', async () => {
        const page = await abrir();
        const r = await recorrerPropuesta(page, { mes: 11, anio: 2026, guardar: false });
        assert.equal(r.propuesta.guardadoSii, null);
        assert.equal(await page.evaluate(() => window.__guardada || false), false);
        await page.close();
    });

    test('si la propuesta es de otro RUT, no guarda', async () => {
        const page = await abrir();
        await assert.rejects(recorrerPropuesta(page, { mes: 11, anio: 2026, rutEmpresa: '78109295-9' }), /otro RUT/);
        assert.equal(await page.evaluate(() => window.__guardada || false), false);
        await page.close();
    });

    test('un período que el SII no ofrece se explica', async () => {
        const page = await abrir();
        await assert.rejects(recorrerPropuesta(page, { mes: 11, anio: 2031 }), /no ofrece el período noviembre 2031/);
        await page.close();
    });
});

describe('Propuesta F29 · funciones puras', () => {
    test('montos del SII', () => {
        assert.equal(montoSii('583.084'), 583084);
        assert.equal(montoSii('-3.343'), -3343);
        assert.equal(montoSii(''), null);
        assert.equal(montoSii('$ 2.901.477'), 2901477);
    });
    test('varias líneas en una fila, cada una con su glosa', () => {
        const c = leerLineasPropuesta([[
            { texto: 'Remanente para el periodo siguiente' }, { texto: '77' }, { texto: '', valor: '2.318.393' },
            { texto: 'IVA determinado' }, { texto: '89' }, { texto: '', valor: '0' },
        ]]);
        assert.deepEqual(c, { 77: { glosa: 'Remanente para el periodo siguiente', valor: 2318393 }, 89: { glosa: 'IVA determinado', valor: 0 } });
    });
    test('total del mensaje', () => {
        assert.equal(totalDelMensaje('tienes una declaración con pago de impuestos por $3.836 correspondiente'), 3836);
        assert.equal(totalDelMensaje('tienes una declaración sin pago de impuestos'), 0);
        assert.equal(totalDelMensaje(''), null);
    });
    test('comparación con el cálculo del sistema', () => {
        const d = { debito_fiscal: 583084, credito_fiscal: 2901477, iva_determinado: -2318393, remanente_siguiente: 2318393, ppm: 3000, total_pagar: 3000 };
        const { lineas, distintas } = compararConPropuesta(d, {
            total: 3836, codigos: { 538: { valor: 583084 }, 537: { valor: 2901477 }, 77: { valor: 2318393 }, 89: { valor: 0 }, 62: { valor: 3836 } },
        });
        const de = (c) => lineas.find(l => l.codigo === c);
        assert.equal(de('538').diferencia, 0);
        assert.equal(de('62').diferencia, -836, 'nuestro PPM es menor que el del SII');
        assert.equal(de('91').sii, 3836, 'el total sale del mensaje');
        assert.equal(de('115').diferencia, null, 'la tasa no se compara');
        assert.equal(distintas, 2);
    });
});
