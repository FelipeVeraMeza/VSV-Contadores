// ============================================================================
// PROSPECTOS · el embudo, revivir y el seguimiento · 08-12-2026
// ----------------------------------------------------------------------------
// docs/prospectos-requerimientos.md. Línea base del 08-12-2026: 81 prospectos
// abiertos, 81 atrasados, 0 notas escritas por una persona, 54 que volvieron a
// escribir por WhatsApp sin que nadie lo viera, 133 perdidos (128 «dejaron de
// contestar»), dos botones «Convertir» que hacían cosas distintas.
//
// Sin red ni base: funciones puras, dependencias falsas y la forma del código.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as E from '../../src/lib/embudoProspectos.js';
import { avisarRespuesta, pasadaDiaria, textoResumen } from '../../src/services/prospectos/seguimiento.js';

const fuente = (r) => readFile(new URL(`../../${r}`, import.meta.url), 'utf8');
const HOY = '2026-12-08'; // martes

describe('Etapas del embudo (decididas el 08-12-2026)', () => {
  test('E01 · las seis etapas, en orden', () => {
    assert.deepEqual(E.ETAPAS, ['Nuevo', 'Contactado', 'Propuesta enviada', 'Negociando', 'Ganado', 'Perdido']);
  });
  test('E02 · los nombres antiguos de la base se leen como los nuevos', () => {
    assert.equal(E.etapaDe({ estado: 'prospecto', estadoComercial: 'Por contactar' }), 'Nuevo');
    assert.equal(E.etapaDe({ estado: 'prospecto', estadoComercial: 'En conversación' }), 'Contactado');
    assert.equal(E.etapaDe({ estado: 'prospecto', estado_comercial: 'Reunión' }), 'Negociando');
    assert.equal(E.etapaDe({ estado: 'prospecto', estadoComercial: '' }), 'Nuevo');
    assert.equal(E.etapaDe({ estado: 'prospecto', estadoComercial: 'Propuesta enviada' }), 'Propuesta enviada');
  });
  test('E03 · el estado manda: activo = Ganado; perdido o inactivo = Perdido', () => {
    assert.equal(E.etapaDe({ estado: 'activo', estadoComercial: 'Nuevo' }), 'Ganado');
    assert.equal(E.etapaDe({ estado: 'perdido', estadoComercial: 'Negociando' }), 'Perdido');
    assert.equal(E.etapaDe({ estado: 'inactivo' }), 'Perdido');
  });
  test('E04 · lo automático solo avanza y nunca toca Ganado ni Perdido', () => {
    assert.equal(E.avanza('Nuevo', 'Contactado'), true);
    assert.equal(E.avanza('En conversación', 'Propuesta enviada'), true);
    assert.equal(E.avanza('Propuesta enviada', 'Contactado'), false, 'retrocedió');
    assert.equal(E.avanza('Ganado', 'Propuesta enviada'), false);
    assert.equal(E.avanza('Perdido', 'Contactado'), false);
    assert.equal(E.avanza(null, 'Contactado'), true, 'sin etapa = Nuevo');
  });
});

describe('Motivos de pérdida (#53)', () => {
  test('M01 · lista cerrada, con «No responde» primero', () => {
    assert.equal(E.MOTIVOS_PERDIDA[0], 'No responde');
    assert.ok(E.MOTIVOS_PERDIDA.includes('Ya tiene contador'));
  });
  test('M02 · se guarda «Motivo · detalle» y se vuelve a leer igual', () => {
    const t = E.textoMotivo('Precio', 'le pareció caro el plan');
    assert.equal(t, 'Precio · le pareció caro el plan');
    assert.deepEqual(E.leerMotivo(t), { motivo: 'Precio', detalle: 'le pareció caro el plan' });
  });
  test('M03 · lo viejo de la base: «dejaron de contestar» es No responde; «Cambio manual» es Sin motivo', () => {
    assert.equal(E.leerMotivo('dejaron de contestar').motivo, 'No responde');
    assert.equal(E.leerMotivo('Cambio manual').motivo, 'Sin motivo');
    assert.equal(E.leerMotivo('se fue con otro estudio').motivo, 'Otro');
  });
  test('M04 · un motivo inventado se guarda como «Otro»', () => {
    assert.equal(E.textoMotivo('Cualquier cosa', ''), 'Otro');
  });
});

