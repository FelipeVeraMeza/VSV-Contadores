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
  diaHoraChile, momentoSala, puedeCambiarHora,
} from '../../src/lib/agendaVentas.js';
import { tokenSala, reunionDeToken, enlaceSala } from '../../src/utils/salaPublica.js';
import { extraerTraspaso } from '../../src/services/whatsapp/ia.js';

// Miércoles 16-12-2026, 12:00 en Chile (horario de verano, UTC-3).
const AHORA = new Date('2026-12-16T15:00:00Z');
const HOY = '2026-12-16';

describe('Qué horas se pueden ofrecer', () => {
  const posibles = horasPosibles(AHORA);
  test('ninguna con menos de 2 horas de aviso: hoy parte a las 14:00', () => {
    const deHoy = posibles.filter((h) => h.dia === HOY).map((h) => h.hora);
    assert.equal(deHoy[0], '14:00');
    assert.equal(deHoy[1], '14:15', 'cada 15 minutos');
    assert.equal(deHoy.at(-1), '16:45', 'la última termina a las 17:00');
  });
  test('reuniones de 15 minutos, cada 15: un día completo tiene 30 horas, de 9:30 a 16:45', () => {
    assert.equal(REGLAS_AGENDA.duracionMin, 15);
    assert.equal(REGLAS_AGENDA.pasoMin, 15);
    const jueves = posibles.filter((h) => h.dia === '2026-12-17').map((h) => h.hora);
    assert.equal(jueves.length, 30);
    assert.equal(jueves[0], '09:30');
    assert.equal(jueves.at(-1), '16:45');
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
  test('una reunión de 10:00 a 10:15 saca solo esa hora', () => {
    const libres = horasLibres(posibles, [{ inicio: '2026-12-17T13:00:00Z', fin: '2026-12-17T13:15:00Z' }]);
    const jueves = libres.filter((h) => h.dia === '2026-12-17').map((h) => h.hora);
    assert.ok(!jueves.includes('10:00'));
    assert.ok(jueves.includes('09:45') && jueves.includes('10:15'));
  });
  test('una reunión del equipo de 10:10 a 11:00 tapa de 10:00 a 10:45', () => {
    const libres = horasLibres(posibles, [{ inicio: '2026-12-17T13:10:00Z', fin: '2026-12-17T14:00:00Z' }]);
    const jueves = libres.filter((h) => h.dia === '2026-12-17').map((h) => h.hora);
    for (const h of ['10:00', '10:15', '10:30', '10:45']) assert.ok(!jueves.includes(h), h);
    assert.ok(jueves.includes('09:45') && jueves.includes('11:00'));
  });
  test('para mover una reunión de 60 minutos se mira su duración', () => {
    const reglas = { ...REGLAS_AGENDA, duracionMin: 60 };
    const libres = horasLibres(horasPosibles(AHORA, reglas), [{ inicio: '2026-12-17T14:00:00Z', fin: '2026-12-17T14:15:00Z' }], 60);
    const jueves = libres.filter((h) => h.dia === '2026-12-17').map((h) => h.hora);
    assert.ok(!jueves.includes('10:15') && jueves.includes('10:00'), 'de 10:15 a 11:15 choca con la de las 11:00');
    assert.equal(jueves.at(-1), '16:00', 'la última de una hora termina a las 17:00');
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
  test('la IA sabe que la videollamada es de 15 minutos', () => {
    assert.match(textoAgendaParaIA(opciones, { hoy: HOY }), /videollamada de 15 minutos/);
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
  test('las horas de cuarto (10:15, 16:45) ahora sí', () => {
    assert.equal(p('2026-12-17', '10:15'), null);
    assert.equal(p('2026-12-17', '16:45'), null);
  });
  test('fuera de horario o fuera de la grilla de 15 minutos no', () => {
    assert.match(p('2026-12-17', '08:00'), /horario/);
    assert.match(p('2026-12-17', '17:00'), /horario/);
    assert.match(p('2026-12-17', '10:10'), /cada 15 minutos/);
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

describe('La sala de la reunión (/reunion/:token)', () => {
  const ID = '0b6f6c1e-2d3a-4c5b-9e8f-7a6b5c4d3e2f';
  const conSecreto = (fn) => {
    const antes = { s: process.env.REUNION_ENLACE_SECRETO, k: process.env.ENCRYPTION_KEY, f: process.env.FRONTEND_URL };
    process.env.REUNION_ENLACE_SECRETO = 'secreto-de-prueba';
    process.env.FRONTEND_URL = 'https://simple-pyme.cl/octopus/';
    try { return fn(); } finally {
      for (const [k, v] of [['REUNION_ENLACE_SECRETO', antes.s], ['ENCRYPTION_KEY', antes.k], ['FRONTEND_URL', antes.f]]) {
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
      }
    }
  };
  test('el token abre su reunión y el enlace es de Simple Pyme', () => conSecreto(() => {
    const t = tokenSala(ID);
    assert.equal(reunionDeToken(t), ID);
    assert.equal(enlaceSala(ID), `https://simple-pyme.cl/octopus/reunion/${t}`);
  }));
  test('un token con la firma cambiada, de otra reunión o sin firma no abre nada', () => conSecreto(() => {
    const t = tokenSala(ID);
    const otra = ID.replace(/f$/, 'e');
    assert.equal(reunionDeToken(`${otra}.${t.split('.')[1]}`), null, 'probar ids con la firma de otra no sirve');
    assert.equal(reunionDeToken(`${t.slice(0, -1)}${t.endsWith('A') ? 'B' : 'A'}`), null);
    assert.equal(reunionDeToken(ID), null);
    assert.equal(reunionDeToken('../../etc'), null);
  }));
  test('sin secreto en el servidor no hay enlace (nunca uno adivinable)', () => {
    const antes = { s: process.env.REUNION_ENLACE_SECRETO, k: process.env.ENCRYPTION_KEY };
    delete process.env.REUNION_ENLACE_SECRETO; delete process.env.ENCRYPTION_KEY;
    try {
      assert.equal(tokenSala(ID), null);
      assert.equal(enlaceSala(ID), null);
    } finally {
      if (antes.s !== undefined) process.env.REUNION_ENLACE_SECRETO = antes.s;
      if (antes.k !== undefined) process.env.ENCRYPTION_KEY = antes.k;
    }
  });
  test('la hora de Chile de la reunión', () => {
    assert.deepEqual(diaHoraChile('2026-12-17T13:00:00.000Z'), { dia: '2026-12-17', hora: '10:00' });
    assert.deepEqual(diaHoraChile('2026-07-01T14:15:00.000Z'), { dia: '2026-07-01', hora: '10:15' }, 'invierno, UTC-4');
  });
  test('la sala abre 10 minutos antes y cierra una hora después del término', () => {
    const r = { iniciaAt: '2026-12-17T13:00:00Z', duracionMin: 15, estado: 'agendada' };
    assert.equal(momentoSala(r, new Date('2026-12-17T12:49:00Z')), 'antes');
    assert.equal(momentoSala(r, new Date('2026-12-17T12:50:00Z')), 'abierta');
    assert.equal(momentoSala({ ...r, estado: 'en_curso' }, new Date('2026-12-17T13:20:00Z')), 'abierta');
    assert.equal(momentoSala(r, new Date('2026-12-17T14:15:00Z')), 'abierta');
    assert.equal(momentoSala(r, new Date('2026-12-17T14:16:00Z')), 'terminada');
    assert.equal(momentoSala({ ...r, estado: 'cancelada' }, new Date('2026-12-17T13:00:00Z')), 'cancelada');
    assert.equal(momentoSala({ ...r, estado: 'terminada' }, new Date('2026-12-17T13:05:00Z')), 'terminada');
  });
  test('la hora se puede cambiar hasta que empieza, y solo si está agendada', () => {
    const r = { iniciaAt: '2026-12-17T13:00:00Z', estado: 'agendada' };
    assert.equal(puedeCambiarHora(r, new Date('2026-12-17T12:59:00Z')), true);
    assert.equal(puedeCambiarHora(r, new Date('2026-12-17T13:00:00Z')), false);
    assert.equal(puedeCambiarHora({ ...r, estado: 'en_curso' }, new Date('2026-12-17T12:00:00Z')), false);
    assert.equal(puedeCambiarHora({ ...r, estado: 'cancelada' }, new Date('2026-12-17T12:00:00Z')), false);
  });
});
