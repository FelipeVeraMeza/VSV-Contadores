// ============================================================================
// MEJORAS DEL 30-09-2026 (después de cerrar la facturación de septiembre)
// ----------------------------------------------------------------------------
//   · Dar de baja / reactivar un cliente queda en la bitácora (caso ROVIRA:
//     apareció de baja con agosto y septiembre facturados y sin rastro).
//   · El cierre del lote cuenta los cobros DEL LOTE con folio (decía «101
//     lanzadas, 0 con folio · FALTAN 101» con las 101 emitidas).
//   · El robot deja la razón social del SII en la ficha, solo si la leyó del SII.
//   · Historial: fecha de emisión en el día de Chile cuando trae hora.
//   · Pie del Cobro del Mes sin los de $0, igual que la tarjeta.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { pool, cerrar } from '../arnes.mjs';
import { updateClienteCRM } from '../../src/controllers/clientes.controllers.js';

const leer = (r) => readFile(new URL(`../../src/${r}`, import.meta.url), 'utf8');
const org = async () => (await pool.query(
  `SELECT organizacion_id FROM empresa WHERE organizacion_id IS NOT NULL
    GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1`)).rows[0].organizacion_id;

// Empresa temporal: se crea para la prueba y se borra al final, con su bitácora.
const temporal = { id: null };
after(async () => {
  if (temporal.id) {
    await pool.query(`DELETE FROM bitacora_sistema WHERE entidad = 'empresa' AND entidad_id::text = $1`, [temporal.id]);
    await pool.query(`DELETE FROM empresa WHERE id = $1`, [temporal.id]);
  }
  await cerrar();
});

describe('Dar de baja / reactivar queda registrado', () => {
  test('cada cambio de estado deja una línea en la bitácora; guardar sin cambiarlo, ninguna', async () => {
    const o = await org();
    temporal.id = randomUUID();
    await pool.query(
      `INSERT INTO empresa (id, razon_social, rut_hash, organizacion_id, activo, en_cartera)
       VALUES ($1, 'QA TEMPORAL BAJA SPA', $2, $3, true, false)`, [temporal.id, `qa-${temporal.id}`, o]);
    const llamar = async (activo) => {
      let status = 200;
      await updateClienteCRM(
        { params: { empresaId: temporal.id }, body: { activo },
          user: { rol: 'Administrador', organizacionId: o, nombre: 'QA' } },
        { status: (s) => { status = s; return { json: () => {} }; }, json: () => {} });
      return status;
    };
    const lineas = async () => (await pool.query(
      `SELECT accion FROM bitacora_sistema WHERE entidad = 'empresa' AND entidad_id::text = $1 ORDER BY created_at`,
      [temporal.id])).rows.map(r => r.accion);

    assert.equal(await llamar('De baja'), 200);
    assert.deepEqual(await lineas(), ['dar_de_baja_cliente']);
    assert.equal(await llamar('De baja'), 200);           // mismo estado: nada nuevo
    assert.deepEqual(await lineas(), ['dar_de_baja_cliente']);
    assert.equal(await llamar('Activo'), 200);
    assert.deepEqual(await lineas(), ['dar_de_baja_cliente', 'reactivar_cliente']);
  });
});

describe('Cierre del lote', () => {
  test('cuenta los cobros del lote que quedaron con folio, no los rezagados', async () => {
    const ctrl = await leer('controllers/cobros.controllers.js');
    assert.match(ctrl, /const ids = facturas\.map\(f => f\.cobroId\)\.filter\(Boolean\);/);
    assert.match(ctrl, /WHERE id = ANY\(\$1::uuid\[\]\) AND COALESCE\(TRIM\(folio\), ''\) <> ''/);
    assert.match(ctrl, /cobroId: cobroId \|\| null,/, 'las facturas del robot ya no traen su cobroId');
  });
});

describe('Robot: razón social del SII', () => {
  test('solo cuando la leyó del SII, y sin tocar tiempos', async () => {
    const robot = await leer('components/facturacion/scripts/factura_masiva.mjs');
    assert.match(robot, /razonSocialEsDelSii = true;/);
    assert.match(robot, /if \(nombreSii && razonSocialEsDelSii\)/);
    assert.match(robot, /WHERE id = \$1 AND razon_social IS DISTINCT FROM \$2/);
  });
});

describe('Historial: día correcto', () => {
  test('con hora → día de Chile; solo fecha → tal cual', async () => {
    const ui = await leer('components/facturacion/tabs/DocumentosDTE.jsx');
    const cuerpo = ui.match(/const partesFecha = \(valor\) => \{[\s\S]*?\n\};/)[0];
    const partesFecha = new Function(`${cuerpo}; return partesFecha;`)();
    assert.equal(partesFecha('2026-09-30T00:38:45.336Z').texto, '29-09-2026');   // robot, 21:38 del 29-09
    assert.equal(partesFecha('2026-08-28T00:00:00.000Z').texto, '28-08-2026');   // sincronización
    assert.deepEqual([partesFecha('2026-11-01T01:10:00Z').anio, partesFecha('2026-11-01T01:10:00Z').mes], [2026, 10]);
    assert.doesNotMatch(ui, /toLocaleDateString\('es-CL', \{ timeZone: 'UTC' \}\)/);
  });
});

