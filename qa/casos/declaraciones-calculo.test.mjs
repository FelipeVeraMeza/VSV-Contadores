// ============================================================================
// DECLARACIONES · EL CÁLCULO Y LAS REGLAS (sin servidor) · 20-10-2026
// ----------------------------------------------------------------------------
// Lo que decide cuánto paga un cliente no puede depender de que alguien lo
// revise a ojo. Estas pruebas ejercen las funciones puras que usan el servidor
// y la pantalla (src/lib/f29Calculo.js, declaraciones.js, previredLayout.js),
// con los criterios de aceptación del documento de requerimientos:
//
//   CA-02 vencimiento corrido al día hábil · CA-05 remanente reajustado por UTM
//   CA-06 crédito mayor que débito → remanente · CA-08 retención por año
//   CA-17 volver atrás pide motivo · CA-18 Previred bloquea sin AFP
//
// Falta el CA-04 (coincidir al peso con F29 reales ya declarados): se agrega
// con el set de casos reales que arma el equipo (Fase 0 del documento).
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { calcularF29, lineasSii, alertasF29, resumirDocumentos } from '../../src/lib/f29Calculo.js';
import {
    diaHabil, vencimientoDelPeriodo, sumarMesesPeriodo, puedeIrF29, esRetrocesoF29, ESTADO_EMPRESA_DE_F29,
    ESTADOS_F29, TRANSICIONES_F29, ESTADOS_PREVIRED, TRANSICIONES_PREVIRED, periodoValido,
} from '../../src/lib/declaraciones.js';
import { validarLinea, totalesPlanilla, generarArchivo, CAMPOS_105, codigoAfp, codigoSalud } from '../../src/lib/previredLayout.js';

describe('F29 · cálculo', () => {
    test('débito menos crédito, más PPM, retención e impuesto único', () => {
        const c = calcularF29({
            ventas_netas: 1_000_000, debito_fiscal: 190_000, credito_compras: 50_000,
            tasa_ppm: 0.25, honorarios_brutos: 100_000, tasa_retencion: 15.25, impuesto_unico: 5_000,
        });
        assert.equal(c.iva_pagar, 140_000);
        assert.equal(c.ppm, 2_500);
        assert.equal(c.retencion_honorarios, 15_250);
        assert.equal(c.total_pagar, 140_000 + 2_500 + 15_250 + 5_000);
        assert.equal(c.remanente_siguiente, 0);
    });

    test('CA-06 · crédito mayor que débito: IVA 0 y el saldo queda de remanente', () => {
        const c = calcularF29({ debito_fiscal: 30_000, credito_compras: 80_000, ventas_netas: 157_895, tasa_ppm: 1 });
        assert.equal(c.iva_pagar, 0);
        assert.equal(c.remanente_siguiente, 50_000);
        assert.equal(c.iva_determinado, -50_000);
        assert.equal(c.total_pagar, c.ppm, 'sin IVA, el total es solo el PPM');
    });

    test('CA-05 · el remanente anterior se reajusta por la variación de la UTM', () => {
        const c = calcularF29({ remanente_anterior: 100_000, utm_anterior: 69_000, utm_actual: 69_690 });
        assert.equal(c.remanente_reajustado, 101_000);
        assert.equal(c.credito_fiscal, 101_000);
    });

    test('sin las dos UTM el remanente no se reajusta y se avisa', () => {
        const c = calcularF29({ remanente_anterior: 100_000, utm_actual: 69_690 });
        assert.equal(c.remanente_reajustado, 100_000);
        const a = alertasF29({ remanente_anterior: 100_000, utm_actual: 69_690 });
        assert.ok(a.some(x => x.codigo === 'utm'));
    });

    test('el remanente que no calza con el que dejó el mes anterior es un error', () => {
        const a = alertasF29({ remanente_anterior: 10 }, { remanente_siguiente: 20, total_pagar: 0 });
        assert.ok(a.some(x => x.codigo === 'remanente' && x.nivel === 'error'));
    });

    test('CA-08 · la retención usa la tasa que se le pase (la del año del período)', () => {
        assert.equal(calcularF29({ honorarios_brutos: 1_000_000, tasa_retencion: 15.25 }).retencion_honorarios, 152_500);
        assert.equal(calcularF29({ honorarios_brutos: 1_000_000, tasa_retencion: 14.5 }).retencion_honorarios, 145_000);
    });

    test('todo en cero es «sin movimiento»', () => {
        assert.equal(calcularF29({}).sin_movimiento, true);
        assert.equal(calcularF29({ compras_netas: 1 }).sin_movimiento, false);
    });

    test('las notas de crédito restan y lo exento sale del total', () => {
        const r = resumirDocumentos([
            { tipo_dte: 33, neto: 100_000, iva: 19_000, total: 119_000, cantidad: 3 },
            { tipo_dte: 61, neto: 10_000, iva: 1_900, total: 11_900, cantidad: 1 },
            { tipo_dte: 34, neto: 0, iva: 0, total: 50_000, cantidad: 2 },
        ]);
        assert.equal(r.neto, 90_000);
        assert.equal(r.iva, 17_100);
        assert.equal(r.exento, 50_000);
        assert.equal(r.cantidad, 6);
    });

    test('las líneas para el SII traen el total en el código 91', () => {
        const d = { debito_fiscal: 19_000, ...calcularF29({ debito_fiscal: 19_000 }) };
        const l = lineasSii(d);
        assert.equal(l.find(x => x.codigo === '91').valor, 19_000);
        assert.equal(l.find(x => x.codigo === '538').valor, 19_000);
    });
});

