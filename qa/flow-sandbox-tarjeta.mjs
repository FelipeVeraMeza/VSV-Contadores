// ============================================================================
// PRUEBA MANUAL DEL COBRO CON TARJETA CONTRA EL SANDBOX DE FLOW · 09-12-2026
// ----------------------------------------------------------------------------
// Flow DE VERDAD (sandbox.flow.cl, tarjetas de prueba, sin plata) + Postgres
// DESECHABLE (PGlite con la estructura de producción). La base de producción
// no se toca: si el pool no apunta al Postgres desechable, se detiene.
//
// Levanta un servidor chico (sin WhatsApp ni nada más) con solo las rutas de la
// tarjeta, crea una empresa y dos facturas de prueba, e imprime el enlace
// «Pagar con tarjeta». Abres el enlace, pones la tarjeta de prueba de Flow y
// vuelves: la tarjeta queda guardada y se cobra la factura 1. Después /dia3
// simula el día 3 con la factura 2 (cargo automático a la tarjeta guardada).
//
// NECESITA en .env (cuenta de sandbox.flow.cl → Integraciones):
//   FLOW_SANDBOX_API_KEY=...
//   FLOW_SANDBOX_SECRET_KEY=...
//
//   node qa/flow-sandbox-tarjeta.mjs [correo-del-cliente]
// ============================================================================
import 'dotenv/config';
import { abrirPostgres, ORG } from './rentaPostgres.mjs';
import http from 'node:http';

const PUERTO = 4555;
const BASE = `http://localhost:${PUERTO}`;
const correo = process.argv[2] || 'pipealvm@gmail.com';

const { FLOW_SANDBOX_API_KEY, FLOW_SANDBOX_SECRET_KEY } = process.env;
if (!FLOW_SANDBOX_API_KEY || !FLOW_SANDBOX_SECRET_KEY) {
    console.error('Faltan FLOW_SANDBOX_API_KEY y FLOW_SANDBOX_SECRET_KEY en .env (cuenta de sandbox.flow.cl → Integraciones).');
    process.exit(1);
}
// rentaPostgres deja Flow sin claves; acá van las del SANDBOX, nunca las de producción.
Object.assign(process.env, {
    FLOW_API_KEY: FLOW_SANDBOX_API_KEY, FLOW_SECRET_KEY: FLOW_SANDBOX_SECRET_KEY,
    FLOW_API_URL: 'https://sandbox.flow.cl/api',
    PUBLIC_API_URL: `${BASE}/api`, FRONTEND_URL: BASE,
});

const pg = await abrirPostgres({
    esquema: './fixtures/esquema-bancos.sql',
    migraciones: ['../src/DatabaseThings/migrations/2026-12-09_flow_tarjeta.sql'],
});
const ct = await import('../src/services/flow/cargoTarjeta.js');
const flowApi = await import('../src/services/flow/flowApi.js');
if (!/sandbox\.flow\.cl/.test(process.env.FLOW_API_URL)) throw new Error('No apunta al sandbox: se detiene.');

// La empresa y sus dos facturas (montos chicos, con IVA: $1.190 y $2.380).
const [e] = await pg.sql(`INSERT INTO empresa (organizacion_id, razon_social, email_corporativo) VALUES ($1, 'EMPRESA PRUEBA SANDBOX SPA', $2) RETURNING id`, [ORG, correo]);
const [f1] = await pg.sql(
    `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado, folio, tipo_dte, estado, fecha_emision, fecha_vencimiento)
     VALUES ($1, $2, '2026-11-01', 1000, 1000, '90001', '33', 'PENDIENTE_PAGO', '2026-11-28 12:00-03', '2026-12-05') RETURNING id`, [ORG, e.id]);
const [f2] = await pg.sql(
    `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado, folio, tipo_dte, estado, fecha_emision, fecha_vencimiento)
     VALUES ($1, $2, '2026-12-01', 2000, 2000, '90002', '33', 'PENDIENTE_PAGO', '2026-12-28 12:00-03', '2027-01-05') RETURNING id`, [ORG, e.id]);