describe('Cobro del Mes: pie', () => {
  test('cuenta igual que la tarjeta (sin los de $0)', async () => {
    const ui = await leer('components/facturacion/tabs/CobrosMensuales.jsx');
    // Redacción del 23-11-2026: «X de N cobros · K en $0 (no se facturan)». Los
    // de $0 siguen apartados y dichos, que es lo que cuida esta prueba.
    assert.match(ui, /const enCero = cobros\.filter\(noSeFactura\)\.length;/);
    assert.match(ui, /\{enCero > 0 \? ` · \$\{enCero\} en \$0 \(no se facturan\)` : ''\}/);
  });

  test('avisa el cupo de correos antes de emitir un lote grande', async () => {
    const ui = await leer('components/facturacion/tabs/CobrosMensuales.jsx');
    assert.match(ui, /const CUPO_DIARIO_CORREOS = 100;/);
    assert.match(ui, /seleccionadas\.filter\(it => String\(it\.correo \|\| ''\)\.trim\(\)\)\.length/);
  });
});

describe('Sesión del SII en los robots de sincronización', () => {
  test('cerrarSesionSii cierra primero la autenticación y después Mi SII', async () => {
    const { cerrarSesionSii, SII_LOGOUT_AUTENTICACION, SII_LOGOUT_MI_SII } = await import('../../src/utils/siiSesion.js');
    const visitadas = [];
    const pagina = { isClosed: () => false, goto: async (u) => { visitadas.push(u); } };
    assert.equal(await cerrarSesionSii(pagina), true);
    assert.deepEqual(visitadas, [SII_LOGOUT_AUTENTICACION, SII_LOGOUT_MI_SII]);
    // Si el SII no responde, no revienta: devuelve false.
    const caida = { isClosed: () => false, goto: async () => { throw new Error('timeout'); } };
    assert.equal(await cerrarSesionSii(caida), false);
  });

  test('los 4 cierres de sesión de sii_core terminan con el cierre real', async () => {
    for (const r of ['sii_core/sii_boleta_honorarios/sii_bhe_navegador.js', 'sii_core/sii_datos_empresa/sii_login.mjs',
                     'sii_core/sii_historial_DTE/documentos recibidos/sii_operaciones.js',
                     'sii_core/sii_registro_compra_venta/sii_navegador.js']) {
      const src = await leer(r);
      const cuerpo = src.slice(src.indexOf('export async function cerrarSesion(page)'));
      assert.match(cuerpo.slice(0, 1500), /await cerrarSesionSii\(page, \{ timeout: 8000 \}\);/, `${r} no cierra la autenticación`);
    }
  });
});

describe('Sincronización del Historial: tabla vacía', () => {
  // La función no se puede importar (el módulo arranca el robot al cargarse):
  // se toma su código y se corre con una página del SII simulada.
  const correr = async (archivo, nombreFn, pagina) => {
    // En Windows git deja los archivos con \r\n (core.autocrlf): sin normalizar,
    // '\n}\n' no aparece, la función sale vacía y la prueba falla sin motivo.
    const src = (await leer(`sii_core/sii_historial_DTE/${archivo}`)).replace(/\r\n/g, '\n');
    const ini = src.indexOf(`async function ${nombreFn}(page)`);
    const fin = src.indexOf('\n}\n', ini) + 2;
    const fn = new Function('fechaLimiteSii', 'describirRango', 'console',
      `${src.slice(ini, fin)}; return ${nombreFn};`)(
      () => new Date('2026-08-01T00:00:00'), () => 'desde agosto', { log: () => {} });
    return fn(pagina);
  };
  const paginaSinTabla = { goto: async () => {}, waitForNavigation: async () => {}, waitForSelector: async () => { throw new Error('no cargó'); }, evaluate: async () => [] };
  const paginaConFilaVieja = {
    goto: async () => {}, waitForNavigation: async () => {}, waitForSelector: async () => {},
    evaluate: async () => [{ folio: '1', fecha: '2026-07-15', documento: 'Factura Electronica' }],
  };

  for (const [archivo, fn] of [['documentos emitidos/sii_emitidos_orquestador.mjs', 'extraerTablaFoliosEmitidos'],
                               ['documentos recibidos/sii_recibidos_orquestador.mjs', 'extraerTablaFoliosRecibidos']]) {
    test(`${fn}: si la tabla no carga lo dice; si carga, no`, async () => {
      const sinTabla = await correr(archivo, fn, paginaSinTabla);
      assert.equal(sinTabla.length, 0);
      assert.equal(sinTabla.tablaNoCargo, true, 'una tabla que no cargó pasaba por «no hay folios nuevos»');
      const conTabla = await correr(archivo, fn, paginaConFilaVieja);
      assert.notEqual(conTabla.tablaNoCargo, true);
    });
  }
});

describe('Ficha del cliente y Envío de facturas', () => {
  test('la ficha muestra el F29 con su mes, con la misma regla que la lista', async () => {
    const ui = await leer('components/crm/modals/ClientDetailDrawer.jsx');
    assert.match(ui, /const f29Info = leerF29\(formData\);/);
    assert.match(ui, />\{mesF29\}: \{estadoF29\}<\/span>/);
  });

  test('«Vencidas» dice de qué meses son', async () => {
    // Desde el 21-12-2026 hay una sola pantalla: Vencidas suma todos los meses.
    const ui = await leer('components/facturacion/tabs/CobrosMensuales.jsx');
    assert.match(ui, /\{ id: 'VENCIDOS', label: 'Vencidas', title: 'Las vencidas de todos los meses/);
  });
});
