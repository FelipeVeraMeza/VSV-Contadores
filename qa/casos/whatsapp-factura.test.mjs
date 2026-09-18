// ============================================================================
// MANDAR LA FACTURA POR WHATSAPP  ·  18-09-2026
// ----------------------------------------------------------------------------
// Definido por Mati el 04-09 (FACTURADOR, P5 y P6): el botón abre WhatsApp con
// el número y el mensaje escritos, y deja elegir a qué número mandarlo.
//
// LO QUE MÁS IMPORTA ES EL NÚMERO. Un número mal armado no falla: abre un chat
// con alguien que no es el cliente, o con nadie. El CRM arma sus enlaces
// quitando los no-dígitos nomás, y con un celular escrito sin el 56 eso abre un
// número inexistente. Los casos salen de los teléfonos reales medidos el 18-09:
// 159 con 569, 1 sin el 56, 5 con texto sin dígitos.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pedir, pool, cerrar, sesionDe } from '../arnes.mjs';
import { decrypt } from '../../src/utils/crypto.js';
import {
    numeroParaWhatsapp, numeroLegible, enlaceWhatsapp, mensajeFactura,
} from '../../src/lib/whatsapp.js';

after(cerrar);

describe('El número', () => {
    test('CON 56 QUEDA IGUAL, SOLO DÍGITOS', () => {
        assert.equal(numeroParaWhatsapp('56 9 5155 8595'), '56951558595');
        assert.equal(numeroParaWhatsapp('+56951558595'), '56951558595');
    });

    test('SIN EL 56 SE LE AGREGA — el caso que el CRM rompe', () => {
        // Sin código de país, wa.me abre un chat con un número que no existe.
        assert.equal(numeroParaWhatsapp('9 4958 1234'), '56949581234');
        assert.equal(numeroParaWhatsapp('949581234'), '56949581234');
    });

    test('un celular antiguo de 8 dígitos lleva 569', () => {
        assert.equal(numeroParaWhatsapp('8725 4657'), '56987254657');
    });

    test('TEXTO SIN NÚMERO NO SE CONVIERTE EN UN NÚMERO', () => {
        for (const t of ['Sin registro', '', null, undefined, 'SIN_DATO']) {
            assert.equal(numeroParaWhatsapp(t), null, `«${t}» se convirtió en un número`);
        }
    });

    test('un largo raro no se adivina', () => {
        // Adivinar es escribirle a un desconocido con la factura de un cliente.
        assert.equal(numeroParaWhatsapp('123'), null);
        assert.equal(numeroParaWhatsapp('569515585951234'), null);
    });

    test('se muestra legible', () => {
        assert.equal(numeroLegible('56951558595'), '+56 9 5155 8595');
    });
});

describe('El enlace y el mensaje', () => {
    test('EL MENSAJE VIAJA CODIFICADO', () => {
        // Un «N°» o un «$» sin codificar corta el texto a la mitad en wa.me.
        const url = enlaceWhatsapp('56951558595', 'Factura N° 1484 por $416.500 & más');
        assert.ok(url.startsWith('https://wa.me/56951558595?text='));
        assert.ok(!url.includes(' ') && !url.includes('&m'), 'el texto no se codificó');
        assert.equal(decodeURIComponent(url.split('text=')[1]), 'Factura N° 1484 por $416.500 & más');
    });

    test('el mensaje dice folio, fecha y monto con puntos de miles', () => {
        const m = mensajeFactura({ nombre: 'ROBERTO ANDRES SALAS', folio: 1484, tipoDte: 33, total: 416500, fecha: '2026-09-08T12:00:00' });
        assert.match(m, /^Hola ROBERTO,/);
        assert.match(m, /factura N° 1484/);
        assert.match(m, /\$416\.500/);
        assert.match(m, /08-09-2026/);
    });

    test('una exenta se nombra como exenta', () => {
        assert.match(mensajeFactura({ folio: 9, tipoDte: 34 }), /factura exenta N° 9/);
    });
});

