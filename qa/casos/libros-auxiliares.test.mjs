// ============================================================================
// LIBROS AUXILIARES · lógica pura (28-10-2026)
// ----------------------------------------------------------------------------
// src/lib/librosAuxiliares.js: partidas abiertas de clientes y proveedores,
// antigüedad de saldos, libro de ventas/compras con NC, retención de
// honorarios, depreciación lineal, kardex a costo promedio, columnas del libro
// de remuneraciones y cuadre con el Mayor. No necesitan base ni servidor.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
    partidasAbiertas, resumenLibro, calcularRetencion, depreciacionActivo, vidaUtilMeses, kardex,
    columnasLiquidacion, cuadre, tramoAntiguedad, montosDocumento, normRut, generaCredito,
    lineasHonorario, lineasPagoHonorario, lineasRetiro,
} from '../../src/lib/librosAuxiliares.js';

const cuadrado = (lineas) => lineas.reduce((s, l) => s + l.debe - l.haber, 0) === 0;

const CORTE = '2026-10-28';
const fac = (folio, rut, total, fecha = '2026-10-01', extra = {}) =>
    ({ id: `f${folio}${rut}`, tipoDte: 33, folio, rut, nombre: `CLIENTE ${rut}`, fecha, neto: Math.round(total / 1.19), total, ...extra });
const nc = (folio, rut, total, ref, fecha = '2026-10-10') =>
    ({ id: `nc${folio}`, tipoDte: 61, folio, rut, nombre: `CLIENTE ${rut}`, fecha, neto: Math.round(total / 1.19), total, folioRef: ref, tipoDteRef: 33 });
const abierta = (r, folio, rut) => r.partidas.find((p) => p.folio === String(folio) && (!rut || p.rut === normRut(rut)));

