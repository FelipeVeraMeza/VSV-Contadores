/**
 * PLANTILLAS DE COBRANZA CON ENLACE PERSONALIZADO · 06-10-2026
 *
 * «Recordatorio de pago» y «Factura impaga · servicio suspendido»:
 *   · el botón de Flow genérico (el cliente escribía el monto) pasa a
 *     {{enlace_pago}}: un enlace por cliente con el saldo exacto de su factura;
 *   · «hasta el 5 de Octubre» (escrito fijo: en noviembre iba a decir octubre)
 *     pasa a {{vencimiento}};
 *   · «Valor a pagar {{valor_plan}} + IVA = {{monto_total}}» mezclaba el precio
 *     del PLAN con el total de la FACTURA: si no coincidían, el correo mostraba
 *     dos cifras que no cuadran. Pasa a {{monto_neto}} (el neto de la factura);
 *   · se pide indicar el N° de factura en el comentario de la transferencia
 *     (caso B07: el banco no dice quién transfiere).
 * Los datos de la cuenta BCI se revisaron y están correctos: no se tocan.
 *
 * Antes de cambiar, escribe ROLLBACK_2026-10-06_plantillas_cobranza.sql con el
 * texto original. Idempotente: si ya está aplicado no cambia nada.
 *
 *     node src/DatabaseThings/migrations/aplicar_2026-10-06_plantillas_cobranza.mjs
 */
import { writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from '../../database/db.js';

const GENERICO = 'https://www.flow.cl/btn.php?token=xe78c9acb73c3eff5e917d5c932a4a2f7f971abe';
const AQUI = path.dirname(fileURLToPath(import.meta.url));
const ROLLBACK = path.join(AQUI, 'ROLLBACK_2026-10-06_plantillas_cobranza.sql');

const CAMBIOS = {
    'Recordatorio de pago': [
        ['Valor a pagar {{valor_plan}} + IVA = <b>{{monto_total}}.</b>', 'Valor a pagar {{monto_neto}} + IVA = <b>{{monto_total}}</b>.'],
        ['La factura puede ser pagada hasta el 5 de Octubre.', 'La factura puede ser pagada hasta el {{vencimiento}}.'],
        ['<p>MATIAS.OLIVOS@VSVCONSULTORES.COM</p>', '<p>MATIAS.OLIVOS@VSVCONSULTORES.COM</p><p>Al transferir, indica en el comentario la factura N° {{factura}}.</p>'],
        ['<p><b>LINK DE PAGO</b>&nbsp;</p><p>' + GENERICO + '</p>', '<p><b>LINK DE PAGO</b> (débito o crédito, con el monto exacto de tu factura)</p><p>{{enlace_pago}}</p>'],
    ],
    'Factura impaga · servicio suspendido': [
        ['Número de cuenta: 70809538\nMATIAS.OLIVOS@VSVCONSULTORES.COM', 'Número de cuenta: 70809538\nMATIAS.OLIVOS@VSVCONSULTORES.COM\nAl transferir, indica en el comentario la factura N°{{factura}}.'],
        ['[Pagar en línea](' + GENERICO + ')', '[Pagar en línea]({{enlace_pago}})'],
    ],
};

const sqlTexto = (t) => `$plantilla$${t}$plantilla$`;

try {
    const { rows } = await pool.query(
        `SELECT id, nombre, cuerpo FROM correo_plantilla WHERE nombre = ANY($1)`, [Object.keys(CAMBIOS)]);
    const rollback = [];
    for (const r of rows) {
        let nuevo = r.cuerpo;
        const aplicados = [];
        for (const [antes, despues] of CAMBIOS[r.nombre]) {
            if (nuevo.includes(despues)) continue;           // ya aplicado
            if (!nuevo.includes(antes)) { console.log(`⚠️  ${r.nombre}: no encontré «${antes.slice(0, 50)}…»`); continue; }
            nuevo = nuevo.split(antes).join(despues);
            aplicados.push(antes.slice(0, 40));
        }
        if (nuevo === r.cuerpo) { console.log(`= ${r.nombre}: sin cambios`); continue; }
        rollback.push(`UPDATE correo_plantilla SET cuerpo = ${sqlTexto(r.cuerpo)} WHERE id = '${r.id}';`);
        await pool.query('UPDATE correo_plantilla SET cuerpo = $2, updated_at = now() WHERE id = $1', [r.id, nuevo]);
        console.log(`✅ ${r.nombre}: ${aplicados.length} cambio(s)`);
    }
    if (rollback.length && !existsSync(ROLLBACK)) {
        writeFileSync(ROLLBACK, `-- Devuelve las plantillas de cobranza al texto del 06-10-2026, antes de\n-- aplicar_2026-10-06_plantillas_cobranza.mjs.\n${rollback.join('\n')}\n`);
        console.log(`↩️  Rollback escrito: ${ROLLBACK}`);
    }
} catch (e) {
    console.error('❌', e.message);
    process.exitCode = 1;
} finally {
    await pool.end();
}
