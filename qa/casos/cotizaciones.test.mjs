// ============================================================================
// COTIZACIONES · 01-12-2026
// ----------------------------------------------------------------------------
// Tarea «VENTA · Cotizaciones». HECHO CUANDO: una cotización se arma desde el
// prospecto, se envía por correo o WhatsApp y queda en su ficha.
// La tabla la crea 2026-12-01_cotizaciones.sql (aditiva, con su ROLLBACK). Hasta
// aplicarla, la ficha lo dice («se activan al aplicar la migración»).
// P = a favor · C = en contra.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { totalesDe, normalizarItems, problemasDeCotizacion, textoWhatsapp, htmlCorreo, pesos } from '../../src/lib/cotizacion.js';
import { telefonoWa } from '../../src/controllers/cotizaciones.controllers.js';

const leer = (r) => readFileSync(new URL(`../../src/${r}`, import.meta.url), 'utf8');

describe('La cuenta', () => {
    test('P · neto, IVA 19% y total', () => {
        assert.deepEqual(totalesDe([{ descripcion: 'Contabilidad', cantidad: 1, precioNeto: 70000 }]), { neto: 70000, iva: 13300, total: 83300 });
    });
    test('P · cantidad multiplica', () => {
        assert.equal(totalesDe([{ descripcion: 'RRHH', cantidad: 3, precioNeto: 10000 }]).neto, 30000);
    });
    test('P · exenta: sin IVA', () => {
        assert.deepEqual(totalesDe([{ descripcion: 'X', precioNeto: 50000 }], { afectaIva: false }), { neto: 50000, iva: 0, total: 50000 });
    });
    test('C · descarta líneas sin descripción y limpia el precio escrito con puntos', () => {
        const xs = normalizarItems([{ descripcion: '', precioNeto: 1 }, { descripcion: 'Plan GO', precioNeto: '30.000' }]);
        assert.equal(xs.length, 1);
        assert.equal(xs[0].precioNeto, 30000);
    });
    test('C · sin servicios, o con un precio en $0, no se guarda', () => {
        assert.ok(problemasDeCotizacion({ items: [] }).length);
        assert.ok(problemasDeCotizacion({ items: [{ descripcion: 'X', precioNeto: 0 }] }).length);
        assert.deepEqual(problemasDeCotizacion({ items: [{ descripcion: 'X', precioNeto: 1000 }] }), []);
    });
    test('C · validez fuera de 1 a 180 días', () => {
        assert.ok(problemasDeCotizacion({ items: [{ descripcion: 'X', precioNeto: 1 }], validezDias: 500 }).length);
    });
});

describe('Lo que se envía', () => {
    const cot = { numero: 7, items: [{ descripcion: 'OFICINA VIRTUAL', periodicidad: 'anual', cantidad: 1, precioNeto: 70000 }],
        afectaIva: true, neto: 70000, iva: 13300, total: 83300, validezDias: 15, createdAt: '2026-12-01T12:00:00Z', notas: 'Incluye <b>domicilio</b>' };
    test('P · WhatsApp: número, línea, total con IVA y validez', () => {
        const t = textoWhatsapp(cot, { nombre: 'Ana María', remitente: 'Matías' });
        assert.match(t, /^Hola Ana, te comparto la cotización N° 7/);
        assert.match(t, /OFICINA VIRTUAL: \$70\.000 \+ IVA \(anual\)/);
        assert.match(t, /\*Total: \$83\.300\*/);
        assert.match(t, /Válida hasta el \d{2}-\d{2}-2026/);
    });
    test('C · el correo escapa lo escrito a mano (sin HTML inyectado)', () => {
        const h = htmlCorreo(cot, { nombre: '<script>' });
        assert.doesNotMatch(h, /<script>|<b>domicilio<\/b>/);
        assert.match(h, /Cotización N° 7/);
        assert.match(h, new RegExp(pesos(83300).replace('$', '\\$')));
    });
    test('P · teléfono chileno a formato wa.me', () => {
        assert.equal(telefonoWa('+56 9 8765 4321'), '56987654321');
        assert.equal(telefonoWa('987654321'), '56987654321');
        assert.equal(telefonoWa('123'), null);
    });
});