// ── Por HTTP ────────────────────────────────────────────────────────────────
describe('Los números de un cliente', () => {
    let rutConTelefono = null;

    before(async () => {
        const sesion = await sesionDe();
        const { rows } = await pool.query(
            `SELECT rut_encrypted FROM empresa
              WHERE organizacion_id = $1 AND NULLIF(TRIM(telefono_corporativo), '') IS NOT NULL
                AND rut_encrypted IS NOT NULL LIMIT 5`, [sesion?.organizacion_id || null]);
        for (const r of rows) {
            try { const rut = decrypt(r.rut_encrypted); if (rut) { rutConTelefono = rut; break; } } catch { /* sigue */ }
        }
    });

    test('DEVUELVE LOS NÚMEROS NORMALIZADOS, SIN REPETIR', async () => {
        if (!rutConTelefono) return;
        const r = await pedir(`/dte-consulta/whatsapp-destinos?rut=${encodeURIComponent(rutConTelefono)}`);
        assert.equal(r.estado, 200, `respondió ${r.estado}: ${r.datos?.message}`);
        assert.ok(r.datos.destinos.length > 0, 'un cliente con teléfono salió sin números');
        for (const d of r.datos.destinos) {
            assert.match(d.numero, /^56\d{9}$/, `número mal armado: ${d.numero}`);
        }
        const numeros = r.datos.destinos.map(d => d.numero);
        assert.equal(new Set(numeros).size, numeros.length, 'un mismo número aparece dos veces');
    });

    test('acepta el RUT con puntos y con k minúscula', async () => {
        if (!rutConTelefono) return;
        const [cuerpo, dv] = rutConTelefono.split('-');
        const conPuntos = Number(cuerpo).toLocaleString('es-CL') + '-' + dv.toLowerCase();
        const r = await pedir(`/dte-consulta/whatsapp-destinos?rut=${encodeURIComponent(conPuntos)}`);
        assert.equal(r.estado, 200, `con «${conPuntos}» respondió ${r.estado}`);
    });

    test('un RUT inválido se rechaza', async () => {
        const r = await pedir('/dte-consulta/whatsapp-destinos?rut=hola');
        assert.equal(r.estado, 400);
    });

    test('un RUT que no es cliente da 404', async () => {
        const r = await pedir('/dte-consulta/whatsapp-destinos?rut=11111111-1');
        assert.equal(r.estado, 404);
    });

    test('SIN SESIÓN NO SE ENTREGAN TELÉFONOS', async () => {
        // Son datos personales de los clientes: sin sesión, ni uno.
        if (!rutConTelefono) return;
        const r = await pedir(`/dte-consulta/whatsapp-destinos?rut=${encodeURIComponent(rutConTelefono)}`, { sinSesion: true });
        assert.equal(r.estado, 401, `entregó teléfonos sin sesión (${r.estado})`);
    });

    test('EL CLIENTE DE OTRA ORGANIZACIÓN NO SE VE', async () => {
        // Se CREA el caso en vez de buscarlo: la otra organización no tiene
        // empresas, y una prueba de aislamiento sin caso pasa aunque el filtro
        // no exista. La empresa es temporal y se borra al terminar.
        const sesion = await sesionDe();
        const { rows: [otra] } = await pool.query(
            `SELECT id FROM organizacion WHERE id IS DISTINCT FROM $1::uuid LIMIT 1`,
            [sesion?.organizacion_id || null]);
        if (!otra) { console.log('      ℹ no hay otra organización: aislamiento sin caso'); return; }

        const rut = '5000001-1';   // inventado y fuera de rango real: no choca con clientes
        const { encrypt } = await import('../../src/utils/crypto.js');
        const { rows: [emp] } = await pool.query(
            `INSERT INTO empresa (razon_social, rut_encrypted, rut_hash, giro, regimen_tributario,
                                  activo, organizacion_id, telefono_corporativo)
             VALUES ('QA-WA OTRA ORGANIZACIÓN', $1, encode(sha256($2::bytea),'hex'), 'QA', 'QA',
                     true, $3, '56 9 1111 2222')
             RETURNING id`, [encrypt(rut), rut, otra.id]);
        try {
            const r = await pedir(`/dte-consulta/whatsapp-destinos?rut=${rut}`);
            assert.equal(r.estado, 404,
                `entregó los teléfonos de un cliente de otra organización (${r.estado}): ${JSON.stringify(r.datos).slice(0, 120)}`);
        } finally {
            await pool.query('DELETE FROM empresa WHERE id = $1', [emp.id]);
        }
    });
});
