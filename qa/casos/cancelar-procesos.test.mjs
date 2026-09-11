// ============================================================================
// PODER PARAR UN PROCESO LARGO
// ----------------------------------------------------------------------------
// EL REPORTE (reunión con Víctor, 10-09-2026)
//   «poder cancelar cuando se extrae la información, no se puede parar, por
//    ejemplo contabilidad en contabilizar un período»
//
// Verificado antes de tocar nada: no existía `AbortController` en ningún lado,
// ni bandera de cancelación en el bucle de contabilización.
//
// POR QUÉ IMPORTA
// Contabilizar 87 documentos toma un rato. Si a los 10 segundos te das cuenta
// de que elegiste mal la empresa o el período, no había forma de detenerlo:
// había que esperar a que terminara y borrar los asientos a mano.
//
// Se junta con el aviso al cambiar de empresa (UX-04): si no sabías con certeza
// dónde estabas Y tampoco podías parar, un error de selección se convertía en
// datos mal cargados.
//
// LAS DOS DECISIONES DE DISEÑO QUE SE PRUEBAN ACÁ
//
//   1. CONTABILIZAR se corta ENTRE TANDAS, nunca dentro de una. Cada documento
//      se guarda entero o no se guarda, así que parar deja asientos completos y
//      el resto pendiente. Nada a medias.
//
//   2. EL SII dice «dejar de esperar», NO «detener». El robot sigue corriendo
//      en el servidor: lo que se cancela es la espera del navegador. Prometer
//      que se detuvo sería mentir.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (() => {
    try { return readFileSync('src/components/contabilidad/MovimientosContables.jsx', 'utf8'); }
    catch { return ''; }
})();

describe('Contabilizar se puede detener', () => {
    test('EXISTE LA BANDERA DE CANCELACIÓN', () => {
        assert.ok(src.includes('cancelarRef'), 'no hay forma de pedir que se detenga');
        assert.ok(src.includes('pedirCancelar'), 'falta la función que lo pide');
    });

    test('ES UN REF, NO UN ESTADO', () => {
        // Con `useState` el bucle leería el valor congelado del render en que
        // arrancó y no se enteraría nunca de la cancelación. Es la clase de
        // error que se ve funcionando en pantalla y no funciona de verdad.
        assert.ok(/const cancelarRef = useRef\(false\)/.test(src),
            'la bandera no es un ref: el bucle no se enteraría del cambio');
    });

    test('SE CORTA ENTRE TANDAS, NO DENTRO DE UNA', () => {
        // La comprobación que garantiza que no queda nada a medias: el corte
        // va ANTES de armar la tanda, no en medio del Promise.all.
        assert.ok(/if \(cancelarRef\.current\) \{ cuenta\.cancelado = true; break; \}/.test(src),
            'falta el corte del bucle');
        const corte = src.indexOf('cuenta.cancelado = true');
        const tanda = src.indexOf('const tanda = entradas.slice');
        assert.ok(corte > 0 && corte < tanda,
            'el corte está después de armar la tanda: cortaría a media escritura');
    });

    test('la bandera se limpia al arrancar un lote nuevo', () => {
        // Sin esto, el lote siguiente a una cancelación se pararía en la
        // primera vuelta sin contabilizar nada.
        assert.ok(/cancelarRef\.current = false;[\s\S]{0,120}erroresRef\.current = \[\]/.test(src),
            'la bandera no se limpia al empezar');
    });

    test('EL AVISO DICE QUE SE DETUVO, NO QUE FALLÓ', () => {
        // «✅ 32 de 87» sin más deja pensando que fallaron 55. Se detuvieron a
        // propósito y siguen pendientes.
        assert.ok(src.includes('Detenido ·'), 'el aviso no distingue detenido de terminado');
        assert.ok(src.includes('siguen pendientes'),
            'no dice qué pasó con los que no alcanzaron a contabilizarse');
    });

    test('el botón aparece solo mientras corre', () => {
        assert.ok(/isContabilizando && \(/.test(src), 'el botón de detener no está condicionado');
        assert.ok(src.includes('DETENIENDO'),
            'no hay estado intermedio: se apretaría tres veces creyendo que no funciona');
    });
});

describe('La extracción del SII se puede abandonar', () => {
    test('EXISTE EL ABORTCONTROLLER', () => {
        assert.ok(src.includes('AbortController'), 'no se puede abortar la petición');
        assert.ok(src.includes('signal: ctrl.signal'), 'el fetch no escucha la señal');
    });

    test('DICE «DEJAR DE ESPERAR», NO «DETENER»', () => {
        // La distinción honesta: el robot sigue corriendo en el servidor.
        assert.ok(src.includes('DEJAR DE ESPERAR'),
            'el botón promete detener algo que el sistema no puede detener');
        assert.ok(!/>DETENER ROBOT|Detener el robot/.test(src),
            'promete detener el robot del SII, que sigue corriendo en el servidor');
    });

    test('avisa que el robot sigue trabajando', () => {
        assert.ok(src.includes('sigue trabajando en el servidor'),
            'no advierte que el proceso continúa del otro lado');
    });

    test('CANCELAR NO SE REPORTA COMO ERROR DE CONEXIÓN', () => {
        // Sin distinguir el AbortError, quien cancela recibe un aviso rojo de
        // fallo y cree que algo se rompió.
        assert.ok(/e\?\.name === 'AbortError'/.test(src),
            'cancelar se reportaría como error de conexión');
    });
});

describe('Nada quedó a medias', () => {
    test('useRef está importado', () => {
        // Se usa sin prefijo `React.`: sin el import la pantalla revienta al
        // abrirse. Pasó al escribir esto.
        assert.ok(/import React, \{[^}]*useRef[^}]*\} from 'react'/.test(src),
            'useRef se usa pero no está importado');
    });

    test('el icono del botón está importado', () => {
        assert.ok(/from 'lucide-react'/.test(src));
        const imports = src.slice(0, src.indexOf("from 'lucide-react'"));
        assert.ok(/\bX\b/.test(imports), 'el icono X no está importado');
    });
});
