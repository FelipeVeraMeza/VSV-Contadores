// ============================================================================
// GASTOS MENORES DEL CLIENTE · el formato, su lectura y su asiento
// ----------------------------------------------------------------------------
// 10-11-2026 · «Debemos tener un Excel genérico para que el cliente pueda
// descargar el formato y agregar sus gastos menores (gastos sin factura):
// boletas, carga Bip, estacionamiento, etc.» (Víctor, vía Felipe).
//
// 10-11-2026, misma tarde · Víctor definió el resto:
//   «Los gastos se deben contabilizar automático (obvio que se debe autorizar
//    por el contador y ahí contabilizar) una vez el cliente suba la planilla.
//    La planilla va a llegar con datos como nombre del proveedor, RUT, monto y
//    concepto. Con este último sabremos a qué cuenta contable corresponde.»
//
// Un solo archivo para las dos puntas, para que no se desalineen:
//   · la pantalla del cliente arma el formato (`libroFormato`) y lo descarga;
//   · el servidor lee lo que el cliente sube (`leerGastos`), le dice al tiro qué
//     fila tiene un problema, y propone la cuenta de cada gasto (`CONCEPTOS`);
//   · al autorizar, el contador arma el asiento con `asientosDeGastos`.
//
// LO CONTABLE
//   · Sin factura no hay crédito fiscal: cada gasto va por su TOTAL, sin separar
//     IVA, a la cuenta de gasto de su concepto.
//   · Un gasto «Sin respaldo» no es aceptado tributariamente: se propone a
//     4201-39 GASTOS RECHAZADOS. El contador puede cambiar cualquier cuenta.
//   · La contrapartida (con qué se pagó) la elige el contador al autorizar:
//     Caja, Fondos a rendir o Aportes del socio (lo pagó con su plata).
//   · Un asiento por MES de los gastos: cada gasto cae en su período.
// ============================================================================
import { utils, read as leerLibro, write as escribirLibro } from 'xlsx';
import { cleanRut, validateRut } from './rut.js';

export const HOJA_GASTOS = 'Gastos';
export const COLUMNAS_GASTOS = ['Fecha', 'Proveedor', 'RUT proveedor', 'Concepto', 'Detalle', 'Monto total', 'N° boleta o comprobante', 'Respaldo'];
const OBLIGATORIAS = ['Fecha', 'Proveedor', 'Concepto', 'Monto total'];

// El concepto define la cuenta (plan de cuentas base). Para cambiar a qué
// cuenta va un concepto, se cambia acá: es la tabla que lee todo el sistema.
export const CONCEPTOS = [
    { concepto: 'Carga Bip o transporte público', cuenta: '4201-26' },
    { concepto: 'Taxi o app de transporte',       cuenta: '4201-26' },
    { concepto: 'Estacionamiento',                cuenta: '4201-26' },
    { concepto: 'Peaje o TAG',                    cuenta: '4201-26' },
    { concepto: 'Colación',                       cuenta: '4201-26' },
    { concepto: 'Combustible',                    cuenta: '4101-03' },
    { concepto: 'Atención a clientes',            cuenta: '4201-09' },
    { concepto: 'Artículos de oficina',           cuenta: '4201-04' },
    { concepto: 'Artículos de aseo',              cuenta: '4201-25' },
    { concepto: 'Correos y encomiendas',          cuenta: '4201-31' },
    { concepto: 'Notaría y trámites',             cuenta: '4201-12' },
    { concepto: 'Reparaciones menores',           cuenta: '4201-07' },
    { concepto: 'Otro',                           cuenta: '4201-08' },
];
export const CUENTA_SIN_RESPALDO = '4201-39';
// Las cuentas a las que el contador puede mandar un gasto (las de los conceptos + rechazados).
export const CUENTAS_DE_GASTO = [...new Set([...CONCEPTOS.map((c) => c.cuenta), CUENTA_SIN_RESPALDO, '4201-08'])];
// Con qué se pagó: la contrapartida del asiento.
export const CONTRAPARTIDAS = [
    { cuenta: '1101-01', nombre: 'Caja' },
    { cuenta: '1106-07', nombre: 'Fondos a rendir' },
    { cuenta: '2112-01', nombre: 'Aportes transitorios de socios (lo pagó el socio)' },
];
const RESPALDOS = ['Foto o boleta', 'Comprobante digital', 'Sin respaldo'];
const MAX_FILAS = 500;
const DETALLES_EJEMPLO = ['Carga tarjeta para trámites', 'Reunión con cliente en Providencia'];

