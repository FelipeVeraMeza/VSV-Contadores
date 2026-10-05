// ============================================================================
// UN NÚMERO NUEVO QUE ESCRIBE POR WHATSAPP ES UN PROSPECTO
// ----------------------------------------------------------------------------
// LA REGLA (Felipe, 05-10-2026): «cuando llega un contacto nuevo es un
// prospecto; cuando se concreta una venta es un cliente».
//
// LO QUE PASABA: el chat quedaba suelto. Lo único que ofrecía el panel era
// «Vincular a un cliente», que se salta el prospecto, y nadie lo seguía en el
// CRM.
//
// Todo corre dentro de una transacción que se revierte: no queda nada escrito.
// ESTA PRUEBA SE ESCRIBIÓ ANTES DEL ARREGLO Y FALLABA (la función no existía).
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, cerrar } from '../arnes.mjs';
import * as repo from '../../src/services/whatsapp/whatsappRepo.js';
import { calcularDv } from '../../src/lib/rut.js';

let c, duenio, sesion;
// Un número que no existe en ningún CRM: 569 + 8 dígitos al azar.
const nuevo = () => `569${String(Math.floor(1e7 + Math.random() * 9e7)).slice(0, 8)}`;

before(async () => {
    c = await pool.connect();
    await c.query('BEGIN');
    const { rows: [u] } = await c.query(
        `SELECT id, organizacion_id FROM usuario WHERE activo AND rol::text = 'Administrador'
          AND organizacion_id IS NOT NULL ORDER BY created_at LIMIT 1`);
    duenio = u;
    sesion = { id: null, organizacion_id: u.organizacion_id, empresa_id: null, creado_por: u.id, nombre: 'VENTAS QA' };
});
after(async () => { await c.query('ROLLBACK'); c.release(); await cerrar(); });

const personaDe = async (id) => (await c.query(
    `SELECT p.estado, p.origen, p.ejecutivo_id, p.nombre, p.proximo_contacto,
            (SELECT string_agg(telefono_norm, ',') FROM persona_telefono WHERE persona_id = p.id) AS tels,
            (SELECT count(*)::int FROM persona_estado_historial WHERE persona_id = p.id) AS hist
       FROM persona p WHERE p.id = $1`, [id])).rows[0];

