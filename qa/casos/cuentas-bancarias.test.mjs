// ============================================================================
// CUENTAS BANCARIAS Y CARTOLA PARA CONTADOR · 50 casos (punto H del plan)
// ----------------------------------------------------------------------------
// src/lib/cartola.js: orden real del día, cuadratura, anti-duplicados, lector
// de Excel de cualquier banco y datos de la cuenta. Puras: no tocan la base.
// H01–H25 a favor, H26–H50 en contra.
//
// La parte de integración (cuenta QA real: crear, subir cartola, repetirla,
// guardar la conexión, archivar) está al final y se salta si no hay base.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import {
    saldoPrevio, ordenarDia, ordenarCartola, resumenDelPeriodo, resumenPorMes,
    huellaMovimiento, separarNuevos, duplicadosProbables,
    leerFilasCartola, leerMonto, leerFecha, normalizarEncabezado,
    BANCOS, bancoConRobot, nombreBanco, numeroCuentaValido, enmascararUsuario, etiquetaCuenta,
} from '../../src/lib/cartola.js';

const mov = (fecha, abono, cargo, saldo, extra = {}) => ({ fecha, abono, cargo, saldo, descripcion: 'Abono Cuenta BCI', ...extra });

// El 11-05-2026 real (BCI): el saldo pasa por $871 tres veces.
const dia11 = [
    mov('2026-05-11', 34345, 0, 142916), mov('2026-05-11', 35700, 0, 178616), mov('2026-05-11', 35700, 0, 108571),
    mov('2026-05-11', 72000, 0, 72871), mov('2026-05-11', 0, 13000, 871), mov('2026-05-11', 13000, 0, 13871),
    mov('2026-05-11', 0, 43000, 871), mov('2026-05-11', 0, 300000, 43871), mov('2026-05-11', 0, 200000, 343871),
];
const encadena = (orden, inicio) => orden.every((m, i) => Math.abs(saldoPrevio(m) - (i === 0 ? inicio : orden[i - 1].saldo)) < 0.5);

const hojaBci = [
    ['Cartola histórica'], [],
    ['Fecha', 'Oficina', 'Movimiento', 'N° Documento', 'Cargo', 'Abono', 'Saldo'],
    ['01-04-2026', 'CENTRAL', 'Abono Cuenta BCI', '123', '', '35.700', '1.727.106'],
    ['01-04-2026', 'CENTRAL', 'Cargo Cuenta BCI', '0', '21.000', '', '1.706.106'],
    ['Total', '', '', '', '21.000', '35.700', ''],
];

