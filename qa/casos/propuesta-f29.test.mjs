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
import { recorrerPropuesta, clicPorTexto, bajarEstatico, ESTATICO_SII, ES_CARGANDO, declararSinMovimiento } from '../../src/services/propuestaF29Sii.js';
import { calcularF29, extrasDeOrigen } from '../../src/lib/f29Calculo.js';
import { puedeDeclararSinMovimiento, montoSii, leerLineasPropuesta, totalDelMensaje, compararConPropuesta, compararComprasVentas, motivoParaNoGuardar, revisarPpm, esVentanaPpm } from '../../src/lib/propuestaF29.js';

// HM SPA 11-2026 en el sistema, con la tasa cargada en la ficha: coincide con
// la propuesta y con la ventana del PPM (captura de Felipe, 15-12-2026).
const HM = { debito_fiscal: 583084, credito_compras: 574725, retencion_honorarios: 0,
    base_ppm: 3068863, tasa_ppm: 0.125, ppm: 3836, tasa_ppm_fuente: 'ficha' };

const pagina = ({ sinExito = false, sinNoviembre = false, sinInformacion = false, yaDeclarado = false, guardada = false, conVigente = false, soloVigente = false, vuelveAlPeriodo = false, suspension = false, tasa = '0.125', base = '3068863', ppm = '3836' } = {}) => `<!DOCTYPE html><html><body>
<div id="p1">
  <p>Para comenzar, selecciona el periodo a declarar:</p>
  <label>Mes</label><select id="mes">${['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre']
        .map((m, i) => (sinNoviembre && i === 10 ? '' : `<option value="number:${i + 1}">${m}</option>`)).join('')}</select>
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
      <li><a href="#">Continuar desde declaración guardada</a><p>Puedes continuar con los datos que guardaste.</p></li>
      ${conVigente ? '<li>Existe una declaración vigente para este periodo tributario. Para rectificar dirígete a Consultar estado de declaración.</li>' : ''}</ul>
  <button>Volver</button><button>Salir</button>
</div>
<div id="pv" style="display:none">
  <p>Tienes información guardada en el SII, para continuar selecciona una de las siguientes opciones:</p>
  <ul><li>Existe una declaración vigente para este periodo tributario. Para rectificar dirígete a Consultar estado de declaración.</li></ul>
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
  <p>Ingresa la información relacionada al Pago Provisorio Mensual para el período <b>11-2026</b>:</p>
  <table>
    <tr><th></th><th colspan="2">Acogido a Suspensión PPM (Arts. 1°bis leyes 19.400 y 19.606)</th><th colspan="2">Monto Pérdida Art. 90</th><th colspan="2">Base Imponible</th>
        <th colspan="2">Tasa</th><th colspan="2">Crédito/Tope Suspensión Zona Extrema</th><th colspan="2">PPM Neto Determinado</th></tr>
    <tr><td>1ra Categoría Art. 84 a) y 14 D N° 3 letra (k) y 8 letra (a) numeral (viii)</td>
        <td>750</td><td><input type="checkbox" ${suspension ? 'checked' : ''}></td><td>30</td><td><input value=""></td>
        <td>563</td><td><input value="${base}" disabled></td><td>115</td><td><input value="${tasa}" disabled></td>
        <td>68</td><td><input value=""></td><td>62</td><td><input value="${ppm}" disabled></td></tr>
    <tr><td>Otros Ingresos Base Imponible</td><td><input value=""></td></tr>
  </table>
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
<div id="dlg" class="gwt-DialogBox" style="display:none"><p id="dlgTxt"></p><button id="dlgNo">Volver al formulario de declaración</button><button id="dlgSi">Guardar y declarar más tarde</button><button id="dlgOk">Aceptar</button></div>
<script>
  const ver = (id, si) => { document.getElementById(id).style.display = si ? '' : 'none'; };
  document.getElementById('aceptar').onclick = () => {
    const m = document.getElementById('mes'), a = document.getElementById('anio');
    window.__periodo = m.options[m.selectedIndex].text + ' ' + a.options[a.selectedIndex].text;
    window.__aceptarPeriodo = (window.__aceptarPeriodo || 0) + 1;
    ver('p1', false);
    // Como el SII al recargar una página pegada (14-12-2026): vuelve al comienzo.
    if (${vuelveAlPeriodo} && window.__aceptarPeriodo === 1) {
      ver('cargando', true);
      setTimeout(() => { ver('cargando', false); ver('p1', true); }, 1500);
      return;
    }
    if (${yaDeclarado}) { document.body.insertAdjacentHTML('beforeend', '<p>Ya existe una declaración vigente para el período 11-2026 del contribuyente.</p>'); return; }
    // AGUA YA 11-2026 (15-12-2026): el SII no tiene información del mes.
    if (${sinInformacion}) { document.body.insertAdjacentHTML('beforeend', '<p>Según los antecedentes que posee el SII no presentas información para este periodo tributario.</p><p>Sin embargo, puedes realizar tu declaración mediante las siguientes opciones:</p><button id="sinMov" onclick="window.__abrirSinMov()">Declarar sin movimiento</button><button>Formulario en Pantalla</button><button>Upload</button><button>Volver</button>'); return; }
    // Como el SII (prueba en vivo 14-12-2026): la página del mes sigue un
    // momento, después la plantilla SIN llenar —con TODAS las opciones, también
    // «declaración vigente»— y recién ahí la pantalla de verdad.
    ver('p1', true);
    setTimeout(() => { ver('p1', false); ver('cargando', true); }, 400);
    setTimeout(() => { ver('cargando', false); ver(${soloVigente} ? 'pv' : ${guardada || conVigente} ? 'pg' : 'p2', true); }, 1800);
  };
  document.getElementById('declaraTu').onclick = (e) => { e.preventDefault(); ver('pg', false); ver('p2', true); };
  document.getElementById('aPpm').onclick = (e) => { e.preventDefault(); ver('mPpm', true); };
  document.getElementById('cerrarPpm').onclick = () => { window.__canceloPpm = true; ver('mPpm', false); };
  document.getElementById('aceptarPpm').onclick = () => { window.__aceptoPpm = true; ver('mPpm', false); };
  // «Guardar Formulario» como un diálogo GWT: primero pregunta, después avisa.
  const dialogo = (txt, pregunta) => {
    document.getElementById('dlgTxt').textContent = txt;
    ver('dlgSi', pregunta); ver('dlgNo', pregunta); ver('dlgOk', !pregunta); ver('dlg', true);
  };
  // Como el SII en vivo (14-12-2026): primero pide el texto «IMPORTANTE»
  // (GWT getMessage) y recién al aceptar guarda (otra petición).
  const gwt = (metodo) => fetch('https://sii.test/rfiInternet/sdiFacade', { method: 'POST', body: '7|0|6|https://sii.test/rfiInternet/|H|cl.sii.sdi.SdiFacade|' + metodo + '|' });
  // El texto REAL de la ventana (prueba en vivo 14-12-2026). Al guardar, la
  // ventana solo se cierra: el SII no muestra «guardado».
  document.getElementById('guardarForm').onclick = async () => {
    await gwt('getMessage');
    dialogo('IMPORTANTE AÚN NO HAS DECLARADO TU FORMULARIO F29. La opción "GUARDAR" solo almacena los datos que ingresaste. Para editar y declarar, ingresa a "Declaración F29".', true);
  };
  // Como el SII: bitácora, el borrador y el aviso «Atención · Se han guardado tus datos…».
  document.getElementById('dlgSi').onclick = async () => {
    ver('dlg', false); await gwt('registrarBitacora'); await gwt('guardarBorradorRfiSinValidar'); window.__guardada = true;
    setTimeout(() => dialogo('Atención Se han guardado tus datos considerados como un borrador de tu declaración de Formulario 29. RECUERDA una declaración guardada no se considera como enviada al SII.', false), 400);
  };
  document.getElementById('dlgNo').onclick = () => { window.__volvio = true; ver('dlg', false); };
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
// La ventana real del SII (ANITA MARIA 11-2026, en vivo 15-12-2026) y el éxito (AGUA YA).
window.__abrirSinMov = () => {
    window.__abierta = true;
    document.body.insertAdjacentHTML('beforeend', '<div class="modal" style="display:block"><div class="modal-dialog"><h4>DECLARAR FORMULARIO F29 SIN MOVIMIENTO</h4><p>Estás declarando el formulario 29 sin movimiento.</p><button onclick="window.__cancelada = true">Cancelar</button><button id="enviarSinMov">Enviar</button></div></div>');
    document.getElementById('enviarSinMov').onclick = () => {
        window.__enviada = true;
        document.querySelector('.modal').remove();
        if (${sinExito}) return;
        setTimeout(() => document.body.insertAdjacentHTML('beforeend', '<div class="alert alert-success">La declaración sin movimiento ha sido generada en forma exitosa.</div><p>Tu Declaración de F29 ha sido recibida con éxito</p><button>Obtener certificado de declaración</button><button onclick="window.__finalizado = true">Finalizar</button>'), 800);
    };
};
</script></body></html>`;