describe('Intentos de contacto, tope y regla de 3 (#4–#8)', () => {
  test('I01 · el intento se guarda con un título que se vuelve a leer', () => {
    const t = E.tituloIntento('whatsapp', 'no_contesta');
    assert.equal(t, 'Intento · WhatsApp · No contesta');
    assert.deepEqual(E.leerIntento(t), { canal: 'whatsapp', resultado: 'no_contesta' });
    assert.equal(E.leerIntento('Llamar a Marleny'), null);
  });
  test('I02 · tope de 25 WhatsApp por día (decisión del 08-12)', () => assert.equal(E.TOPE_REACTIVACION_DIA, 25));
  test('I03 · 3 intentos sin respuesta en la ventana → se PROPONE perder', () => {
    assert.equal(E.proponerPerdida({ intentosSinRespuesta: 2 }), false);
    assert.equal(E.proponerPerdida({ intentosSinRespuesta: 3, primerIntentoAt: '2026-12-01' }), true);
  });
  test('I04 · si escribió después del primer intento, no se propone', () => {
    assert.equal(E.proponerPerdida({ intentosSinRespuesta: 3, primerIntentoAt: '2026-12-01T10:00:00Z', ultimaRespuestaAt: '2026-12-03T10:00:00Z' }), false);
  });
});

describe('Qué necesita y el nombre (#20, #27, #80, #81)', () => {
  test('N01 · EL CASO DEL 08-12: el texto automático no es una necesidad', () => {
    const p = { necesidad: null, observaciones: 'Escribió por primera vez al WhatsApp «mati personal».' };
    assert.equal(E.necesidadVisible(p), '');
    assert.equal(E.esTextoAutomatico(p.observaciones), true);
  });
  test('N02 · la necesidad real se muestra; si falta, la primera línea de observaciones', () => {
    assert.equal(E.necesidadVisible({ necesidad: 'Contabilidad mensual' }), 'Contabilidad mensual');
    assert.equal(E.necesidadVisible({ observaciones: 'Necesita: inicio de actividades\notra cosa' }), 'inicio de actividades');
  });
  test('N03 · los apodos de WhatsApp se marcan; los nombres reales no', () => {
    for (const n of ['MAS', 'La Pam! 💜💚', '(sin nombre)', '', 'shk ★ 9 ★', 'modulo2002vicencio']) assert.equal(E.pareceApodo(n), true, n);
    for (const n of ['Raúl Ahumada Pulgar', 'Franchesca', 'Victor', 'Martin Ravanal']) assert.equal(E.pareceApodo(n), false, n);
  });
  test('N04 · iniciales sin emojis y un color estable por persona', () => {
    assert.equal(E.iniciales('Raúl Ahumada Pulgar'), 'RP');
    assert.equal(E.iniciales('La Pam! 💜💚'), 'LP');
    assert.equal(E.iniciales(''), '?');
    assert.deepEqual(E.colorDe('Raúl'), E.colorDe('Raúl'));
  });
});

describe('Teléfono (#25)', () => {
  test('T01 · 56998916410 → +56 9 9891 6410', () => {
    assert.equal(E.formatearTelefono('56998916410'), '+56 9 9891 6410');
    assert.equal(E.formatearTelefono('998916410'), '+56 9 9891 6410');
    assert.equal(E.formatearTelefono('+56 2 2345 6789'), '+56 2 2345 6789');
    assert.equal(E.formatearTelefono('123'), '123', 'lo raro queda como estaba');
  });
});