describe('Vencimientos', () => {
    test('el F29 de septiembre vence el 20 de octubre', () => {
        assert.equal(vencimientoDelPeriodo('2026-09', 20), '2026-10-20');
    });

    test('CA-02 · un vencimiento en sábado o domingo pasa al lunes', () => {
        // Se busca un sábado real en vez de suponerlo.
        let iso = '2026-01-01';
        while (new Date(`${iso}T12:00:00Z`).getUTCDay() !== 6) {
            const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); iso = d.toISOString().slice(0, 10);
        }
        const lunes = diaHabil(iso);
        assert.equal(new Date(`${lunes}T12:00:00Z`).getUTCDay(), 1);
    });

    test('un feriado también corre el vencimiento', () => {
        assert.equal(diaHabil('2026-12-08', new Set(['2026-12-08'])), '2026-12-09');
    });

    test('los períodos cruzan el año sin perderse', () => {
        assert.equal(sumarMesesPeriodo('2026-12', 1), '2027-01');
        assert.equal(sumarMesesPeriodo('2026-01', -1), '2025-12');
        assert.equal(periodoValido('2026-13'), null);
        assert.equal(periodoValido('2026-09-01'), '2026-09');
    });
});

describe('Estados', () => {
    test('toda transición apunta a un estado que existe', () => {
        for (const [desde, hacia] of Object.entries(TRANSICIONES_F29)) {
            assert.ok(ESTADOS_F29.includes(desde), desde);
            for (const h of hacia) assert.ok(ESTADOS_F29.includes(h), `${desde} → ${h}`);
        }
        for (const [desde, hacia] of Object.entries(TRANSICIONES_PREVIRED)) {
            assert.ok(ESTADOS_PREVIRED.includes(desde), desde);
            for (const h of hacia) assert.ok(ESTADOS_PREVIRED.includes(h), `${desde} → ${h}`);
        }
    });

    test('el camino normal se puede recorrer', () => {
        assert.ok(puedeIrF29('pendiente', 'datos_listos'));
        assert.ok(puedeIrF29('datos_listos', 'guardado'));
        assert.ok(puedeIrF29('guardado', 'notificado'));
        assert.ok(puedeIrF29('notificado', 'declarado'));
        assert.equal(puedeIrF29('pendiente', 'declarado'), false, 'no se declara sin pasar por el SII');
    });

    test('CA-17 · volver atrás se reconoce como retroceso (pide motivo)', () => {
        assert.ok(esRetrocesoF29('notificado', 'guardado'));
        assert.ok(esRetrocesoF29('declarado', 'notificado'));
        assert.equal(esRetrocesoF29('guardado', 'notificado'), false);
    });

    test('cada estado tiene su reflejo en la empresa (CRM, score, bot)', () => {
        for (const e of ESTADOS_F29) assert.ok(ESTADO_EMPRESA_DE_F29[e], e);
    });
});