const sinTildes = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const CONCEPTO_POR_CLAVE = new Map(CONCEPTOS.map((c) => [sinTildes(c.concepto), c]));
// Palabras sueltas que la gente escribe en vez del concepto exacto.
const SINONIMOS = [
    [/\bbip\b|metro|micro|transantiago|red movilidad/, 'Carga Bip o transporte público'],
    [/uber|didi|cabify|taxi|radio ?taxi|colectivo/, 'Taxi o app de transporte'],
    [/estacionamiento|parking/, 'Estacionamiento'],
    [/peaje|\btag\b|autopista/, 'Peaje o TAG'],
    [/colacion|almuerzo|comida/, 'Colación'],
    [/bencina|combustible|diesel|petroleo/, 'Combustible'],
    [/oficina|libreria|papeleria/, 'Artículos de oficina'],
    [/aseo|limpieza/, 'Artículos de aseo'],
    [/correo|encomienda|chilexpress|starken|courier/, 'Correos y encomiendas'],
    [/notari|tramite/, 'Notaría y trámites'],
    [/reparacion|arreglo|mantencion/, 'Reparaciones menores'],
];
const EJEMPLOS = new Set(DETALLES_EJEMPLO.map(sinTildes));

/** «12.500», «$ 12.500», 12500 → 12500. Negativo o vacío → null. */
export const montoDeCelda = (v) => {
    if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? Math.round(v) : null;
    const t = String(v ?? '').trim();
    if (!t || /-/.test(t)) return null;
    // En Chile el punto es de miles y la coma de decimales: «12.500,50» → 12501.
    const limpio = t.replace(/[^0-9,]/g, '').replace(',', '.');
    const n = Math.round(Number(limpio));
    return Number.isFinite(n) && n > 0 ? n : null;
};

/** Fecha de Excel (Date o serial) o texto dd-mm-aaaa / dd/mm/aaaa / aaaa-mm-dd → 'aaaa-mm-dd'. */
export const fechaDeCelda = (v) => {
    if (v instanceof Date && !Number.isNaN(v.getTime())) {
        return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
    }
    if (typeof v === 'number' && v > 20000 && v < 80000) {
        const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 864e5);
        return d.toISOString().slice(0, 10);
    }
    const t = String(v ?? '').trim();
    let m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
    if (m) {
        const anio = m[3].length === 2 ? `20${m[3]}` : m[3];
        const iso = `${anio}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
        return esFechaReal(iso) ? iso : null;
    }
    m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m && esFechaReal(t) ? t : null;
};
const esFechaReal = (iso) => {
    const d = new Date(`${iso}T12:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso;
};

/** El concepto escrito por el cliente, llevado al de la lista (o «Otro»). Vacío → null. */
export const conceptoDeCelda = (v) => {
    const t = sinTildes(v);
    if (!t) return null;
    const exacto = CONCEPTO_POR_CLAVE.get(t);
    if (exacto) return exacto.concepto;
    const parecido = SINONIMOS.find(([re]) => re.test(t));
    return parecido ? parecido[1] : 'Otro';
};

/** La cuenta que se propone para un gasto: la del concepto, o rechazados si no tiene respaldo. */
export const cuentaPropuesta = (concepto, respaldo) =>
    (sinTildes(respaldo) === 'sin respaldo' ? CUENTA_SIN_RESPALDO
        : (CONCEPTO_POR_CLAVE.get(sinTildes(concepto))?.cuenta || '4201-08'));

/** RUT de la celda: '' si viene vacío, el RUT limpio si es válido, null si está mal escrito. */
export const rutDeCelda = (v) => {
    const t = String(v ?? '').trim();
    if (!t) return '';
    return validateRut(t) ? cleanRut(t) : null;
};

/**
 * Lee las filas (objetos con los encabezados del formato) y separa lo bueno
 * de lo que tiene problemas. Una fila vacía se salta sin avisar.
 * @param hoy 'aaaa-mm-dd' de Chile: un gasto con fecha futura se rechaza.
 */