describe('Fechas: agrupar, días hábiles y repartir (#11, #32, #62)', () => {
  test('F01 · grupos de la columna «Contactar»', () => {
    assert.equal(E.grupoContacto('2026-12-08', HOY), 'hoy');
    assert.equal(E.grupoContacto('2026-10-23T03:00:00.000Z', HOY), 'atrasado');
    assert.equal(E.grupoContacto('2026-12-12', HOY), 'semana');
    assert.equal(E.grupoContacto('2027-01-20', HOY), 'despues');
    assert.equal(E.grupoContacto(null, HOY), 'sin_fecha');
  });
  test('F02 · «mañana», «en 3 días» y «próxima semana» caen en día hábil', () => {
    assert.equal(E.fechaRapida('hoy', HOY), '2026-12-08');
    assert.equal(E.fechaRapida('manana', '2026-12-11'), '2026-12-14', 'viernes + 1 = lunes');
    assert.equal(E.fechaRapida('3d', HOY), '2026-12-11');
    assert.equal(E.fechaRapida('semana', HOY), '2026-12-15');
    assert.equal(E.fechaRapida('2026-12-20', HOY), '2026-12-20');
    assert.equal(E.fechaRapida('cualquiera', HOY), null);
  });
  test('F03 · EL CASO DEL 08-12: 81 atrasados repartidos de a 8 en días hábiles', () => {
    const f = E.repartirFechas(81, HOY, 8);
    assert.equal(f.length, 81);
    assert.equal(f[0], '2026-12-08');
    assert.equal(f.filter((d) => d === '2026-12-08').length, 8);
    for (const d of f) assert.ok(![0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay()), `cae en fin de semana: ${d}`);
    assert.equal(new Set(f).size, 11, '81 / 8 = 11 días');
  });
  test('F04 · los feriados se saltan', () => {
    assert.equal(E.diaHabil('2026-12-25', ['2026-12-25']), '2026-12-28');
  });
});

describe('Temperatura, revivir y resumen (#1, #23, #29)', () => {
  test('R01 · respondió hace 1 día = caliente; hace 10 = tibio; hace 40 = frío', () => {
    assert.equal(E.temperatura({ ultimaRespuestaAt: '2026-12-07', etapa: 'Nuevo' }, HOY), 'caliente');
    assert.equal(E.temperatura({ ultimaRespuestaAt: '2026-11-28', etapa: 'Nuevo' }, HOY), 'tibio');
    assert.equal(E.temperatura({ ultimaRespuestaAt: '2026-10-29', etapa: 'Nuevo' }, HOY), 'frio');
    assert.equal(E.temperatura({ ultimaRespuestaAt: '2026-12-03', etapa: 'Propuesta enviada' }, HOY), 'caliente');
    assert.equal(E.temperatura({ etapa: 'Ganado' }, HOY), null);
  });
  test('R02 · quien escribió después de entrar va antes que quien nunca volvió', () => {
    const volvio = { nombre: 'Raúl Ahumada', createdAt: '2026-10-23', ultimaRespuestaAt: '2026-11-30' };
    const callado = { nombre: 'Raúl Ahumada', createdAt: '2026-10-23', ultimaRespuestaAt: '2026-10-23' };
    assert.ok(E.prioridadRevivir(volvio, HOY) > E.prioridadRevivir(callado, HOY));
  });
  test('R03 · para revivir: sin trabajo o atrasado; perdido solo si fue por no responder', () => {
    assert.equal(E.paraRevivir({ estado: 'prospecto', proximoContacto: '2026-10-23' }, HOY), true);
    assert.equal(E.paraRevivir({ estado: 'perdido', motivoPerdida: 'dejaron de contestar' }, HOY), true);
    assert.equal(E.paraRevivir({ estado: 'perdido', motivoPerdida: 'Precio · caro' }, HOY), false);
    assert.equal(E.paraRevivir({ estado: 'activo' }, HOY), false);
  });
  test('R04 · resumen: abiertos, hoy, atrasados, propuestas y conversión del mes', () => {
    const r = E.resumen([
      { estado: 'prospecto', proximoContacto: '2026-12-08' },
      { estado: 'prospecto', proximoContacto: '2026-10-01', respondioSinAtender: true },
      { estado: 'prospecto', estadoComercial: 'Propuesta enviada', valorEstimado: 60000, proximoContacto: '2026-12-10' },
      { estado: 'activo', ganadoAt: '2026-12-02' },
      { estado: 'perdido', perdidoAt: '2026-12-03' },
    ], HOY);
    assert.equal(r.abiertos, 3); assert.equal(r.hoy, 1); assert.equal(r.atrasados, 1);
    assert.equal(r.respondieron, 1); assert.equal(r.propuestas, 1); assert.equal(r.montoPropuestas, 60000);
    assert.equal(r.ganadosMes, 1); assert.equal(r.conversionMes, 50);
  });
  test('R05 · @menciones por primer nombre o nombre completo', () => {
    const eq = [{ id: 'm', nombre: 'MATIAS IGNACIO OLIVOS' }, { id: 'f', nombre: 'Felipe Vera' }];
    assert.deepEqual(E.mencionados('@Matias llámalo hoy', eq), ['m']);
    assert.deepEqual(E.mencionados('ojo @felipe vera y @MATIAS', eq).sort(), ['f', 'm']);
    assert.deepEqual(E.mencionados('sin mención', eq), []);
    assert.deepEqual(E.mencionados('@Matiasito', eq), [], 'no confunde con otro nombre');
  });
});

