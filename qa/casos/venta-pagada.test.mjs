// ============================================================================
// PAGÓ → CLIENTE · QUÉ SIGUE EN CADA SERVICIO · 16-12-2026
// Lo puro de src/lib/ventaPagada.js. Sin base ni red:
//   node --test qa/casos/venta-pagada.test.mjs
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  grupoDeCodigo, gruposPagados, mensajePagoRecibido, notaClienteNuevo, motivoTareaPago, QUE_SIGUE,
} from '../../src/lib/ventaPagada.js';

describe('Qué se pagó', () => {
  test('cada código del tarifario cae en su grupo', () => {
    assert.equal(grupoDeCodigo('formaliza'), 'creacion');
    assert.equal(grupoDeCodigo('giro_extra'), 'creacion');
    assert.equal(grupoDeCodigo('go_2'), 'contabilidad');
    assert.equal(grupoDeCodigo('emprendedor'), 'contabilidad');
    assert.equal(grupoDeCodigo('executive_5'), 'contabilidad');
    assert.equal(grupoDeCodigo('paquete_oficina_patente'), 'oficina_virtual');
    assert.equal(grupoDeCodigo('modificacion_spa'), 'modificacion');
    assert.equal(grupoDeCodigo('algo_raro'), 'otro');
  });
  test('sin repetir y en el orden en que se hacen: primero la empresa, después lo demás', () => {
    const g = gruposPagados([{ codigo: 'go_1' }, { codigo: 'patente' }, { codigo: 'formaliza' }, { codigo: 'firma' }, { codigo: 'oficina_virtual' }]);
    assert.deepEqual(g, ['creacion', 'oficina_virtual', 'patente', 'contabilidad']);
  });
  test('sin detalle (pago viejo o hecho a mano) → «otro», no se cae', () => {
    assert.deepEqual(gruposPagados(undefined), ['otro']);
    assert.deepEqual(gruposPagados([{ codigo: 'x' }, { codigo: 'rrhh' }]), ['rrhh']);
  });
});

describe('Lo que le llega al cliente', () => {
  const opciones = [
    { dia: '2026-12-17', hora: '10:00', etiqueta: 'mañana jueves 17 de diciembre a las 10:00' },
    { dia: '2026-12-18', hora: '15:00', etiqueta: 'viernes 18 de diciembre a las 15:00' },
  ];
  test('monto, «ya eres cliente», qué sigue por servicio y las horas de la reunión de inicio', () => {
    const m = mensajePagoRecibido({ monto: 119000, grupos: ['creacion'], opciones, enlaceAgendar: 'https://simple-pyme.cl/octopus/agendar' });
    assert.match(m, /^¡Recibimos tu pago de \$119\.000! Gracias, ya eres cliente de Simple Pyme\./);
    assert.match(m, /• Creación de tu empresa:/);
    assert.match(m, /videollamada de inicio de 15 minutos/);
    assert.match(m, /- mañana jueves 17 de diciembre a las 10:00\n- viernes 18 de diciembre a las 15:00/);
    assert.match(m, /elígela acá: https:\/\/simple-pyme\.cl\/octopus\/agendar/);
  });
  test('sin horas libres: se le dice que lo coordinamos (y el enlace para elegir)', () => {
    const m = mensajePagoRecibido({ monto: 35700, grupos: ['contabilidad'], opciones: [], enlaceAgendar: 'https://x/agendar' });
    assert.match(m, /Te escribimos para coordinar la videollamada de inicio, o si prefieres elige la hora acá: https:\/\/x\/agendar/);
    assert.doesNotMatch(m, /¿Te acomoda/);
  });
  test('no promete plazos ni pide claves por el chat', () => {
    for (const g of Object.values(QUE_SIGUE)) {
      assert.doesNotMatch(g.cliente, /\d+\s*(días|horas|semanas)/i, g.nombre);
    }
    assert.match(QUE_SIGUE.contabilidad.cliente, /nunca por este chat/);
  });
});

describe('Lo que le queda al equipo', () => {
  test('la nota dice cuánto pagó, qué compró y qué hacer', () => {
    const n = notaClienteNuevo({ monto: 202300, asunto: 'Formaliza tu Pyme + Oficina virtual', orden: 'WA-1', grupos: ['creacion', 'oficina_virtual'] });
    assert.match(n, /Pagó \$202\.300 por Flow \(orden WA-1\)/);
    assert.match(n, /Compró: Formaliza tu Pyme \+ Oficina virtual/);
    assert.match(n, /• Creación:/);
    assert.match(n, /• Oficina virtual:/);
    assert.match(n, /Pagos por aprobar/);
  });
  test('el motivo de la tarea cabe en el título', () => {
    const m = motivoTareaPago({ monto: 273700, grupos: ['creacion', 'oficina_virtual', 'patente', 'contabilidad'] });
    assert.ok(`Llamar a Juana Pérez: ${m}`.length <= 200, m);
    assert.match(m, /ya es cliente/);
  });
});
