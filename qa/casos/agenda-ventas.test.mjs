// ============================================================================
// AGENDA DE VENTAS · LA IA AGENDA Y LA LANDING /agendar · 16-12-2026
// ----------------------------------------------------------------------------
// Lo puro de src/lib/agendaVentas.js: qué horas se ofrecen, cómo se lee la
// marca [[AGENDAR]] y qué se acepta desde la landing. Sin base ni red:
//   node --test qa/casos/agenda-ventas.test.mjs
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  horasPosibles, horasLibres, opcionesParaChat, leerMarcaAgendar, problemaDeHora, etiquetaHorario,
  textoAgendaParaIA, validarReservaPublica, movilChileno, agruparPorDia, diasHabiles, REGLAS_AGENDA,
} from '../../src/lib/agendaVentas.js';
import { extraerTraspaso } from '../../src/services/whatsapp/ia.js';

// Miércoles 16-12-2026, 12:00 en Chile (horario de verano, UTC-3).
const AHORA = new Date('2026-12-16T15:00:00Z');
const HOY = '2026-12-16';

describe('Qué horas se pueden ofrecer', () => {
  const posibles = horasPosibles(AHORA);
  test('ninguna con menos de 2 horas de aviso: hoy parte a las 14:00', () => {
    const deHoy = posibles.filter((h) => h.dia === HOY).map((h) => h.hora);
    assert.equal(deHoy[0], '14:00');
    assert.equal(deHoy.at(-1), '16:30', 'la última termina a las 17:00');
  });
  test('un día completo tiene 15 horas, de 9:30 a 16:30', () => {
    const jueves = posibles.filter((h) => h.dia === '2026-12-17').map((h) => h.hora);
    assert.equal(jueves.length, 15);
    assert.equal(jueves[0], '09:30');
  });
  test('sin sábados, domingos ni el 25 de diciembre', () => {
    const dias = new Set(posibles.map((h) => h.dia));
    for (const d of ['2026-12-19', '2026-12-20', '2026-12-25']) assert.ok(!dias.has(d), d);
    assert.equal(diasHabiles(HOY).length, REGLAS_AGENDA.diasHabiles);
  });
  test('la hora se guarda en Chile: 10:00 del jueves es 13:00 UTC en verano', () => {
    const h = posibles.find((x) => x.dia === '2026-12-17' && x.hora === '10:00');
    assert.equal(h.iniciaAt, '2026-12-17T13:00:00.000Z');
  });
});

describe('Qué está libre', () => {
  const posibles = horasPosibles(AHORA);
  test('una reunión de 10:00 a 10:30 saca solo esa hora', () => {
    const libres = horasLibres(posibles, [{ inicio: '2026-12-17T13:00:00Z', fin: '2026-12-17T13:30:00Z' }]);
    const jueves = libres.filter((h) => h.dia === '2026-12-17').map((h) => h.hora);
    assert.ok(!jueves.includes('10:00'));
    assert.ok(jueves.includes('09:30') && jueves.includes('10:30'));
  });
  test('una reunión de 10:15 a 11:00 tapa las 10:00 y las 10:30', () => {
    const libres = horasLibres(posibles, [{ inicio: '2026-12-17T13:15:00Z', fin: '2026-12-17T14:00:00Z' }]);
    const jueves = libres.filter((h) => h.dia === '2026-12-17').map((h) => h.hora);
    assert.ok(!jueves.includes('10:00') && !jueves.includes('10:30'));
    assert.ok(jueves.includes('11:00'));
  });
});

describe('Lo que se le ofrece en el chat', () => {
  const opciones = opcionesParaChat(horasPosibles(AHORA), 3);
  test('tres horas, en días distintos', () => {
    assert.equal(opciones.length, 3);
    assert.equal(new Set(opciones.map((o) => o.dia)).size, 3);
  });
  test('alterna tarde y mañana, con horas redondas', () => {
    // Hoy solo queda la tarde; mañana se ofrece en la mañana; el viernes, tarde.
    assert.deepEqual(opciones.map((o) => `${o.dia} ${o.hora}`), ['2026-12-16 15:00', '2026-12-17 10:00', '2026-12-18 15:00']);
  });
  test('el bloque para la IA trae cada hora con su código exacto', () => {
    const t = textoAgendaParaIA(opciones, { hoy: HOY });
    assert.match(t, /Hoy es miércoles 16 de diciembre\./);
    assert.match(t, /- mañana jueves 17 de diciembre a las 10:00 → código 2026-12-17 10:00/);
    assert.match(t, /Ofrece solo estas horas/);
  });
  test('sin horas libres, la IA deja la solicitud', () => {
    assert.match(textoAgendaParaIA([]), /no hay horas libres.*PASAR: reunión/);
  });
  test('la etiqueta se lee como la diría una persona', () => {
    assert.equal(etiquetaHorario({ dia: '2026-12-18', hora: '15:00' }, HOY), 'viernes 18 de diciembre a las 15:00');
    assert.equal(etiquetaHorario({ dia: HOY, hora: '15:00' }, HOY), 'hoy miércoles 16 de diciembre a las 15:00');
  });
});

