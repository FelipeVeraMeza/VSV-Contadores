// ============================================================================
// CATÁLOGO · la pantalla rehecha · 19-10-2026
// ----------------------------------------------------------------------------
// Felipe: «el catálogo se ve súper feo y desordenado, que se vea más
// profesional, dale con todo». Planes en tabla (cobro, precio neto y con IVA,
// tramos, clientes activos), la escalera se lee como lista de precios y se
// edita con montos con puntos de miles y avisos ANTES de guardar; servicios
// agrupados por categoría con buscador y filtros.
// Todo con los tramos REALES de la base al 19-10-2026, sin servidor.
// C = casos de esta mejora. P = a favor · X = en contra.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    pesos, conIva, leerMonto, montoEnCampo, montoCorto, rangoPlan, textoRango, revisarEscalera,
    escaleraGuardable, tramosParaGuardar, tramoSiguiente, agruparServicios, conteoPorCategoria,
} from '../../src/lib/catalogo.js';

const T = (min, max, precioNeto, rrhhGratis = 0) => ({ min, max, precioNeto, rrhhGratis, activo: true });
// Los planes reales (19-10-2026).
const GO = [T(0, 3e6, 30000), T(3e6, 1e7, 40000), T(1e7, 5e7, 50000), T(5e7, 1e8, 70000), T(1e8, 3e8, 70000)];
const EXECUTIVE = [T(0, 3e6, 50000), T(3e6, 1e7, 70000), T(1e7, 5e7, 100000), T(5e7, 1e8, 200000), T(1e8, 3e8, 350000)];
const FULL = [T(0, 3e6, 60500, 2), T(3e6, 1e7, 85000, 3), T(1e7, 5e7, 120000, 4), T(5e7, 1e8, 240000, 5), T(1e8, 3e8, 350000, 7)];
const tipos = (tr) => revisarEscalera(tr).map((a) => a.tipo);

describe('C · montos', () => {
    test('C01 P · pesos con puntos de miles', () => assert.equal(pesos(3000000), '$3.000.000'));
    test('C02 P · con IVA (19 %) y redondeado', () => { assert.equal(conIva(30000), 35700); assert.equal(conIva(60500), 71995); });
    test('C03 P · leerMonto acepta puntos, signo y espacios', () => { assert.equal(leerMonto('3.000.000'), 3000000); assert.equal(leerMonto('$ 70.000'), 70000); });
    test('C04 X · leerMonto de vacío o texto → null (no 0 inventado)', () => { assert.equal(leerMonto(''), null); assert.equal(leerMonto('gratis'), null); assert.equal(leerMonto(null), null); });
    test('C05 P · leerMonto conserva el 0 (el plan FREE cobra 0)', () => assert.equal(leerMonto('0'), 0));
    test('C06 X · leerMonto de NaN o Infinity → null', () => { assert.equal(leerMonto(NaN), null); assert.equal(leerMonto(Infinity), null); });
    test('C07 P · montoEnCampo pone los puntos mientras se escribe', () => assert.equal(montoEnCampo('3000000'), '3.000.000'));
    test('C08 X · montoEnCampo de basura → vacío', () => assert.equal(montoEnCampo('abc'), ''));
    test('C09 P · montoCorto: millones, mil y menos', () => {
        assert.equal(montoCorto(3000000), '$3M');
        assert.equal(montoCorto(1500000), '$1,5M');
        assert.equal(montoCorto(800000), '$800 mil');
        assert.equal(montoCorto(500), '$500');
    });
});

describe('C · rango de precios de un plan', () => {
    test('C10 P · GO: $30.000 – $70.000', () => assert.equal(textoRango(rangoPlan({ tramos: GO })), '$30.000 – $70.000'));
    test('C11 P · sin tramos: el precio base, único', () => {
        const r = rangoPlan({ precioBase: 70000, tramos: [] });
        assert.equal(textoRango(r), '$70.000');
        assert.equal(r.porTramos, false);
    });
    test('C12 P · un solo tramo → un solo precio', () => assert.equal(textoRango(rangoPlan({ tramos: [T(0, 3e8, 10000)] })), '$10.000'));
    test('C13 X · un tramo inactivo no entra en el rango', () => assert.equal(textoRango(rangoPlan({ tramos: [T(0, 3e6, 30000), { ...T(3e6, 1e7, 999999), activo: false }] })), '$30.000'));
    test('C14 X · plan sin datos no revienta', () => assert.equal(textoRango(rangoPlan(undefined)), '$0'));
});