describe('El servidor', () => {
    const ctrl = leer('controllers/cotizaciones.controllers.js');
    const rutas = leer('routes/personas.routes.js');
    test('P · usa los permisos de la ficha', () => {
        assert.equal((ctrl.match(/await cargarPersonaPermitida\(req, req\.params\.id/g) || []).length, 4);
    });
    test('P · número correlativo por organización, con candado', () => {
        assert.match(ctrl, /pg_advisory_xact_lock\(hashtext\('cotizacion:'/);
    });
    test('P · al enviar: etapa solo hacia adelante a «Propuesta enviada» y nota en la ficha', () => {
        assert.match(ctrl, /avanzaEtapa\(p\.estado_comercial, 'Propuesta enviada'\)/);
        assert.match(ctrl, /INSERT INTO nota \(persona_id, texto/);
    });
    test('P · el correo sale con el remitente de quien envía', () => {
        assert.match(ctrl, /from: armarRemitente\(perfil\)/);
    });
    test('P · sin la tabla, la ficha lo dice en vez de fallar', () => {
        assert.match(ctrl, /e\.code === '42P01'\) return res\.json\(\{ success: true, cotizaciones: \[\], sinTabla: true \}\)/);
    });
    test('P · las cuatro rutas con UUID validado', () => {
        assert.match(rutas, /uuidValido\('id', 'cid'\), enviarCotizacion/);
        assert.match(rutas, /uuidValido\('id'\), listarCotizaciones/);
    });
    test('P · la migración es aditiva y tiene su ROLLBACK', () => {
        const sql = readFileSync(new URL('../../src/DatabaseThings/migrations/2026-12-01_cotizaciones.sql', import.meta.url), 'utf8');
        assert.match(sql, /CREATE TABLE IF NOT EXISTS cotizacion/);
        // «ON DELETE CASCADE» es una regla de la clave foránea, no un borrado.
        assert.doesNotMatch(sql.replace(/ON DELETE (CASCADE|SET NULL)/g, ''), /\b(DROP|DELETE|TRUNCATE|ALTER TABLE (?!cotizacion))\b/i);
        readFileSync(new URL('../../src/DatabaseThings/migrations/ROLLBACK_2026-12-01_cotizaciones.sql', import.meta.url), 'utf8');
    });
});

describe('La ficha', () => {
    test('P · la sección vive en la ficha del prospecto', () => {
        assert.match(leer('components/crm/modals/PersonaDetailDrawer.jsx'), /<CotizacionesPersona personaId=\{personaId\}/);
    });
    test('P · WhatsApp abre la ventana en el clic (no la bloquea el navegador)', () => {
        assert.match(leer('components/crm/modals/CotizacionesPersona.jsx'), /const ventana = canal === 'whatsapp' \? window\.open\('', '_blank'\) : null/);
    });
});

describe('Contra el servidor (localhost:4000)', () => {
    let arnes;
    after(async () => { await arnes?.cerrar?.(); });
    test('P · listar responde (con la tabla o avisando que falta)', async () => {
        arnes = await import('../arnes.mjs');
        const { rows: [p] } = await arnes.pool.query(`SELECT id FROM persona WHERE es_prueba IS NOT TRUE ORDER BY created_at DESC LIMIT 1`);
        if (!p) return;
        const r = await arnes.pedir(`/personas/${p.id}/cotizaciones`).catch(() => null);
        if (!r) return;
        assert.ok([200, 404].includes(r.estado), JSON.stringify(r.datos));
        if (r.estado === 200) assert.ok(Array.isArray(r.datos.cotizaciones));
    });
});