const casos = [
    // ---------------------------------------------------------------- a favor
    ['H01', 'saldo previo = saldo − abono + cargo', () => assert.equal(saldoPrevio(mov('x', 100, 0, 500)), 400)],
    ['H02', 'el día del 11-05 encadena completo (con vueltas atrás)', () => {
        const o = ordenarDia([...dia11].reverse(), 543871);
        assert.equal(o.length, 9); assert.ok(encadena(o, 543871));
    }],
    ['H03', 'sin cierre anterior encuentra el inicio solo', () => assert.ok(encadena(ordenarDia(dia11), saldoPrevio(ordenarDia(dia11)[0])))],
    ['H04', 'la cartola entera queda del más antiguo al más nuevo', () => {
        const o = ordenarCartola([mov('2026-05-12', 1, 0, 2), mov('2026-05-10', 1, 0, 1)]);
        assert.deepEqual(o.map((m) => m.fecha), ['2026-05-10', '2026-05-12']);
    }],
    ['H05', 'resumen: saldo inicial, abonos, cargos y saldo final', () => {
        const r = resumenDelPeriodo([mov('2026-05-02', 0, 30, 70), mov('2026-05-01', 50, 0, 100)]);
        assert.deepEqual([r.saldoInicial, r.abonos, r.cargos, r.saldoFinal], [50, 50, 30, 70]);
    }],
    ['H06', 'una cartola completa cuadra', () => assert.equal(resumenDelPeriodo(dia11).cuadra, true)],
    ['H07', 'mes a mes, el más nuevo primero', () => {
        const r = resumenPorMes([mov('2026-04-30', 10, 0, 10), mov('2026-05-01', 5, 0, 15)]);
        assert.deepEqual(r.map((x) => x.mes), ['2026-05', '2026-04']);
    }],
    ['H08', 'el cierre de un mes es la apertura del siguiente', () => {
        const r = resumenPorMes([mov('2026-04-30', 10, 0, 10), mov('2026-05-01', 5, 0, 15)]);
        assert.equal(r[0].saldoInicial, r[1].saldoFinal); assert.equal(r[0].cuadra, true);
    }],
    ['H09', 'la huella no distingue mayúsculas (el caso de abril)', () =>
        assert.equal(huellaMovimiento(mov('2026-04-01', 11900, 0, 1619406, { descripcion: 'ABONO CUENTA BCI' })),
            huellaMovimiento(mov('2026-04-01', 11900, 0, 1619406, { descripcion: 'Abono Cuenta BCI' })))],
    ['H10', 'la huella no distingue tildes ni espacios', () =>
        assert.equal(huellaMovimiento(mov('d', 1, 0, 1, { descripcion: 'Depósito  en  línea' })), huellaMovimiento(mov('d', 1, 0, 1, { descripcion: 'DEPOSITO EN LINEA' })))],
    ['H11', 'separarNuevos descarta lo que ya estaba', () => {
        const r = separarNuevos([mov('d', 1, 0, 1)], [mov('d', 1, 0, 1), mov('d', 2, 0, 3)]);
        assert.deepEqual([r.nuevos.length, r.duplicados], [1, 1]);
    }],
    ['H12', 'duplicadosProbables marca el sobrante y conserva el del robot', () => {
        const s = duplicadosProbables([mov('d', 1, 0, 1, { id: 'excel', descripcion: 'ABONO CUENTA BCI' }), mov('d', 1, 0, 1, { id: 'robot' })]);
        assert.deepEqual([...s], ['excel']);
    }],
    ['H13', 'duplicadosProbables conserva el ya conciliado', () => {
        const s = duplicadosProbables([mov('d', 1, 0, 1, { id: 'a' }), mov('d', 1, 0, 1, { id: 'b', estado: 'CONCILIADO', descripcion: 'ABONO' })]);
        assert.ok(!s.has('b'));
    }],
    ['H14', 'lee la cartola BCI con su encabezado', () => assert.equal(leerFilasCartola(hojaBci).movimientos.length, 2)],
    ['H15', 'la fila «Total» no es un movimiento', () => assert.equal(leerFilasCartola(hojaBci).ignoradas, 1)],
    ['H16', 'monto chileno con puntos', () => assert.equal(leerMonto('1.727.106'), 1727106)],
    ['H17', 'monto con $ y decimales con coma', () => assert.equal(leerMonto('$ 1.234,50'), 1234.5)],
    ['H18', 'fecha DD-MM-AAAA → AAAA-MM-DD', () => assert.equal(leerFecha('01-04-2026'), '2026-04-01')],
    ['H19', 'fecha como número de serie de Excel', () => assert.equal(leerFecha(46113), '2026-04-01')],
    ['H20', 'cartola Santander (Descripción / Cargos / Abonos)', () => {
        const r = leerFilasCartola([['Fecha', 'Descripción', 'Cargos', 'Abonos', 'Saldo'], ['02/05/2026', 'TRANSF. DE JUAN', '', '59.500', '100.000']]);
        assert.equal(r.movimientos[0].abono, 59500); assert.equal(r.movimientos[0].descripcion, 'TRANSF. DE JUAN');
    }],
    ['H21', 'cartola con una sola columna «Monto» con signo', () => {
        const r = leerFilasCartola([['Fecha', 'Glosa', 'Monto'], ['2026-05-02', 'PAGO PROVEEDOR', '-20.000'], ['2026-05-03', 'DEPÓSITO', '15.000']]);
        assert.deepEqual(r.movimientos.map((m) => [m.cargo, m.abono]), [[20000, 0], [0, 15000]]);
    }],
    ['H22', 'BCI tiene robot; los demás se suben en Excel', () => assert.deepEqual([bancoConRobot('bci'), bancoConRobot('SANTANDER')], [true, false])],
    ['H23', 'el usuario guardado se muestra enmascarado', () => assert.equal(enmascararUsuario('12.345.678-5'), '12.345.***-5')],
    ['H24', 'número de cuenta con guiones es válido', () => assert.ok(numeroCuentaValido('00-708-09538-1'))],
    ['H25', 'etiqueta de cuenta legible', () => assert.equal(etiquetaCuenta({ banco: 'BCI', tipo: 'corriente', numeroCuenta: '70809538' }), 'BCI · Cta. corriente 70809538')],
    // -------------------------------------------------------------- en contra
    ['H26', 'falta un movimiento: no cuadra y dice dónde', () => {
        const r = resumenDelPeriodo([mov('2026-05-01', 50, 0, 100), mov('2026-05-03', 10, 0, 130)]);
        assert.equal(r.cuadra, false); assert.equal(r.cortes[0].fecha, '2026-05-03');
    }],
    ['H27', 'un tramo faltante entre meses se detecta', () => {
        const r = resumenPorMes([mov('2026-04-30', 10, 0, 10), mov('2026-05-04', 5, 0, 160)]);
        assert.equal(r[0].cuadra, false); assert.equal(r[0].cortes[0].esperado, 10);
    }],
    ['H28', 'abril con 115 duplicados no cuadra; sin ellos sí', () => {
        const base = [mov('2026-04-01', 10, 0, 110, { id: 1 }), mov('2026-04-01', 0, 5, 105, { id: 2, descripcion: 'Cargo' })];
        const dup = base.map((m, i) => ({ ...m, id: `d${i}`, descripcion: m.descripcion.toUpperCase() }));
        assert.equal(resumenDelPeriodo([...base, ...dup]).cuadra, false);
        const sobran = duplicadosProbables([...base, ...dup]);
        assert.equal(resumenDelPeriodo([...base, ...dup].filter((m) => !sobran.has(m.id))).cuadra, true);
    }],
    ['H29', 'dos transferencias iguales el mismo día NO son duplicado (saldo distinto)', () =>
        assert.equal(duplicadosProbables([mov('d', 72000, 0, 100, { id: 1 }), mov('d', 72000, 0, 172000, { id: 2 })]).size, 0)],
    ['H30', 'repetida dentro del mismo archivo entra una sola vez', () =>
        assert.equal(separarNuevos([], [mov('d', 1, 0, 1), mov('d', 1, 0, 1)]).nuevos.length, 1)],
    ['H31', 'un día sin cadena posible no pierde filas', () => assert.equal(ordenarDia([mov('d', 1, 0, 999), mov('d', 2, 0, 5), mov('d', 3, 0, 77)]).length, 3)],
    ['H32', 'resumen vacío no revienta y cuadra', () => assert.equal(resumenDelPeriodo([]).cuadra, true)],
    ['H33', 'montos como texto no rompen el saldo previo', () => assert.equal(saldoPrevio({ saldo: '500', abono: '100', cargo: null }), 400)],
    ['H34', 'monto ilegible es null, no 0', () => assert.equal(leerMonto('abc'), null)],
    ['H35', 'fila con fecha y monto ilegible es error, no $0', () => {
        const r = leerFilasCartola([['Fecha', 'Movimiento', 'Cargo', 'Abono'], ['01-05-2026', 'X', 'abc', '']]);
        assert.equal(r.movimientos.length, 0); assert.equal(r.errores.length, 1);
    }],
    ['H36', 'fecha imposible (31-02) es null', () => assert.equal(leerFecha('31-02-2026'), null)],
    ['H37', '«Saldo anterior» sin fecha no entra', () =>
        assert.equal(leerFilasCartola([['Fecha', 'Movimiento', 'Abono'], ['Saldo anterior', '', '1.000']]).movimientos.length, 0)],
    ['H38', 'hoja sin encabezado: motivo claro', () => assert.match(leerFilasCartola([['a', 'b'], [1, 2]]).motivo, /encabezados/)],
    ['H39', 'encabezado sin columnas de monto: motivo claro', () => assert.match(leerFilasCartola([['Fecha', 'Movimiento']]).motivo, /cargo, abono ni monto/)],
    ['H40', 'fila con cargo y abono en 0 se ignora', () =>
        assert.equal(leerFilasCartola([['Fecha', 'Movimiento', 'Cargo', 'Abono'], ['01-05-2026', 'X', '0', '0']]).movimientos.length, 0)],
    ['H41', 'cargo negativo en su columna se toma en positivo', () =>
        assert.equal(leerFilasCartola([['Fecha', 'Movimiento', 'Cargo', 'Abono'], ['01-05-2026', 'X', '-5.000', '']]).movimientos[0].cargo, 5000)],
    ['H42', 'monto entre paréntesis es negativo', () => assert.equal(leerMonto('(20.000)'), -20000)],
    ['H43', 'encabezado con tildes y símbolos se normaliza', () => assert.equal(normalizarEncabezado('  N° Documento '), 'N DOCUMENTO')],
    ['H44', 'número de cuenta con letras no es válido', () => assert.equal(numeroCuentaValido('ABC123'), false)],
    ['H45', 'número de cuenta vacío vale (aún no se sabe)', () => assert.equal(numeroCuentaValido(''), true)],
    ['H46', 'banco desconocido no tiene robot', () => assert.equal(bancoConRobot('BANCO FALSO'), false)],
    ['H47', 'nombre de banco desconocido se muestra tal cual', () => assert.equal(nombreBanco('XYZ'), 'XYZ')],
    ['H48', 'máscara de usuario vacío no inventa', () => assert.equal(enmascararUsuario(''), '')],
    ['H49', 'la máscara nunca deja ver el RUT completo', () => assert.ok(!enmascararUsuario('12345678-5').includes('678'))],
    ['H50', 'la lista de bancos tiene «Otro banco» y solo BCI con robot', () => {
        assert.ok(BANCOS.some((b) => b.id === 'OTRO'));
        assert.deepEqual(BANCOS.filter((b) => b.robot).map((b) => b.id), ['BCI']);
    }],
];

