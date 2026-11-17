// src/lib/cuentaSugerida.js
//
// LA CUENTA DE GASTO DE UNA COMPRA, CON SEMÁFORO · 17-11-2026
//
// «Aparecen todas contabilizadas automático, entonces ¿cuáles son las cuentas
// contables? Solo lo extrae pero no dice qué está ok y qué no.» Hasta hoy
// toda compra se proponía contra 4201-08 GASTOS GENERALES —una bencina, un
// arriendo y una cuenta de luz iban al mismo cajón— y nada decía si esa
// cuenta era la buena.
//
// Ahora cada compra trae una propuesta con su nivel de confianza:
//   · 'aprendida' (verde)  · este proveedor ya se contabilizó antes en esta
//                            empresa: se repite la cuenta que se usó.
//   · 'sugerida'  (ámbar)  · no hay historia, pero el nombre del proveedor
//                            dice qué es (COPEC → combustibles). Revisar.
//   · 'sin'       (rojo)   · no se sabe: queda la cuenta por omisión y hay
//                            que elegirla. No entra al lote sin que alguien
//                            la mire.
//
// Funciones puras: las usa la pantalla de Movimientos y las prueba
// qa/casos/cuenta-sugerida.test.mjs.

import { CUENTAS } from './documento.js';

/** 'Compañía de Petróleos' → 'COMPANIA DE PETROLEOS'. */
export const normalizarTexto = (s) => String(s || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase().replace(/\s+/g, ' ').trim();

/** '76.123.456-7' → '761234567'. */
export const rutLimpio = (rut) => String(rut || '').replace(/[^0-9kK]/g, '').toUpperCase();

// Las reglas por nombre del proveedor. Gana la PRIMERA que calce, así que las
// más específicas van antes (BCI SEGUROS es seguro, no banco). Cada cuenta
// existe en el plan base; si la empresa no la tiene, la regla no se aplica.
export const REGLAS_GASTO = [
    { cuenta: '4201-18', motivo: 'seguros', patrones: [/SEGURO/, /ASEGURADORA/, /\bHDI\b/, /MAPFRE/, /CHUBB/, /ZURICH/, /\bSURA\b/, /LIBERTY/, /RENTA NACIONAL/] },
    { cuenta: '4101-03', motivo: 'combustible', patrones: [/COPEC/, /PETROBRAS/, /\bSHELL\b/, /\bENEX\b/, /ESMAX/, /ARAMCO/, /COMBUSTIBLE/, /LUBRICANTE/, /PETROLEO/] },
    { cuenta: '4201-25', motivo: 'luz, gas o agua', patrones: [/\bENEL\b/, /\bCGE\b/, /CHILQUINTA/, /\bSAESA\b/, /FRONTEL/, /AGUAS ANDINAS/, /\bESVAL\b/, /ESSBIO/, /NUEVOSUR/, /AGUAS DEL VALLE/, /SMAPA/, /METROGAS/, /LIPIGAS/, /ABASTIBLE/, /GASCO/, /DISTRIBUIDORA (DE )?ELECTRICIDAD|ELECTRICA/, /SANITARIA/] },
    { cuenta: '4201-31', motivo: 'teléfono, internet o correo', patrones: [/ENTEL/, /MOVISTAR/, /TELEFONICA/, /\bCLARO\b/, /\bWOM\b/, /\bVTR\b/, /\bGTD\b/, /MUNDO (PACIFICO|TELECOM)/, /TELECOMUNICACIONES/, /CORREOS DE CHILE/, /STARLINK/] },
    { cuenta: '4201-37', motivo: 'software y servicios computacionales', patrones: [/GOOGLE/, /MICROSOFT/, /AMAZON WEB/, /\bAWS\b/, /ADOBE/, /SOFTWARE/, /COMPUTACION/, /INFORMATICA/, /HOSTING/, /NIC CHILE/, /DEFONTANA/, /NUBOX/, /\bBSALE\b/, /SISTEMAS? (DE )?INFORMACION/] },
    { cuenta: '4201-02', motivo: 'asesoría profesional', patrones: [/CONTADOR/, /CONTABLE/, /ASESORIA/, /AUDITOR/, /ABOGAD/, /CONSULTOR/, /ESTUDIO JURIDICO/] },
    { cuenta: '4201-12', motivo: 'notaría y trámites legales', patrones: [/NOTARI/, /CONSERVADOR DE BIENES/, /REGISTRO CIVIL/, /ARCHIVERO/] },
    { cuenta: '4201-30', motivo: 'arriendo y gastos comunes', patrones: [/ARRIENDO/, /INMOBILIARIA/, /GASTOS COMUNES/, /COMUNIDAD EDIFICIO/, /CONDOMINIO/, /OFICINA VIRTUAL/, /COWORK/, /\bREGUS\b/, /MIGRUP/] },
    { cuenta: '4201-10', motivo: 'comisiones bancarias y de pago', patrones: [/^BANCO\b/, /\bBANCO DE CHILE\b/, /SCOTIABANK/, /\bITAU\b/, /TRANSBANK/, /GETNET/, /\bSUMUP\b/, /MERCADO ?PAGO/, /\bKHIPU\b/] },
    { cuenta: '4101-08', motivo: 'fletes y despachos', patrones: [/CHILEXPRESS/, /STARKEN/, /BLUE ?EXPRESS/, /COURIER/, /\bDHL\b/, /FEDEX/, /LOGISTICA/, /TRANSPORTES?\b/] },
    { cuenta: '4201-06', motivo: 'mantención de vehículos', patrones: [/AUTOMOTRIZ/, /NEUMATICO/, /LUBRICENTRO/, /TALLER MECANICO/, /REPUESTOS/, /\bDERCO\b/] },
    { cuenta: '4101-02', motivo: 'materiales', patrones: [/SODIMAC/, /\bEASY\b/, /CONSTRUMART/, /\bIMPERIAL\b/, /FERRETERIA/, /CHILEMAT/, /MATERIALES/] },
    { cuenta: '4201-04', motivo: 'artículos de oficina', patrones: [/LIBRERIA/, /DIMERC/, /PROFFICE/, /\bPRISA\b/, /PAPELERIA/, /OFFICE DEPOT/] },
    { cuenta: '4301-03', motivo: 'publicidad', patrones: [/PUBLICIDAD/, /MARKETING/, /META PLATFORMS/, /FACEBOOK/, /IMPRENTA/, /GRAFICA/] },
    { cuenta: '4201-26', motivo: 'locomoción y colación', patrones: [/\bUBER\b/, /CABIFY/, /\bDIDI\b/, /TURBUS/, /PULLMAN/, /SODEXO/, /EDENRED/, /PLUXEE/, /AMIPASS/, /RESTAURANT/] },
    { cuenta: '4201-05', motivo: 'impuestos y patentes', patrones: [/MUNICIPALIDAD/, /TESORERIA/] },
];

// Palabras con que se busca una cuenta en el selector («internet» encuentra
// TELEFONOS TELEX CORREO). Salen de las mismas reglas, más algunas comunes.
export const ALIAS_CUENTA = {
    '4101-03': ['combustible', 'bencina', 'petroleo', 'diesel', 'copec', 'shell'],
    '4201-25': ['luz', 'electricidad', 'agua', 'gas', 'enel', 'cge'],
    '4201-31': ['telefono', 'celular', 'internet', 'movil', 'entel', 'movistar', 'correo'],
    '4201-37': ['software', 'computacion', 'sistema', 'licencia', 'google', 'microsoft', 'hosting'],
    '4201-02': ['honorarios', 'asesoria', 'contador', 'abogado', 'consultoria'],
    '4201-30': ['arriendo', 'alquiler', 'gastos comunes', 'oficina'],
    '4201-10': ['banco', 'comision', 'transbank', 'mantencion cuenta'],
    '4201-18': ['seguro', 'poliza'],
    '4101-08': ['flete', 'despacho', 'envio', 'courier', 'transporte'],
    '4201-06': ['auto', 'vehiculo', 'neumatico', 'mecanico', 'repuesto'],
    '4101-02': ['materiales', 'ferreteria', 'construccion', 'sodimac'],
    '4201-04': ['oficina', 'papeleria', 'libreria', 'utiles'],
    '4301-03': ['publicidad', 'marketing', 'avisos', 'imprenta'],
    '4201-26': ['colacion', 'almuerzo', 'taxi', 'uber', 'locomocion', 'pasajes'],
    '4201-05': ['patente', 'municipal', 'contribuciones'],
    '4201-12': ['notaria', 'legal', 'escritura'],
    '4201-08': ['varios', 'otros', 'general'],
    '1209-01': ['muebles', 'computador', 'equipo', 'activo fijo'],
    '1109-01': ['mercaderia', 'inventario', 'reventa'],
};

// Las cuentas que NO son el gasto en un asiento de compra: el IVA y el proveedor.
const CUENTAS_FIJAS = new Set([CUENTAS.IVA_CREDITO, CUENTAS.PROVEEDORES, CUENTAS.IVA_DEBITO, CUENTAS.CLIENTES]);

const campo = (o, snake, camel) => o?.[snake] ?? o?.[camel];

/**
 * De los asientos ya contabilizados, qué cuenta de gasto usa cada proveedor.
 * Devuelve Map(rutLimpio → { codigo, veces, total }), con la cuenta más usada.
 * Recibe los comprobantes tal como llegan de /accounting/comprobantes.
 */
export const cuentasAprendidas = (comprobantes = []) => {
    const cuenta = new Map();   // rut → Map(codigo → veces)
    for (const c of comprobantes || []) {
        if (String(c?.clase || '').toLowerCase() !== 'compra') continue;
        const rut = rutLimpio(campo(c, 'rut_contraparte', 'rutContraparte'));
        if (!rut) continue;
        // La línea del gasto es la de mayor monto que no sea IVA ni proveedor.
        let mejor = null;
        for (const l of c.lineas || []) {
            const codigo = campo(l, 'cuenta_codigo', 'cuentaCodigo') || l.cuenta;
            if (!codigo || CUENTAS_FIJAS.has(codigo)) continue;
            const monto = Math.max(Number(l.debe) || 0, Number(l.haber) || 0);
            if (!mejor || monto > mejor.monto) mejor = { codigo, monto };
        }
        if (!mejor) continue;
        if (!cuenta.has(rut)) cuenta.set(rut, new Map());
        const m = cuenta.get(rut);
        m.set(mejor.codigo, (m.get(mejor.codigo) || 0) + 1);
    }
    const out = new Map();
    for (const [rut, m] of cuenta) {
        const [codigo, veces] = [...m.entries()].sort((a, b) => b[1] - a[1])[0];
        const total = [...m.values()].reduce((s, v) => s + v, 0);
        out.set(rut, { codigo, veces, total });
    }
    return out;
};

/** La regla de nombre que calza, o null. */
export const reglaPorNombre = (razonSocial, codigosPlan = null) => {
    const nombre = normalizarTexto(razonSocial);
    if (!nombre) return null;
    for (const r of REGLAS_GASTO) {
        if (codigosPlan && !codigosPlan.has(r.cuenta)) continue;
        if (r.patrones.some(p => p.test(nombre))) return r;
    }
    return null;
};

/**
 * La cuenta de gasto propuesta para una compra.
 * @returns {{ codigo, nivel: 'aprendida'|'sugerida'|'sin', motivo }}
 */
export const proponerCuentaGasto = ({ rut, razonSocial, aprendidas = new Map(), codigosPlan = null, porOmision = CUENTAS.GASTOS }) => {
    const a = aprendidas.get(rutLimpio(rut));
    if (a && (!codigosPlan || codigosPlan.has(a.codigo))) {
        return { codigo: a.codigo, nivel: 'aprendida',
            motivo: a.veces === 1 ? 'la usada la vez anterior con este proveedor'
                : `la usada ${a.veces} veces con este proveedor` };
    }
    const r = reglaPorNombre(razonSocial, codigosPlan);
    if (r) return { codigo: r.cuenta, nivel: 'sugerida', motivo: `por el nombre del proveedor: ${r.motivo}` };
    return { codigo: porOmision, nivel: 'sin', motivo: 'sin historia ni pista en el nombre' };
};

/**
 * Busca cuentas por palabras: código, nombre o alias («internet»). Devuelve
 * las que calzan con TODAS las palabras, las de alias primero.
 */
export const buscarCuentas = (plan = [], texto = '', max = 12) => {
    const palabras = normalizarTexto(texto).split(' ').filter(Boolean);
    if (!palabras.length) return plan.slice(0, max);
    const puntaje = (c) => {
        const alias = (ALIAS_CUENTA[c.codigo] || []).map(normalizarTexto).join(' ');
        const hay = `${c.codigo} ${normalizarTexto(c.descripcion)} ${alias}`;
        if (!palabras.every(p => hay.includes(p))) return -1;
        return palabras.reduce((s, p) => s + (normalizarTexto(c.descripcion).includes(p) ? 2 : alias.includes(p) ? 1 : 0), 0);
    };
    return plan.map(c => [c, puntaje(c)]).filter(([, p]) => p >= 0)
        .sort((a, b) => b[1] - a[1] || String(a[0].codigo).localeCompare(String(b[0].codigo)))
        .slice(0, max).map(([c]) => c);
};

export const NIVEL_CUENTA = {
    aprendida: { t: 'Cuenta de siempre', corto: 'De siempre', punto: 'bg-emerald-500', tono: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
    sugerida: { t: 'Sugerida, revisa', corto: 'Sugerida', punto: 'bg-amber-500', tono: 'text-amber-800 bg-amber-50 border-amber-200' },
    sin: { t: 'Sin cuenta: elígela', corto: 'Elegir', punto: 'bg-red-500', tono: 'text-red-700 bg-red-50 border-red-200' },
    manual: { t: 'Elegida a mano', corto: 'A mano', punto: 'bg-sky-500', tono: 'text-sky-700 bg-sky-50 border-sky-200' },
};