describe('C · revisar la escalera antes de guardar', () => {
    test('C15 P · los tres planes reales con tramos no tienen errores graves', () => {
        for (const tr of [GO, EXECUTIVE, FULL]) assert.ok(escaleraGuardable(tr));
    });
    test('C16 P · EXECUTIVE y FULL no tienen avisos', () => { assert.deepEqual(tipos(EXECUTIVE), []); assert.deepEqual(tipos(FULL), []); });
    test('C17 P · GO: el último tramo cobra lo mismo que el anterior → sin aviso (no baja)', () => assert.deepEqual(tipos(GO), []));
    test('C18 X · solape → grave', () => {
        const a = revisarEscalera([T(0, 3e6, 1), T(2e6, 5e6, 2)]);
        assert.ok(a.some((x) => x.tipo === 'solape' && x.grave));
    });
    test('C19 X · hueco → aviso, no grave', () => {
        const a = revisarEscalera([T(0, 3e6, 1), T(4e6, 5e6, 2)]);
        assert.ok(a.some((x) => x.tipo === 'hueco' && !x.grave));
        assert.ok(escaleraGuardable([T(0, 3e6, 1), T(4e6, 5e6, 2)]));
    });
    test('C20 X · tope antes del inicio → grave', () => assert.ok(revisarEscalera([T(5e6, 3e6, 1)]).some((x) => x.tipo === 'invertido' && x.grave)));
    test('C21 X · tope igual al inicio → grave', () => assert.ok(revisarEscalera([T(3e6, 3e6, 1)]).some((x) => x.tipo === 'invertido')));
    test('C22 X · sin tope → grave', () => assert.ok(revisarEscalera([{ min: 0, max: '', precioNeto: 1 }]).some((x) => x.tipo === 'sinTope')));
    test('C23 X · sin precio → grave', () => assert.ok(revisarEscalera([{ min: 0, max: 100, precioNeto: '' }]).some((x) => x.tipo === 'sinPrecio' && x.grave)));
    test('C24 P · precio 0 es válido (no es «falta el precio»)', () => assert.ok(escaleraGuardable([T(0, 100, 0)])));
    test('C25 X · no parte en 0 → aviso', () => assert.ok(tipos([T(1e6, 3e6, 1)]).includes('noParteEnCero')));
    test('C26 X · precio que baja al subir de tramo → aviso', () => assert.ok(tipos([T(0, 3e6, 50000), T(3e6, 1e7, 40000)]).includes('bajaPrecio')));
    test('C27 P · desordenados pero contiguos → sin avisos (se revisan ordenados)', () => assert.deepEqual(tipos([T(3e6, 1e7, 40000), T(0, 3e6, 30000)]), []));
    test('C28 P · montos escritos con puntos se leen bien', () => assert.ok(escaleraGuardable([{ min: '0', max: '3.000.000', precioNeto: '30.000' }, { min: '3.000.000', max: '10.000.000', precioNeto: '40.000' }])));
    test('C29 P · cada aviso dice en qué tramo está (para marcar la fila)', () => {
        const a = revisarEscalera([T(0, 3e6, 1), T(2e6, 5e6, 2)]);
        assert.equal(a.find((x) => x.tipo === 'solape').indice, 1);
    });
    test('C30 X · escalera vacía no revienta y se puede guardar (cobra el precio base)', () => { assert.deepEqual(revisarEscalera([]), []); assert.ok(escaleraGuardable([])); });
});

describe('C · lo que se manda y el tramo nuevo', () => {
    test('C31 P · tramosParaGuardar convierte «3.000.000» en número', () => {
        assert.deepEqual(tramosParaGuardar([{ min: '0', max: '3.000.000', precioNeto: '30.000', rrhhGratis: '2' }]),
            [{ min: 0, max: 3000000, precioNeto: 30000, rrhhGratis: 2, activo: true }]);
    });
    test('C32 X · rrhh vacío → 0; min vacío → 0', () => {
        const [t] = tramosParaGuardar([{ min: '', max: '100', precioNeto: '1', rrhhGratis: '' }]);
        assert.equal(t.rrhhGratis, 0); assert.equal(t.min, 0);
    });
    test('C33 P · un tramo inactivo se manda inactivo', () => assert.equal(tramosParaGuardar([{ ...T(0, 1, 1), activo: false }])[0].activo, false));
    test('C34 P · el tramo nuevo arranca donde termina el último', () => assert.equal(tramoSiguiente(GO).min, 3e8));
    test('C35 P · y copia el precio y RRHH del último (se ajusta a mano)', () => {
        const t = tramoSiguiente(FULL);
        assert.equal(t.precioNeto, 350000); assert.equal(t.rrhhGratis, 7);
    });
    test('C36 P · el primer tramo de un plan vacío: 0 a $3M', () => assert.deepEqual([tramoSiguiente([]).min, tramoSiguiente([]).max], [0, 3000000]));
    test('C37 X · agregar un tramo nunca deja la escalera con solape', () => assert.ok(escaleraGuardable([...GO, tramoSiguiente(GO)])));
});