describe('Alta automática de prospectos desde WhatsApp', () => {
    test('un número que no está en el CRM queda como PROSPECTO, en la cartera del dueño del número', async () => {
        const tel = nuevo();
        const r = await repo.asegurarProspectoDesdeWhatsapp({ sesion, conv: {}, nombre: 'Juana QA', telefono: tel }, c);
        assert.equal(r.creado, true);
        const p = await personaDe(r.personaId);
        assert.equal(p.estado, 'prospecto');
        assert.equal(p.origen, 'whatsapp');
        assert.equal(p.ejecutivo_id, duenio.id, 'no quedó en la cartera del dueño del número');
        assert.equal(p.nombre, 'Juana QA');
        assert.equal(p.tels, tel);
        assert.ok(p.proximo_contacto, 'sin próximo contacto no aparece en «A quién contactar»');
        assert.equal(p.hist, 1, 'falta la fila del historial del embudo');
    });

    test('si vuelve a escribir no se duplica', async () => {
        const tel = nuevo();
        const a = await repo.asegurarProspectoDesdeWhatsapp({ sesion, conv: {}, nombre: 'Pedro QA', telefono: tel }, c);
        const b = await repo.asegurarProspectoDesdeWhatsapp({ sesion, conv: {}, nombre: 'Pedro QA', telefono: tel }, c);
        assert.equal(a.creado, true);
        assert.equal(b.creado, false);
        assert.equal(b.personaId, a.personaId);
    });

    test('un número que ya está en el CRM escrito de otra forma (+56 9 …) no crea otro', async () => {
        const tel = nuevo();
        const { rows: [p] } = await c.query(
            `INSERT INTO persona (nombre, estado, organizacion_id) VALUES ('Ya existe QA', 'perdido', $1) RETURNING id`,
            [duenio.organizacion_id]);
        const escrito = `+56 9 ${tel.slice(3, 7)} ${tel.slice(7)}`;
        await c.query(`INSERT INTO persona_telefono (persona_id, telefono, telefono_norm, principal) VALUES ($1, $2, $3, true)`,
            [p.id, escrito, escrito.replace(/\D/g, '')]);
        const r = await repo.asegurarProspectoDesdeWhatsapp({ sesion, conv: {}, nombre: 'Otro nombre', telefono: tel }, c);
        assert.equal(r.creado, false, 'duplicó a una persona que ya estaba (aunque esté perdida)');
        assert.equal(r.personaId, p.id);
    });

    test('un chat que ya es de un cliente (empresa) no crea prospecto', async () => {
        const r = await repo.asegurarProspectoDesdeWhatsapp({ sesion, conv: { empresa_id: 'x' }, nombre: 'Cliente', telefono: nuevo() }, c);
        assert.equal(r.creado, false);
    });

    test('el WhatsApp de una empresa cliente no le genera prospectos a la oficina', async () => {
        const r = await repo.asegurarProspectoDesdeWhatsapp({ sesion: { ...sesion, empresa_id: 'x' }, conv: {}, nombre: 'X', telefono: nuevo() }, c);
        assert.equal(r.creado, false);
    });

    test('el servicio que marca la IA se SUMA a «Qué necesita», sin pisar ni repetir', async () => {
        const tel = nuevo();
        const { personaId } = await repo.asegurarProspectoDesdeWhatsapp({ sesion, conv: {}, nombre: 'Ana QA', telefono: tel }, c);
        await c.query(`UPDATE persona SET necesidad = 'Lo que anotó Mati' WHERE id = $1`, [personaId]);
        await repo.anotarNecesidadDesdeWhatsapp({ sesion, telefono: tel, servicios: ['Oficina Virtual'] }, c);
        await repo.anotarNecesidadDesdeWhatsapp({ sesion, telefono: tel, servicios: ['oficina virtual'] }, c);
        const { rows: [p] } = await c.query('SELECT necesidad FROM persona WHERE id = $1', [personaId]);
        assert.equal(p.necesidad, 'Lo que anotó Mati, Oficina Virtual');
    });

    test('LA VENTA QUEDA EN LA FICHA: datos válidos, etapa y seguimiento', async () => {
        const tel = nuevo();
        const { personaId } = await repo.asegurarProspectoDesdeWhatsapp({ sesion, conv: {}, nombre: 'Juan💻', telefono: tel }, c);
        const cuerpo = String(Math.floor(70e6 + Math.random() * 9e6));
        const rut = `${cuerpo}-${calcularDv(cuerpo)}`;
        const r = await repo.registrarVentaDesdeWhatsapp({ sesion, telefono: tel, servicios: ['Oficina Virtual'], cotizado: true,
            datos: { nombre: 'Juan Pérez Soto', rut, correo: 'juan.qa@correo.cl' } }, c);
        assert.deepEqual(r.cambios.sort(), ['correo', 'etapa', 'necesidad', 'nombre', 'rut', 'seguimiento']);
        const { rows: [p] } = await c.query(
            `SELECT nombre, rut_hash IS NOT NULL AS rut, estado_comercial, necesidad, proximo_contacto,
                    (SELECT correo FROM persona_correo WHERE persona_id = p.id) AS correo
               FROM persona p WHERE id = $1`, [personaId]);
        assert.equal(p.nombre, 'Juan Pérez Soto', 'el nombre completo no reemplazó al de WhatsApp');
        assert.equal(p.rut, true);
        assert.equal(p.correo, 'juan.qa@correo.cl');
        assert.equal(p.estado_comercial, 'Propuesta enviada');
        assert.equal(p.necesidad, 'Oficina Virtual');
        assert.ok(new Date(p.proximo_contacto) > new Date(), 'el seguimiento no quedó a futuro');
        const dia = new Date(p.proximo_contacto).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'America/Santiago' });
        assert.ok(!['Sat', 'Sun'].includes(dia), `el seguimiento cayó en ${dia}`);
    });

    test('un RUT con el dígito malo o un correo inválido NO se guardan', async () => {
        const tel = nuevo();
        const { personaId } = await repo.asegurarProspectoDesdeWhatsapp({ sesion, conv: {}, nombre: 'Malo QA', telefono: tel }, c);
        const cuerpo = String(Math.floor(70e6 + Math.random() * 9e6));
        const dvMalo = calcularDv(cuerpo) === '1' ? '2' : '1';
        const r = await repo.registrarVentaDesdeWhatsapp({ sesion, telefono: tel,
            datos: { rut: `${cuerpo}-${dvMalo}`, correo: 'sin-arroba.cl' } }, c);
        assert.ok(!r.cambios.includes('rut') && !r.cambios.includes('correo'), `guardó: ${r.cambios}`);
        const { rows: [p] } = await c.query('SELECT rut_hash FROM persona WHERE id = $1', [personaId]);
        assert.equal(p.rut_hash, null);
    });

    test('la etapa solo avanza: no retrocede ni toca lo que decidió una persona', async () => {
        const tel = nuevo();
        const { personaId } = await repo.asegurarProspectoDesdeWhatsapp({ sesion, conv: {}, nombre: 'Etapa QA', telefono: tel }, c);
        await c.query(`UPDATE persona SET estado_comercial = 'Propuesta enviada' WHERE id = $1`, [personaId]);
        await repo.registrarVentaDesdeWhatsapp({ sesion, telefono: tel, servicios: ['Contabilidad Mensual'] }, c);
        let { rows: [p] } = await c.query('SELECT estado_comercial FROM persona WHERE id = $1', [personaId]);
        assert.equal(p.estado_comercial, 'Propuesta enviada', 'retrocedió a «En conversación»');
        await c.query(`UPDATE persona SET estado_comercial = 'Ganado' WHERE id = $1`, [personaId]);
        await repo.registrarVentaDesdeWhatsapp({ sesion, telefono: tel, cotizado: true }, c);
        ({ rows: [p] } = await c.query('SELECT estado_comercial FROM persona WHERE id = $1', [personaId]));
        assert.equal(p.estado_comercial, 'Ganado', 'la IA pisó una etapa que puso una persona');
    });

    test('la IA sabe quién le escribe: nuevo, prospecto con lo que ya dio, o cliente', async () => {
        const telNuevo = nuevo();
        assert.match(await repo.contextoContacto({ sesion, conv: {}, telefono: telNuevo }, c), /Contacto nuevo/);
        const tel = nuevo();
        await repo.asegurarProspectoDesdeWhatsapp({ sesion, conv: {}, nombre: 'Ctx QA', telefono: tel }, c);
        await repo.registrarVentaDesdeWhatsapp({ sesion, telefono: tel, servicios: ['Oficina Virtual'], datos: { correo: 'ctx.qa@correo.cl' } }, c);
        const ctx = await repo.contextoContacto({ sesion, conv: {}, telefono: tel }, c);
        assert.match(ctx, /PROSPECTO/);
        assert.match(ctx, /Ya preguntó por: Oficina Virtual/);
        assert.match(ctx, /Ya tenemos su correo/);
        const { rows: [e] } = await c.query('SELECT id FROM empresa WHERE organizacion_id = $1 LIMIT 1', [duenio.organizacion_id]);
        assert.match(await repo.contextoContacto({ sesion, conv: { empresa_id: e.id }, telefono: tel }, c), /Es CLIENTE/);
    });

    test('LA FICHA del caso queda en UNA nota que se completa, y la IA la recibe', async () => {
        const tel = nuevo();
        const { personaId } = await repo.asegurarProspectoDesdeWhatsapp({ sesion, conv: {}, nombre: 'Ficha QA', telefono: tel }, c);
        await repo.registrarVentaDesdeWhatsapp({ sesion, telefono: tel, ficha: { actividad: 'venta de ropa', stock: 'sí, en su casa' } }, c);
        await repo.registrarVentaDesdeWhatsapp({ sesion, telefono: tel, ficha: { socios: '2', stock: 'no, despacha el proveedor' } }, c);
        const { rows } = await c.query(`SELECT texto, es_ia FROM nota WHERE persona_id = $1`, [personaId]);
        assert.equal(rows.length, 1, 'se apiló una nota por mensaje');
        assert.equal(rows[0].es_ia, true);
        assert.match(rows[0].texto, /Actividad: venta de ropa/);
        assert.match(rows[0].texto, /Stock: no, despacha el proveedor/, 'el dato corregido no reemplazó al anterior');
        assert.match(rows[0].texto, /Socios: 2/);
        assert.match(rows[0].texto, /sin verificar/);
        const ctx = await repo.contextoContacto({ sesion, conv: {}, telefono: tel }, c);
        assert.match(ctx, /no lo vuelvas a preguntar/);
        assert.match(ctx, /Actividad: venta de ropa/);
        const { rows: [p] } = await c.query('SELECT estado_comercial FROM persona WHERE id = $1', [personaId]);
        assert.equal(p.estado_comercial, 'En conversación');
    });

    test('sin número de verdad (contacto @lid oculto) no se inventa nada', async () => {
        const r = await repo.asegurarProspectoDesdeWhatsapp({ sesion, conv: {}, nombre: 'Oculto', telefono: null }, c);
        assert.equal(r.creado, false);
    });
});
