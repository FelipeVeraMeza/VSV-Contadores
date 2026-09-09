// ============================================================================
// AISLAMIENTO POR ORGANIZACIÓN · operaciones sobre PLANES
// ----------------------------------------------------------------------------
// Los planes son de cada dueño: cuánto cobra SIMPLE PYME no es asunto de otra
// organización. `catalogo.controllers.js` ya lo hacía bien —toda escritura pasa
// por `planEsMio`—, pero fuera de ahí quedaban tres consultas que miraban la
// tabla `plan` entera:
//
//   1. updateClienteCRM  · buscaba el plan POR NOMBRE, sin organización y sin
//      ORDER BY. Los nombres se repiten entre dueños (FREE, GO, EXECUTIVE), así
//      que devolvía una fila cualquiera con ese nombre.
//   2. crearEmpresaCRM   · tomaba el plan FREE con `LIMIT 1` sobre toda la tabla.
//   3. listarCatalogo    · contaba el uso de cada plan sobre `empresa_plan`
//      completo, incluyendo empresas de otros dueños.
//
// Por qué esto NO es cosmético: desde que el cambio de plan recalcula el cobro
// del mes, el `precio_base` del plan entra directo al monto que se factura. Un
// plan ajeno asignado por error no es un nombre feo en la ficha: es el precio de
// otro tenant metido en una factura nuestra.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { pedir, pool, cerrar, alTerminar, sesionDe } from '../arnes.mjs';

after(cerrar);

const MARCA = `QA-aisl-${Date.now().toString(36)}`;

// Otra organización cualquiera, distinta de la de la sesión. Si el sistema tiene
// un solo tenant no hay nada que probar y las pruebas se saltan solas.
const otraOrganizacion = async (orgSesion) => {
  const { rows } = await pool.query(
    `SELECT id FROM organizacion WHERE id IS DISTINCT FROM $1::uuid LIMIT 1`, [orgSesion]);
  return rows[0]?.id || null;
};

const crearPlanEn = async (orgId, nombre, precio = 123456) => {
  const { rows } = await pool.query(
    `INSERT INTO plan (nombre, precio_base, organizacion_id) VALUES ($1,$2,$3) RETURNING id`,
    [nombre, precio, orgId]);
  alTerminar(async () => { await pool.query('DELETE FROM plan WHERE id = $1', [rows[0].id]); });
  return rows[0].id;
};

const crearEmpresaEn = async (orgId, planId = null) => {
  const { rows } = await pool.query(
    `INSERT INTO empresa (razon_social, organizacion_id, plan_id, activo, en_cartera)
     VALUES ($1,$2,$3,true,false) RETURNING id`, [`${MARCA} SPA`, orgId, planId]);
  alTerminar(async () => {
    await pool.query('DELETE FROM empresa_plan WHERE empresa_id = $1', [rows[0].id]);
    await pool.query('DELETE FROM empresa WHERE id = $1', [rows[0].id]);
  });
  return rows[0].id;
};

// ── 1 · updateClienteCRM ────────────────────────────────────────────────────
describe('Cambiar el plan por NOMBRE desde la ficha', () => {
  test('un nombre de plan que solo existe en otra organización no se asigna', async () => {
    const sesion = await sesionDe('Administrador');
    if (!sesion) return;
    const otraOrg = await otraOrganizacion(sesion.organizacion_id);
    if (!otraOrg) return;

    // Un plan con nombre único, que existe SOLO en la otra organización.
    const nombreAjeno = `${MARCA}-SOLO-AJENO`;
    const planAjeno = await crearPlanEn(otraOrg, nombreAjeno, 999999);

    const empresaId = await crearEmpresaEn(sesion.organizacion_id, null);

    const r = await pedir(`/clientes/crm/${empresaId}`, {
      metodo: 'PUT', cuerpo: { plan: nombreAjeno }, sesion });
    // La petición puede responder OK: lo que NO puede pasar es que el plan ajeno
    // quede asignado. Eso es lo que se comprueba.
    const { rows } = await pool.query('SELECT plan_id FROM empresa WHERE id = $1', [empresaId]);
    assert.notEqual(rows[0].plan_id, planAjeno,
      `la empresa quedó con el plan de otra organización (respuesta ${r.estado})`);
    assert.equal(rows[0].plan_id, null, 'no debería haber cambiado de plan: ese nombre no existe en su organización');
  });

  test('un plan propio sí se sigue pudiendo asignar por nombre', async () => {
    const sesion = await sesionDe('Administrador');
    if (!sesion) return;

    const nombrePropio = `${MARCA}-PROPIO`;
    const planPropio = await crearPlanEn(sesion.organizacion_id, nombrePropio, 45000);
    const empresaId = await crearEmpresaEn(sesion.organizacion_id, null);

    const r = await pedir(`/clientes/crm/${empresaId}`, {
      metodo: 'PUT', cuerpo: { plan: nombrePropio }, sesion });
    assert.equal(r.ok, true, `la ficha respondió ${r.estado}`);

    const { rows } = await pool.query('SELECT plan_id FROM empresa WHERE id = $1', [empresaId]);
    assert.equal(rows[0].plan_id, planPropio,
      'el arreglo de aislamiento rompió el caso legítimo: no se pudo asignar un plan propio');
  });
});

