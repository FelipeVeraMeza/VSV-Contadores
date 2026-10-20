// src/lib/previredLayout.js
//
// LA PLANILLA DE PREVIRED · 20-10-2026
//
// Tres cosas, puras y compartidas entre servidor y pantalla:
//   1. validar una línea (un trabajador) antes de generar nada;
//   2. sumar lo que se paga por institución;
//   3. armar el archivo de carga masiva.
//
// ⚠️ EL LAYOUT NO ESTÁ VALIDADO CONTRA PREVIRED TODAVÍA.
// Previred publica su «formato estándar» de 105 campos y lo actualiza (la
// reforma de pensiones agregó cambios en 2025). El orden y los códigos de abajo
// son la versión que conocemos; antes de la primera carga real hay que
// contrastarlos con el instructivo vigente y hacer UNA carga de prueba. Hasta
// entonces LAYOUT_VALIDADO queda en false y la pantalla lo advierte junto al
// botón de descarga. Corregir un campo es editar CAMPOS_105: el resto no cambia.
//
// Reemplaza a exportPrevired de src/services/rrhhReportes.js, que era un CSV de
// 13 columnas para revisar, no un archivo que Previred acepte.

import { validateRut } from './rut.js';

export const LAYOUT_VERSION = 'estandar-105-borrador';
export const LAYOUT_VALIDADO = false;

// Códigos de institución según Previred. Se buscan por nombre (como están en
// rem_afp / rem_salud) sin tildes ni mayúsculas.
export const CODIGO_AFP = {
    capital: '33', cuprum: '03', habitat: '05', planvital: '29', provida: '08', modelo: '34', uno: '35',
};
export const CODIGO_SALUD = {
    fonasa: '07', banmedica: '01', consalud: '02', vidatres: '03', colmena: '04', cruzblanca: '05',
    nuevamasvida: '10', isaprecodelco: '11', bancoestado: '12', cruzdelnorte: '25', esencial: '28',
};
export const CODIGO_MUTUAL = { '': '00', isl: '00', achs: '01', mutual: '02', mutualdeseguridad: '02', ist: '03' };

export const MOVIMIENTOS = {
    '0': 'Sin movimiento',
    '1': 'Contratación a plazo indefinido',
    '2': 'Retiro',
    '3': 'Subsidio (licencia médica)',
    '4': 'Permiso sin goce de sueldo',
    '5': 'Incorporación en el lugar de trabajo',
    '6': 'Accidente del trabajo',
    '7': 'Contratación a plazo fijo',
    '8': 'Cambio de plazo fijo a indefinido',
    '11': 'Otros movimientos (ausentismo)',
};

const clave = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z]/g, '');

export const codigoAfp = (nombre) => CODIGO_AFP[clave(nombre)] || '';
export const codigoSalud = (nombre) => CODIGO_SALUD[clave(nombre)] || '';
export const codigoMutual = (nombre) => {
    const k = clave(nombre);
    if (CODIGO_MUTUAL[k] !== undefined) return CODIGO_MUTUAL[k];
    if (k.includes('achs')) return '01';
    if (k.includes('mutual')) return '02';
    if (k.includes('ist')) return '03';
    return '00';
};

const n = (v) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const r = (v) => Math.round(n(v));

/**
 * Valida una línea. `ctx` = { topeAfp, topeCesantia, mutual } en pesos.
 * Devuelve { errores: [{campo, texto}], advertencias: [{campo, texto}] }.
 */