const casos = [
    // ---------------------------------------------------------------- partidas abiertas
    ['A01', 'factura sin pago queda pendiente por su total', () => {
        const r = partidasAbiertas({ documentos: [fac(10, '11111111-1', 119000)], corte: CORTE });
        assert.equal(r.totales.saldo, 119000);
        assert.equal(r.partidas[0].estado, 'pendiente');
    }],
    ['A02', 'pago parcial por folio + RUT', () => {
        const r = partidasAbiertas({ documentos: [fac(10, '11111111-1', 119000)], pagos: [{ rut: '11.111.111-1', folio: '10', monto: 19000, fecha: '2026-10-05' }], corte: CORTE });
        assert.equal(abierta(r, 10).saldo, 100000);
        assert.equal(abierta(r, 10).estado, 'parcial');
    }],
    ['A03', 'mismo folio de dos proveedores: el pago va al del RUT, no al otro', () => {
        const r = partidasAbiertas({
            documentos: [fac(1520, '11111111-1', 50000), fac(1520, '22222222-2', 80000)],
            pagos: [{ rut: '22222222-2', folio: 1520, monto: 80000, fecha: '2026-10-05' }], corte: CORTE,
        });
        assert.equal(abierta(r, 1520, '11111111-1').saldo, 50000);
        assert.equal(abierta(r, 1520, '22222222-2').saldo, 0);
    }],
    ['A04', 'pago sin RUT con folio ambiguo no se aplica: queda a la vista', () => {
        const r = partidasAbiertas({
            documentos: [fac(1520, '11111111-1', 50000), fac(1520, '22222222-2', 80000)],
            pagos: [{ folio: 1520, monto: 50000, fecha: '2026-10-05' }], corte: CORTE,
        });
        assert.equal(r.totales.saldo, 130000 - 50000);       // el pago resta como anticipo, no se pierde
        assert.equal(r.anticipos.length, 1);
        assert.match(r.anticipos[0].motivo, /ambiguo/);
    }],
    ['A05', 'el folio de una NC no se confunde con el de una factura', () => {
        const r = partidasAbiertas({
            documentos: [fac(5, '11111111-1', 59500), nc(5, '11111111-1', 10000, 999)],
            pagos: [{ rut: '11111111-1', folio: 5, monto: 59500, fecha: '2026-10-05' }], corte: CORTE,
        });
        assert.equal(r.partidas.find((p) => p.tipoDte === 33).saldo, 0);
    }],
    ['A06', 'NC con referencia descuenta a su factura', () => {
        const r = partidasAbiertas({ documentos: [fac(20, '11111111-1', 59500), nc(3, '11111111-1', 20000, 20)], corte: CORTE });
        assert.equal(abierta(r, 20).saldo, 39500);
        assert.equal(r.totales.saldo, 39500);
    }],
    ['A07', 'NC sin referencia queda como partida a favor del mismo RUT', () => {
        const r = partidasAbiertas({ documentos: [fac(20, '11111111-1', 59500), { ...nc(3, '11111111-1', 20000, null), folioRef: null }], corte: CORTE });
        assert.equal(r.porRut[0].saldo, 39500);
        assert.equal(r.partidas.find((p) => p.tipoDte === 61).estado, 'a favor');
    }],
    ['A08', 'dos NC que anulan la misma factura: se informa como NC que excede, no como pago', () => {
        const r = partidasAbiertas({ documentos: [fac(1472, '78068412-7', 59500), nc(127, '78068412-7', 59500, 1472), nc(128, '78068412-7', 59500, 1472)], corte: CORTE });
        assert.equal(r.anticipos.length, 1);
        assert.equal(r.anticipos[0].causa, 'notas');
        assert.equal(r.totales.saldo, -59500);
    }],
    ['A09', 'pagado de más pasa a saldo a favor por la causa «pago»', () => {
        const r = partidasAbiertas({ documentos: [fac(30, '11111111-1', 59500)], pagos: [{ rut: '11111111-1', folio: 30, monto: 70000, fecha: '2026-10-05' }], corte: CORTE });
        assert.equal(abierta(r, 30).saldo, 0);
        assert.equal(r.anticipos[0].causa, 'pago');
        assert.equal(r.anticipos[0].monto, 10500);
    }],
    ['A10', '«liquida» salda solo lo que falta, después de los abonos', () => {
        const r = partidasAbiertas({
            documentos: [fac(40, '11111111-1', 59500)],
            pagos: [{ folio: 40, tipoDte: 33, liquida: true, fecha: '2026-10-20' }, { folio: 40, tipoDte: 33, monto: 20000, fecha: '2026-10-10' }],
            corte: CORTE,
        });
        assert.equal(abierta(r, 40).saldo, 0);
        assert.equal(abierta(r, 40).pagado, 59500);
        assert.equal(r.anticipos.length, 0);
    }],
    ['A11', 'el corte deja fuera lo emitido y pagado después', () => {
        const r = partidasAbiertas({
            documentos: [fac(50, '11111111-1', 10000, '2026-09-01'), fac(51, '11111111-1', 10000, '2026-11-01')],
            pagos: [{ rut: '11111111-1', folio: 50, monto: 10000, fecha: '2026-11-02' }], corte: CORTE,
        });
        assert.equal(r.partidas.length, 1);
        assert.equal(r.totales.saldo, 10000);                // pagado después del corte: al corte se debía
    }],
    ['A12', 'boletas, voucher y guías no son cuentas por cobrar', () => {
        assert.equal(generaCredito(39), false);
        assert.equal(generaCredito(48), false);
        assert.equal(generaCredito(52), false);
        const r = partidasAbiertas({ documentos: [{ ...fac(1, '66666666-6', 62000000), tipoDte: 39 }, fac(2, '11111111-1', 1000)], corte: CORTE });
        assert.equal(r.totales.saldo, 1000);
    }],
    ['A13', 'antigüedad por tramo desde la emisión', () => {
        const r = partidasAbiertas({ documentos: [fac(60, '11111111-1', 100, '2026-10-20'), fac(61, '11111111-1', 200, '2026-08-01'), fac(62, '11111111-1', 300, '2026-01-02')], corte: CORTE });
        assert.equal(r.tramos['0-30'], 100);
        assert.equal(r.tramos['61-90'], 200);
        assert.equal(r.tramos['180+'], 300);
        assert.equal(r.porRut[0].maxDias, 299);
    }],
    ['A14', 'tramos en sus bordes', () => {
        assert.equal(tramoAntiguedad(0), '0-30'); assert.equal(tramoAntiguedad(30), '0-30');
        assert.equal(tramoAntiguedad(31), '31-60'); assert.equal(tramoAntiguedad(180), '91-180');
        assert.equal(tramoAntiguedad(181), '180+');
    }],
    // ---------------------------------------------------------------- libro de ventas / compras
    ['L01', 'la NC resta en el libro (no se suma como venta)', () => {
        const r = resumenLibro([fac(1, '11111111-1', 119000), nc(1, '11111111-1', 59500, 1)], { desde: '2026-10-01', hasta: CORTE });
        assert.equal(r.totales.total, 59500);
        assert.equal(r.totales.notasCredito, 1);
        assert.equal(r.porRut[0].documentos, 2);
    }],
    ['L02', 'la exenta va a exento y no lleva IVA', () => {
        const m = montosDocumento({ tipoDte: 34, neto: 50000, iva: null, total: 50000 });
        assert.deepEqual(m, { afecto: 0, exento: 50000, iva: 0, total: 50000 });
    }],
    ['L03', 'el período filtra por fecha y agrupa por mes', () => {
        const r = resumenLibro([fac(1, '1-9', 119, '2026-09-30'), fac(2, '1-9', 119, '2026-10-01'), fac(3, '1-9', 119, '2026-11-01')], { desde: '2026-10-01', hasta: CORTE });
        assert.equal(r.totales.documentos, 1);
        assert.deepEqual(r.porMes.map((m) => m.mes), ['2026-10']);
    }],
    // ---------------------------------------------------------------- honorarios
    ['H01', 'retención 2026 (15,25%) sobre $1.000.000', () => assert.deepEqual(calcularRetencion(1000000, 15.25), { bruto: 1000000, retencion: 152500, liquido: 847500 })],
    ['H02', 'redondea al peso', () => assert.equal(calcularRetencion(333333, 15.25).retencion, 50833)],
    // ---------------------------------------------------------------- asientos
    ['S01', 'devengo: gasto bruto contra retención y líquido', () => {
        const l = lineasHonorario(calcularRetencion(1000000, 15.25));
        assert.deepEqual(l, [
            { cuenta: '4201-02', debe: 1000000, haber: 0 },
            { cuenta: '2108-04', debe: 0, haber: 152500 },
            { cuenta: '2105-04', debe: 0, haber: 847500 },
        ]);
    }],
    ['S02', 'tasa 0%: no queda una línea en cero', () => {
        const l = lineasHonorario(calcularRetencion(1000, 0));
        assert.equal(l.length, 2);
        assert.ok(cuadrado(l));
    }],
    ['S03', 'cuadra aunque el redondeo de la retención sea feo', () =>
        assert.ok(cuadrado(lineasHonorario(calcularRetencion(333333, 15.25))))],
    ['S04', 'pago: salda el líquido contra la cuenta de dinero', () => {
        assert.deepEqual(lineasPagoHonorario({ liquido: 847500, ctaDinero: '1101-02' }), [
            { cuenta: '2105-04', debe: 847500, haber: 0 },
            { cuenta: '1101-02', debe: 0, haber: 847500 },
        ]);
    }],
    ['S05', 'retiro y reinversión van a su cuenta', () => {
        assert.equal(lineasRetiro({ monto: 5, tipo: 'retiro', ctaDinero: '1101-01' })[0].cuenta, '1111-01');
        assert.equal(lineasRetiro({ monto: 5, tipo: 'reinversion', ctaDinero: '1101-01' })[0].cuenta, '1111-02');
    }],
    // ---------------------------------------------------------------- activo fijo
    ['F01', 'vida útil acelerada = un tercio, sin fracción de año', () => {
        assert.equal(vidaUtilMeses({ vidaUtilAnios: 7, metodo: 'acelerada' }), 24);
        assert.equal(vidaUtilMeses({ vidaUtilAnios: 2, metodo: 'acelerada' }), 12);
        assert.equal(vidaUtilMeses({ vidaUtilAnios: 10, metodo: 'sin' }), 0);
    }],
    ['F02', 'lineal por meses de uso, mes de adquisición inclusive', () => {
        // $1.200.001 − $1 residual, 10 años = 120 meses → $10.000 al mes. Ene–oct 2026 = 10 meses.
        const d = depreciacionActivo({ valorAdquisicion: 1200001, valorResidual: 1, vidaUtilAnios: 10, metodo: 'normal', fechaAdquisicion: '2026-01-15' }, CORTE);
        assert.equal(d.cuotaMensual, 10000);
        assert.equal(d.mesesUso, 10);
        assert.equal(d.depAcumulada, 100000);
        assert.equal(d.depEjercicio, 100000);
        assert.equal(d.valorLibro, 1100001);
    }],
    ['F03', 'depreciación del ejercicio separada de la acumulada', () => {
        const d = depreciacionActivo({ valorAdquisicion: 1200001, valorResidual: 1, vidaUtilAnios: 10, fechaAdquisicion: '2025-07-01' }, CORTE);
        assert.equal(d.depAcumulada, 160000);               // jul-2025 a oct-2026 = 16 meses
        assert.equal(d.depEjercicio, 100000);               // solo 2026
    }],
    ['F04', 'totalmente depreciado queda en el valor residual', () => {
        const d = depreciacionActivo({ valorAdquisicion: 1000, valorResidual: 1, vidaUtilAnios: 1, fechaAdquisicion: '2020-01-01' }, CORTE);
        assert.equal(d.valorLibro, 1);
        assert.equal(d.depEjercicio, 0);
    }],
    ['F05', 'dado de baja: deja de depreciar y sale del balance', () => {
        const d = depreciacionActivo({ valorAdquisicion: 1200001, valorResidual: 1, vidaUtilAnios: 10, fechaAdquisicion: '2026-01-01', fechaBaja: '2026-03-15' }, CORTE);
        assert.equal(d.depAcumulada, 30000);
        assert.equal(d.valorLibro, 0);
        assert.equal(d.vigente, false);
    }],
    ['F06', 'adquirido después del corte no existe al corte', () =>
        assert.equal(depreciacionActivo({ valorAdquisicion: 1000, vidaUtilAnios: 3, fechaAdquisicion: '2026-11-01' }, CORTE).vigente, false)],
    // ---------------------------------------------------------------- kardex
    ['K01', 'costo promedio ponderado', () => {
        const k = kardex([
            { fecha: '2026-10-01', tipo: 'entrada', cantidad: 10, costoUnitario: 100 },
            { fecha: '2026-10-02', tipo: 'entrada', cantidad: 10, costoUnitario: 200 },
            { fecha: '2026-10-03', tipo: 'salida', cantidad: 5 },
        ]);
        assert.equal(k.filas[2].costoUnitario, 150);
        assert.equal(k.cantidad, 15);
        assert.equal(k.valor, 2250);
        assert.equal(k.costoPromedio, 150);
    }],
    ['K02', 'la salida no cambia el promedio; la entrada siguiente sí', () => {
        const k = kardex([
            { fecha: '2026-10-01', tipo: 'entrada', cantidad: 10, costoUnitario: 100 },
            { fecha: '2026-10-02', tipo: 'salida', cantidad: 5 },
            { fecha: '2026-10-03', tipo: 'entrada', cantidad: 5, costoUnitario: 160 },
        ]);
        assert.equal(k.filas[1].costoPromedio, 100);
        assert.equal(k.costoPromedio, 130);
    }],
    ['K03', 'ajuste negativo sale al promedio', () => {
        const k = kardex([{ fecha: '2026-10-01', tipo: 'entrada', cantidad: 4, costoUnitario: 250 }, { fecha: '2026-10-05', tipo: 'ajuste', cantidad: -1 }]);
        assert.equal(k.cantidad, 3);
        assert.equal(k.valor, 750);
    }],
    ['K04', 'stock negativo se marca', () => assert.equal(kardex([{ fecha: '2026-10-01', tipo: 'salida', cantidad: 1 }]).stockNegativo, true)],
    ['K05', 'el kardex respeta la fecha de corte y el orden por fecha', () => {
        const k = kardex([
            { fecha: '2026-11-01', tipo: 'entrada', cantidad: 99, costoUnitario: 1 },
            { fecha: '2026-10-02', tipo: 'salida', cantidad: 2 },
            { fecha: '2026-10-01', tipo: 'entrada', cantidad: 2, costoUnitario: 10 },
        ], CORTE);
        assert.equal(k.filas.length, 2);
        assert.equal(k.cantidad, 0);
        assert.equal(k.stockNegativo, false);
    }],
    // ---------------------------------------------------------------- remuneraciones
    ['R01', 'columnas del libro desde el detalle de la liquidación', () => {
        const c = columnasLiquidacion([
            { codigo: '100', naturaleza: 'HABER', monto: 600000 },
            { codigo: '200', naturaleza: 'DESCUENTO', monto: 68640 },
            { codigo: '201', naturaleza: 'DESCUENTO', monto: 42000 },
            { codigo: '202', naturaleza: 'DESCUENTO', monto: 1000 },
            { codigo: 'AFC', naturaleza: 'DESCUENTO', monto: 3600 },
            { codigo: '205', naturaleza: 'DESCUENTO', monto: 5000 },
            { codigo: '902', naturaleza: 'DESCUENTO', monto: 7000 },
            { codigo: 'SIS', naturaleza: 'APORTE', monto: 11280 },
        ]);
        assert.deepEqual(c, { afp: 68640, salud: 43000, cesantia: 3600, impuestoUnico: 5000, otrosDescuentos: 7000 });
    }],
    // ---------------------------------------------------------------- cuadre
    ['Q01', 'cuadra con tolerancia de $1', () => {
        assert.equal(cuadre(1000, 1001).cuadra, true);
        assert.equal(cuadre(1000, 1002).cuadra, false);
        assert.equal(cuadre(0, 62336007).diferencia, 62336007);
    }],
];

describe('Libros auxiliares · lógica pura', () => {
    for (const [id, nombre, fn] of casos) test(`${id} ${nombre}`, fn);
});
