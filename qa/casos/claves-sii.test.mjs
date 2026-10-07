// ============================================================================
// LAS CLAVES DEL SII NO VIAJAN EN LA LISTA
// ----------------------------------------------------------------------------
// EL RIESGO (verificado el 11-09-2026)
// `getClientesCRM` —la lista completa del CRM— descifraba y enviaba al
// navegador las claves del SII de todas las empresas que las tienen cargadas.
// Cada vez que alguien abría el módulo, salían 94 claves en texto plano.
//
// Una clave del SII es el acceso a la cuenta tributaria del cliente: es el dato
// más sensible que guarda el sistema. No tiene por qué estar en una lista que
// se pide para mostrar nombres y montos.
//
// Estaba anotado como riesgo abierto en «F · Riesgos que la documentación marcó
// y siguen abiertos», con la propuesta exacta que se implementó:
//   «no mandarlas en la lista; que se pidan solo al abrir la ficha, de a una, y
//    que cada consulta quede en la bitácora»
//
// LO QUE SE PRUEBA
//   1. que la lista YA NO las mande
//   2. que la ficha sí las entregue, de a una
//   3. que cada consulta deje rastro
//   4. que una empresa de otra organización no se pueda consultar
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pedir, pool, cerrar } from '../arnes.mjs';

let empresaId = null;
let ajenaId = null;

before(async () => {
    const { rows } = await pool.query(
        `SELECT e.id, e.organizacion_id FROM empresa e
           JOIN empresa_credenciales ec ON ec.empresa_id = e.id
          WHERE e.activo AND ec.sii_password_encrypted IS NOT NULL LIMIT 1`);
    empresaId = rows[0]?.id || null;

    const { rows: a } = await pool.query(
        `SELECT id FROM empresa
          WHERE organizacion_id IS DISTINCT FROM $1::uuid
            AND organizacion_id IS NOT NULL LIMIT 1`, [rows[0]?.organizacion_id]);
    ajenaId = a[0]?.id || null;
});

after(async () => { await cerrar(); });

describe('La lista del CRM', () => {
    test('YA NO MANDA NINGUNA CLAVE DEL SII', async () => {
        // La comprobación que justifica el cambio. Si vuelve a fallar, las
        // claves de 94 empresas están saliendo al navegador otra vez.
        const r = await pedir('/clientes/crm');
        assert.ok(r.estado < 400, `respondió ${r.estado}`);
        const clientes = r.datos?.clients || [];
        assert.ok(clientes.length > 0, 'la lista vino vacía: la prueba no comprueba nada');

        const conClave = clientes.filter(c => c.claveSII || c.claveWeb);
        assert.equal(conClave.length, 0,
            `${conClave.length} cliente(s) siguen trayendo la clave en la lista`);
    });

    test('el texto crudo de la respuesta no contiene una clave', async () => {
        // No basta con mirar los campos conocidos: si alguien agrega otro campo
        // con la clave dentro, esto lo caza igual.
        if (!empresaId) return;
        const { rows } = await pool.query(
            `SELECT sii_password_encrypted AS v FROM empresa_credenciales
              WHERE empresa_id = $1 AND sii_password_encrypted LIKE '%:%'`, [empresaId]);
        if (!rows.length) return;

        const { decrypt } = await import('../../src/utils/crypto.js');
        let clara = null;
        try { clara = decrypt(rows[0].v); } catch { return; }
        if (!clara || clara.length < 4) return;

        const r = await pedir('/clientes/crm');
        assert.ok(!JSON.stringify(r.datos).includes(clara),
            'la clave descifrada aparece en la respuesta de la lista');
    });

    test('pero SÍ dice quién tiene clave cargada', async () => {
        // La pantalla necesita distinguir «registrada» de «sin clave» sin
        // recibir el valor: para eso está la bandera.
        const r = await pedir('/clientes/crm');
        const clientes = r.datos?.clients || [];
        assert.ok(clientes.some(c => c.tieneClaveSII === true),
            'nadie tiene la bandera: la pantalla no puede mostrar el estado');
    });
});

describe('La ficha, de a una y con rastro', () => {
    test('EL ENDPOINT ENTREGA LA CLAVE DE UNA EMPRESA', async () => {
        if (!empresaId) return;
        const r = await pedir(`/clientes/crm/${empresaId}/credenciales`);
        assert.ok(r.estado < 400, `respondió ${r.estado}`);
        assert.ok(r.datos?.credenciales, 'no devuelve credenciales');
    });

    test('CADA CONSULTA QUEDA EN LA BITÁCORA', async () => {
        // Antes no había forma de saber quién había visto una clave del SII.
        if (!empresaId) return;
        const { rows: antes } = await pool.query(
            `SELECT COUNT(*)::int AS n FROM bitacora_sistema
              WHERE accion = 'ver_credenciales'`);
        await pedir(`/clientes/crm/${empresaId}/credenciales`);
        const { rows: despues } = await pool.query(
            `SELECT COUNT(*)::int AS n FROM bitacora_sistema
              WHERE accion = 'ver_credenciales'`);
        assert.ok(despues[0].n > antes[0].n,
            'consultar una clave del SII no dejó rastro');
    });

    test('NO SE PUEDE PEDIR LA DE OTRA ORGANIZACIÓN', async () => {
        if (!ajenaId) {
            console.log('      ℹ no hay empresas de otra organización para comprobarlo');
            return;
        }
        const r = await pedir(`/clientes/crm/${ajenaId}/credenciales`);
        assert.equal(r.estado, 404, `respondió ${r.estado} con una empresa ajena`);
    });

    test('una empresa que no existe devuelve 404', async () => {
        const r = await pedir('/clientes/crm/00000000-0000-0000-0000-000000000000/credenciales');
        assert.equal(r.estado, 404);
    });
});