describe('Previred', () => {
    const buena = {
        rut: '11111111-1', nombres: 'Ana', apellido_paterno: 'Pérez', sexo: 'F', tipo_jornada: 'completa',
        afp: 'Habitat', salud: 'Fonasa', dias_trabajados: 30, renta_imponible: 600_000,
        cotizacion_afp: 67_620, sis: 11_280, cotizacion_salud: 42_000,
        renta_imponible_cesantia: 600_000, cesantia_trabajador: 3_600, cesantia_empleador: 14_400, mutual: 5_580,
    };
    const ctx = { topeAfp: 3_400_000, topeCesantia: 5_100_000, mutual: 'ACHS' };

    test('una línea completa no tiene errores', () => {
        assert.deepEqual(validarLinea(buena, ctx).errores, []);
    });

    test('CA-18 · sin AFP la línea tiene error y nombra el campo', () => {
        const v = validarLinea({ ...buena, afp: '' }, ctx);
        assert.ok(v.errores.some(e => e.campo === 'afp'));
    });

    test('RUT inválido, días fuera de rango y tope superado son errores', () => {
        assert.ok(validarLinea({ ...buena, rut: '11111111-2' }, ctx).errores.some(e => e.campo === 'rut'));
        assert.ok(validarLinea({ ...buena, dias_trabajados: 31 }, ctx).errores.some(e => e.campo === 'dias_trabajados'));
        assert.ok(validarLinea({ ...buena, renta_imponible: 9_000_000 }, ctx).errores.some(e => e.campo === 'renta_imponible'));
    });

    test('menos de 30 días sin movimiento de personal es advertencia, no error', () => {
        const v = validarLinea({ ...buena, dias_trabajados: 15 }, ctx);
        assert.equal(v.errores.length, 0);
        assert.ok(v.advertencias.some(a => a.campo === 'movimiento'));
    });

    test('los totales suman AFP + SIS, salud, cesantía y mutual', () => {
        const { totales, total } = totalesPlanilla([buena, buena]);
        assert.equal(totales.afp, 2 * (67_620 + 11_280));
        assert.equal(total, 2 * (67_620 + 11_280 + 42_000 + 3_600 + 14_400 + 5_580));
    });

    test('el archivo tiene 105 campos por trabajador', () => {
        assert.equal(CAMPOS_105.length, 105);
        const linea = generarArchivo([buena], { periodo: '2026-09', mutual: 'ACHS' });
        assert.equal(linea.split(';').length, 105);
        assert.ok(linea.startsWith('11111111;1;PEREZ;'));
    });

    test('los códigos de institución se reconocen sin importar tildes ni mayúsculas', () => {
        assert.equal(codigoAfp('HÁBITAT'), '05');
        assert.equal(codigoSalud('Banmédica'), '01');
        assert.equal(codigoSalud('fonasa'), '07');
    });
});

// ── LA TASA DEL PPM (código 115) · 17-11-2026 ────────────────────────────
// Al 17-11 ningún cliente tenía la tasa en la ficha y los 223 F29 de
// septiembre y octubre calculaban PPM $0 con solo un aviso amarillo.
describe('Tasa de PPM: falta vs. 0 a propósito', () => {
    const conIngresos = { ...calcularF29({ ventas_netas: 1_000_000, tasa_ppm: 0 }), tasa_ppm: 0 };

    test('sin tasa en la ficha y con ingresos → error ppm_falta (bloquea guardar sin motivo)', () => {
        const a = alertasF29(conIngresos, null, { tasaPpmSinDato: true });
        const ppm = a.filter(x => x.codigo.startsWith('ppm'));
        assert.equal(ppm.length, 1);
        assert.equal(ppm[0].codigo, 'ppm_falta');
        assert.equal(ppm[0].nivel, 'error');
    });

    test('la ficha dice 0 % a propósito → solo aviso', () => {
        const a = alertasF29(conIngresos, null, { tasaPpmSinDato: false });
        const ppm = a.filter(x => x.codigo.startsWith('ppm'));
        assert.deepEqual(ppm.map(x => [x.codigo, x.nivel]), [['ppm', 'aviso']]);
    });

    test('sin ingresos no hay alerta de PPM aunque falte la tasa', () => {
        const a = alertasF29({ ...calcularF29({}), tasa_ppm: 0 }, null, { tasaPpmSinDato: true });
        assert.equal(a.filter(x => x.codigo.startsWith('ppm')).length, 0);
    });

    test('con tasa, el PPM y la línea 115 salen bien', () => {
        const d = { ventas_netas: 1_000_000, tasa_ppm: 0.25 };
        const c = calcularF29(d);
        assert.equal(c.ppm, 2_500);
        const l115 = lineasSii({ ...d, ...c }).find(l => l.codigo === '115');
        assert.equal(l115.valor, 0.25);
        assert.equal(alertasF29({ ...d, ...c }, null, { tasaPpmSinDato: false }).filter(x => x.codigo.startsWith('ppm')).length, 0);
    });
});

describe('Documentos descargados antes de terminar el mes', () => {
    const d = { ventas_netas: 18_303_198, tasa_ppm: 0.25 };
    const alerta = (ctx) => alertasF29({ ...d, ...calcularF29(d) }, null, ctx).find(a => a.codigo === 'mes_incompleto');

    test('se avisa como error, con la fecha de la descarga', () => {
        const a = alerta({ bajadoAMedias: new Date('2026-09-21T21:18:26Z') });
        assert.equal(a.nivel, 'error');
        assert.match(a.texto, /21 de septiembre/);
    });

    test('descargado con el mes cerrado no avisa', () => assert.equal(alerta({ bajadoAMedias: null }), undefined));
});
