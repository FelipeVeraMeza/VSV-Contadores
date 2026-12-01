// ============================================================================
// AVISO CUANDO UNA TAREA CAMBIA DE ESTADO · 01-12-2026
// ----------------------------------------------------------------------------
// Tarea «DECIDIR · Avisar por correo cuando una tarea cambia de estado».
// Decidido (Felipe delegó, 30-11):
//   · Solo al PASAR a «en revisión» o «completada».
//   · Al creador y al responsable; nunca a quien hizo el cambio; no a los
//     colaboradores.
//   · Por el resumen de correo (no al instante); la campana sí en vivo.
// Sin llamadas reales: crear avisos le mandaría correos a personas de verdad.
// P = a favor · C = en contra.
// ============================================================================
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const leer = (r) => readFileSync(new URL(`../../src/${r}`, import.meta.url), 'utf8');
const crm = leer('controllers/crm.controllers.js');
const notif = leer('utils/notificaciones.js');
const resumen = leer('utils/resumenDeAvisos.js');
const campana = leer('components/ui/CampanaNotificaciones.jsx');

test('P · avisa solo al PASAR a en revisión o completada', () => {
    assert.match(crm, /estadoValido !== antes\.estado && \['en_revision', 'completada'\]\.includes\(estadoValido\)/);
});
test('P · destinatarios: creador y responsable', () => {
    assert.match(crm, /\[antes\.creado_por, actualizada\.responsableId \|\| antes\.responsable_id\]/);
});
test('C · nunca a quien hizo el cambio', () => {
    assert.match(crm, /\.filter\(\(u\) => String\(u\) !== String\(actorId\)\)/);
});
test('C · no a los colaboradores', () => {
    const bloque = crm.slice(crm.indexOf('AVISO AL CAMBIAR DE ESTADO'), crm.indexOf('return res.json({ success: true, tarea: actualizada'));
    const codigo = bloque.replace(/^\s*\/\/.*$/gm, '');   // sin comentarios
    assert.doesNotMatch(codigo, /colaborador/i);
});
test('P · los dos tipos salen por correo (en el resumen, no urgentes)', () => {
    assert.match(notif, /'tarea_en_revision', 'tarea_completada'/);
    assert.match(notif, /const URGENTE_POR_CORREO = new Set\(\['reunion_agendada'\]\)/);
});
test('P · el resumen dice qué pasó', () => {
    assert.match(resumen, /tarea_en_revision:\s+'quedó para revisar'/);
    assert.match(resumen, /tarea_completada:\s+'se completó'/);
});
test('P · la campana tiene ícono para ambos', () => {
    assert.match(campana, /tarea_en_revision: '👀'/);
    assert.match(campana, /tarea_completada: '✅'/);
});
test('C · sin prioridad: no inventan urgencia (regla de la suite tareas)', () => {
    const bloque = crm.slice(crm.indexOf('AVISO AL CAMBIAR DE ESTADO'), crm.indexOf('return res.json({ success: true, tarea: actualizada'));
    assert.doesNotMatch(bloque, /prioridad:/);
});