describe('El estado del cifrado', () => {
    test('CUÁNTAS CLAVES ESTÁN SIN CIFRAR', async () => {
        // HALLAZGO DEL 11-09-2026, y no lo causó este cambio: hay credenciales
        // guardadas EN TEXTO PLANO en columnas que se llaman `_encrypted`.
        //
        // Una clave cifrada tiene el formato `iv_hex:data_hex` (65 caracteres).
        // Las que no tienen dos puntos nunca pasaron por `encrypt()`.
        //
        // INFORMA, NO FALLA: son datos ya escritos, y cifrarlos es una
        // migración sobre credenciales reales que no se hace de pasada.
        const { rows: [n] } = await pool.query(
            `SELECT
               COUNT(*) FILTER (WHERE sii_password_encrypted LIKE '%:%')::int AS sii_cifradas,
               COUNT(*) FILTER (WHERE sii_password_encrypted NOT LIKE '%:%'
                                  AND sii_password_encrypted <> '')::int      AS sii_planas,
               COUNT(*) FILTER (WHERE web_password_encrypted NOT LIKE '%:%'
                                  AND web_password_encrypted <> '')::int      AS web_planas,
               COUNT(*) FILTER (WHERE sii_password_encrypted = '')::int       AS vacias
             FROM empresa_credenciales`);
        console.log(`      ℹ SII: ${n.sii_cifradas} cifradas · ${n.sii_planas} EN TEXTO PLANO · ${n.vacias} vacías`);
        console.log(`      ℹ web: ${n.web_planas} en texto plano`);
        if (n.sii_planas + n.web_planas > 0) {
            console.log(`      ⚠ ${n.sii_planas + n.web_planas} credencial(es) sin cifrar: ver la tarea SEC de claves.`);
        }
    });

    test('NINGUNA CREDENCIAL QUEDA SIN CIFRAR', async () => {
        // Eran 37 el 11-09-2026 (35 del SII y 2 web). Se cifraron ese mismo día
        // con la migración `2026-09-11_cifrar_credenciales_en_texto_plano.mjs`,
        // que verifica cada valor descifrándolo antes de confirmar.
        //
        // AHORA LA PRUEBA ES ESTRICTA: cero. Si aparece una, algo está guardando
        // sin pasar por `encrypt()` y hay que taparlo antes de que se acumule
        // otra carga como la del 10-04-2026.
        const { rows: [n] } = await pool.query(
            `SELECT COUNT(*) FILTER (WHERE sii_password_encrypted NOT LIKE '%:%'
                                       AND sii_password_encrypted <> '')::int AS sii,
                    COUNT(*) FILTER (WHERE web_password_encrypted NOT LIKE '%:%'
                                       AND web_password_encrypted <> '')::int AS web
               FROM empresa_credenciales`);
        assert.equal(n.sii + n.web, 0,
            `${n.sii + n.web} credencial(es) sin cifrar (${n.sii} SII, ${n.web} web): ` +
            'algo está guardando sin pasar por encrypt()');
    });

    test('LAS DOS VÍAS QUE GUARDAN CREDENCIALES CIFRAN', async () => {
        // La causa raíz. Si un camino deja de cifrar, la migración no sirve de
        // nada: se vuelve a llenar de claves en texto plano.
        const { readFileSync } = await import('node:fs');
        const clientes = readFileSync('src/controllers/clientes.controllers.js', 'utf8');
        const companies = readFileSync('src/controllers/companies.controllers.js', 'utf8');

        // 30-09-2026: la ficha hace upsert (12 empresas no tenían fila y la
        // clave se perdía). Sigue cifrando: `cifrar` es encrypt o ''.
        assert.ok(/const cifrar = \(v\) => \(vacio\(v\) \? '' : encrypt\(/.test(clientes)
                  && /const sii = claveSII !== undefined \? cifrar\(claveSII\)/.test(clientes),
            'actualizar un cliente guardaría la clave del SII sin cifrar');
        // Desde que la clave vacía se guarda '' (y no encrypt('')), la llamada
        // pasa por `cifrarOVacio`, que cifra todo lo que no esté vacío.
        assert.ok(/const cifrarOVacio = \(v\) => \(v && String\(v\)\.trim\(\) \? encrypt\(/.test(companies)
                  && /INSERT INTO empresa_credenciales[\s\S]{0,400}cifrarOVacio\(siiPassword\)/.test(companies),
            'crear una empresa guardaría la clave del SII sin cifrar');
    });

    test('el respaldo de la migración sigue disponible', async () => {
        // Por si hubiera que volver atrás. Contiene las 35 filas tal como
        // estaban antes de cifrarlas.
        const { rows } = await pool.query(
            `SELECT COUNT(*)::int AS filas FROM information_schema.tables
              WHERE table_name = 'respaldo_credenciales_sin_cifrar_20260911'`);
        if (!rows[0].filas) {
            console.log('      ℹ el respaldo ya se borró: la migración se dio por firme');
            return;
        }
        const { rows: [n] } = await pool.query(
            `SELECT COUNT(*)::int AS filas FROM respaldo_credenciales_sin_cifrar_20260911`);
        console.log(`      ℹ respaldo con ${n.filas} fila(s), por si hay que volver atrás.`);
    });
});