describe('Aviso «respondió» y la pasada diaria (#10, #14, #70, #71)', () => {
  const db = (respuestas) => ({ llamadas: [], async query(sql, params) { this.llamadas.push(sql); return respuestas(sql, params) || { rows: [] }; } });
  test('S01 · un prospecto que escribe avisa a su ejecutivo', async () => {
    const avisos = [];
    const r = await avisarRespuesta({ sesion: { organizacion_id: 'o' }, telefono: '56998916410' }, {
      db: db((sql) => sql.includes('FROM persona p') ? { rows: [{ id: 'p1', nombre: 'Raúl', estado: 'prospecto', para: 'u1' }] } : { rows: [] }),
      notificar: async (a) => { avisos.push(a); },
    });
    assert.equal(r.avisado, true);
    assert.equal(avisos[0].para, 'u1');
    assert.equal(avisos[0].tipo, 'prospecto_respondio');
    assert.doesNotMatch(JSON.stringify(avisos[0]), /mensaje|cuerpo/i, 'el aviso no lleva lo que escribió');
  });
  test('S02 · un perdido que escribe: el aviso dice que estaba perdido', async () => {
    const avisos = [];
    await avisarRespuesta({ sesion: { organizacion_id: 'o' }, telefono: '56998916410' }, {
      db: db((sql) => sql.includes('FROM persona p') ? { rows: [{ id: 'p1', nombre: 'Raúl', estado: 'perdido', para: 'u1' }] } : { rows: [] }),
      notificar: async (a) => { avisos.push(a); },
    });
    assert.match(avisos[0].titulo, /estaba perdido/);
  });
  test('S03 · una vez cada 12 h por persona, no cada mensaje', async () => {
    const r = await avisarRespuesta({ sesion: { organizacion_id: 'o' }, telefono: '56998916410' }, {
      db: db((sql) => sql.includes('FROM persona p') ? { rows: [{ id: 'p1', estado: 'prospecto', para: 'u1' }] }
        : sql.includes('FROM notificacion') ? { rows: [{ 1: 1 }] } : { rows: [] }),
      notificar: async () => { throw new Error('no debía avisar'); },
    });
    assert.equal(r.avisado, false);
  });
  test('S04 · un número de un WhatsApp de empresa cliente o sin número: nada', async () => {
    assert.equal((await avisarRespuesta({ sesion: { empresa_id: 'e' }, telefono: '56998916410' }, { db: db(() => { throw new Error('no'); }) })).avisado, false);
    assert.equal((await avisarRespuesta({ sesion: {}, telefono: null }, { db: db(() => { throw new Error('no'); }) })).avisado, false);
  });
  test('S05 · nunca lanza, aunque la base falle', async () => {
    const r = await avisarRespuesta({ sesion: {}, telefono: '56998916410' }, { db: { query: async () => { throw new Error('caída'); } } });
    assert.equal(r.avisado, false);
  });
  test('S06 · el texto del resumen diario', () => {
    assert.equal(textoResumen({ hoy: 8, atrasados: 1, respondieron: 2, propuestas: 1 }),
      '8 para contactar hoy · 1 atrasado · 2 respondieron y esperan · 1 propuesta sin respuesta');
    assert.equal(textoResumen({}), null, 'sin nada que hacer no se avisa');
  });
  test('S07 · la pasada agenda seguimiento a cotizaciones de 3 días y avisa a cada ejecutivo', async () => {
    const avisos = [];
    const base = db((sql) => {
      if (sql.includes('FROM cotizacion c JOIN persona')) return { rows: [{ id: 'c1', numero: 7, persona_id: 'p1', creado_por: 'u1' }] };
      if (sql.includes('GROUP BY 1, 2') && sql.includes('FROM persona p')) return { rows: [{ para: 'u1', organizacion_id: 'o', hoy: 8, atrasados: 0, propuestas: 1 }] };
      return { rows: [] };
    });
    const r = await pasadaDiaria({ hoy: HOY }, { db: base, notificar: async (a) => { avisos.push(a); } });
    assert.equal(r.seguimientos, 1);
    assert.equal(r.resumenes, 1);
    assert.ok(base.llamadas.some((s) => s.includes('INSERT INTO persona_accion')));
    assert.equal(avisos[0].titulo, 'Tu venta de hoy');
  });
});