describe('C · servicios', () => {
    const CAT = ['Tributaria', 'Contabilidad', 'RRHH', 'Soporte', 'Legal'];
    const S = (nombre, categoria, activo = true, descripcion = null) => ({ id: nombre, nombre, categoria, activo, descripcion });
    const lista = [S('Término de Giro', 'Legal'), S('Declaración F29', 'Tributaria'), S('Marketing', 'Soporte', false), S('Contabilidad Mensual', 'Contabilidad', true, 'Libros y balance')];
    test('C38 P · agrupa en el orden de las categorías y ordena por nombre', () => {
        assert.deepEqual(agruparServicios(lista, CAT).map((g) => g.categoria), ['Tributaria', 'Contabilidad', 'Legal']);
    });
    test('C39 X · los inactivos no se ven salvo que se pidan', () => {
        assert.ok(!agruparServicios(lista, CAT).some((g) => g.categoria === 'Soporte'));
        assert.ok(agruparServicios(lista, CAT, { inactivos: true }).some((g) => g.categoria === 'Soporte'));
    });
    test('C40 P · filtra por categoría', () => assert.deepEqual(agruparServicios(lista, CAT, { categoria: 'Legal' }).map((g) => g.categoria), ['Legal']));
    test('C41 P · busca en nombre y descripción, sin mayúsculas', () => {
        assert.equal(agruparServicios(lista, CAT, { q: 'f29' })[0].servicios[0].nombre, 'Declaración F29');
        assert.equal(agruparServicios(lista, CAT, { q: 'balance' })[0].servicios[0].nombre, 'Contabilidad Mensual');
    });
    test('C42 X · sin coincidencias → lista vacía', () => assert.deepEqual(agruparServicios(lista, CAT, { q: 'zzz' }), []));
    test('C43 P · una categoría que no está en la lista igual aparece (al final)', () => {
        const g = agruparServicios([...lista, S('Nuevo', 'Otra')], CAT);
        assert.equal(g[g.length - 1].categoria, 'Otra');
    });
    test('C44 P · conteo por categoría, con y sin inactivos', () => {
        assert.deepEqual(conteoPorCategoria(lista), { Legal: 1, Tributaria: 1, Contabilidad: 1 });
        assert.equal(conteoPorCategoria(lista, true).Soporte, 1);
    });
    test('C45 X · lista vacía o nula no revienta', () => { assert.deepEqual(agruparServicios([], CAT), []); assert.deepEqual(conteoPorCategoria([]), {}); });
});

describe('C · la pantalla y el servidor (código fuente)', () => {
    const pantalla = readFileSync(new URL('../../src/components/crm/views/CatalogoPanel.jsx', import.meta.url), 'utf8');
    const servidor = readFileSync(new URL('../../src/controllers/catalogo.controllers.js', import.meta.url), 'utf8');
    test('C46 P · el servidor manda clientes activos por plan (no solo el historial)', () => {
        assert.match(servidor, /clientesActivos: activosPorPlan\.get\(p\.id\)/);
        assert.match(servidor, /WHERE e\.activo AND e\.plan_id IS NOT NULL/);
    });
    test('C47 P · y cuántas empresas tienen cada servicio', () => assert.match(servidor, /empresas: usoPorServicio\.get\(s\.id\)/));
    test('C48 P · la tabla de planes muestra cobro, precio neto, con IVA, tramos y clientes', () => {
        for (const t of ['Se cobra', 'Precio neto', 'Con IVA', 'Tramos', 'Clientes']) assert.ok(pantalla.includes(t), t);
    });
    test('C49 X · no se guarda una escalera con errores graves', () => assert.match(pantalla, /disabled=\{guardando \|\| !escaleraGuardable\(filas\)\}/));
    test('C50 X · nada en mayúsculas-negrita: se fue el «font-black uppercase tracking-widest»', () => assert.doesNotMatch(pantalla, /font-black/));
});
