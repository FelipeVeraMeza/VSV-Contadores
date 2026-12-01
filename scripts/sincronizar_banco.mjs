// ============================================================================
// DESCARGAR LA CARTOLA BCI DESDE LA CONSOLA · 30-11-2026
// ----------------------------------------------------------------------------
// Lo mismo que el botón «Actualizar» de Bancos y que la descarga automática del
// día 1, sin levantar el servidor:
//
//   node scripts/sincronizar_banco.mjs                 → cuentas que pueden entrar solas,
//                                                       desde la última cartola
//   node scripts/sincronizar_banco.mjs --meses 12      → los 12 meses que muestra el banco
//   node scripts/sincronizar_banco.mjs --cuenta <id>   → solo esa cuenta
//   node scripts/sincronizar_banco.mjs --probar        → solo dice qué cuentas entrarían
//
// Repetir no duplica: el anti-duplicados compara fecha, glosa, montos y saldo.
// ============================================================================
import 'dotenv/config';
import { pool } from '../src/database/db.js';
import { bancoConRobot } from '../src/lib/cartola.js';
import { credencialesDeCuenta, sincronizarCuentaConRobot } from '../src/controllers/bancos.controllers.js';

const arg = (nombre) => {
    const i = process.argv.indexOf(nombre);
    return i >= 0 ? process.argv[i + 1] : null;
};
const meses = arg('--meses') ? Math.max(1, Math.min(12, Number(arg('--meses')) || 1)) : null;
const soloCuenta = arg('--cuenta');
const probar = process.argv.includes('--probar');
// --historica: folio por folio desde la Cartola Histórica (0,025 UF c/u).
// --desde AAAA-MM-DD: trae los folios cerrados después de esa fecha.
const modo = process.argv.includes('--historica') ? 'historica' : null;
const desde = arg('--desde');

try {
    const { rows } = await pool.query(
        `SELECT c.*, e.es_principal, e.razon_social,
                (SELECT to_char(max(m.fecha), 'YYYY-MM-DD') FROM movimientos_bancarios m WHERE m.cuenta_id = c.id) AS hasta
           FROM cuenta_bancaria c JOIN empresa e ON e.id = c.empresa_id
          WHERE c.activo ${soloCuenta ? 'AND c.id = $1' : ''}
          ORDER BY e.es_principal DESC NULLS LAST, c.created_at`, soloCuenta ? [soloCuenta] : []);

    for (const c of rows) {
        if (!bancoConRobot(c.banco)) continue;
        const cred = await credenciales(c);
        const nombre = `${c.banco} · ${c.razon_social} · cartola al ${c.hasta || '—'}`;
        if (!cred) { console.log(`— ${nombre}: sin clave (ni guardada ni del .env), se salta.`); continue; }
        if (probar) { console.log(`✓ ${nombre}: entraría con ${c.usuario_encrypted ? 'la conexión guardada' : 'la clave del .env'}.`); continue; }
        console.log(`\n🏦 ${nombre}`);
        try {
            const r = await sincronizarCuentaConRobot(c, cred, { meses: meses ?? (modo ? 12 : null), origen: 'Consola', modo, desde });
            console.log(`✅ ${r.message}${r.desde ? ` Movimientos del ${r.desde} al ${r.hasta}.` : ''}`);
        } catch (e) {
            console.error(`❌ ${e.message}`);
            process.exitCode = 1;
        }
    }
} finally {
    await pool.end().catch(() => {});
}

async function credenciales(c) { return credencialesDeCuenta(c); }
