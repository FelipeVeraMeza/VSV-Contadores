// ============================================================================
// TESORERÍA: la lógica pura de las mejoras de Bancos · 05-12-2026
// ----------------------------------------------------------------------------
// Sin base ni red. Lo que escribe en la base está en tesoreria.test.mjs.
// P = a favor · C = en contra.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { calzaNombre, identidadDeGlosa, identificarPagador } from '../../src/lib/pagadores.js';
import { compararMeses, destinatarioDe, directorioDeCuentas, pagosRepetidos, proponerCategoria } from '../../src/lib/egresos.js';
import { atrasadosRespectoDeSuCostumbre, fechasDeCompromiso, habitosDePago, proyectarCaja, saldoPorDia } from '../../src/lib/tesoreria.js';

describe('Quién transfirió', () => {
  test('P · empresa con el nombre cortado por el banco', () => assert.ok(calzaNombre('INVERSIONES M', 'INVERSIONES MUNDO CANINO SPA')));
  test('P · inicial y apellidos, con segundo nombre', () => assert.ok(calzaNombre('J.SALAZAR VEL', 'Juan Pablo Salazar Velásquez', true)));
  test('P · apellidos primero, y la Ñ escrita como #', () => {
    assert.ok(calzaNombre('HINCAPIE FLOR', 'Luis Hincapié Flórez', true));
    assert.ok(calzaNombre('P.MU#OZ SOTO', 'Pedro Muñoz Soto', true));
  });
  test('C · la inicial tiene que ser la del nombre', () => assert.equal(calzaNombre('R.SALAZAR VEL', 'Juan Pablo Salazar Velásquez', true), false));
  test('C · un trozo muy corto no identifica a nadie', () => {
    assert.equal(calzaNombre('SOL', 'SOLUCIONES SPA'), false);
    assert.equal(calzaNombre('A.DIA', 'Ana Díaz', true), false);
  });
  test('C · «Abono Trf Desde Otro Banco» no dice quién', () => assert.equal(identidadDeGlosa('Abono Trf Desde Otro Banco en Linea'), null));
  test('P · manda lo aprendido, después el RUT, después el nombre', () => {
    const g = 'ABONO TERCEROS 12345678-5 J.SALAZAR VEL';
    const nombres = [{ nombre: 'Juan Salazar Vélez', empresaId: 'n', persona: true }];
    const ruts = new Map([['123456785', new Set(['r'])]]);
    assert.equal(identificarPagador(g, { nombres }).via, 'nombre');
    assert.equal(identificarPagador(g, { nombres, ruts }).empresaIds[0], 'r');
    assert.equal(identificarPagador(g, { nombres, ruts, aprendidos: new Map([['J SALAZAR VEL', new Set(['a'])]]) }).via, 'aprendido');
  });
});

describe('En qué se fue la plata', () => {
  const conNombre = { descripcion: 'Transfer a V.VOLLAIRE SIL', documento: '951389631' };
  const generico = { descripcion: 'CARGO POR TRANSF DE FONDOS AUTOSERVICIO', documento: '95138963100' };
  test('P · el cargo genérico toma el nombre de la misma cuenta de destino', () => {
    assert.equal(destinatarioDe(generico, directorioDeCuentas([conNombre, generico])).nombre, 'V.VOLLAIRE SIL');
  });
  test('C · «otro banco» no trae la cuenta: queda sin destino', () => {
    assert.equal(destinatarioDe({ descripcion: 'TRASPASO FONDOS OTRO BANCO EN LINEA', documento: '1512561397' }), null);
  });
  test('P · lo que se eligió antes manda sobre la glosa', () => {
    const d = directorioDeCuentas([conNombre]);
    assert.equal(proponerCategoria(generico, { directorio: d, reglas: new Map([['V VOLLAIRE SIL', 'sueldos']]) }).categoria, 'sueldos');
    assert.equal(proponerCategoria({ descripcion: 'COMISION UNICA POR PLAN' }).categoria, 'comision');
    assert.equal(proponerCategoria({ descripcion: 'TRASPASO OTRO BANCO' }), null);
  });
  test('P · mismo proveedor y monto en 5 días se avisa; los retiros no', () => {
    const e = (id, fecha, categoria = null) => ({ id, fecha, llave: 'X', cargo: 50000, categoria });
    assert.equal(pagosRepetidos([e(1, '2026-12-01'), e(2, '2026-12-04')]).size, 2);
    assert.equal(pagosRepetidos([e(1, '2026-12-01'), e(2, '2026-12-20')]).size, 0);
    assert.equal(pagosRepetidos([e(1, '2026-12-01', 'retiro_socio'), e(2, '2026-12-02', 'retiro_socio')]).size, 0);
  });
  test('P · un mes muy por sobre el promedio queda marcado', () => {
    const r = compararMeses([['10', 100000], ['11', 100000], ['12', 300000]].map(([m, cargo]) => ({ fecha: `2026-${m}-05`, cargo, categoria: 'software' })));
    assert.equal(r.filas[0].fueraDeLoNormal, true);
  });
});

describe('La caja', () => {
  test('P · el día 31 cae en el último día de cada mes', () => {
    assert.deepEqual(fechasDeCompromiso(31, '2026-12-05', '2027-03-05'), ['2026-12-31', '2027-01-31', '2027-02-28']);
  });
  test('P · proyecta entradas, salidas y el día más bajo', () => {
    const r = proyectarCaja({
      saldo: 100, hoy: '2026-12-05', dias: 30,
      ingresos: [{ empresaId: 'a', saldo: 500, vence: '2026-12-15' }], compromisos: [{ nombre: 'Arriendo', monto: 300, dia: 10 }],
    });
    assert.deepEqual(r.minimo, { fecha: '2026-12-10', saldo: -200 });
    assert.equal(r.final, 300);
  });
  test('C · lo vencido no se cuenta como si fuera a entrar', () => {
    const r = proyectarCaja({ saldo: 0, hoy: '2026-12-05', ingresos: [{ saldo: 900, vence: '2026-10-05' }, { saldo: 50, vence: null }] });
    assert.deepEqual([r.entra, r.porRecuperar], [0, 950]);
  });
  test('P · avisa al que se pasó de SU costumbre, no al que siempre paga tarde', () => {
    const pagado = (empresaId, dia) => ['08', '09'].map((m) => ({ empresaId, emision: `2026-${m}-01`, pago: `2026-${m}-${dia}` }));
    const h = habitosDePago([...pagado('puntual', '04'), ...pagado('lento', '29')]);
    const p = ['puntual', 'lento'].map((empresaId) => ({ empresaId, emision: '2026-12-01' }));
    assert.deepEqual(atrasadosRespectoDeSuCostumbre(p, h, '2026-12-15').map((x) => x.empresaId), ['puntual']);
  });
  test('P · el saldo del día es el último real, no la última fila', () => {
    const r = saldoPorDia([{ fecha: '2026-12-01', abono: 0, cargo: 30, saldo: 70 }, { fecha: '2026-12-01', abono: 100, cargo: 0, saldo: 100 }]);
    assert.deepEqual([r[0].cierre, r[0].minimo], [70, 70]);
  });
});