export function revisarFilasGastos(filas = [], { hoy } = {}) {
    const gastos = [];
    const errores = [];
    filas.slice(0, MAX_FILAS).forEach((f, i) => {
        const numero = i + 2; // la fila 1 son los encabezados
        const valores = COLUMNAS_GASTOS.map((c) => f?.[c]);
        if (valores.every((v) => v === undefined || v === null || String(v).trim() === '')) return;
        // Las dos filas de ejemplo del formato no son gastos del cliente.
        if (EJEMPLOS.has(sinTildes(f['Detalle']))) { errores.push({ fila: numero, motivo: 'es una fila de ejemplo del formato: bórrala' }); return; }
        const fecha = fechaDeCelda(f['Fecha']);
        const monto = montoDeCelda(f['Monto total']);
        const concepto = conceptoDeCelda(f['Concepto']);
        const proveedor = String(f['Proveedor'] ?? '').trim().slice(0, 200);
        const rut = rutDeCelda(f['RUT proveedor']);
        const problemas = [];
        if (!fecha) problemas.push('falta la fecha o no se entiende (usa dd-mm-aaaa)');
        else if (hoy && fecha > hoy) problemas.push('la fecha es futura');
        if (!proveedor) problemas.push('falta el nombre del proveedor');
        if (rut === null) problemas.push('el RUT del proveedor no es válido (revisa el dígito verificador)');
        if (!concepto) problemas.push('falta el concepto');
        if (!monto) problemas.push('falta el monto o no es un número mayor que cero');
        if (problemas.length) { errores.push({ fila: numero, motivo: problemas.join('; ') }); return; }
        const respaldo = String(f['Respaldo'] ?? '').trim().slice(0, 40) || 'Sin indicar';
        gastos.push({
            fila: numero, fecha, proveedor, rut, concepto, monto, respaldo,
            detalle: String(f['Detalle'] ?? '').trim().slice(0, 200),
            documento: String(f['N° boleta o comprobante'] ?? '').trim().slice(0, 60),
            cuenta: cuentaPropuesta(concepto, respaldo),
        });
    });
    if (filas.length > MAX_FILAS) errores.push({ fila: MAX_FILAS + 2, motivo: `el formato acepta hasta ${MAX_FILAS} gastos por envío` });
    return { gastos, errores, ...resumirGastos(gastos) };
}

/** Total, resumen por concepto, cuántos sin respaldo y cuántos sin RUT. */
export function resumirGastos(gastos = []) {
    const total = gastos.reduce((s, g) => s + g.monto, 0);
    const porConcepto = Object.entries(gastos.reduce((acc, g) => { acc[g.concepto] = (acc[g.concepto] || 0) + g.monto; return acc; }, {}))
        .map(([concepto, monto]) => ({ concepto, monto, cantidad: gastos.filter((g) => g.concepto === concepto).length }))
        .sort((a, b) => b.monto - a.monto);
    const sinRespaldo = gastos.filter((g) => sinTildes(g.respaldo) === 'sin respaldo').length;
    const sinRut = gastos.filter((g) => !g.rut).length;
    return { total, porConcepto, sinRespaldo, sinRut };
}

const vacio = (motivo, fila) => ({ gastos: [], errores: [{ fila, motivo }], total: 0, porConcepto: [], sinRespaldo: 0, sinRut: 0 });

/** Lee el Excel subido (Buffer o ArrayBuffer). Si la hoja «Gastos» no está, usa la primera. */
export function leerGastos(binario, opciones = {}) {
    // Lo mínimo para leer datos: sin fórmulas, estilos, HTML ni macros, y con
    // tope de filas. Menos superficie para un archivo armado a propósito.
    const libro = leerLibro(binario, {
        type: 'buffer', cellDates: true, cellFormula: false, cellHTML: false, cellStyles: false,
        cellNF: false, bookVBA: false, sheetRows: MAX_FILAS + 2,
    });
    const nombre = libro.SheetNames.includes(HOJA_GASTOS) ? HOJA_GASTOS : libro.SheetNames[0];
    if (!nombre) return vacio('el archivo no tiene hojas', 0);
    const filas = utils.sheet_to_json(libro.Sheets[nombre], { defval: '', raw: true });
    const faltan = OBLIGATORIAS.filter((c) => !filas.length || !(c in filas[0]));
    if (filas.length && faltan.length) return vacio(`faltan las columnas ${faltan.join(', ')}: descarga el formato de nuevo`, 1);
    return revisarFilasGastos(filas, opciones);
}

