// ============================================================================
// INTERACCIONES · el historial real del CRM · 19-10-2026
// ----------------------------------------------------------------------------
// Felipe: «mejoremos interacciones del CRM». La pestaña era una maqueta con
// clientes inventados («ACME SpA») que no guardaba nada. Ahora junta lo que la
// base ya tenía: WhatsApp (por conversación y día), correos masivos (por
// campaña), facturas enviadas (por día), reuniones, notas, tickets, llamadas y
// cambios de etapa; y registra llamadas y notas en la ficha.
// Todo sin base ni servidor: lógica pura y código fuente.
// I = casos de esta mejora. P = a favor · C = en contra.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FILTROS, ETAPAS, diaDe, horaDe, etiquetaDia, agruparPorDia, juntarPaginas, resumenItem } from '../../src/lib/interacciones.js';
import { mezclar, FUENTES_POR_FILTRO } from '../../src/controllers/interacciones.controllers.js';

const HOY = '2026-10-19';
const it = (id, tipo, fecha, extra = {}) => ({ id, tipo, fecha, ...extra });

describe('I · fechas en hora de Chile', () => {
    test('I01 P · día y hora de Chile', () => { assert.equal(diaDe('2026-10-19T18:47:04Z'), '2026-10-19'); assert.equal(horaDe('2026-10-19T18:47:04Z'), '15:47'); });
    test('I02 C · 01:30 UTC es el día anterior en Chile', () => assert.equal(diaDe('2026-10-19T01:30:00Z'), '2026-10-18'));
    test('I03 C · fecha ilegible → vacío, sin reventar', () => { assert.equal(diaDe('x'), ''); assert.equal(horaDe(null), horaDe(null)); });
    test('I04 P · Hoy, Ayer y Mañana', () => {
        assert.equal(etiquetaDia(HOY, HOY), 'Hoy');
        assert.equal(etiquetaDia('2026-10-18', HOY), 'Ayer');
        assert.equal(etiquetaDia('2026-10-20', HOY), 'Mañana');
    });
    test('I05 P · otro día: «Martes 13 de octubre»', () => assert.equal(etiquetaDia('2026-10-13', HOY), 'Martes 13 de octubre'));
    test('I06 P · otro año lleva el año', () => assert.equal(etiquetaDia('2025-12-31', HOY), 'Miércoles 31 de diciembre de 2025'));
    test('I07 C · sin día → «Sin fecha»', () => assert.equal(etiquetaDia('', HOY), 'Sin fecha'));
});

describe('I · agrupar y paginar', () => {
    const lista = [it('a', 'nota', '2026-10-19T15:00:00Z'), it('b', 'nota', '2026-10-19T12:00:00Z'), it('c', 'nota', '2026-10-17T12:00:00Z')];
    test('I08 P · un grupo por día, en el orden en que vienen', () => {
        const g = agruparPorDia(lista, HOY);
        assert.deepEqual(g.map((x) => [x.etiqueta, x.items.length]), [['Hoy', 2], ['Sábado 17 de octubre', 1]]);
    });
    test('I09 C · lista vacía → sin grupos', () => assert.deepEqual(agruparPorDia([], HOY), []));
    test('I10 P · juntar páginas no repite', () => assert.deepEqual(juntarPaginas([{ id: 'a' }, { id: 'b' }], [{ id: 'b' }, { id: 'c' }]).map((x) => x.id), ['a', 'b', 'c']));
    test('I11 P · mezclar: ordena de lo más nuevo a lo más viejo entre fuentes', () => {
        const { items } = mezclar([[it('w', 'whatsapp', '2026-10-18T10:00:00Z')], [it('n', 'nota', '2026-10-19T10:00:00Z')]], 40);
        assert.deepEqual(items.map((x) => x.id), ['n', 'w']);
    });
    test('I12 P · mezclar corta la página y da el corte para la siguiente', () => {
        const fuente = Array.from({ length: 5 }, (_, i) => it(`x${i}`, 'nota', `2026-10-1${i}T10:00:00Z`));
        const r = mezclar([fuente], 3);
        assert.equal(r.items.length, 3);
        assert.equal(r.siguiente, r.items[2].fecha);
    });
    test('I13 C · sin más páginas → siguiente null', () => assert.equal(mezclar([[it('a', 'nota', HOY)]], 3).siguiente, null));
    test('I14 P · el filtro «llamada» deja solo llamadas (la bitácora trae de todo)', () => {
        const { items } = mezclar([[it('1', 'llamada', HOY), it('2', 'nota', HOY), it('3', 'ticket', HOY)]], 40, 'llamada');
        assert.deepEqual(items.map((x) => x.tipo), ['llamada']);
    });
    test('I15 P · «Notas y tickets» deja notas y tickets', () => {
        const { items } = mezclar([[it('1', 'llamada', HOY), it('2', 'nota', HOY), it('3', 'ticket', HOY)]], 40, 'nota');
        assert.deepEqual(items.map((x) => x.tipo).sort(), ['nota', 'ticket']);
    });
    test('I16 P · «Cambios» junta cambios de plan y de etapa', () => {
        const { items } = mezclar([[it('1', 'cambio', HOY), it('2', 'etapa', HOY), it('3', 'nota', HOY)]], 40, 'cambio');
        assert.equal(items.length, 2);
    });
    test('I17 P · cada filtro de la pantalla tiene fuentes en el servidor', () => {
        for (const f of FILTROS.filter((x) => x.id)) assert.ok(FUENTES_POR_FILTRO[f.id]?.length, f.id);
    });
});

