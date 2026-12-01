// ============================================================================
// PANEL COMERCIAL · LO DECIDIDO EL 30-11-2026
// ----------------------------------------------------------------------------
// Tarea «DECIDIR · Panel comercial: período, encabezado y «Mías / Equipo»».
//   · Períodos: Hoy / Semana / Mes / Año / Rango, arranca en Mes.
//   · Encabezado: la fecha + cobrado contra la meta (no «fecha · usuario»).
//   · «Mías / Equipo» → «Todo el equipo / Mis cuentas»; el administrador
//     arranca en «Todo el equipo».
// ============================================================================
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../src/components/crm/views/CrmDashboard.jsx', import.meta.url), 'utf8');

test('P · los cinco períodos y arranca en «Mes»', () => {
    for (const p of ["'hoy'", "'semana'", "'mes'", "'anio'", "'custom'"]) assert.ok(src.includes(`id: ${p}`), p);
    assert.match(src, /const \[periodo, setPeriodo\] = useState\('mes'\)/);
});
test('P · el encabezado muestra lo cobrado contra la meta, no el nombre del usuario', () => {
    assert.match(src, /data-testid="encabezado-panel"/);
    assert.match(src, /cobrado <b[^>]*>\{fmt\(m\.ventasMes\)\}<\/b> de la meta \{fmt\(m\.metaMensual\)\}/);
    assert.doesNotMatch(src, /\{hoy\}\{nombre \?/);
});
test('P · «Todo el equipo / Mis cuentas», y el administrador arranca en el equipo', () => {
    assert.match(src, />Todo el equipo</);
    assert.match(src, />Mis cuentas</);
    assert.match(src, /useState\(esAdmin \? 'equipo' : 'mias'\)/);
});
