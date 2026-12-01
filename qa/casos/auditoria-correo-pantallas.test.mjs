// ============================================================================
// PANTALLAS DE CORREO · LO QUE DEJÓ LA AUDITORÍA DEL 03-10 · 30-11-2026
// ----------------------------------------------------------------------------
// Tarea «COM · Corregir las fallas de las pantallas de correo (auditoría 03-10)».
// Cada falla con su prueba. Son pantallas (JSX con alias @/ que Node no carga),
// así que se verifica el código fuente: cada prueba falla con el código de antes.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const leer = (r) => readFileSync(new URL(`../../src/components/${r}`, import.meta.url), 'utf8');
const bandeja = leer('comunicaciones/BandejaEntrada.jsx');
const cliente = leer('comunicaciones/ClienteCorreo.jsx');
const responder = leer('comunicaciones/ResponderCorreo.jsx');
const plantillas = leer('comunicaciones/PlantillasCorreo.jsx');
const editor = leer('comunicaciones/EditorRico.jsx');
const historial = leer('crm/modals/HistorialCorreosModal.jsx');
const rapida = leer('crm/PlantillaRapida.jsx');

describe('Bandeja de entrada', () => {
    test('1 · respuestas fuera de orden: la lista y el correo abierto usan contador de pedido', () => {
        assert.match(bandeja, /const yo = \+\+pedidoLista\.current/);
        assert.match(bandeja, /if \(yo !== pedidoLista\.current\) return/);
        assert.match(bandeja, /const yo = \+\+pedidoAbrir\.current/);
    });
    test('2 · desarchivar en «Archivados» o quitar destacado en «Destacados» saca la fila', () => {
        assert.match(bandeja, /carpeta === 'archivados' && cambios\.archivado === false/);
        assert.match(bandeja, /carpeta === 'destacados' && cambios\.destacado === false/);
    });
    test('3 · «marcar no leído» y archivar ajustan el contador de no leídos', () => {
        assert.match(bandeja, /cambios\.visto === false && c\.visto\) ajustarSinLeer\(\+1\)/);
        assert.match(bandeja, /cambios\.archivado === true && !c\.visto\) ajustarSinLeer\(-1\)/);
    });
    test('4 · al abrir un correo no leído se avisa a la carpeta (onSinLeer)', () => {
        assert.match(bandeja, /if \(!c\.visto\) ajustarSinLeer\(-1\)/);
        assert.match(bandeja, /onSinLeer\?\.\(v\)/);
    });
    test('5 · «Ficha» abre ESA ficha en el CRM (?empresa=)', () => {
        assert.match(bandeja, /\/CRM\?sub=list&empresa=\$\{encodeURIComponent\(abierto\.empresaId\)\}/);
    });
});

describe('Redactar y responder', () => {
    test('6 · cambiar de carpeta mientras se redacta NO desmonta el redactor', () => {
        assert.match(cliente, /redactorAbierto && \(/);
        assert.match(cliente, /className=\{redactando \? 'h-full' : 'hidden'\}/);
    });
    test('7 · responder: clic fuera, la X o «Cancelar» con texto escrito piden confirmación', () => {
        assert.match(responder, /window\.confirm\(`¿Descartar/);
        assert.doesNotMatch(responder, /onClick=\{onClose\}/);
    });
});

describe('Plantillas', () => {
    test('8 · al guardar no se pisa lo escrito durante el guardado', () => {
        assert.match(plantillas, /setBorrador\(b => \(\{ \.\.\.b, id \}\)\)/);
        // La instrucción vieja (con punto y coma); el comentario que la explica no cuenta.
        assert.doesNotMatch(plantillas, /^\s*setBorrador\(guardada\);/m);
    });
    test('9 · la etiqueta dice «compartida» cuando está marcada compartida', () => {
        assert.match(plantillas, /borrador\.compartida \? 'Se guarda compartida con el equipo' : 'Se guarda como tuya'/);
    });
    test('10 · EditorRico montado con texto lo muestra (ultimoHtml parte en null)', () => {
        assert.match(editor, /const ultimoHtml = useRef\(null\)/);
    });
});

describe('Los dos archivos que faltaba revisar', () => {
    test('11 · Historial: el detalle y la lista descartan respuestas viejas', () => {
        assert.match(historial, /const yo = \+\+pedidoDetalle\.current/);
        assert.match(historial, /if \(yo !== pedidoDetalle\.current\) return/);
        assert.match(historial, /const yo = \+\+pedidoLista\.current/);
    });
    test('12 · Plantilla rápida: la caché es de la sesión y se limpia al guardar o borrar', () => {
        assert.match(rapida, /cachePlantillas\.sesion === sesion/);
        assert.equal((plantillas.match(/olvidarPlantillas\(\)/g) || []).length, 2);
    });
});
