// ============================================================================
// PROBAR EL GUARDADO DE LA TARJETA EN EL AMBIENTE DE PRUEBAS DE FLOW
// 09-12-2026, rehecho el 23-12-2026
// ----------------------------------------------------------------------------
// Flow DE VERDAD, pero en sandbox.flow.cl: tarjetas de prueba y sin plata. La base
// es DESECHABLE (PGlite con la estructura de producción) y se borra al cerrar: si
// el programa no apunta a ella, se detiene. No sale ningún correo.
//
// Sirve para ver qué pasa al REGISTRAR una tarjeta, sin cobrar nada: qué muestra
// Flow, con qué vuelve y qué guarda cada lado. El pedido de cobro (con su espera y
// su cancelación) está aparte y también es de mentira.
//
// NECESITA en .env las claves del ambiente de pruebas (NO sirven las de producción):
//   1. Crear una cuenta gratis en https://sandbox.flow.cl/app/web/register.php
//   2. Copiar las claves de https://sandbox.flow.cl/app/web/misDatos.php (Integraciones)
//        FLOW_SANDBOX_API_KEY=...
//        FLOW_SANDBOX_SECRET_KEY=...
//
//   node qa/flow-sandbox-tarjeta.mjs [correo-del-cliente-de-prueba]
//
// Tarjeta de prueba: 4051 8856 0044 6623, cualquier vencimiento, CVV 123.
// Banco simulado: RUT 11.111.111-1, clave 123.
// ============================================================================
import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { abrirPostgres, ORG } from './rentaPostgres.mjs';

const PUERTO = 4555;
const BASE = `http://localhost:${PUERTO}`;
const correo = process.argv[2] || 'cliente-de-prueba@example.com';

const { FLOW_SANDBOX_API_KEY, FLOW_SANDBOX_SECRET_KEY } = process.env;
if (!FLOW_SANDBOX_API_KEY || !FLOW_SANDBOX_SECRET_KEY) {
    console.error('Faltan FLOW_SANDBOX_API_KEY y FLOW_SANDBOX_SECRET_KEY en .env: arriba en este archivo dice cómo sacarlas.');
    process.exit(1);
}
// rentaPostgres deja Flow sin claves; acá van las del SANDBOX, nunca las de producción.
Object.assign(process.env, {
    FLOW_API_KEY: FLOW_SANDBOX_API_KEY, FLOW_SECRET_KEY: FLOW_SANDBOX_SECRET_KEY,
    FLOW_API_URL: 'https://sandbox.flow.cl/api',
    PUBLIC_API_URL: `${BASE}/api`, FRONTEND_URL: BASE,
    FLOW_CARGO_AUTOMATICO: '1', FLOW_CARGO_MODO_PRUEBA: '0', ENLACES_SECRETO: randomBytes(16).toString('hex'),
});