export const validarLinea = (l = {}, ctx = {}) => {
    const errores = [];
    const advertencias = [];
    const err = (campo, texto) => errores.push({ campo, texto });
    const adv = (campo, texto) => advertencias.push({ campo, texto });

    if (!l.rut || !validateRut(l.rut)) err('rut', 'RUT vacío o inválido.');
    if (!String(l.nombres || '').trim()) err('nombres', 'Falta el nombre.');
    if (!String(l.apellido_paterno || '').trim()) err('apellido_paterno', 'Falta el apellido paterno.');
    if (!['M', 'F'].includes(l.sexo)) err('sexo', 'Falta el sexo (M o F).');
    if (!['completa', 'parcial'].includes(l.tipo_jornada)) err('tipo_jornada', 'Falta el tipo de jornada.');
    if (!l.afp) err('afp', 'Falta la AFP.');
    else if (!codigoAfp(l.afp)) adv('afp', `No se reconoce el código Previred de la AFP «${l.afp}».`);
    if (!l.salud) err('salud', 'Falta la institución de salud.');
    else if (!codigoSalud(l.salud)) adv('salud', `No se reconoce el código Previred de «${l.salud}».`);

    const dias = n(l.dias_trabajados);
    if (dias < 0 || dias > 30) err('dias_trabajados', 'Los días trabajados deben estar entre 0 y 30.');
    const renta = r(l.renta_imponible);
    if (renta < 0) err('renta_imponible', 'La renta imponible no puede ser negativa.');
    if (dias === 0 && renta > 0) err('dias_trabajados', 'Tiene renta imponible con 0 días trabajados.');
    if (dias > 0 && renta === 0) adv('renta_imponible', 'Tiene días trabajados y renta imponible 0.');
    if (ctx.topeAfp && renta > ctx.topeAfp + 1) err('renta_imponible', `Supera el tope imponible ($${r(ctx.topeAfp).toLocaleString('es-CL')}).`);
    if (ctx.topeCesantia && r(l.renta_imponible_cesantia) > ctx.topeCesantia + 1) {
        err('renta_imponible_cesantia', `Supera el tope del seguro de cesantía ($${r(ctx.topeCesantia).toLocaleString('es-CL')}).`);
    }
    if (dias < 30 && String(l.movimiento || '0') === '0') {
        adv('movimiento', 'Trabajó menos de 30 días y no tiene movimiento de personal.');
    }
    if (String(l.movimiento || '0') !== '0' && !l.movimiento_desde) {
        err('movimiento_desde', 'El movimiento de personal necesita fecha desde.');
    }
    if (n(l.cargas) > 0 && !l.tramo_asignacion) adv('tramo_asignacion', 'Tiene cargas pero no tramo de asignación familiar.');
    if (!ctx.mutual) adv('mutual', 'La empresa no tiene mutualidad configurada: se informa ISL.');
    return { errores, advertencias };
};

/** Lo que se paga por institución, y el total. */
export const totalesPlanilla = (lineas = []) => {
    const t = { afp: 0, salud: 0, afc: 0, mutual: 0, ccaf: 0, ips: 0 };
    for (const l of lineas) {
        t.afp += r(l.cotizacion_afp) + r(l.sis);
        t.salud += r(l.cotizacion_salud);
        t.afc += r(l.cesantia_trabajador) + r(l.cesantia_empleador);
        t.mutual += r(l.mutual);
    }
    const total = t.afp + t.salud + t.afc + t.mutual + t.ccaf + t.ips;
    return { totales: t, total };
};

// ---------------------------------------------------------------------------
// EL ARCHIVO
// ---------------------------------------------------------------------------
const mmaaaa = (periodo) => `${periodo.slice(5, 7)}${periodo.slice(0, 4)}`;
const ddmmaaaa = (iso) => (iso ? `${String(iso).slice(8, 10)}-${String(iso).slice(5, 7)}-${String(iso).slice(0, 4)}` : '');
const texto = (s, max = 30) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase().replace(/[;\r\n]/g, ' ').trim().slice(0, max);
const rutPartes = (rut) => {
    const limpio = String(rut || '').replace(/[^0-9kK]/g, '').toUpperCase();
    return { cuerpo: limpio.slice(0, -1), dv: limpio.slice(-1) };
};

/**
 * Los 105 campos, en orden. Cada uno es (linea, ctx) → texto.
 * ctx = { periodo: 'YYYY-MM', mutual: nombre, ccaf: nombre }
 * Los que el despacho no usa hoy (APV, afiliado voluntario, ex-cajas, CCAF…)
 * van vacíos o en 0, que es como los pide Previred cuando no aplican.
 */