let browser;
before(async () => { browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] }); });
after(async () => { await browser?.close(); });

const abrir = async (opciones) => {
    const page = await browser.newPage();
    // El «SII» de la copia local responde las peticiones GWT con un 200.
    await page.setRequestInterception(true);
    page.on('request', (r) => (r.url().startsWith('https://sii.test/')
        ? r.respond({ status: 200, contentType: 'text/plain', headers: { 'Access-Control-Allow-Origin': '*' }, body: '//OK[]' }) : r.continue()));
    await page.setContent(pagina(opciones));
    return page;
};

describe('Robot de la propuesta F29 (copia local del SII)', () => {
    test('lee el total, las líneas y los asistentes, acepta el PPM, guarda y no envía', async () => {
        const page = await abrir();
        const r = await recorrerPropuesta(page, { mes: 11, anio: 2026, sistema: HM });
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
        assert.deepEqual([ppm.codigos['563'].valor, ppm.codigos['115'].valor, ppm.codigos['62'].valor], [3068863, 0.125, 3836], 'la tasa queda 0,125, no 125');
        assert.equal(ppm.codigos['750'].marcado, false, 'leyó la casilla de suspensión sin marcar');
        assert.equal(ppm.revisionPpm.ok, true, 'base, tasa y PPM coinciden con el sistema');
        assert.equal(await page.evaluate(() => window.__canceloPpm || false), false);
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
        assert.match(p.guardadoSii.mensaje, /Se han guardado tus datos considerados como un borrador/);
        assert.equal(await page.evaluate(() => window.__volvio || false), false, 'no apretó «Volver al formulario de declaración»');
        assert.deepEqual(p.guardadoSii.metodos, ['getMessage', 'registrarBitacora', 'guardarBorradorRfiSinValidar'], 'solo cuenta como guardado con la petición de guardar');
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

    test('si el SII ya no ofrece el mes (recién declarado), lo trata como ya declarado y no falla (AGUA YA 11-2026)', async () => {
        const page = await abrir({ sinNoviembre: true });
        const r = await recorrerPropuesta(page, { mes: 11, anio: 2026 });
        assert.equal(r.yaDeclarado, true);
        assert.equal(r.noOfrecido, true);
        assert.match(r.mensaje, /ya no ofrece noviembre 2026/);
        assert.match(r.mensaje, /márcalo declarado/);
        assert.equal(await page.evaluate(() => window.__enviada || false), false, 'nunca presenta');
        await page.close();
    });

    // Felipe, 15-12-2026: «Presentar sin movimiento» cuando todo nuestro F29 está en $0.
    const CEROS = { ventas_netas: 0, ventas_exentas: 0, debito_fiscal: 0, compras_netas: 0, compras_exentas: 0, credito_compras: 0,
        honorarios_brutos: 0, retencion_honorarios: 0, impuesto_unico: 0, ppm: 0, remanente_anterior: 0, anticipo_imputar: 0, total_pagar: 0 };
    test('sin información y todo en $0: declara SIN MOVIMIENTO (ventana → «Enviar» → éxito → «Finalizar»)', async () => {
        const page = await abrir({ sinInformacion: true });
        const r = await recorrerPropuesta(page, { mes: 11, anio: 2026, sistema: CEROS });
        assert.equal(r.sinInformacion, true);
        assert.equal(r.sinMovimiento.declarado, true);
        assert.match(r.sinMovimiento.mensaje, /sin movimiento ha sido generada en forma exitosa/);
        assert.equal(await page.evaluate(() => window.__enviada || false), true, 'apretó el «Enviar» de la ventana');
        assert.equal(await page.evaluate(() => window.__finalizado || false), true, 'apretó «Finalizar»');
        assert.equal(await page.evaluate(() => window.__cancelada || false), false);
        await page.close();
    });
    for (const [caso, opciones] of [
        ['solo leer (guardar: false)', { sistema: CEROS, guardar: false }],
        ['remanente del mes anterior', { sistema: { ...CEROS, remanente_anterior: 5000 } }],
        ['PPM distinto de $0', { sistema: { ...CEROS, ppm: 929 } }],
        ['sin cálculo del sistema', { sistema: null }],
    ]) {
        test(`sin información pero ${caso}: NO abre «Declarar sin movimiento»`, async () => {
            const page = await abrir({ sinInformacion: true });
            const r = await recorrerPropuesta(page, { mes: 11, anio: 2026, ...opciones });
            assert.equal(r.sinInformacion, true);
            assert.equal(r.sinMovimiento, null);
            assert.equal(await page.evaluate(() => window.__abierta || false), false, 'ni siquiera abrió la ventana');
            await page.close();
        });
    }
    test('se apretó «Enviar» y el SII no confirma: NO se da por declarada y dice que no se reenvíe', async () => {
        const page = await abrir({ sinInformacion: true, sinExito: true });
        // Hasta la pantalla «sin información» sin presentar (sin cálculo del sistema).
        await recorrerPropuesta(page, { mes: 11, anio: 2026, sistema: null });
        const enviados = [];
        const r = await declararSinMovimiento(page, { esperaMs: 2500, alEnviar: () => enviados.push(1) });
        assert.equal(r.declarado, false);
        assert.equal(r.incierto, true);
        assert.match(r.mensaje, /NO la vuelvas a enviar/);
        assert.deepEqual(enviados, [1], 'avisó que se apretó «Enviar» (desde ahí no se reintenta)');
        await page.close();
    });

    test('si el SII no tiene información del mes, lo dice y NO aprieta «Declarar sin movimiento»', async () => {
        const page = await abrir({ sinInformacion: true });
        const r = await recorrerPropuesta(page, { mes: 11, anio: 2026, sistema: HM });
        assert.equal(r.sinInformacion, true);
        assert.match(r.mensaje, /no presentas información para este periodo/);
        assert.deepEqual(r.opciones, ['Declarar sin movimiento', 'Formulario en Pantalla', 'Upload']);
        assert.equal(await page.evaluate(() => window.__enviada || false), false, 'nunca presenta');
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

    test('«Declara tu F29» a la vista: entra y sigue aunque también diga «declaración vigente»', async () => {
        const page = await abrir({ conVigente: true });
        const r = await recorrerPropuesta(page, { mes: 11, anio: 2026, sistema: HM });
        assert.equal(r.yaDeclarado, undefined);
        assert.equal(r.propuesta.habiaGuardada, true);
        assert.equal(r.propuesta.total, 3836);
        assert.equal(await page.evaluate(() => window.__enviada || false), false);
        await page.close();
    });

    test('solo «declaración vigente», «Volver» y «Salir» (CIVIL PRO 11-2026): se detiene y lo dice', async () => {
        const page = await abrir({ soloVigente: true });
        const r = await recorrerPropuesta(page, { mes: 11, anio: 2026, sistema: HM });
        assert.equal(r.yaDeclarado, true);
        assert.match(r.mensaje, /^Existe una declaración vigente para este periodo tributario/);
        assert.equal(await page.evaluate(() => window.__guardada || false), false);
        await page.close();
    });

    test('con guardar: false se queda en leer', async () => {
        const page = await abrir();
        const r = await recorrerPropuesta(page, { mes: 11, anio: 2026, guardar: false });
        assert.equal(r.propuesta.guardadoSii, null);
        assert.equal(await page.evaluate(() => window.__guardada || false), false);
        await page.close();
    });

    test('si ventas, compras u honorarios no coinciden, lee pero NO guarda', async () => {
        const page = await abrir();
        const sistema = { ...HM, credito_compras: 500000 };
        const r = await recorrerPropuesta(page, { mes: 11, anio: 2026, sistema });
        assert.equal(r.propuesta.codigos['511'].valor, 574725, 'la propuesta igual se lee');
        assert.equal(r.propuesta.guardadoSii.guardado, false);
        assert.equal(r.propuesta.guardadoSii.bloqueado, true);
        assert.deepEqual(r.propuesta.guardadoSii.noCuadran, ['compras']);
        assert.match(r.propuesta.guardadoSii.mensaje, /no coinciden las compras \(sistema \$500\.000, SII \$574\.725, diferencia −\$74\.725\)/);
        assert.equal(await page.evaluate(() => window.__guardada || false), false, 'no apretó «Guardar Formulario»');
        await page.close();
    });

    test('con impuesto único en la app y sin [48] en el SII, lee pero NO guarda: no pisa el borrador (MR. PASTA 11-2026)', async () => {
        const page = await abrir({ guardada: true });
        const r = await recorrerPropuesta(page, { mes: 11, anio: 2026, sistema: { ...HM, impuesto_unico: 42702 } });
        assert.equal(r.propuesta.habiaGuardada, true);
        assert.equal(r.propuesta.guardadoSii.guardado, false);
        assert.deepEqual(r.propuesta.guardadoSii.noCuadran, ['impuesto_unico']);
        assert.match(r.propuesta.guardadoSii.mensaje, /impuesto único \[48\] \(sistema \$42\.702, SII \$0.*agrégalo a mano en el formulario del SII/);
        assert.equal(await page.evaluate(() => window.__guardada || false), false, 'no apretó «Guardar Formulario»');
        await page.close();
    });

    test('si todo coincide con el SII, guarda', async () => {
        const page = await abrir();
        const r = await recorrerPropuesta(page, { mes: 11, anio: 2026, sistema: HM });
        assert.equal(r.propuesta.guardadoSii.guardado, true);
        assert.equal(await page.evaluate(() => window.__guardada || false), true);
        await page.close();
    });

    // ── La ventana del PPM se acepta solo si es correcta (Felipe, 15-12-2026) ──
    const sinAceptarPpm = async (page) => ({
        acepto: await page.evaluate(() => window.__aceptoPpm || false),
        cancelo: await page.evaluate(() => window.__canceloPpm || false),
        guardo: await page.evaluate(() => window.__guardada || false),
        envio: await page.evaluate(() => window.__enviada || false),
    });

    // Felipe, 15-12-2026 (tarde): «la tasa no va por predeterminada… la que me
    // dé el SII, esa se guarda». Manda la tasa del SII; el robot la acepta y la
    // deja para la ficha (tasaParaFicha). Solo frena una escrita A MANO distinta.
    test('PPM · sin tasa en el sistema: acepta con la del SII, guarda y la deja para la ficha', async () => {
        const page = await abrir();
        const sistema = { ...HM, tasa_ppm: 0, ppm: 0, tasa_ppm_fuente: 'sin_dato' };
        const avisos = [];
        const r = await recorrerPropuesta(page, { mes: 11, anio: 2026, sistema, avisar: (t) => avisos.push(t) });
        assert.deepEqual(await sinAceptarPpm(page), { acepto: true, cancelo: false, guardo: true, envio: false });
        const ppm = r.propuesta.asistentes[0];
        assert.equal(ppm.aceptado, 'Aceptar PPMO Neto Determinado');
        assert.equal(ppm.revisionPpm.ok, true);
        assert.equal(ppm.revisionPpm.tasaParaFicha, 0.125, 'la tasa del SII queda para la ficha');
        assert.equal(r.propuesta.guardadoSii.guardado, true);
        await page.close();
    });

    test('PPM · la tasa vino de una propuesta anterior del SII: acepta y la pasa a la ficha', async () => {
        const page = await abrir();
        const r = await recorrerPropuesta(page, { mes: 11, anio: 2026, sistema: { ...HM, tasa_ppm_fuente: 'sii' } });
        assert.deepEqual(await sinAceptarPpm(page), { acepto: true, cancelo: false, guardo: true, envio: false });
        assert.equal(r.propuesta.asistentes[0].revisionPpm.tasaParaFicha, 0.125);
        await page.close();
    });

    test('PPM · la ficha dice otra tasa: manda la del SII (acepta y la cambia en la ficha)', async () => {
        const page = await abrir();
        const r = await recorrerPropuesta(page, { mes: 11, anio: 2026, sistema: { ...HM, tasa_ppm: 0.25, ppm: 7672 } });
        assert.deepEqual(await sinAceptarPpm(page), { acepto: true, cancelo: false, guardo: true, envio: false });
        assert.equal(r.propuesta.asistentes[0].revisionPpm.tasaParaFicha, 0.125);
        await page.close();
    });

    test('PPM · la ficha ya tiene la misma tasa: acepta y no hay nada que cambiar', async () => {
        const page = await abrir();
        const r = await recorrerPropuesta(page, { mes: 11, anio: 2026, sistema: HM });
        assert.equal(r.propuesta.asistentes[0].revisionPpm.tasaParaFicha, null);
        await page.close();
    });

    test('PPM · tasa escrita A MANO distinta de la del SII: Cancela y lo explica', async () => {
        const page = await abrir();
        const r = await recorrerPropuesta(page, { mes: 11, anio: 2026, sistema: { ...HM, tasa_ppm: 0.25, ppm: 7672, tasa_ppm_fuente: 'manual' } });
        assert.deepEqual(await sinAceptarPpm(page), { acepto: false, cancelo: true, guardo: false, envio: false });
        assert.deepEqual(r.propuesta.guardadoSii.noCuadran, ['ppm']);
        assert.match(r.propuesta.guardadoSii.mensaje, /la tasa escrita a mano \(0,25 %\) no es la del SII \(0,125 %\)/);
        await page.close();
    });

    test('PPM · sin ventas (77886719-2, 15-12-2026): base 0 y tasa en blanco, lo acepta en $0', async () => {
        const page = await abrir({ base: '0', tasa: '', ppm: '0' });
        const r = await recorrerPropuesta(page, { mes: 11, anio: 2026, sistema: { ...HM, base_ppm: 0, ppm: 0 } });
        const ppm = r.propuesta.asistentes[0];
        assert.equal(await page.evaluate(() => window.__aceptoPpm || false), true, 'aceptó el PPM');
        assert.equal(ppm.revisionPpm.ok, true, JSON.stringify(ppm.revisionPpm));
        assert.equal(ppm.revisionPpm.tasaParaFicha, null, 'sin tasa del SII no se toca la ficha');
        assert.ok(!(r.propuesta.guardadoSii.noCuadran || []).includes('ppm'));
        await page.close();
    });

    test('PPM · el SII trae la suspensión (750) marcada: no la acepta', async () => {
        const page = await abrir({ suspension: true });
        const r = await recorrerPropuesta(page, { mes: 11, anio: 2026, sistema: HM });
        assert.deepEqual(await sinAceptarPpm(page), { acepto: false, cancelo: true, guardo: false, envio: false });
        assert.equal(r.propuesta.asistentes[0].codigos['750'].marcado, true);
        assert.match(r.propuesta.guardadoSii.mensaje, /Acogido a Suspensión PPM» \(750\)/);
        await page.close();
    });

    test('PPM · compras y PPM mal a la vez: un solo mensaje con los dos', async () => {
        const page = await abrir();
        const r = await recorrerPropuesta(page, { mes: 11, anio: 2026, sistema: { ...HM, credito_compras: 500000, base_ppm: 2000000 } });
        assert.deepEqual(r.propuesta.guardadoSii.noCuadran, ['compras', 'ppm']);
        assert.match(r.propuesta.guardadoSii.mensaje, /^no coinciden las compras .*; el PPM no se aceptó: .*\. Corrige los datos y vuelve a apretar «Iniciar»\.$/);
        await page.close();
    });

    test('PPM · sin cálculo del sistema (solo leer) no acepta a ciegas', async () => {
        const page = await abrir();
        const r = await recorrerPropuesta(page, { mes: 11, anio: 2026, guardar: false });
        assert.deepEqual(await sinAceptarPpm(page), { acepto: false, cancelo: true, guardo: false, envio: false });
        assert.equal(r.propuesta.total, 3836);
        await page.close();
    });

    test('si la propuesta es de otro RUT, no guarda', async () => {
        const page = await abrir();
        await assert.rejects(recorrerPropuesta(page, { mes: 11, anio: 2026, rutEmpresa: '78109295-9' }), /otro RUT/);
        assert.equal(await page.evaluate(() => window.__guardada || false), false);
        await page.close();
    });

    test('si el SII vuelve a pedir el período (se recargó), lo elige de nuevo y sigue', async () => {
        const page = await abrir({ vuelveAlPeriodo: true });
        const avisos = [];
        const r = await recorrerPropuesta(page, { mes: 11, anio: 2026, guardar: false, avisar: (t) => avisos.push(t) });
        assert.equal(await page.evaluate(() => window.__aceptarPeriodo), 2, 'eligió el período dos veces');
        assert.ok(avisos.some(t => /volvió a pedir el período/.test(t)));
        assert.equal(r.propuesta.total, 3836);
        await page.close();
    });

    test('un período que el SII no ofrece se explica', async () => {
        const page = await abrir();
        // Un AÑO que el SII no ofrece es un error, no «ya declarado».
        await assert.rejects(recorrerPropuesta(page, { mes: 11, anio: 2031 }), /no ofrece el año 2031/);
        await page.close();
    });
});

describe('Propuesta F29 · funciones puras', () => {
    test('MR. PASTA 11-2026 (en vivo, 15-12-2026): con honorarios y anticipo del SII, el F29 da lo mismo que la propuesta', () => {
        // Lo que el sistema tiene: RCV, 1 boleta de honorarios y la propuesta leída (598).
        const origen = {
            honorariosBrutos: { fuente: 'sii', retencion: 7198, boletas: 1 },
            anticipoImputar: { fuente: 'sii', valor: 50880, de: 'propuesta F29 (556/598)' },
        };
        const extras = extrasDeOrigen(origen);
        assert.deepEqual(extras, { retencion_boletas: 7198, anticipo_imputar: 50880 });
        const entrada = { ventas_netas: 51927596, ventas_exentas: 0, debito_fiscal: 9866221, credito_compras: 6477032,
            remanente_anterior: 0, tasa_ppm: 0.125, honorarios_brutos: 47198, tasa_retencion: 15.25, impuesto_unico: 0 };
        const c = calcularF29({ ...entrada, ...extras });
        assert.equal(c.iva_pagar, 3389189, '89');
        assert.equal(c.ppm, 64909, '62');
        assert.equal(c.retencion_honorarios, 7198, '151');
        assert.equal(c.anticipo_imputar, 50880, '598');
        assert.equal(c.total_pagar, 3410416, '91 = 89 − 598 + 62 + 151, igual que el SII');
        // El 563 del SII es el débito dividido por 19 % (no la suma de netos).
        assert.equal(Math.round(9866221 / 0.19), 51927479, 'MR. PASTA');
        assert.equal(Math.round(583084 / 0.19), 3068863, 'HM SPA');
        // Para copiar al SII sale la línea 598, y se compara con la propuesta.
        const { lineas } = compararConPropuesta({ ...entrada, ...c }, { codigos: { 598: { valor: 50880 }, 91: { valor: 3410416 } } });
        assert.equal(lineas.find(l => l.codigo === '598').diferencia, 0);
        assert.equal(lineas.find(l => l.codigo === '91').diferencia, 0);
        // Sin anticipo no hay línea 598; el anticipo nunca deja el IVA bajo cero.
        assert.equal(compararConPropuesta({ ...entrada, ...calcularF29(entrada) }, null).lineas.some(l => l.codigo === '598'), false);
        const chico = calcularF29({ debito_fiscal: 19000, credito_compras: 0, anticipo_imputar: 50880 });
        assert.equal(chico.anticipo_imputar, 19000, 'el anticipo a imputar no pasa del IVA a pagar');
        assert.equal(chico.total_pagar, 0);
        // Escrito a mano manda el valor escrito; sin «valor» no se inventa.
        assert.deepEqual(extrasDeOrigen({ anticipo_imputar: { fuente: 'manual', valor: 1000 } }), { anticipo_imputar: 1000 });
        assert.deepEqual(extrasDeOrigen({ anticipo_imputar: { fuente: 'sii' } }), {});
    });

    test('CONSTRUYE B&F 11-2026: $2 de redondeo en la base (563) no es «línea que no cuadra»', () => {
        const d = { ventas_netas: 946228, debito_fiscal: 179783, credito_compras: 78478, remanente_anterior: 225686,
            tasa_ppm: 0.125, dte_emitidos: 14, ...calcularF29({ ventas_netas: 946228, debito_fiscal: 179783, credito_compras: 78478, remanente_anterior: 225686, tasa_ppm: 0.125 }) };
        const r = compararConPropuesta(d, { codigos: { 538: { valor: 179783 }, 504: { valor: 225686 }, 77: { valor: 124381 }, 563: { valor: 946226 }, 62: { valor: 1183 }, 91: { valor: 1183 } } });
        const l563 = r.lineas.find(l => l.codigo === '563');
        assert.deepEqual([l563.diferencia, l563.cuadra], [2, true]);
        assert.equal(r.lineas.find(l => l.codigo === '77').cuadra, true);
        assert.equal(r.distintas, 0);
        const malo = compararConPropuesta(d, { codigos: { 91: { valor: 2000 } } });
        assert.equal(malo.distintas, 1, 'una diferencia de verdad sí cuenta');
    });

    test('revisarPpm: lo que se compara y con qué tolerancia', () => {
        const ventana = (o = {}) => ({ 750: { valor: null, marcado: false }, 30: { valor: null }, 563: { valor: 3068863 }, 115: { valor: 0.125 }, 62: { valor: 3836 }, ...o });
        assert.deepEqual(revisarPpm(HM, ventana()).motivos, []);
        assert.equal(revisarPpm({ ...HM, base_ppm: 3068863 - 80 }, ventana()).ok, true, 'hasta $100 en la base es redondeo boleta a boleta');
        assert.match(revisarPpm({ ...HM, base_ppm: 3000000 }, ventana()).motivos[0], /la base imponible no coincide \(sistema \$3\.000\.000, SII \$3\.068\.863; hasta \$100 sería redondeo\)/);
        assert.equal(revisarPpm({ ...HM, tasa_ppm_fuente: 'manual' }, ventana()).ok, true, 'escrita a mano e igual a la del SII');
        assert.match(revisarPpm(HM, ventana({ 62: { valor: 3900 } })).motivos[0], /el PPM no coincide \(sistema \$3\.836 = \$3\.068\.863 × 0,125 %, SII \$3\.900\)/);
        // La tasa: manda la del SII y queda para la ficha (15-12-2026).
        assert.equal(revisarPpm(HM, ventana()).tasaParaFicha, null, 'la ficha ya la tiene');
        assert.equal(revisarPpm({ ...HM, tasa_ppm: 0.25 }, ventana()).tasaParaFicha, 0.125, 'la ficha dice otra: se cambia');
        assert.equal(revisarPpm({ ...HM, tasa_ppm: 0, tasa_ppm_fuente: 'sin_dato' }, ventana()).tasaParaFicha, 0.125);
        assert.equal(revisarPpm({ ...HM, tasa_ppm: 0.25, tasa_ppm_fuente: 'manual' }, ventana()).ok, false, 'a mano y distinta: no');
        // Sin ventas: el SII deja la tasa en blanco y el PPM en 0.
        const sinVentas = revisarPpm({ ...HM, base_ppm: 0, ppm: 0 }, ventana({ 563: { valor: 0 }, 115: { valor: null }, 62: { valor: 0 } }));
        assert.deepEqual([sinVentas.ok, sinVentas.tasaParaFicha], [true, null]);
        assert.equal(revisarPpm({ ...HM, base_ppm: 500000 }, ventana({ 563: { valor: 0 }, 115: { valor: null }, 62: { valor: 0 } })).ok, false, 'con ventas nuestras y base 0 del SII, no');
        assert.match(revisarPpm(HM, ventana({ 30: { valor: 1500000 } })).motivos[0], /pérdida Art\. 90 \(30\) por \$1\.500\.000/);
        assert.equal(revisarPpm(null, ventana()).ok, false);
        assert.equal(revisarPpm(HM, ventana({ 115: { valor: null } })).ok, false, 'sin tasa del SII no hay qué aceptar');
        // MR. PASTA 11-2026 (en vivo, 15-12-2026): 6.099 documentos, base +117 por redondeo.
        const mrPasta = { base_ppm: 51927596, tasa_ppm: 0.125, ppm: 64909, tasa_ppm_fuente: 'ficha', dte_emitidos: 6099 };
        const ventanaMp = ventana({ 563: { valor: 51927479 }, 62: { valor: 64909 } });
        assert.deepEqual(revisarPpm(mrPasta, ventanaMp).motivos, [], 'con 6.099 documentos, $117 es redondeo');
        assert.match(revisarPpm({ ...mrPasta, dte_emitidos: 3 }, ventanaMp).motivos[0], /hasta \$100 sería redondeo/, 'con 3 documentos no');
        assert.ok(esVentanaPpm('Asistente Pago Provisional Mensual(PPM)'));
        assert.ok(esVentanaPpm('Otra', { 563: {}, 115: {} }));
        assert.ok(!esVentanaPpm('Boletas de Honorarios', {}));
    });

    test('los scripts de zeus.sii.cl se bajan con reintentos si se corta la conexión (MR. PASTA, en vivo)', async () => {
        const url = 'https://zeus.sii.cl/admin/responsive_barranav.js';
        assert.ok(ESTATICO_SII.test(url));
        assert.ok(!ESTATICO_SII.test('https://www4.sii.cl/propuestaf29ui/app.js'), 'solo zeus');
        assert.ok(!ESTATICO_SII.test('https://zeus.sii.cl/cvc_cgi/dte/x.cgi'), 'solo .js y .css');
        let llamadas = 0;
        const bajar = async () => {
            llamadas++;
            if (llamadas < 3) throw new Error('ECONNRESET');
            return new Response('window.barra = 1;', { status: 200, headers: { 'content-type': 'application/javascript' } });
        };
        const cache = new Map();
        const r = await bajarEstatico(url, cache, { espera: 1, bajar });
        assert.equal(llamadas, 3, 'dos cortes y al tercero bajó');
        assert.equal(r.status, 200);
        assert.equal(r.body.toString(), 'window.barra = 1;');
        await bajarEstatico(url, cache, { espera: 1, bajar });
        assert.equal(llamadas, 3, 'en la recarga sale de la cache');
        const nunca = await bajarEstatico(url + '?x', new Map(), { intentos: 2, espera: 1, bajar: async () => { throw new Error('ECONNRESET'); } });
        assert.equal(nunca, null, 'si no se puede, lo intenta el navegador');
        const no404 = await bajarEstatico(url, new Map(), { espera: 1, bajar: async () => new Response('', { status: 404 }) });
        assert.equal(no404, null);
    });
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
    test('compras y ventas contra el SII (Entre Planchas 11-2026, en vivo)', () => {
        const propuesta = { codigos: {
            111: { glosa: 'Boletas', valor: 3942168 }, 759: { glosa: 'Comprobantes…', valor: 42151 }, 538: { valor: 3984319 },
            511: { valor: 1783476 }, 520: { glosa: 'Facturas recibidas', valor: 1790162 }, 528: { glosa: 'Notas de Crédito recibidas', valor: 6686 },
            151: { glosa: 'Retención de honorarios', valor: 827440 },
        } };
        const r = compararComprasVentas({ debito_fiscal: 3984319, credito_compras: 1783476, retencion_honorarios: 827440 }, propuesta);
        assert.equal(r.cuadra, true);
        assert.deepEqual(r.filas.map(f => f.clave), ['ventas', 'compras', 'honorarios', 'impuesto_unico']);
        const sinBoletas = compararComprasVentas({ debito_fiscal: 3984319, credito_compras: 1783476, retencion_honorarios: 0 }, propuesta);
        assert.equal(sinBoletas.cuadra, false, 'faltan las boletas de honorarios');
        assert.deepEqual(sinBoletas.noCuadran, ['honorarios']);
        assert.equal(sinBoletas.filas[2].diferencia, -827440);
        assert.deepEqual(r.filas[0].detalle.map(x => x.codigo), ['111', '759']);
        assert.deepEqual(r.filas[1].detalle.map(x => x.codigo), ['520', '528']);
        const redondeo = compararComprasVentas({ debito_fiscal: 3984316, credito_compras: 1783476, retencion_honorarios: 827440 }, propuesta);
        assert.equal(redondeo.cuadra, true, '$3 de redondeo no es una diferencia');
        const falta = compararComprasVentas({ debito_fiscal: 3984319, credito_compras: 1700000, retencion_honorarios: 827440 }, propuesta);
        assert.equal(falta.cuadra, false);
        assert.deepEqual(falta.noCuadran, ['compras']);
        const sin151 = compararComprasVentas({ debito_fiscal: 3984319, credito_compras: 1783476 }, { codigos: { 538: { valor: 3984319 }, 511: { valor: 1783476 } } });
        assert.equal(sin151.cuadra, true, 'sin línea 151 y sin boletas: $0 contra $0');
        assert.equal(falta.filas[1].diferencia, -83476);
        const sin511 = compararComprasVentas({ debito_fiscal: 0, credito_compras: 1783476 }, { codigos: { 520: { valor: 1790162 }, 528: { valor: 6686 } } });
        assert.equal(sin511.filas[1].sii, 1783476, 'sin 511: facturas − NC');
        assert.equal(sin511.sinDato, true);
        assert.equal(motivoParaNoGuardar(null, propuesta), null, 'sin datos nuestros no frena (pruebas)');
        assert.equal(motivoParaNoGuardar({ debito_fiscal: 3984319, credito_compras: 1783476, retencion_honorarios: 827440 }, propuesta), null);
        const freno = motivoParaNoGuardar({ debito_fiscal: 3984319, credito_compras: 1783476, retencion_honorarios: 0 }, propuesta);
        assert.deepEqual(freno.noCuadran, ['honorarios']);
        assert.match(freno.mensaje, /^no coinciden los honorarios \(sistema \$0, SII \$827\.440, diferencia −\$827\.440\)/);
        const sinVentasSii = motivoParaNoGuardar({ debito_fiscal: 1000, credito_compras: 0 }, { codigos: { 511: { valor: 0 } } });
        assert.deepEqual(sinVentasSii.noCuadran, ['ventas'], 'tenemos ventas y el SII no trae el total');
        assert.equal(motivoParaNoGuardar({ debito_fiscal: 0, credito_compras: 0 }, { codigos: { 511: { valor: 0 } } }), null, 'sin movimiento no frena');
    });
    test('ventas que difieren justo en [759] vouchers: el motivo dice qué revisar (S.V. 11-2026)', () => {
        // La propuesta real de CONSTRUCCIONES Y REMODELACIONES S.V. 11-2026.
        const propuesta = { codigos: { 538: { valor: 894118 }, 111: { valor: 447059 }, 759: { valor: 447059 }, 520: { valor: 517660 } } };
        const app = { debito_fiscal: 447059, credito_compras: 517660, retencion_honorarios: 0, impuesto_unico: 0 };
        const r = motivoParaNoGuardar(app, propuesta);
        assert.deepEqual(r.noCuadran, ['ventas']);
        assert.match(r.mensaje, /^no coinciden las ventas \(sistema \$447\.059, SII \$894\.118, diferencia −\$447\.059: la diferencia es lo que el SII suma en \[759\] comprobantes de pago electrónico \(vouchers, \$447\.059\)/);
        assert.match(r.mensaje, /misma venta contada dos veces: corrígelo en el formulario del SII/);
        assert.match(r.mensaje, /falta el resumen de comprobantes \(48\) del RCV/);
        assert.match(r.mensaje, /Corrige los datos y vuelve a apretar «Iniciar»\.$/);
        // Con redondeo de $3 también es lo de [759].
        assert.match(motivoParaNoGuardar({ ...app, debito_fiscal: 447062 }, propuesta).mensaje, /\[759\]/);
        // Si la diferencia no es lo de [759], o sobran ventas en la app, no se sugiere.
        assert.doesNotMatch(motivoParaNoGuardar({ ...app, debito_fiscal: 400000 }, propuesta).mensaje, /\[759\]/);
        assert.doesNotMatch(motivoParaNoGuardar({ ...app, debito_fiscal: 1341177 }, propuesta).mensaje, /\[759\]/);
        assert.doesNotMatch(motivoParaNoGuardar(app, { codigos: { ...propuesta.codigos, 759: { valor: 0 }, 111: { valor: 894118 } } }).mensaje, /\[759\]/);
    });
    test('impuesto único [48]: se compara con el SII y, si no coincide, el robot no guarda (MR. PASTA 11-2026)', () => {
        // La propuesta real de MR. PASTA: trae 151 y no trae 48 (lo informa el empleador).
        const propuesta = { codigos: { 538: { valor: 9866221 }, 511: { valor: 6477032 }, 151: { valor: 7198 }, 91: { valor: 3410416 } } };
        const base = { debito_fiscal: 9866221, credito_compras: 6477032, retencion_honorarios: 7198 };
        // Sin trabajadores en ningún lado: $0 contra $0, guarda como siempre.
        assert.equal(motivoParaNoGuardar({ ...base, impuesto_unico: 0 }, propuesta), null);
        assert.equal(compararComprasVentas({ ...base }, propuesta).cuadra, true, 'sin el campo cuenta como $0');
        // La app tiene el impuesto único de las liquidaciones y el SII no: NO guarda
        // (así no pisa lo que una persona escribió a mano en el borrador del SII).
        const r = compararComprasVentas({ ...base, impuesto_unico: 42702 }, propuesta);
        assert.deepEqual(r.noCuadran, ['impuesto_unico']);
        assert.equal(r.filas[3].sii, 0);
        assert.equal(r.filas[3].diferencia, 42702);
        const freno = motivoParaNoGuardar({ ...base, impuesto_unico: 42702 }, propuesta);
        assert.deepEqual(freno.noCuadran, ['impuesto_unico']);
        assert.match(freno.mensaje, /el impuesto único \[48\] \(sistema \$42\.702, SII \$0, diferencia \+\$42\.702: el SII no lo trae en la propuesta: agrégalo a mano en el formulario del SII/);
        // El SII lo trae (p. ej. desde un borrador) y la app no: no guarda y dice dónde cargarlo.
        const conCuarentaYOcho = { codigos: { ...propuesta.codigos, 48: { glosa: 'Impuesto único', valor: 42702 } } };
        const alReves = motivoParaNoGuardar({ ...base, impuesto_unico: 0 }, conCuarentaYOcho);
        assert.match(alReves.mensaje, /sistema \$0, SII \$42\.702.*cárgalo desde las liquidaciones o escríbelo en Cálculo → PPM y retenciones/);
        // Los dos con el mismo monto: cuadra y guarda.
        assert.equal(motivoParaNoGuardar({ ...base, impuesto_unico: 42702 }, conCuarentaYOcho), null);
        assert.deepEqual(compararComprasVentas({ ...base, impuesto_unico: 42702 }, conCuarentaYOcho).filas[3].detalle, [{ codigo: '48', glosa: 'Impuesto único', valor: 42702 }]);
        // Junto con otra diferencia: un solo mensaje con las dos.
        const dos = motivoParaNoGuardar({ ...base, retencion_honorarios: 0, impuesto_unico: 42702 }, propuesta);
        assert.deepEqual(dos.noCuadran, ['honorarios', 'impuesto_unico']);
    });

    test('con lo del SII, nuestro F29 da lo mismo que la propuesta (Entre Planchas 11-2026)', () => {
        const entrada = { ventas_netas: 20970085, ventas_exentas: 0, debito_fiscal: 3984319, credito_compras: 1783476,
            remanente_anterior: 1137167, utm_anterior: 68000, utm_actual: 68300, tasa_ppm: 0.125,
            honorarios_brutos: 5425906, tasa_retencion: 15.25, impuesto_unico: 0 };
        const origen = { remanenteAnterior: { fuente: 'sii', reajustado: true }, honorariosBrutos: { fuente: 'sii', retencion: 827440 } };
        const c = calcularF29({ ...entrada, ...extrasDeOrigen(origen) });
        assert.equal(c.remanente_reajustado, 1137167, 'el 504 del SII no se reajusta dos veces');
        assert.equal(c.iva_pagar, 1063676);
        assert.equal(c.ppm, 26213);
        assert.equal(c.retencion_honorarios, 827440, 'suma de cada boleta, no 15,25 % del total (827.451)');
        assert.equal(c.total_pagar, 1917329);
        // Corregido a mano: vuelve a la regla de siempre.
        const aMano = calcularF29({ ...entrada, ...extrasDeOrigen({ ...origen, honorariosBrutos: { fuente: 'manual' } }) });
        assert.equal(aMano.retencion_honorarios, 827451);
    });
});

test('ES_CARGANDO reconoce la ventana «Cargando...» del SII y nada más (MR. PASTA 11-2026)', () => {
    for (const t of ['Cargando...', 'Cargando', ' cargando… ', 'CARGANDO . . .']) assert.ok(ES_CARGANDO.test(t), t);
    for (const t of ['', 'Se han guardado tus datos', 'Cargando la aplicación', 'IMPORTANTE Cargando...']) assert.ok(!ES_CARGANDO.test(t), t);
});

test('puedeDeclararSinMovimiento: solo con TODO el F29 en $0', () => {
    const ceros = { ventas_netas: 0, debito_fiscal: 0, credito_compras: 0, total_pagar: 0 };
    assert.equal(puedeDeclararSinMovimiento(ceros), true, 'los campos que faltan cuentan como $0');
    assert.equal(puedeDeclararSinMovimiento({ ...ceros, total_pagar: '0.00' }), true);
    for (const k of ['ventas_netas', 'ventas_exentas', 'debito_fiscal', 'compras_netas', 'credito_compras', 'retencion_honorarios', 'impuesto_unico', 'ppm', 'remanente_anterior', 'anticipo_imputar', 'total_pagar']) {
        assert.equal(puedeDeclararSinMovimiento({ ...ceros, [k]: 1 }), false, k);
    }
    assert.equal(puedeDeclararSinMovimiento({ ...ceros, remanente_anterior: -3 }), false, 'negativo tampoco');
    assert.equal(puedeDeclararSinMovimiento(null), false);
    assert.equal(puedeDeclararSinMovimiento(undefined), false);
});
