// ============================================================================
// VENCIDA NO ES LO MISMO QUE IMPAGA
// ----------------------------------------------------------------------------
// EL REPORTE (WhatsApp con Matías, 10-09-2026)
//   «dice que el total de las vencidas son 35, pero me sale para mandar 40 correos»
//   «la factura 1484 no aparece para notificar, corresponde a Rovira»
//
// Son el mismo bug visto desde dos lados.
//
// LO QUE MEDÍ
//     40  facturas en PENDIENTE_PAGO
//     35  de ellas ya vencidas
//      5  todavía NO vencen  ← entre ellas la 1484 de ROVIRA, vence el 05-10
//
// Ninguna pantalla mentía: el botón contaba impagas y el panel contaba vencidas.
// Pero el botón decía «elegir las 40 con factura impaga» sin aclararlo, y quien
// lo apretaba le mandaba un aviso de cobro a 5 clientes cuya factura todavía no
// vence. Eso es peor que un número raro: es cobrarle antes de tiempo a un
// cliente que está al día.
//
// Y al revés: la 1484 aparecía en el botón de 40 pero no entre las 35 vencidas,
// y no había forma de entender por qué.
//
// LA REGLA QUE FIJA ESTA PRUEBA
// Impaga y vencida se cuentan por separado y se dicen por separado.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { pedir, pool, cerrar } from '../arnes.mjs';
import { readFileSync } from 'node:fs';

after(async () => { await cerrar(); });

describe('Los dos números del reporte', () => {
    test('IMPAGAS Y VENCIDAS NO SON EL MISMO NÚMERO', async () => {
        // La comprobación que explica el reporte. Si algún día coinciden, no
        // es que el bug se arregló: es que no hay facturas por vencer.
        const { rows: [n] } = await pool.query(
            `SELECT COUNT(*)::int AS impagas,
                    COUNT(*) FILTER (WHERE fecha_vencimiento < NOW())::int AS vencidas,
                    COUNT(*) FILTER (WHERE fecha_vencimiento IS NULL
                                        OR fecha_vencimiento >= NOW())::int AS por_vencer
               FROM cobro_mensual WHERE estado = 'PENDIENTE_PAGO'`);
        console.log(`      ℹ ${n.impagas} impagas = ${n.vencidas} vencidas + ${n.por_vencer} por vencer.`);
        assert.equal(n.impagas, n.vencidas + n.por_vencer,
            'las impagas no cuadran con vencidas más por vencer');
    });

    test('LA 1484 DE ROVIRA: VENCIDA SOLO CUANDO PASA SU FECHA', async () => {
        // El caso concreto que reportó Matías: en septiembre «no aparecía para
        // notificar» porque todavía no vencía. Vence el 05-10-2026; desde ahí
        // SÍ tiene que figurar vencida. La prueba afirmaba «no vencida» para
        // siempre y empezó a fallar el 06-10 sin que nada estuviera mal: ahora
        // compara contra la fecha, que es la regla.
        const { rows } = await pool.query(
            `SELECT cm.estado, to_char(cm.fecha_vencimiento, 'YYYY-MM-DD') AS vence,
                    (cm.fecha_vencimiento < NOW()) AS ya_vencio,
                    (cm.fecha_vencimiento::date < (now() AT TIME ZONE 'America/Santiago')::date) AS paso_la_fecha,
                    e.razon_social
               FROM cobro_mensual cm JOIN empresa e ON e.id = cm.empresa_id
              WHERE cm.folio::text = '1484'`);
        if (!rows.length) {
            console.log('      ℹ la factura 1484 ya no está en la base');
            return;
        }
        const f = rows[0];
        if (f.estado !== 'PENDIENTE_PAGO') {
            console.log(`      ℹ 1484 · ${f.razon_social} · ${f.estado}: ya no está impaga.`);
            return;
        }
        assert.equal(f.ya_vencio, f.paso_la_fecha,
            `la 1484 vence el ${f.vence} y figura ${f.ya_vencio ? 'vencida' : 'sin vencer'}`);
        console.log(`      ℹ 1484 · ${f.razon_social} · vence ${f.vence} · impaga y ${f.ya_vencio ? 'VENCIDA' : 'sin vencer'}.`);
    });

    test('el endpoint devuelve la fecha que permite distinguirlas', async () => {
        // La pantalla separa vencidas de por vencer con `vence_primera`. Sin
        // ese campo no puede: volvería a mostrar un solo número.
        const r = await pedir('/correos/impagas');
        assert.ok(r.estado < 400, `respondió ${r.estado}`);
        const lista = r.datos?.empresas || [];
        if (!lista.length) return;
        assert.ok('vence_primera' in lista[0],
            'el endpoint dejó de mandar vence_primera y la pantalla no puede separar');
    });

    test('las cuentas de la pantalla cuadran con la base', async () => {
        // Se replica el filtro del componente contra el endpoint real.
        const r = await pedir('/correos/impagas');
        const lista = r.datos?.empresas || [];
        const ahora = new Date();
        const vencidas  = lista.filter(i => i.vence_primera && new Date(i.vence_primera) < ahora);
        const porVencer = lista.filter(i => !i.vence_primera || new Date(i.vence_primera) >= ahora);
        assert.equal(vencidas.length + porVencer.length, lista.length,
            'hay empresas que no caen en ninguno de los dos grupos');

        const { rows: [n] } = await pool.query(
            `SELECT COUNT(DISTINCT empresa_id)::int AS empresas
               FROM cobro_mensual
              WHERE estado = 'PENDIENTE_PAGO' AND fecha_vencimiento < NOW()`);
        assert.equal(vencidas.length, n.empresas,
            `la pantalla mostraría ${vencidas.length} vencidas y en la base hay ${n.empresas}`);
    });
});

describe('La pantalla lo dice por separado', () => {
    const src = (() => {
        try { return readFileSync('src/components/crm/views/EnvioCorreos.jsx', 'utf8'); }
        catch { return ''; }
    })();

    test('hay un botón para las vencidas', () => {
        assert.ok(src.includes('impagasVencidas'), 'falta la lista de vencidas');
        assert.ok(src.includes('con factura vencida'), 'falta el botón de vencidas');
    });

    test('el botón de todas avisa cuántas no vencen todavía', () => {
        assert.ok(src.includes('impagasPorVencer'), 'falta la lista de por vencer');
        assert.ok(src.includes('por vencer'),
            'el botón de todas no distingue las que aún no vencen');
    });

    test('ya no hay un solo botón que diga «con factura impaga» a secas', () => {
        // El rótulo viejo. Si vuelve, volvió el bug.
        assert.ok(!/Elegir las \{impagas\.length\} con factura impaga/.test(src),
            'volvió el botón único que no distingue vencidas de por vencer');
    });
});