describe('Servidor: las protecciones (forma del código)', () => {
  test('C01 · el tope se revisa ANTES de guardar el intento', async () => {
    const c = await fuente('src/controllers/prospectos.controllers.js');
    const f = c.slice(c.indexOf('export const registrarIntento'), c.indexOf('// Cambiar estado con el mismo cuidado'));
    assert.ok(f.indexOf('TOPE_REACTIVACION_DIA') < f.indexOf('INSERT INTO persona_accion'));
    assert.match(f, /status\(429\)/);
  });
  test('C02 · sin próximo paso no se registra un contacto (salvo que cierre la puerta)', async () => {
    const c = await fuente('src/controllers/prospectos.controllers.js');
    assert.match(c, /if \(!cierra && !proximo\)/);
  });
  test('C03 · el texto de WhatsApp solo para el dueño del número', async () => {
    const c = await fuente('src/controllers/prospectos.controllers.js');
    assert.match(c, /FILTER \(WHERE m\.direccion = 'in' AND cv\.dueno = \$\$\{pUsuario\}\)/);
    assert.match(c, /const mias = convs\.filter\(\(c\) => c\.creado_por === usuarioId\)/);
  });
  test('C04 · eliminar manda a la papelera; borrar para siempre solo el administrador', async () => {
    const c = await fuente('src/controllers/personas.controllers.js');
    const f = c.slice(c.indexOf('export const eliminarPersona'), c.indexOf('export const cambiarEstadoPersona'));
    assert.match(f, /UPDATE persona SET activo = false/);
    assert.match(f, /definitivo && !esAdmin\(req\)/);
  });
  test('C05 · los lotes solo tocan lo que uno puede ver', async () => {
    const c = await fuente('src/controllers/prospectos.controllers.js');
    for (const fn of ['perderLote', 'revivirLote', 'editarLote', 'guardarNecesidades']) {
      const f = c.slice(c.indexOf(`export const ${fn}`));
      assert.match(f.slice(0, 900), /idsPermitidos\(req/, fn);
    }
  });
  test('C06 · ganar o perder no se hace con el lote de etapa (piden empresa o motivo)', async () => {
    const c = await fuente('src/controllers/prospectos.controllers.js');
    assert.match(c, /\['Nuevo', 'Contactado', 'Propuesta enviada', 'Negociando'\]\.includes\(etapa\)/);
  });
  test('C07 · las rutas de prospectos van antes de /:id', async () => {
    const r = await fuente('src/routes/personas.routes.js');
    assert.ok(r.indexOf("router.get('/prospectos'") < r.indexOf("router.get('/:id'"));
    assert.ok(r.indexOf("router.get('/papelera'") < r.indexOf("router.get('/:id'"));
  });
  test('C08 · el bot avisa la respuesta sin esperar (no atrasa al cliente)', async () => {
    const b = await fuente('src/services/whatsapp/whatsappBot.js');
    assert.match(b, /avisarRespuesta\(\{ sesion, telefono: telUtil \}\)\.catch\(\(\) => \{\}\)/);
    assert.doesNotMatch(b, /await avisarRespuesta/);
  });
  test('C09 · cotizaciones y el bot usan la misma regla de etapas', async () => {
    assert.match(await fuente('src/controllers/cotizaciones.controllers.js'), /avanzaEtapa\(p\.estado_comercial, 'Propuesta enviada'\)/);
    assert.match(await fuente('src/services/whatsapp/whatsappRepo.js'), /avanzaEtapa\(p\.estado_comercial, meta\)/);
  });
});

describe('Plan sugerido y plantillas para revivir (#5, #55)', async () => {
  const P = await import('../../src/lib/plantillasProspecto.js');
  const TRAMOS = [
    { plan: 'emprendedor', tramo: 0, min: 0, max: null, neto: 35000 },
    { plan: 'go', tramo: 1, min: 0, max: 2000000, neto: 50000 },
    { plan: 'go', tramo: 2, min: 2000001, max: 5000000, neto: 60000 },
    { plan: 'go', tramo: 3, min: 5000001, max: null, neto: 80000 },
  ];
  test('P01 · persona sin empresa → Formaliza tu Pyme', () => {
    assert.equal(E.planSugerido({ tipo: 'persona' }, TRAMOS).plan, 'Formaliza tu Pyme');
  });
  test('P02 · empresa nueva → Emprendedor con su precio de la tabla', () => {
    assert.deepEqual([E.planSugerido({ tipo: 'empresa_nueva' }, TRAMOS).plan, E.planSugerido({ tipo: 'empresa_nueva' }, TRAMOS).neto], ['Emprendedor', 35000]);
  });
  test('P03 · empresa con ventas → el tramo de Go según lo que vende', () => {
    const s = E.planSugerido({ tipo: 'empresa_movimiento', ventas: 3000000, trabajadores: 2 }, TRAMOS);
    assert.equal(s.tramo, 2); assert.equal(s.neto, 60000);
    assert.match(s.extra, /2 trabajadores/);
    assert.equal(E.planSugerido({ tipo: 'empresa_movimiento', ventas: 9e6 }, TRAMOS).tramo, 3);
  });
  test('P04 · sin calificar no se sugiere nada', () => assert.equal(E.planSugerido({}, TRAMOS), null));
  test('P05 · la plantilla saluda por el nombre real y no por el apodo', () => {
    assert.match(P.mensajeReactivacion({ nombre: 'Raúl Ahumada' }, 'Matías'), /^Hola Raúl, te escribe Matías/);
    assert.match(P.mensajeReactivacion({ nombre: 'La Pam! 💜' }, 'Matías'), /^Hola, te escribe Matías/);
  });
  test('P06 · el tema sale de lo que pidió', () => {
    assert.equal(P.temaDe({ necesidad: 'quiere iniciar actividades' }), 'inicio');
    assert.equal(P.temaDe({ servicios: ['Contabilidad Mensual'] }), 'contabilidad');
    assert.equal(P.temaDe({ necesidad: 'declaración de renta' }), 'renta');
    assert.equal(P.temaDe({}), 'generico');
  });
  test('P07 · todas terminan en una pregunta fácil de responder', () => {
    for (const p of [{ necesidad: 'renta' }, { necesidad: 'contabilidad' }, {}, { necesidad: 'oficina virtual' }]) {
      assert.match(P.mensajeReactivacion(p, 'Matías'), /\?\s*$|\?[^?]*$/);
    }
  });
});