describe('I · cómo se lee cada interacción', () => {
    test('I18 P · WhatsApp: persona, conteos y el último mensaje', () => {
        const r = resumenItem(it('w', 'whatsapp', HOY, { persona: { id: 'p', nombre: 'Katita' }, cantidad: 82, texto: 'hola', extra: { entrantes: 39, salientes: 43, ia: 0 } }));
        assert.equal(r.titulo, 'Katita');
        assert.equal(r.detalle, '82 mensajes · 39 recibidos · 43 enviados');
        assert.equal(r.cita, 'hola');
    });
    test('I19 P · WhatsApp con IA lo dice', () => assert.match(resumenItem(it('w', 'whatsapp', HOY, { cantidad: 3, extra: { entrantes: 1, salientes: 2, ia: 2 } })).detalle, /2 por la IA/));
    test('I20 C · WhatsApp de un número sin nombre → el teléfono', () => assert.equal(resumenItem(it('w', 'whatsapp', HOY, { extra: { telefono: '56912345678' } })).titulo, '56912345678'));
    test('I21 P · un mensaje → singular', () => assert.match(resumenItem(it('w', 'whatsapp', HOY, { cantidad: 1, extra: {} })).detalle, /^1 mensaje ·/));
    test('I22 P · persona y empresa: «Persona · Empresa»', () => assert.equal(resumenItem(it('n', 'nota', HOY, { persona: { nombre: 'Ana' }, empresa: { nombre: 'ACME' } })).titulo, 'Ana · ACME'));
    test('I23 P · correo masivo: enviados y fallidos, con alerta', () => {
        const r = resumenItem(it('c', 'campana', HOY, { texto: 'Cobranza octubre', extra: { enviados: 102, fallidos: 2 } }));
        assert.equal(r.titulo, 'Correo masivo');
        assert.equal(r.detalle, '102 enviados · 2 fallidos');
        assert.equal(r.alerta, true);
    });
    test('I24 C · correo masivo sin fallidos → sin alerta', () => assert.ok(!resumenItem(it('c', 'campana', HOY, { extra: { enviados: 5, fallidos: 0 } })).alerta));
    test('I25 P · correo a una empresa: a quién se mandó', () => assert.equal(resumenItem(it('e', 'correo', HOY, { empresa: { nombre: 'ROVIRA' }, extra: { estado: 'enviado', destinatario: 'a@b.cl' } })).detalle, 'Enviado a a@b.cl'));
    test('I26 C · correo fallido: dice por qué y alerta', () => {
        const r = resumenItem(it('e', 'correo', HOY, { extra: { estado: 'fallido', destinatario: 'a@b.cl', motivo: 'rebotó' } }));
        assert.match(r.detalle, /No se pudo enviar a a@b\.cl: rebotó/);
        assert.ok(r.alerta);
    });
    test('I27 P · envío de facturas del día: cuántas y algunos folios', () => {
        const r = resumenItem(it('f', 'facturas', HOY, { cantidad: 98, extra: { enviados: 97, fallidos: 1, folios: ['1601', '1600', '1599'] } }));
        assert.equal(r.titulo, 'Envío de facturas');
        assert.equal(r.detalle, '97 facturas enviadas · 1 fallida · N° 1601, 1600, 1599…');
    });
    test('I28 P · factura de una empresa: el folio y a dónde', () => {
        const r = resumenItem(it('f', 'facturas', HOY, { empresa: { id: 'e', nombre: 'ROVIRA' }, texto: 'Factura N° 1507', extra: { estado: 'enviado', destinatario: 'r@h.cl' } }));
        assert.equal(r.detalle, 'Factura N° 1507 enviada a r@h.cl');
    });
    test('I29 P · reunión: duración y estado; sin cliente → «Reunión interna»', () => {
        const r = resumenItem(it('r', 'reunion', HOY, { texto: 'Cierre', extra: { duracionMin: 30, estado: 'terminada' } }));
        assert.equal(r.titulo, 'Reunión interna');
        assert.equal(r.detalle, '30 min · terminada');
    });
    test('I30 P · etapa: «Prospecto → Cliente activo»', () => assert.equal(resumenItem(it('e', 'etapa', HOY, { extra: { de: 'prospecto', a: 'activo' } })).detalle, 'Prospecto → Cliente activo'));
    test('I31 C · etapa desconocida se muestra tal cual; sin etapa anterior → «Entró como»', () => {
        assert.equal(resumenItem(it('e', 'etapa', HOY, { extra: { de: 'raro', a: null } })).detalle, 'raro → —');
        assert.equal(resumenItem(it('e', 'etapa', HOY, { extra: { de: null, a: 'prospecto' } })).detalle, 'Entró como Prospecto');
    });
    test('I32 P · ticket con prioridad y responsable', () => assert.equal(resumenItem(it('t', 'ticket', HOY, { extra: { prioridad: 'alta', responsable: 'Matías' } })).detalle, 'prioridad alta · para Matías'));
    test('I33 P · llamada, nota y cambio tienen su etiqueta', () => {
        assert.equal(resumenItem(it('l', 'llamada', HOY)).etiqueta, 'Llamada');
        assert.equal(resumenItem(it('n', 'nota', HOY)).etiqueta, 'Nota');
        assert.equal(resumenItem(it('c', 'cambio', HOY)).etiqueta, 'Cambio');
    });
    test('I34 P · nota de la IA lo dice', () => assert.equal(resumenItem(it('n', 'nota', HOY, { extra: { esIa: true } })).detalle, 'escrita por la IA'));
    test('I35 C · tipo desconocido o item vacío no revienta', () => { assert.equal(resumenItem(it('x', 'raro', HOY)).etiqueta, 'Nota'); assert.ok(resumenItem(null)); });
    test('I36 P · las cuatro etapas de la base tienen nombre', () => assert.deepEqual(Object.keys(ETAPAS).sort(), ['activo', 'inactivo', 'perdido', 'prospecto']));
});

