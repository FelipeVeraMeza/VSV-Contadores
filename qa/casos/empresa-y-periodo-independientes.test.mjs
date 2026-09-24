// ============================================================================
// CAMBIAR DE MES NO PUEDE PERDER LA EMPRESA, NI AL REVÉS
// ----------------------------------------------------------------------------
// EL REPORTE (Felipe, 23-09-2026)
// «cuando me cambio del mes debería cambiar a la empresa que estoy
//  seleccionando»
//
// LO QUE SE ENCONTRÓ AL LEER EL CÓDIGO
//
// La empresa NO se pierde: sale de selectedCompany (useAuth), vive en
// localStorage y sobrevive a todo. Eso está bien y hay una prueba acá que lo
// fija, para que nadie lo rompa después.
//
// El que se queda pegado es el RANGO DE FECHAS. En Contabilidad.jsx es un
// useState con valor fijo ('2025-01-01' → hoy) que NUNCA se reinicia al
// cambiar de empresa:
//
//     const [rango, setRango] = useState({ desde: '2025-01-01', hasta: hoy() });
//
// EL SÍNTOMA QUE SE VE EN PANTALLA
//
// Estás mirando enero-marzo de A&L. Cambias a MR PASTA. El rango sigue en
// enero-marzo, MR PASTA no tiene documentos ahí, y la pantalla aparece vacía
// sin explicar por qué. Parece que «se cambió mal de empresa» cuando en
// realidad se quedó pegado el periodo de la empresa anterior.
//
// Por eso el reporte lo describe como un problema del cambio de mes: los dos
// ejes están enredados en la pantalla aunque en el código sean independientes.
//
// LO QUE SE ARREGLA
//   1. Al cambiar de empresa, el rango vuelve a su valor por defecto.
//   2. El aviso de lista vacía dice en qué periodo está parado, así el vacío
//      se explica solo.
//
// LO QUE NO SE TOCA
// La empresa sigue siendo obligatoria para entrar al módulo (Contabilidad.jsx
// lo exige desde el 25-08-2026, cuando 29 asientos quedaron sin dueño). Esa
// regla no se relaja.
//
// ESTA PRUEBA SE ESCRIBIÓ ANTES DEL ARREGLO Y FALLABA.
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pool, cerrar } from '../arnes.mjs';

const CONTABILIDAD = 'src/components/Contabilidad.jsx';
const MOVIMIENTOS  = 'src/components/contabilidad/MovimientosContables.jsx';
const AUTH         = 'src/hooks/useAuth.jsx';

let cont = '', mov = '', auth = '';

before(() => {
    cont = readFileSync(CONTABILIDAD, 'utf8');
    mov  = readFileSync(MOVIMIENTOS, 'utf8');
    auth = readFileSync(AUTH, 'utf8');
});

after(async () => { await cerrar(); });

describe('El periodo no se queda pegado al cambiar de empresa', () => {
    test('EL RANGO SE REINICIA CUANDO CAMBIA LA EMPRESA', async () => {
        // La comprobación que justifica el arreglo. Antes, `rango` era un
        // useState con valor fijo y nada lo devolvía a su sitio: el periodo de
        // la empresa anterior seguía aplicado sobre la empresa nueva.
        const reinicia = /useEffect\(\(\)\s*=>\s*\{[^}]*setRango/s.test(cont);
        assert.ok(reinicia,
            'nada reinicia el rango al cambiar de empresa: el periodo de la empresa anterior queda aplicado sobre la nueva');
    });

    test('el reinicio depende de la empresa, no de cualquier cosa', async () => {
        // Un useEffect sin empresaId en las dependencias se dispararía en cada
        // render y borraría el rango que el usuario acaba de elegir.
        //
        // Se busca el useEffect que llama a setRango, NO el primer setRango del
        // archivo: ese pertenece al componente SelectorRango, que recibe
        // setRango como prop y no tiene por qué saber de empresas. La primera
        // versión de esta prueba miraba ahí y fallaba con el arreglo ya puesto.
        const i = cont.search(/useEffect\(\(\)\s*=>\s*\{[^}]*setRango/s);
        assert.ok(i > 0, 'no se encontró el useEffect que reinicia el rango');
        const cierre = cont.indexOf('}, [', i);
        assert.ok(cierre > i, 'el useEffect que reinicia el rango no declara dependencias');
        const deps = cont.slice(cierre, cont.indexOf(']', cierre) + 1);
        assert.ok(/\[\s*empresaId\s*\]/.test(deps),
            `el reinicio del rango no depende solo de empresaId: ${deps}`);
    });
});

describe('La empresa no se pierde al cambiar de periodo', () => {
    test('la empresa sale de selectedCompany y no del estado de la pantalla', async () => {
        // Si alguien moviera la empresa a un useState local, cambiar de
        // pestaña o de periodo la perdería. Hoy sale del contexto y persiste.
        assert.ok(cont.includes('selectedCompany'),
            'Contabilidad.jsx dejó de leer la empresa del contexto');
        assert.ok(/const empresaId = selectedCompany\?\.id/.test(cont),
            'la empresa ya no se deriva de selectedCompany');
    });

    test('selectedCompany sobrevive a un refresco', async () => {
        // Es lo que hace que la empresa aguante cambios de pestaña y de mes.
        assert.ok(auth.includes("localStorage.setItem('selectedCompany'"),
            'selectedCompany ya no se guarda en localStorage');
    });

    test('el periodo y la empresa son estados separados', async () => {
        // targetId sale de la empresa; mes y anio son estado aparte. Si alguien
        // los juntara en un solo objeto, cambiar uno pisaría el otro — que es
        // exactamente el bug que se está arreglando.
        assert.ok(/const targetId = empresaId \|\| selectedCompany\?\.id/.test(mov),
            'targetId dejó de derivarse de la empresa');
        assert.ok(/const \[mesInterno,\s+setMesInterno\]/.test(mov),
            'el mes dejó de ser estado propio');
    });
});

describe('El vacío se explica solo', () => {
    test('el aviso de lista vacía dice en qué periodo está parado', async () => {
        // Sin esto, una empresa sin documentos en el rango se ve igual que una
        // empresa mal seleccionada. El usuario no puede distinguirlas.
        const i = mov.search(/No hay (documentos|movimientos)|sin documentos|lista vacía/i);
        assert.ok(i > 0, 'no se encontró el aviso de lista vacía');
        const bloque = mov.slice(i - 200, i + 900);
        assert.ok(/periodo|mes|rango|desde/i.test(bloque),
            'el aviso de lista vacía no dice en qué periodo está parado');
    });
});

describe('La regla que no se relaja', () => {
    test('contabilidad sigue exigiendo una empresa', async () => {
        // El 25-08-2026 hubo 29 asientos con empresa_id en NULL por permitir
        // «Todas las empresas» en un módulo que escribe. No se vuelve atrás.
        assert.ok(cont.includes('if (!empresaId)'),
            'se puede entrar a contabilidad sin elegir empresa');
        assert.ok(/Elige una empresa/i.test(cont),
            'desapareció el aviso de elegir empresa');
    });

    test('no quedan asientos sin dueño en la base', async () => {
        // La contracara en datos de la regla de arriba.
        const { rows: [n] } = await pool.query(
            `SELECT COUNT(*)::int AS n FROM comprobantes WHERE empresa_id IS NULL`);
        assert.equal(n.n, 0, `${n.n} asientos quedaron sin empresa`);
    });
});
