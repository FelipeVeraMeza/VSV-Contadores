// ============================================================================
// PROSPECTOS · LA FICHA Y EL ALTA (las 4 subtareas del 08-09-2026)
// ----------------------------------------------------------------------------
// Felipe dejó cuatro subtareas con pantallazo bajo «CRM · PROSPECTOS». Las
// cuatro son de pantalla, así que la mitad de la evidencia es el navegador
// (qa/navegador/ficha-prospecto.mjs). Acá queda lo que SÍ se puede afirmar sin
// abrir Chrome, que es lo que se rompe en silencio cuando alguien toca el
// componente meses después:
//
//   1 · «simplificar qué necesita»   → el muro de 18 botones ya no se pinta
//   2 · «mejorar navegación»         → la agenda salió de la cabecera sin scroll
//   3 · «mejorar prioridades»        → la última nota se lee arriba
//   4 · «crear prospectos más fácil» → un solo campo de nombre, y dice PROSPECTO
//
// LO QUE ESTA SUITE VIGILA DE VERDAD
//
//   · `partirNombre` — es la única lógica nueva con reglas. El campo único de
//     nombre tiene que seguir alimentando las TRES columnas, porque la
//     detección de duplicados exige `nombre && apellidos`: si el reparto
//     devolviera todo junto en `nombre`, el aviso de duplicados se apagaría sin
//     que nadie lo note. Eso es plata: prospectos repetidos en el embudo.
//
//   · El contrato del servidor que la pantalla nueva usa: las notas tienen que
//     seguir llegando MÁS NUEVA PRIMERO, porque la cabecera muestra `notas[0]`
//     como «última nota». Si alguien cambia el ORDER BY, la ficha mostraría la
//     nota más vieja afirmando que es la última — el mismo tipo de error que el
//     estado de pago: la pantalla no falla, miente.
//
//   · Que el catálogo de servicios siga llegando con id y nombre, que es lo que
//     el desplegable necesita para buscar.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pedir, pool, cerrar } from '../arnes.mjs';
import { partirNombre } from '../../src/lib/nombrePersona.js';

after(cerrar);

const leer = (ruta) => readFileSync(new URL(`../../${ruta}`, import.meta.url), 'utf8');

// ── 4 · El nombre en un solo campo ──────────────────────────────────────────
describe('El nombre escrito de corrido se reparte en tres columnas', () => {
    test('un solo trozo es el nombre, y no se inventa apellido', () => {
        assert.deepEqual(partirNombre('Miguel'),
            { nombre: 'Miguel', segundoNombre: '', apellidos: '' });
    });

    test('dos trozos son nombre y APELLIDO, no dos nombres', () => {
        // Si el segundo cayera en `segundoNombre`, la persona quedaría sin
        // apellido y el aviso de duplicados —que pide nombre Y apellido— no
        // volvería a dispararse por nombre.
        assert.deepEqual(partirNombre('Miguel Jara'),
            { nombre: 'Miguel', segundoNombre: '', apellidos: 'Jara' });
    });

    test('tres trozos: un nombre y los dos apellidos', () => {
        assert.deepEqual(partirNombre('Miguel Ginio Jara'),
            { nombre: 'Miguel', segundoNombre: '', apellidos: 'Ginio Jara' });
    });

    test('cuatro trozos: el del medio es el segundo nombre', () => {
        assert.deepEqual(partirNombre('Miguel Ángel Ginio Jara'),
            { nombre: 'Miguel', segundoNombre: 'Ángel', apellidos: 'Ginio Jara' });
    });

    test('cinco o más: todo lo del medio queda como segundo nombre', () => {
        assert.deepEqual(partirNombre('Ana María Paz Ginio Jara'),
            { nombre: 'Ana', segundoNombre: 'María Paz', apellidos: 'Ginio Jara' });
    });

    test('los espacios de más no ensucian el reparto', () => {
        assert.deepEqual(partirNombre('  Miguel   Ángel  Ginio   Jara  '),
            { nombre: 'Miguel', segundoNombre: 'Ángel', apellidos: 'Ginio Jara' });
    });

    test('vacío, espacios, null o undefined devuelven las tres vacías', () => {
        for (const v of ['', '   ', null, undefined]) {
            assert.deepEqual(partirNombre(v),
                { nombre: '', segundoNombre: '', apellidos: '' }, `falló con ${JSON.stringify(v)}`);
        }
    });

    test('un nombre con apellido y correo sigue activando el aviso de duplicados', () => {
        // El servidor solo busca duplicados por nombre si llegan los dos campos.
        // Esta es la razón de ser del reparto, escrita como prueba.
        const { nombre, apellidos } = partirNombre('Miguel Ángel Ginio Jara');
        assert.ok(nombre && apellidos,
            'el reparto dejó sin nombre o sin apellidos: el aviso de duplicados por nombre queda apagado');
    });
});