const pg = await abrirPostgres({
    esquema: './fixtures/esquema-bancos.sql',
    migraciones: ['../src/DatabaseThings/migrations/2026-12-09_flow_tarjeta.sql', '../src/DatabaseThings/migrations/2026-12-23_tarjeta_autorizacion.sql'],
});
const ct = await import('../src/services/flow/cargoTarjeta.js');
const flowApi = await import('../src/services/flow/flowApi.js');
const { envioTarjeta } = await import('../src/services/flow/tarjetaCorreos.js');
const { TEXTO_AUTORIZACION, sumarDias } = await import('../src/lib/cargoTarjeta.js');
const { hoyChile } = await import('../src/lib/hoyChile.js');
if (!/^https:\/\/sandbox\.flow\.cl\//.test(process.env.FLOW_API_URL)) throw new Error('No apunta al sandbox: se detiene.');
envioTarjeta.fn = async (m) => console.log(`  correo que se mandaría: «${m.subject}»`);

const hoy = hoyChile();
const QUIEN = { nombre: 'Prueba guiada' };
const [e] = await pg.sql(`INSERT INTO empresa (organizacion_id, razon_social, email_corporativo) VALUES ($1, 'EMPRESA PRUEBA SANDBOX SPA', $2) RETURNING id`, [ORG, correo]);
// Una factura de $1.000 + IVA, por si se quiere probar también el pedido.
const [f] = await pg.sql(
    `INSERT INTO cobro_mensual (organizacion_id, empresa_id, periodo, monto_esperado, monto_facturado, folio, tipo_dte, estado, fecha_emision, fecha_vencimiento, empresa_plan_id)
     VALUES ($1, $2, date_trunc('month', $3::date), 1000, 1000, '90001', '33', 'PENDIENTE_PAGO', now(), $3::date + 5, gen_random_uuid()) RETURNING id`, [ORG, e.id, hoy]);

const guardado = async () => ({
    'en nuestra base': (await pg.sql(`SELECT estado, tarjeta_tipo, tarjeta_ultimos, customer_id, inscrita_at, baja_at FROM flow_cliente`))[0] || 'nada todavía',
    'lo que autorizó el cliente': (await pg.sql(`SELECT autorizacion_version, autorizacion_at, autorizacion_ip, tipo, estado, resultado FROM flow_inscripcion WHERE autorizacion_at IS NOT NULL ORDER BY created_at DESC`)),
    'pedidos de cobro': await pg.sql(`SELECT estado, monto::int, cobrar_el::text, motivo FROM cargo_solicitud ORDER BY created_at`),
    'cargos (de mentira)': await pg.sql(`SELECT estado, vuelta, monto::int, commerce_order, error_mensaje FROM cargo_tarjeta ORDER BY created_at`),
});
const pre = (x) => `<pre style="background:#f4f4f4;padding:12px;overflow:auto">${JSON.stringify(x, null, 2).replace(/</g, '&lt;')}</pre>`;
const html = (titulo, cuerpo) => `<!doctype html><html lang="es"><meta charset="utf-8"><title>${titulo}</title>
<body style="font-family:system-ui;max-width:860px;margin:24px auto;padding:0 16px;color:#222;line-height:1.5">
<p style="background:#fff8e6;border:1px solid #e8d9a8;padding:8px 12px">Ambiente de pruebas de Flow. No hay plata real ni correos.</p>
<h2>${titulo}</h2>${cuerpo}
<h3>La tarjeta (no cobra nada)</h3>
<ol><li><a href="/registrar">Registrar la tarjeta</a>: 4051 8856 0044 6623, cualquier vencimiento, CVV 123; en el banco, RUT 11.111.111-1 y clave 123.</li>
<li><a href="/flow">Preguntarle a Flow qué tiene guardado</a></li><li><a href="/cambiar">Cambiarla por otra</a></li><li><a href="/baja">Darla de baja</a></li></ol>
<h3>El cobro (de mentira)</h3>
<ol><li><a href="/pedir">Pedir el cobro de $1.190 a 2 días</a></li><li><a href="/hoy">Pasada de hoy: no debe cobrar</a></li><li><a href="/cancelar">Cancelar el pedido</a></li><li><a href="/cobrar">Pasada de su día: cobra solo si sigue pedido</a></li></ol>
<p><a href="/">Ver lo guardado</a></p></body></html>`;
const cuerpoDe = (req) => new Promise((ok) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => ok(new URLSearchParams(b))); });
// En la app cada día se cobra una sola vez; acá se puede repetir para mirar.
const pasada = async (dia) => { await pg.sql('DELETE FROM cargo_corrida'); return ct.corridaDelDia({
    organizacionId: ORG, hoy: dia, api: flowApi, encendido: true, soloPrincipal: false, limite: 5,
    sincronizar: async () => ({ omitido: 'sandbox' }), banco: async () => ({ alDia: true }),
    avisar: async (a) => console.log('  aviso al equipo:', a.titulo, '·', a.descripcion),
}); };
const pedido = async () => (await pg.sql(`SELECT id, cobrar_el::text AS dia FROM cargo_solicitud ORDER BY created_at DESC LIMIT 1`))[0];