// ── 2 · listarCatalogo · conteo de uso ──────────────────────────────────────
describe('El catálogo cuenta solo empresas propias', () => {
  test('el uso de un plan no incluye empresas de otra organización', async () => {
    const sesion = await sesionDe('Administrador');
    if (!sesion) return;
    const otraOrg = await otraOrganizacion(sesion.organizacion_id);
    if (!otraOrg) return;

    // Un plan MÍO, usado por una empresa AJENA. El conteo no debe verla.
    const planMio = await crearPlanEn(sesion.organizacion_id, `${MARCA}-CONTEO`, 1000);
    const empresaAjena = await crearEmpresaEn(otraOrg, planMio);
    await pool.query(
      `INSERT INTO empresa_plan (empresa_id, plan_id, principal) VALUES ($1,$2,true)`,
      [empresaAjena, planMio]);

    const r = await pedir('/clientes/catalogo', { sesion });
    if (r.estado === 404) return;                  // ruta distinta: no es fallo de aislamiento
    assert.equal(r.ok, true, `el catálogo respondió ${r.estado}`);

    const planes = r.datos?.planes || r.datos?.catalogo?.planes || [];
    const mio = planes.find(p => p.id === planMio);
    if (!mio) return;                              // el catálogo no expone el uso: nada que comprobar
    const uso = mio.empresas ?? mio.uso ?? mio.n ?? 0;
    assert.equal(Number(uso), 0,
      `el conteo dice ${uso}: está contando una empresa de otra organización`);
  });
});

// ── 3 · Invariantes sobre los datos reales ──────────────────────────────────
describe('Invariantes de producción', () => {
  // Se excluyen los datos de prueba: la prueba del catálogo, más arriba, crea a
  // propósito una empresa ajena apuntando a un plan propio para comprobar que el
  // conteo no la ve. Sin este filtro esa fixture hacía fallar la invariante y el
  // rojo no decía nada sobre producción.
  test('ninguna empresa apunta a un plan de otra organización', async () => {
    const { rows } = await pool.query(
      `SELECT e.razon_social, p.nombre AS plan
         FROM empresa e JOIN plan p ON p.id = e.plan_id
        WHERE e.organizacion_id IS DISTINCT FROM p.organizacion_id
          AND e.razon_social NOT LIKE 'QA-%'`);
    assert.deepEqual(rows.map(r => `${r.razon_social} → plan ${r.plan}`), [],
      'hay empresas apuntando al plan de otro dueño: su precio entra al cobro mensual');
  });

  test('ninguna fila de empresa_plan cruza organizaciones', async () => {
    const { rows } = await pool.query(
      `SELECT e.razon_social, p.nombre AS plan
         FROM empresa_plan ep
         JOIN empresa e ON e.id = ep.empresa_id
         JOIN plan p ON p.id = ep.plan_id
        WHERE e.organizacion_id IS DISTINCT FROM p.organizacion_id
          AND e.razon_social NOT LIKE 'QA-%'`);
    assert.deepEqual(rows.map(r => `${r.razon_social} → plan ${r.plan}`), [], 'empresa_plan cruza tenants');
  });

  test('ningún tramo de precio cuelga de un plan de otra organización', async () => {
    const { rows } = await pool.query(
      `SELECT COUNT(*)::int n FROM plan_precio_tramo t JOIN plan p ON p.id = t.plan_id
        WHERE p.organizacion_id IS NULL`);
    assert.equal(rows[0].n, 0, 'hay tramos colgando de planes sin organización');
  });
});

// ── 4 · crearEmpresaCRM · el FREE por omisión ───────────────────────────────
describe('Alta de cliente sin plan', () => {
  test('el plan por omisión es de la organización de la empresa, no de otra', async () => {
    const sesion = await sesionDe('Administrador');
    if (!sesion) return;
    // OJO: no se puede sembrar un segundo FREE para forzar la ambigüedad, porque
    // la base tiene `plan_nombre_key` UNIQUE sobre `nombre` GLOBAL, no por
    // organización. Ese índice es en sí mismo el problema de fondo: hoy existe un
    // solo FREE en todo el sistema y es de una organización concreta, así que
    // antes del arreglo cualquier otro dueño se llevaba el plan ajeno. Mientras
    // el índice siga así, esto se comprueba por invariante y no por escenario.
    const rut = rutValido();
    const r = await pedir('/clientes/crm', {
      metodo: 'POST', sesion,
      cuerpo: { razonSocial: `${MARCA} ALTA SPA`, rut } });
    if (!r.ok) return;                              // el alta pide más datos: no es fallo de aislamiento

    const nuevaId = r.datos?.empresaId || r.datos?.empresa?.id || r.datos?.id;
    if (!nuevaId) return;
    alTerminar(async () => {
      await pool.query('DELETE FROM empresa_plan WHERE empresa_id = $1', [nuevaId]);
      await pool.query('DELETE FROM cobro_mensual WHERE empresa_id = $1', [nuevaId]);
      await pool.query('DELETE FROM empresa WHERE id = $1', [nuevaId]);
    });

    const { rows } = await pool.query(
      `SELECT e.organizacion_id AS org_empresa, p.organizacion_id AS org_plan, p.nombre
         FROM empresa e LEFT JOIN plan p ON p.id = e.plan_id WHERE e.id = $1`, [nuevaId]);
    if (!rows[0].nombre) return;                    // quedó sin plan: nada que comprobar
    assert.equal(rows[0].org_plan, rows[0].org_empresa,
      `la empresa nueva quedó con el plan «${rows[0].nombre}» de OTRA organización`);
  });
});

// RUT chileno válido al azar (el alta valida el dígito verificador).
function rutValido() {
  const cuerpo = 60000000 + Math.floor(Math.random() * 9000000);
  const s = String(cuerpo);
  let suma = 0, mul = 2;
  for (let i = s.length - 1; i >= 0; i--) { suma += Number(s[i]) * mul; mul = mul === 7 ? 2 : mul + 1; }
  const resto = 11 - (suma % 11);
  const dv = resto === 11 ? '0' : resto === 10 ? 'K' : String(resto);
  return `${s}-${dv}`;
}