const vacio = () => '';
const cero = () => '0';
export const CAMPOS_105 = [
    /*  1 */ (l) => rutPartes(l.rut).cuerpo,
    /*  2 */ (l) => rutPartes(l.rut).dv,
    /*  3 */ (l) => texto(l.apellido_paterno),
    /*  4 */ (l) => texto(l.apellido_materno),
    /*  5 */ (l) => texto(l.nombres),
    /*  6 */ (l) => l.sexo || '',
    /*  7 */ (l) => (/chil/i.test(l.nacionalidad || 'chilena') ? '0' : '1'),
    /*  8 */ () => '01',                                   // tipo de pago: remuneraciones del mes
    /*  9 */ (l, c) => mmaaaa(c.periodo),                  // período desde
    /* 10 */ (l, c) => mmaaaa(c.periodo),                  // período hasta
    /* 11 */ () => 'AFP',                                  // régimen previsional
    /* 12 */ () => '0',                                    // tipo de trabajador: activo
    /* 13 */ (l) => String(r(l.dias_trabajados)),
    /* 14 */ () => '00',                                   // tipo de línea: normal
    /* 15 */ (l) => String(l.movimiento || '0'),
    /* 16 */ (l) => ddmmaaaa(l.movimiento_desde),
    /* 17 */ (l) => ddmmaaaa(l.movimiento_hasta),
    /* 18 */ (l) => (l.tramo_asignacion || 'D'),
    /* 19 */ (l) => String(r(l.cargas)),                   // cargas simples
    /* 20 */ cero,                                         // cargas maternales
    /* 21 */ cero,                                         // cargas inválidas
    /* 22 */ (l) => String(r(l.asignacion_familiar)),
    /* 23 */ cero,                                         // asignación retroactiva
    /* 24 */ cero,                                         // reintegro de cargas
    /* 25 */ () => 'N',                                    // subsidio trabajador joven
    /* 26 */ (l) => codigoAfp(l.afp),
    /* 27 */ (l) => String(r(l.renta_imponible)),
    /* 28 */ (l) => String(r(l.cotizacion_afp)),
    /* 29 */ (l) => String(r(l.sis)),
    /* 30 */ cero,                                         // cuenta de ahorro voluntario
    /* 31 */ cero, /* 32 */ cero, /* 33 */ cero, /* 34 */ cero,   // renta sustitutiva
    /* 35 */ vacio, /* 36 */ vacio,
    /* 37 */ vacio, /* 38 */ cero, /* 39 */ cero,                 // trabajo pesado
    /* 40 */ vacio, /* 41 */ vacio, /* 42 */ cero, /* 43 */ cero, /* 44 */ cero,  // APVI
    /* 45 */ vacio, /* 46 */ vacio, /* 47 */ cero, /* 48 */ cero, /* 49 */ cero,  // APVC
    /* 50 */ vacio, /* 51 */ vacio, /* 52 */ vacio, /* 53 */ vacio, /* 54 */ vacio, // afiliado voluntario
    /* 55 */ cero, /* 56 */ vacio, /* 57 */ vacio, /* 58 */ vacio, /* 59 */ cero, /* 60 */ cero, /* 61 */ cero,
    /* 62 */ cero, /* 63 */ cero, /* 64 */ cero, /* 65 */ cero,   // IPS / ex-cajas
    /* 66 */ cero, /* 67 */ cero, /* 68 */ cero, /* 69 */ cero,   // desahucio
    /* 70 */ (l) => (codigoSalud(l.salud) === '07' ? String(r(l.cotizacion_salud)) : '0'),  // cotización Fonasa
    /* 71 */ cero,                                         // ISL (si no hay mutual)
    /* 72 */ cero, /* 73 */ cero, /* 74 */ cero,
    /* 75 */ (l) => codigoSalud(l.salud),
    /* 76 */ vacio,                                        // número de FUN
    /* 77 */ (l) => (codigoSalud(l.salud) !== '07' ? String(r(l.renta_imponible)) : '0'),
    /* 78 */ () => '1',                                    // moneda del plan: pesos
    /* 79 */ cero,                                         // cotización pactada
    /* 80 */ (l) => (codigoSalud(l.salud) !== '07' ? String(r(l.cotizacion_salud)) : '0'),
    /* 81 */ cero, /* 82 */ cero,                          // adicional voluntaria, GES
    /* 83 */ vacio,                                        // código CCAF
    /* 84 */ cero, /* 85 */ cero, /* 86 */ cero, /* 87 */ cero, /* 88 */ cero, /* 89 */ cero,
    /* 90 */ cero, /* 91 */ cero, /* 92 */ cero, /* 93 */ cero, /* 94 */ cero,
    /* 95 */ vacio,                                        // código de sucursal
    /* 96 */ (l, c) => codigoMutual(c.mutual),
    /* 97 */ (l) => String(r(l.renta_imponible)),
    /* 98 */ (l) => String(r(l.mutual)),
    /* 99 */ vacio,
    /* 100 */ (l) => String(r(l.renta_imponible_cesantia)),
    /* 101 */ (l) => String(r(l.cesantia_trabajador)),
    /* 102 */ (l) => String(r(l.cesantia_empleador)),
    /* 103 */ vacio, /* 104 */ vacio,                      // pagadora de subsidio
    /* 105 */ vacio,                                       // centro de costos
];

/** Una línea del archivo por trabajador, campos separados por «;». */
export const generarArchivo = (lineas = [], ctx = {}) => lineas
    .map(l => CAMPOS_105.map(f => f(l, ctx)).join(';'))
    .join('\r\n');