const servidor = http.createServer(async (req, res) => {
    const u = new URL(req.url, BASE);
    const ir = (a) => { res.writeHead(303, { Location: a }); res.end(); };
    const mostrar = async (t, x) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html(t, `${x ? pre(x) : ''}<h3>Lo guardado</h3>${pre(await guardado())}`)); };
    const desde = { ip: req.socket.remoteAddress, agente: req.headers['user-agent'] };
    try {
        if (u.pathname !== '/favicon.ico') console.log(`→ ${req.method} ${u.pathname}`);
        if (u.pathname === '/') return await mostrar('Guardar una tarjeta en Flow');
        if (u.pathname === '/registrar') return ir(new URL((await ct.crearEnlaceTarjeta({ organizacionId: ORG, empresaId: e.id })).url).pathname);
        const m = u.pathname.match(/^\/tarjeta\/([\w-]+)$/);
        if (m) {
            // Lo mismo que AbrirTarjeta.jsx: muestra lo que se autoriza y sigue con un POST.
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            return res.end(`<!doctype html><html lang="es"><meta charset="utf-8"><title>Registrar tu tarjeta</title><body style="font-family:system-ui;max-width:460px;margin:80px auto"><h2>Registrar tu tarjeta</h2><p>${TEXTO_AUTORIZACION}</p><form method="post" action="/api/flow/tarjeta/${m[1]}"><button>Seguir a Flow (pruebas)</button></form></body></html>`);
        }
        const a = u.pathname.match(/^\/api\/flow\/tarjeta\/([\w-]+)$/);
        if (a && req.method === 'POST') return ir(await ct.abrirEnlaceTarjeta(a[1], { desde }));
        if (u.pathname === '/api/flow/tarjeta-retorno') {
            return ir(await ct.retornoTarjeta(req.method === 'POST' ? (await cuerpoDe(req)).get('token') : u.searchParams.get('token')));
        }
        if (u.pathname === '/pago') return await mostrar(`Volvió de Flow: ${u.searchParams.get('estado')}`, Object.fromEntries(u.searchParams));
        if (u.pathname === '/flow') {
            const [c] = await pg.sql('SELECT customer_id FROM flow_cliente');
            return await mostrar('Lo que dice Flow', c?.customer_id ? await flowApi.obtenerCliente(c.customer_id) : { aviso: 'Todavía no hay cliente en Flow: registra la tarjeta primero.' });
        }
        if (u.pathname === '/cambiar') return ir(await ct.iniciarCambio({ organizacionId: ORG, empresaId: e.id }, { desde }));
        if (u.pathname === '/baja') return await mostrar('Dada de baja', await ct.darDeBaja({ organizacionId: ORG, empresaId: e.id, usuario: QUIEN }));
        if (u.pathname === '/pedir') return await mostrar('Pedido de cobro', await ct.pedirCobros({ organizacionId: ORG, cobros: [{ cobroId: f.id, monto: 1190, revisado: true }], espera: 2, usuario: QUIEN }));
        if (u.pathname === '/cancelar') { const p = await pedido(); return await mostrar('Cancelar', p ? await ct.cancelarCobro({ organizacionId: ORG, solicitudId: p.id, usuario: QUIEN }) : { aviso: 'No hay ningún pedido.' }); }
        if (u.pathname === '/hoy') return await mostrar(`Pasada de hoy (${hoy})`, await pasada(hoy));
        if (u.pathname === '/cobrar') { const dia = (await pedido())?.dia || sumarDias(hoy, 2); return await mostrar(`Pasada del ${dia}`, await pasada(dia)); }
        res.writeHead(404); return res.end('no');
    } catch (err) {
        console.error('  ✖', err.message);
        return mostrar('Algo no resultó', { error: err.message, codigo: err.codigo, status: err.status }).catch(() => res.end());
    }
});
servidor.listen(PUERTO, '127.0.0.1', () => {
    console.log(`\n  AMBIENTE DE PRUEBAS DE FLOW · base desechable · producción NO se toca\n\n  Abre:  ${BASE}\n\n  Ctrl+C para terminar (la base se borra).\n`);
});
process.on('SIGINT', async () => { servidor.close(); await pg.cerrar(); process.exit(0); });
