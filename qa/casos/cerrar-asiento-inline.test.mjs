// ============================================================================
// EL PANEL DEL ASIENTO SE TIENE QUE PODER CERRAR
// ----------------------------------------------------------------------------
// EL BUG (Felipe, 23-09-2026, con pantallazo)
// «el botón cerrar no funciona»
//
// En el pantallazo se ve la fila desplegada del folio #202608, con los chips
// «SIN GUARDAR» y «✓ CUADRADO», y a la derecha «+ LÍNEA» y «CONTABILIZAR».
//
// LO QUE SE ENCONTRÓ AL LEER EL CÓDIGO
//
// El botón no está roto: NO EXISTE. La cabecera del panel expandido
// (MovimientosContables.jsx, la fila expandida) tiene exactamente dos botones,
// «+ Línea» y «Contabilizar», y ninguna forma de cerrar.
//
// El único modo de cerrar es el chevron de la fila principal, que queda arriba
// del panel, en otra fila de la tabla y a la derecha del todo. Con el asiento
// desplegado ocupando la pantalla, no se lee como «el cerrar de esto».
//
// Por eso el reporte dice «no funciona» y no «no está»: hay un control que
// parece el de cerrar (el chevron ▲) y está lejos de donde uno mira.
//
// POR QUÉ NO ERA LA SOSPECHA QUE HABÍA ANOTADO
//
// En la tarea escribí que podía haber una guarda que impidiera cerrar con
// cambios sin guardar. Es falso: toggleRow no consulta nada, borra el id del
// Set y listo. Lo verifica la última prueba de este archivo.
//
// LO QUE SE ARREGLA
//   1. Un botón de cerrar en la cabecera del panel, junto a los otros dos.
//   2. Que avise si hay líneas editadas sin guardar, en vez de perderlas en
//      silencio. Hoy cerrar y volver a abrir REUSA rowEdits, así que el
//      trabajo no se pierde mientras la fila siga montada — pero eso no es
//      evidente para quien lo usa, y un filtro o un cambio de página sí lo
//      borra.
//
// ESTA PRUEBA SE ESCRIBIÓ ANTES DEL ARREGLO Y FALLABA.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cerrar } from '../arnes.mjs';

const RUTA = 'src/components/contabilidad/MovimientosContables.jsx';
let src = '';

// La cabecera del panel expandido: desde el rótulo «Asiento del folio » hasta
// donde arranca el cuerpo del panel. Es el trozo donde el botón de cerrar tiene
// que estar para quedar al lado de «+ Línea» y «Contabilizar».
//
// El corte va por ESTRUCTURA y no por una cantidad fija de caracteres: la
// primera versión de esta prueba cortaba a 2.000 y el botón nuevo quedó a
// 4.673, así que seguía fallando con el arreglo ya puesto. Un límite inventado
// convierte la prueba en una trampa que se dispara sola cuando el componente
// crece.
const cabeceraDelPanel = () => {
    const desde = src.indexOf('Asiento del folio ');
    assert.ok(desde > 0, 'no se encontró la cabecera del panel del asiento');
    // El bloque de botones termina donde empieza el comentario del selector de
    // documento afectado, que es la primera sección del cuerpo del panel.
    const hasta = src.indexOf('Una nota de crédito/débito', desde);
    assert.ok(hasta > desde, 'no se encontró el final de la cabecera del panel');
    return src.slice(desde, hasta);
};

before(() => { src = readFileSync(RUTA, 'utf8'); });
after(async () => { await cerrar(); });

describe('El panel del asiento tiene su propio botón de cerrar', () => {
    test('LA CABECERA DEL PANEL OFRECE CERRAR', async () => {
        // La comprobación que justifica el arreglo. Antes: la cabecera tenía
        // «+ Línea» y «Contabilizar», y nada más.
        const cab = cabeceraDelPanel();
        const tieneCerrar = /toggleRow\(rowId|cerrarFila\(rowId|title="Cerrar/.test(cab);
        assert.ok(tieneCerrar,
            'la cabecera del panel no ofrece ninguna forma de cerrar: el único cerrar es el chevron de la fila de arriba');
    });

    test('el botón de cerrar no dispara el toggle de la fila por burbujeo', async () => {
        // Todos los botones del panel llaman a e.stopPropagation() porque la
        // fila principal tiene onClick={toggleRow}. Un cerrar sin stopPropagation
        // se cancelaría a sí mismo: cierra y el click sube y vuelve a abrir.
        const cab = cabeceraDelPanel();
        const botones = cab.match(/onClick=\{e =>[^}]*\}/g) || [];
        assert.ok(botones.length > 0, 'no se encontraron botones en la cabecera');
        for (const b of botones) {
            assert.ok(b.includes('stopPropagation'),
                `un botón de la cabecera no corta el burbujeo y reabriría la fila: ${b.slice(0, 80)}`);
        }
    });
});

describe('Cerrar no puede perder trabajo en silencio', () => {
    test('se avisa si hay líneas editadas sin contabilizar', async () => {
        // El caso del pantallazo: asiento CUADRADO y SIN GUARDAR. Cerrar sin
        // decir nada deja al usuario sin saber si perdió el trabajo.
        const cab = cabeceraDelPanel();
        const avisa = /confirm\(|sinGuardar|hayCambios/.test(cab);
        assert.ok(avisa,
            'cerrar con un asiento sin guardar no avisa nada');
    });
});

describe('Lo que ya funcionaba y no hay que romper', () => {
    test('toggleRow no tiene ninguna guarda que impida cerrar', async () => {
        // Descarta la sospecha que había anotado en la tarea. Si esto empieza a
        // fallar es que alguien metió una condición para cerrar, y entonces
        // «el botón no funciona» pasaría a ser cierto de verdad.
        const i = src.indexOf('const toggleRow');
        assert.ok(i > 0, 'no se encontró toggleRow');
        const fn = src.slice(i, i + 700);
        const cuerpoDelDelete = fn.slice(fn.indexOf('if (next.has(rowId))'), fn.indexOf('} else {'));
        assert.ok(cuerpoDelDelete.includes('next.delete(rowId)'),
            'toggleRow ya no borra el id al cerrar');
        assert.ok(!/if\s*\(.*(confirm|guardad|pendiente)/i.test(cuerpoDelDelete),
            'apareció una guarda que condiciona el cierre de la fila');
    });

    test('el id de la fila se calcula igual en los cinco puntos que lo usan', async () => {
        // isExpanded, key, el onClick de la fila, el del chevron y el rowId del
        // panel tienen que coincidir. Si uno se desalinea, la fila se abre y no
        // se cierra, que es literalmente el síntoma reportado.
        const usos = (src.match(/doc\.id \|\| idx/g) || []).length;
        assert.ok(usos >= 5,
            `el rowId se calcula de ${usos} formas: los cinco puntos deben usar doc.id || idx`);
    });

    test('el panel sigue teniendo los botones que ya tenía', async () => {
        // Un arreglo que agregue cerrar no puede llevarse por delante lo demás.
        const cab = cabeceraDelPanel();
        assert.ok(cab.includes('addLinea(rowId)'), 'desapareció el botón + Línea');
        assert.ok(cab.includes('saveLineas(rowId, doc)'), 'desapareció el botón Contabilizar');
    });
});