describe('La marca [[AGENDAR]]', () => {
  test('se lee con su motivo y el cliente no la ve', () => {
    const r = extraerTraspaso('Perfecto, te la dejo agendada.\n[[AGENDAR: 2026-12-17 10:00 | revisar contabilidad de su SpA]]');
    assert.deepEqual(r.agendar, { dia: '2026-12-17', hora: '10:00', motivo: 'revisar contabilidad de su SpA' });
    assert.equal(r.texto, 'Perfecto, te la dejo agendada.');
  });
  test('sin motivo, o con la hora de un dígito, igual se lee', () => {
    assert.deepEqual(leerMarcaAgendar('[[AGENDAR: 2026-12-17 9:30]]'), { dia: '2026-12-17', hora: '09:30', motivo: 'conocer los servicios' });
  });
  test('una marca mal escrita no agenda nada', () => {
    assert.equal(leerMarcaAgendar('[[AGENDAR: el martes a las 10 | x]]'), null);
    assert.equal(leerMarcaAgendar('Te ofrezco el jueves a las 10:00'), null);
  });
});

describe('El servidor revisa la hora antes de agendar', () => {
  const p = (dia, hora) => problemaDeHora({ dia, hora }, AHORA);
  test('una hora válida pasa', () => assert.equal(p('2026-12-17', '10:00'), null));
  test('fin de semana y feriado no', () => {
    assert.match(p('2026-12-19', '10:00'), /lunes a viernes/);
    assert.match(p('2026-12-25', '10:00'), /lunes a viernes/);
  });
  test('fuera de horario o fuera de la grilla de 30 minutos no', () => {
    assert.match(p('2026-12-17', '08:00'), /horario/);
    assert.match(p('2026-12-17', '16:45'), /horario/);
    assert.match(p('2026-12-17', '10:15'), /horario/);
  });
  test('con menos de 2 horas de aviso no', () => assert.match(p(HOY, '13:00'), /aviso/));
  test('una fecha inventada no', () => assert.match(p('2026-02-30', '10:00'), /no es válida/));
});

describe('Lo que se acepta desde la landing', () => {
  const base = { nombre: 'Juana Pérez', telefono: '+56 9 8765 4321', correo: 'Juana@Correo.cl', servicio: 'contabilidad', iniciaAt: '2026-12-17 10:00', mensaje: '  tengo una  SpA ' };
  test('datos buenos quedan limpios', () => {
    const r = validarReservaPublica(base);
    assert.equal(r.ok, true);
    assert.equal(r.datos.telefono, '987654321');
    assert.equal(r.datos.correo, 'juana@correo.cl');
    assert.equal(r.datos.servicio.nombre, 'Contabilidad mensual');
    assert.equal(r.datos.mensaje, 'tengo una SpA');
    assert.deepEqual([r.datos.dia, r.datos.hora], ['2026-12-17', '10:00']);
  });
  test('la trampa para robots corta el envío', () => assert.equal(validarReservaPublica({ ...base, sitio: 'x' }).ok, false));
  test('teléfono: solo un celular chileno', () => {
    assert.equal(movilChileno('56987654321'), '987654321');
    assert.equal(movilChileno('22345678'), null, 'un fijo de 8 dígitos no pasa (le llegaría a otro)');
    assert.equal(validarReservaPublica({ ...base, telefono: '123' }).ok, false);
  });
  test('sin servicio, sin hora o con un correo malo no pasa', () => {
    assert.equal(validarReservaPublica({ ...base, servicio: 'x' }).ok, false);
    assert.equal(validarReservaPublica({ ...base, iniciaAt: '' }).ok, false);
    assert.equal(validarReservaPublica({ ...base, correo: 'no-es-correo' }).ok, false);
  });
  test('el correo es opcional', () => assert.equal(validarReservaPublica({ ...base, correo: '' }).ok, true));
  test('la grilla agrupa por día con nombre y fecha', () => {
    const g = agruparPorDia(horasPosibles(AHORA), HOY);
    assert.equal(g[0].nombre, 'Hoy');
    assert.equal(g[1].nombre, 'Mañana');
    assert.equal(g[1].fecha, '17 de diciembre');
    assert.equal(g[2].nombre, 'Viernes');
  });
});