/**
 * Los asientos de un envío autorizado: UNO POR MES de los gastos, cada uno
 * cuadrado. Debe: una línea por gasto a su cuenta (con el RUT del proveedor).
 * Haber: el total a la contrapartida. Puro: lo prueba la suite.
 * @param gastos [{ fecha, monto, cuenta, rut, proveedor }]
 * @returns [{ mes: 'aaaa-mm', fecha: último día con gasto, total, lineas: [{ cuenta, rut, debe, haber }] }]
 */
export function asientosDeGastos(gastos = [], contrapartida) {
    if (!CONTRAPARTIDAS.some((c) => c.cuenta === contrapartida)) throw new Error('Elige con qué se pagaron los gastos.');
    const porMes = new Map();
    for (const g of gastos) {
        const mes = String(g.fecha).slice(0, 7);
        if (!porMes.has(mes)) porMes.set(mes, []);
        porMes.get(mes).push(g);
    }
    return [...porMes.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([mes, lista]) => {
        const total = lista.reduce((s, g) => s + Math.round(Number(g.monto)), 0);
        return {
            mes, total, cantidad: lista.length,
            fecha: lista.map((g) => String(g.fecha).slice(0, 10)).sort().pop(),
            lineas: [
                ...lista.map((g) => ({ cuenta: g.cuenta, rut: g.rut || null, debe: Math.round(Number(g.monto)), haber: 0 })),
                { cuenta: contrapartida, rut: null, debe: 0, haber: total },
            ],
        };
    });
}

/** El formato para descargar: hoja «Gastos» con ejemplo + hoja «Instrucciones». */
export function libroFormato() {
    const libro = utils.book_new();
    const ejemplo = [
        COLUMNAS_GASTOS,
        ['05-11-2026', 'Metro de Santiago', '61219000-3', 'Carga Bip o transporte público', DETALLES_EJEMPLO[0], 5000, '', 'Comprobante digital'],
        ['06-11-2026', 'Estacionamientos Providencia', '', 'Estacionamiento', DETALLES_EJEMPLO[1], 2400, '123456', 'Foto o boleta'],
    ];
    const hoja = utils.aoa_to_sheet(ejemplo);
    hoja['!cols'] = [{ wch: 12 }, { wch: 28 }, { wch: 14 }, { wch: 30 }, { wch: 36 }, { wch: 13 }, { wch: 22 }, { wch: 20 }];
    utils.book_append_sheet(libro, hoja, HOJA_GASTOS);
    const ayuda = utils.aoa_to_sheet([
        ['Cómo llenar tus gastos menores'],
        [''],
        ['1. Una fila por gasto. Borra las dos filas de ejemplo antes de enviar.'],
        ['2. Fecha: día-mes-año (por ejemplo 05-11-2026).'],
        ['3. Proveedor: a quién le pagaste (el nombre que sale en la boleta).'],
        ['4. RUT proveedor: el de la boleta, con guion y dígito (por ejemplo 76123456-7). Si la boleta no lo trae, déjalo vacío.'],
        ['5. Concepto: copia uno de la lista de abajo. Con él sabemos a qué cuenta va. Si no calza, escribe «Otro» y explícalo en Detalle.'],
        ['6. Monto total: lo que pagaste, en pesos y sin puntos (por ejemplo 2400).'],
        ['7. Respaldo: guarda la boleta o el comprobante. Sin respaldo, el SII no acepta el gasto.'],
        ['8. Cuando termines, súbelo en tu cuenta: Inicio → Gastos menores → Enviar planilla (puedes adjuntar fotos de las boletas).'],
        [''],
        ['Conceptos'], ...CONCEPTOS.map((c) => [c.concepto]),
        [''],
        ['Respaldo'], ...RESPALDOS.map((t) => [t]),
    ]);
    ayuda['!cols'] = [{ wch: 110 }];
    utils.book_append_sheet(libro, ayuda, 'Instrucciones');
    return libro;
}

/** El formato como bytes (para pruebas y para servirlo si hace falta). */
export const bytesDelFormato = () => escribirLibro(libroFormato(), { type: 'buffer', bookType: 'xlsx' });