const enlace = await ct.crearEnlaceTarjeta({ organizacionId: ORG, empresaId: e.id, cobroId: f1.id });

const estado = async () => ({
    tarjeta: await pg.sql(`SELECT customer_id, estado, tarjeta_tipo, tarjeta_ultimos FROM flow_cliente`),
    cargos: await pg.sql(`SELECT intento, estado, origen, monto::int, commerce_order, error_mensaje FROM cargo_tarjeta ORDER BY created_at`),
    pagos: await pg.sql(`SELECT commerce_order, origen, estado, revision, monto::int, medio FROM pago_flow ORDER BY created_at`),
});
const html = (titulo, cuerpo) => `<!doctype html><meta charset="utf-8"><title>${titulo}</title>
<body style="font-family:system-ui;max-width:860px;margin:24px auto;padding:0 16px;color:#222">
<h2>${titulo}</h2>${cuerpo}
<p><a href="/estado">Ver la base</a> · <a href="/dia3">Simular el día 3 (factura 2)</a> · <a href="${enlace.url}">Enlace «Pagar con tarjeta»</a></p></body>`;
const pre = (x) => `<pre style="background:#f4f4f4;padding:12px;overflow:auto">${JSON.stringify(x, null, 2).replace(/</g, '&lt;')}</pre>`;
const cuerpoDe = (req) => new Promise((ok) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => ok(new URLSearchParams(b))); });

const servidor = http.createServer(async (req, res) => {
    const u = new URL(req.url, BASE);
    const ir = (a) => { res.writeHead(303, { Location: a }); res.end(); };
    const mostrar = (t, c) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html(t, c)); };
    try {
        console.log(`→ ${req.method} ${u.pathname}`);
        const m = u.pathname.match(/^\/api\/flow\/tarjeta\/([\w-]+)$/);
        if (m) return ir(await ct.abrirEnlaceTarjeta(m[1]));
        if (u.pathname === '/api/flow/tarjeta-retorno') {
            const token = req.method === 'POST' ? (await cuerpoDe(req)).get('token') : u.searchParams.get('token');
            console.log(`  token de Flow: ${token}`);
            return ir(await ct.retornoTarjeta(token));
        }
        if (u.pathname === '/pago') return mostrar(`Vuelta al cliente: ${u.searchParams.get('estado')}`, pre(Object.fromEntries(u.searchParams)) + '<h3>La base</h3>' + pre(await estado()));
        if (u.pathname === '/estado') return mostrar('La base', pre(await estado()));
        if (u.pathname === '/dia3') {
            const r = await ct.corridaDelDia({
                organizacionId: ORG, hoy: '2027-01-03', api: flowApi, encendido: true, soloPrincipal: false, limite: 5,
                sincronizar: async () => ({ omitido: 'sandbox' }), banco: async () => ({ alDia: true }),
                avisar: async (a) => console.log('  aviso al equipo:', a.titulo, '·', a.descripcion),
            });
            return mostrar('Día 3 (03-01-2027): cargo automático', pre(r) + '<h3>La base</h3>' + pre(await estado()));
        }
        res.writeHead(404); res.end('no');
    } catch (err) {
        console.error('  ✖', err.message);
        mostrar('Error', pre({ error: err.message, codigo: err.codigo, status: err.status }));
    }
});
servidor.listen(PUERTO, () => {
    console.log('\n  SANDBOX DE FLOW · base desechable · producción NO se toca');
    console.log(`  Empresa de prueba con correo ${correo}`);
    console.log(`  Factura 1: $1.190 (se cobra al poner la tarjeta) · Factura 2: $2.380 (día 3)\n`);
    console.log(`  1) Abre:  ${enlace.url}`);
    console.log(`  2) Pon la tarjeta de prueba de Flow sandbox y vuelve.`);
    console.log(`  3) Después:  ${BASE}/dia3\n  Ctrl+C para terminar (la base se borra).\n`);
});
const cerrar = async () => { servidor.close(); await pg.cerrar(); process.exit(0); };
process.on('SIGINT', cerrar);
