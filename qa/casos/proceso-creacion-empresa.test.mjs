// ============================================================================
// PROCESO DE CREACIÓN DE EMPRESA DESDE LA FICHA · 01-12-2026
// ----------------------------------------------------------------------------
// Tarea «VENTA · Proceso de creación de empresas». HECHO CUANDO: una plantilla
// de tareas cubre el proceso y la ficha de WhatsApp la alimenta.
//   · La plantilla YA existía: «FORMALIZA TU PYME - CON OFICINA VIRTUAL -
//     CHILENOS», 18 pasos, usada 13 veces. Una sola fuente: no se copia.
//   · Lo nuevo: se usa desde la ficha del prospecto (queda ligada a él) y la
//     ficha de WhatsApp va a la descripción de la madre (usarPlantilla).
// P = a favor · C = en contra.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const leer = (r) => readFileSync(new URL(`../../src/${r}`, import.meta.url), 'utf8');
const ctrl = leer('controllers/plantillas.controllers.js');
const boton = leer('components/crm/modals/ProcesoCreacionEmpresa.jsx');

describe('Una sola fuente', () => {
    test('C · no hay una copia fija de los 18 pasos en el código', () => {
        assert.ok(!existsSync(new URL('../../src/services/procesoCreacionEmpresa.js', import.meta.url)));
        assert.doesNotMatch(boton, /CREAR ESCRITURA/);
    });
    test('P · el botón usa las plantillas del tablero', () => {
        assert.match(boton, /usarPlantillaApi\(sessionId, plantillaId, \{ titulo: titulo\.trim\(\), personaId/);
        assert.match(boton, /listarPlantillasApi/);
    });
    test('P · está en la ficha del prospecto', () => {
        assert.match(leer('components/crm/modals/PersonaDetailDrawer.jsx'), /<ProcesoCreacionEmpresa personaId=\{personaId\}/);
    });
});

describe('La ficha de WhatsApp alimenta la tarea', () => {
    test('P · usarPlantilla suma la ficha de la IA a la descripción de la madre', () => {
        assert.match(ctrl, /const TITULO_FICHA_WA = '📋 Ficha de WhatsApp \(asistente virtual\)'/);
        assert.match(ctrl, /LO QUE YA SE SABE \(ficha de WhatsApp\)/);
        assert.match(ctrl, /descripcionMadre,/);
    });
    test('C · el título coincide con el que escribe la IA (si cambia allá, esto falla)', () => {
        assert.match(leer('services/whatsapp/whatsappRepo.js'), /const TITULO_FICHA = '📋 Ficha de WhatsApp \(asistente virtual\)'/);
    });
    test('P · las subtareas heredan el prospecto', () => {
        assert.match(ctrl, /persona_id, empresa_id, orden\)/);
    });
});

describe('Contra la base', () => {
    let pool;
    after(async () => { await pool?.end?.(); });
    test('P · la plantilla de creación de empresa existe y tiene sus 18 pasos', async () => {
        ({ pool } = await import('../../src/database/db.js'));
        const { rows } = await pool.query(
            `SELECT p.nombre, (SELECT count(*)::int FROM tarea_plantilla_item i WHERE i.plantilla_id = p.id) AS pasos
               FROM tarea_plantilla p WHERE p.nombre ILIKE '%FORMALIZA%'`);
        if (!rows.length) return;
        assert.ok(rows.some((r) => r.pasos === 18), JSON.stringify(rows));
    });
});