describe('I · servidor y pantalla (código fuente)', () => {
    const srv = readFileSync(new URL('../../src/controllers/interacciones.controllers.js', import.meta.url), 'utf8');
    const ui = readFileSync(new URL('../../src/components/crm/views/InteraccionesPanel.jsx', import.meta.url), 'utf8');
    const rutas = readFileSync(new URL('../../src/routes/clientes.routes.js', import.meta.url), 'utf8');
    test('I37 P · las ocho fuentes reales están consultadas', () => {
        for (const t of ['whatsapp_mensaje', 'correo_campana', 'correo_envio', 'correos_facturas', 'FROM reunion', 'bitacora_gestion', 'FROM nota', 'persona_accion', 'persona_estado_historial']) assert.ok(srv.includes(t), t);
    });
    test('I38 C · todo filtrado por organización', () => assert.ok((srv.match(/IS NOT DISTINCT FROM \$1::uuid/g) || []).length >= 9));
    test('I39 C · quien solo ve sus empresas no ve WhatsApp ni prospectos sueltos', () => assert.ok((srv.match(/\$7::uuid\[\] IS NULL/g) || []).length >= 5));
    test('I40 C · el texto buscado se escapa (un % no es comodín)', () => assert.match(srv, /replace\(\/\[\\\\%_\]\/g/));
    test('I41 C · registrar: solo llamadas y notas, con texto y a UN destino', () => {
        assert.match(srv, /Solo se registran llamadas y notas/);
        assert.match(srv, /Boolean\(empresaId\) === Boolean\(personaId\)/);
    });
    test('I42 C · registrar en una empresa ajena o no asignada → 404', () => assert.match(srv, /if \(!await empresaPermitida\(req, empresaId\)\) return res\.status\(404\)/));
    test('I43 C · registrar en un prospecto de otra organización → 404', () => assert.match(srv, /Prospecto no encontrado/));
    test('I44 P · la llamada a un cliente queda en su bitácora como «llamada»', () => assert.match(srv, /tipo === 'llamada' \? 'llamada' : 'conversacion'/));
    test('I45 P · la llamada a un prospecto queda como acción «llamar» completada', () => assert.match(srv, /'llamar', 'Llamada', NOW\(\), \$2, \$3, 'completada', NOW\(\)/));
    test('I46 P · registrar algo a un prospecto actualiza su último contacto', () => assert.match(srv, /UPDATE persona SET fecha_ultimo_contacto = NOW\(\)/));
    test('I47 P · las rutas existen (leer, buscar destino, registrar)', () => {
        for (const r of ["router.get('/interacciones'", "router.get('/interacciones/destinos'", "router.post('/interacciones'"]) assert.ok(rutas.includes(r), r);
    });
    test('I48 C · se fue la maqueta: ni datos de ejemplo ni «en construcción»', () => {
        assert.doesNotMatch(ui, /ACME|INTERACCIONES_MOCK|En construcción/);
    });
    test('I49 P · «Ver ficha» de un cliente abre su ficha en el CRM', () => {
        assert.match(ui, /\/CRM\?sub=list&empresa=/);
        assert.match(readFileSync(new URL('../../src/components/CRM.jsx', import.meta.url), 'utf8'), /searchParams\.get\('empresa'\)/);
    });
    test('I50 P · la ficha del cliente reconoce el tipo «llamada»', () => assert.match(readFileSync(new URL('../../src/controllers/clientes.controllers.js', import.meta.url), 'utf8'), /TIPOS_BITACORA = \[[^\]]*'llamada'/));
});