describe('H · cuentas bancarias y cartola (50 casos)', () => {
    test('son 50, sin números repetidos', () => {
        assert.equal(casos.length, 50);
        assert.equal(new Set(casos.map(([id]) => id)).size, 50);
    });
    for (const [id, nombre, comprobar] of casos) test(`${id} ${nombre}`, comprobar);
});

// ============================================================================
// INTEGRACIÓN · cuenta QA real (se crea y se borra; no toca las cuentas reales)
// ============================================================================
let pool = null;
try { ({ pool } = await import('../../src/database/db.js')); await pool.query('SELECT 1'); } catch { pool = null; }

describe('H · integración con la base', { skip: !pool && 'sin base de datos' }, async () => {
    const ctl = await import('../../src/controllers/bancos.controllers.js');
    const { rows: [emp] } = await pool.query(
        `SELECT e.id, e.organizacion_id FROM empresa e
          WHERE EXISTS (SELECT 1 FROM cuenta_bancaria c WHERE c.empresa_id = e.id) LIMIT 1`);
    const usuario = (await pool.query(
        // El más antiguo: otras pruebas crean y borran usuarios QA mientras esta corre.
        'SELECT u.id FROM usuario u WHERE u.organizacion_id IS NOT DISTINCT FROM $1 ORDER BY u.created_at NULLS LAST LIMIT 1', [emp.organizacion_id])).rows[0];
    const req = (extra = {}) => ({
        user: { rol: 'Administrador', organizacionId: emp.organizacion_id, usuarioId: usuario?.id, veSoloEmpresasAsignadas: false },
        query: {}, body: {}, params: {}, ...extra,
    });
    const llamar = async (fn, r) => {
        let estado = 200; let cuerpo;
        await fn(r, { status(s) { estado = s; return this; }, json(j) { cuerpo = j; return this; } });
        return { estado, cuerpo };
    };
    let cuentaId = null;
    after(async () => {
        if (cuentaId) {
            await pool.query('DELETE FROM movimientos_bancarios WHERE cuenta_id = $1', [cuentaId]);
            await pool.query('DELETE FROM cuenta_bancaria WHERE id = $1', [cuentaId]);
        }
        await pool.end();
    });

    await test('crea una cuenta Santander QA', async () => {
        const r = await llamar(ctl.crearCuenta, req({ body: { empresaId: emp.id, banco: 'SANTANDER', numeroCuenta: '9999-0000-QA'.replace(/QA/, '1'), tipo: 'vista', alias: 'QA cuenta prueba' } }));
        assert.equal(r.estado, 201, JSON.stringify(r.cuerpo));
        cuentaId = r.cuerpo.cuenta.id;
        assert.equal(r.cuerpo.cuenta.conexion_guardada, false);
    });
    await test('no permite repetir la misma cuenta', async () => {
        const r = await llamar(ctl.crearCuenta, req({ body: { empresaId: emp.id, banco: 'SANTANDER', numeroCuenta: '9999-0000-1' } }));
        assert.equal(r.estado, 409);
    });
    await test('Santander no acepta conexión guardada (no hay robot)', async () => {
        const r = await llamar(ctl.editarCuenta, req({ params: { id: cuentaId }, body: { usuario: '12.345.678-5', clave: 'x' } }));
        assert.equal(r.estado, 400);
    });
    const cartola = [
        { fecha: '2026-09-01', descripcion: 'QA ABONO', abono: 1000, cargo: 0, saldo: 1000 },
        { fecha: '2026-09-02', descripcion: 'QA CARGO', abono: 0, cargo: 400, saldo: 600 },
    ];
    await test('sube la cartola a la cuenta', async () => {
        const r = await llamar(ctl.uploadCartola, req({ query: { cuentaId }, body: { movimientos: cartola } }));
        assert.equal(r.estado, 201); assert.equal(r.cuerpo.nuevos, 2);
    });
    await test('la misma cartola en otras mayúsculas no se repite', async () => {
        const r = await llamar(ctl.uploadCartola, req({ query: { cuentaId }, body: { movimientos: cartola.map((m) => ({ ...m, descripcion: m.descripcion.toLowerCase() })) } }));
        assert.equal(r.cuerpo.nuevos, 0); assert.equal(r.cuerpo.duplicados, 2);
    });
    await test('los movimientos de la cuenta se leen por cuentaId', async () => {
        const r = await llamar(ctl.getMovimientosBancarios, req({ query: { cuentaId } }));
        assert.equal(r.cuerpo.length, 2); assert.ok(r.cuerpo.every((m) => m.cuenta_id === cuentaId && m.banco === 'SANTANDER'));
    });
    await test('la lista de cuentas trae resumen y nunca la clave', async () => {
        const r = await llamar(ctl.listarCuentas, req({ query: { empresaId: emp.id } }));
        const c = r.cuerpo.cuentas.find((x) => x.id === cuentaId);
        assert.equal(c.movimientos, 2); assert.equal(c.hasta, '2026-09-02');
        assert.ok(!JSON.stringify(r.cuerpo).match(/clave_encrypted|usuario_encrypted/));
        assert.match(c.ultimo_resultado, /Cartola Excel/);
    });
    await test('pasar la cuenta a BCI permite guardar la conexión, cifrada', async () => {
        const r = await llamar(ctl.editarCuenta, req({ params: { id: cuentaId }, body: { banco: 'BCI', usuario: '12.345.678-5', clave: 'clave-qa' } }));
        assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
        assert.equal(r.cuerpo.cuenta.conexion_guardada, true);
        assert.equal(r.cuerpo.cuenta.usuario_mascara, '12.345.***-5');
        const { rows: [f] } = await pool.query('SELECT clave_encrypted FROM cuenta_bancaria WHERE id = $1', [cuentaId]);
        assert.ok(f.clave_encrypted && !f.clave_encrypted.includes('clave-qa'));
        const m = await pool.query('SELECT DISTINCT banco FROM movimientos_bancarios WHERE cuenta_id = $1', [cuentaId]);
        assert.deepEqual(m.rows.map((x) => x.banco), ['BCI']);
    });
    await test('olvidar la conexión la borra', async () => {
        const r = await llamar(ctl.editarCuenta, req({ params: { id: cuentaId }, body: { olvidarConexion: true } }));
        assert.equal(r.cuerpo.cuenta.conexion_guardada, false);
    });
    await test('sincronizar sin conexión guardada pide las credenciales (no corre el robot)', async () => {
        const r = await llamar(ctl.sincronizarCuentaApi, req({ params: { id: cuentaId }, body: {} }));
        assert.equal(r.estado, 400); assert.equal(r.cuerpo.codigo, 'SIN_CREDENCIALES');
    });
    await test('otra organización no ve la cuenta', async () => {
        const r = await llamar(ctl.getMovimientosBancarios, { ...req({ query: { cuentaId } }), user: { rol: 'Administrador', organizacionId: '00000000-0000-0000-0000-000000000000' } });
        assert.equal(r.estado, 404);
    });
    await test('el robot pide los meses que faltan desde la última cartola', () => {
        const hoy = new Date(2026, 9, 7);                      // 07-10-2026
        assert.equal(ctl.mesesQueFaltan('2026-05-29', hoy), 6); // mayo (incompleto) a octubre
        assert.equal(ctl.mesesQueFaltan('2026-10-01', hoy), 1);
        assert.equal(ctl.mesesQueFaltan(null, hoy), 3);
        assert.equal(ctl.mesesQueFaltan('2024-01-15', hoy), 12);  // tope de la banca en línea
    });
    await test('archivar conserva los movimientos', async () => {
        const r = await llamar(ctl.archivarCuenta, req({ params: { id: cuentaId } }));
        assert.equal(r.estado, 200);
        const { rows } = await pool.query('SELECT count(*)::int n FROM movimientos_bancarios WHERE cuenta_id = $1', [cuentaId]);
        assert.equal(rows[0].n, 2);
    });
});