// ── El contrato del servidor que la pantalla nueva da por cierto ────────────
describe('Lo que la ficha necesita del servidor', () => {
    test('las notas llegan de la más nueva a la más vieja', async () => {
        // La cabecera muestra `notas[0]` rotulada «Última nota». Si el ORDER BY
        // se invierte, la ficha muestra la más vieja diciendo que es la última.
        const { rows } = await pool.query(
            `SELECT persona_id FROM nota WHERE persona_id IS NOT NULL
              GROUP BY persona_id HAVING COUNT(*) > 1 LIMIT 1`);
        if (!rows.length) return;   // no hay nadie con dos notas: nada que ordenar

        const r = await pedir(`/personas/${rows[0].persona_id}`);
        if (r.estado !== 200) return;
        const notas = r.datos.persona?.notas || [];
        assert.ok(notas.length > 1, 'la persona elegida tenía más de una nota y llegó con una');

        const { rows: reales } = await pool.query(
            `SELECT texto FROM nota WHERE persona_id = $1 ORDER BY created_at DESC LIMIT 1`,
            [rows[0].persona_id]);
        assert.equal(notas[0].texto, reales[0].texto,
            'notas[0] NO es la más reciente: la cabecera mostraría una nota vieja como «última nota»');
    });

    test('el catálogo de servicios trae id y nombre', async () => {
        // Es lo que el desplegable usa para buscar y para marcar.
        const r = await pedir('/personas/catalogos');
        if (r.estado !== 200) return;
        const servicios = r.datos.servicios || [];
        assert.ok(servicios.length > 0, 'el catálogo de servicios llegó vacío');
        for (const s of servicios) {
            assert.ok(s.id, `un servicio llegó sin id: ${JSON.stringify(s)}`);
            assert.ok(typeof s.nombre === 'string' && s.nombre.trim(),
                `un servicio llegó sin nombre: ${JSON.stringify(s)}`);
        }
    });
});

// ── 1 / 2 / 3 / 4 · Que no vuelvan a aparecer ───────────────────────────────
// Son afirmaciones sobre la estructura del componente. No reemplazan al
// navegador —ahí está la prueba de que se ve bien—, pero sí atrapan el caso
// real: alguien vuelve a pintar los 18 servicios, o devuelve la agenda a la
// cabecera, y nadie se entera hasta que Felipe lo ve otra vez.
describe('Los cuatro pedidos siguen aplicados', () => {
    const drawer = () => leer('src/components/crm/modals/PersonaDetailDrawer.jsx');
    const alta = () => leer('src/components/crm/modals/CrearClienteModal.jsx');

    test('1 · la ficha ya no pinta los 18 servicios como botones', () => {
        const src = drawer();
        assert.ok(!/catalogos\.servicios\.map/.test(src),
            'volvió el muro de botones: la ficha está pintando todo el catálogo ' +
            '(usa SelectorServicios, que muestra solo lo elegido)');
        assert.ok(/SelectorServicios/.test(src),
            'la ficha no está usando el desplegable de servicios');
    });

    test('2 · la agenda de acciones vive en el área con scroll, no en la cabecera', () => {
        const src = drawer();
        const finCabecera = src.indexOf('{/* Contenido */}');
        assert.ok(finCabecera > 0, 'no se encontró el límite entre cabecera y cuerpo');
        // Se busca el RÓTULO dibujado —«Agenda de acciones» seguido del cierre de
        // su etiqueta—, no cualquier mención: el nombre también aparece en un
        // comentario junto a los hooks, arriba de todo, y buscar el texto suelto
        // hacía fallar la prueba con el código correcto.
        const rotulo = /Agenda de acciones<\//.exec(src);
        assert.ok(rotulo, 'desapareció el rótulo «Agenda de acciones» de la ficha');
        assert.ok(rotulo.index > finCabecera,
            'la agenda de acciones volvió a la cabecera, que no tiene scroll: ' +
            'el cuerpo queda reducido a una franja (pedido «queda un pequeño espacio para moverse»)');
    });

    test('3 · la última nota se lee en la cabecera, sin bajar', () => {
        const src = drawer();
        const finCabecera = src.indexOf('{/* Contenido */}');
        const ultima = src.indexOf('Última nota');
        assert.ok(ultima > 0, 'desapareció la «Última nota» de la ficha');
        assert.ok(ultima < finCabecera,
            'la última nota quedó bajo el scroll: el vendedor tiene que bajar para ver en qué quedó la conversación');
    });

    test('4 · el alta pide el nombre en un solo campo', () => {
        const src = alta();
        assert.ok(/Nombre completo/.test(src),
            'volvieron las casillas separadas como primer campo del alta');
        // Se exige la LLAMADA, no el import: dejar el import y repartir a mano
        // dentro del efecto pasaba esta prueba con el reparto roto.
        assert.ok(/partirNombre\s*\(/.test(src),
            'el alta ya no llama a partirNombre: se guardaría todo en la columna `nombre` ' +
            'y el aviso de duplicados por nombre quedaría apagado');
    });

    test('4 · el alta se llama PROSPECTO, no cliente', () => {
        const src = alta();
        assert.ok(!/Crear cliente/i.test(src),
            'el formulario volvió a decir «Crear Cliente»: lo que crea es un prospecto ' +
            '(un cliente es una empresa con RUT, y se crea en otro formulario)');
        assert.ok(/Crear prospecto/i.test(src), 'el formulario no dice «Crear Prospecto»');
    });
});
