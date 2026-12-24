// ============================================================================
// PANEL GENERAL DE CONTABILIDAD · REGLAS PURAS · 23-12-2026
// ----------------------------------------------------------------------------
// Felipe: «cuando yo coloco todas las empresas, debería aparecerme el dashboard
// completo de todas las empresas… un botón de extraer toda la información de
// todas las empresas y dejar un registro de cómo modificar las claves en caso
// de ciertas empresas en las cuales no puedan extraer».
//
// Acá va lo que se puede probar sin base ni navegador: en qué situación está
// cada empresa con el SII, qué hacer con ella y cuánto demora el lote. Lo usan
// el servidor y la pantalla, para que no se contradigan.
// ============================================================================
import { tipoFallaExtraccion, resumirFallaNavegador, esMaximoDeSesiones } from './declaraciones.js';

/** Con todas las empresas, un año ya son horas de robot: ese es el tope por vez. */
export const MESES_MAXIMO_TODAS = 12;
export const PARALELO_NORMAL = 4;

// Lo medido el 15-12-2026 con 4 a la vez: una empresa cada 18 s con un mes.
const SEGUNDOS_POR_EMPRESA = 35;
const SEGUNDOS_POR_MES = 45;

/** Minutos aproximados de un lote. Es para decirlo antes de empezar, no una promesa. */
export const minutosDelLote = (empresas, meses, paralelo = PARALELO_NORMAL) => {
    if (!(empresas > 0) || !(meses > 0)) return 0;
    const vueltas = Math.ceil(empresas / Math.max(1, paralelo));
    return Math.max(1, Math.round((vueltas * (SEGUNDOS_POR_EMPRESA + meses * SEGUNDOS_POR_MES)) / 60));
};

export const enPalabras = (minutos) => {
    if (minutos < 60) return `${minutos} ${minutos === 1 ? 'minuto' : 'minutos'}`;
    const h = Math.floor(minutos / 60), m = Math.round((minutos % 60) / 5) * 5;
    const horas = h + (m === 60 ? 1 : 0);
    return `${horas} ${horas === 1 ? 'hora' : 'horas'}${m > 0 && m < 60 ? ` y ${m} minutos` : ''}`;
};

// ---------------------------------------------------------------------------
// LA SITUACIÓN DE CADA EMPRESA CON EL SII
// ---------------------------------------------------------------------------
// `accion`: qué puede hacer la persona ahí mismo.
//   clave   → colocar o cambiar la «Clave SII · Empresa»
//   extraer → volver a intentar
//   ficha   → completar el RUT en la ficha del cliente
//   null    → nada: es la empresa propia
export const SITUACION_SII = {
    propia: { t: 'Es nuestra empresa: su información ya está en Octopus', corto: 'Nuestra empresa', tono: 'gris', problema: false, accion: null },
    al_dia: { t: 'Extraída', corto: 'Extraída', tono: 'verde', problema: false, accion: 'extraer' },
    sin_extraer: { t: 'Nunca se ha extraído', corto: 'Sin extraer', tono: 'gris', problema: false, accion: 'extraer' },
    clave: { t: 'El SII rechazó la clave', corto: 'Clave rechazada', tono: 'rojo', problema: true, accion: 'clave' },
    sin_clave: { t: 'No tiene la clave del SII guardada', corto: 'Sin clave', tono: 'rojo', problema: true, accion: 'clave' },
    datos: { t: 'Falta el RUT de la empresa', corto: 'Falta el RUT', tono: 'rojo', problema: true, accion: 'ficha' },
    clave_nueva: { t: 'Clave cambiada, falta extraer de nuevo', corto: 'Clave nueva', tono: 'ambar', problema: true, accion: 'extraer' },
    incompleta: { t: 'Se extrajo, pero quedó algo por revisar', corto: 'Por revisar', tono: 'ambar', problema: true, accion: 'extraer' },
    servidor: { t: 'El servidor no pudo abrir el navegador', corto: 'Reintentar', tono: 'ambar', problema: true, accion: 'extraer' },
    otro: { t: 'El SII no respondió o falló', corto: 'Falló el SII', tono: 'ambar', problema: true, accion: 'extraer' },
};
export const ORDEN_PROBLEMAS = ['clave', 'sin_clave', 'datos', 'clave_nueva', 'incompleta', 'otro', 'servidor'];

/**
 * LA EMPRESA PROPIA NO SE EXTRAE (24-12-2026, Felipe: «no debería hacerse la
 * extracción, ya que la misma información es la del mundo que estamos viendo»).
 * Sus ventas las emite Octopus y sus compras llegan por Facturación › Historial;
 * la extracción de un cliente, además, guardaría en otras tablas que su
 * contabilidad no lee.
 */
export const MENSAJE_PROPIA = 'Es nuestra empresa: su información ya está en Octopus y no se extrae desde aquí. Las ventas las emite Octopus y las compras se actualizan en Facturación › Historial.';

/**
 * ¿Entra a «Extraer todas»? Sin RUT o sin clave no hay cómo entrar. Con la clave
 * ya rechazada tampoco: cada intento con la misma clave acerca a la empresa al
 * bloqueo de su cuenta en el SII. Vuelve a entrar sola al colocar la clave nueva.
 */
const NO_ENTRAN = ['propia', 'sin_clave', 'datos', 'clave'];
export const entraAlLote = (f) => !NO_ENTRAN.includes(f?.situacion);

/**
 * QUÉ LE FALTÓ A UNA EXTRACCIÓN, o null si salió completa. El robot compara cada
 * mes con lo que declara el SII («el SII declara 137 documentos y se trajeron
 * 100»): eso viene como aviso con `ok: true`. En la ventana de una empresa se lee;
 * en el lote se perdía y la empresa salía «lista» con un mes al que le faltan
 * compras. Lo usan el lote y el registro, para que digan lo mismo.
 */
export const loQueFalto = (r = {}) => {
    if (!r.ok) return { tipo: r.falla || tipoFallaExtraccion(r.error), motivo: resumirFallaNavegador(r.error) || 'No se pudo extraer.' };
    const partes = [...(r.avisos || [])];
    if (r.errores > 0) partes.push(r.errores === 1 ? 'Un documento no se pudo guardar.' : `${r.errores} documentos no se pudieron guardar.`);
    const hon = r.honorarios?.error;
    if (hon && !partes.some((p) => p.includes(hon))) partes.push(`No se pudieron leer todas las boletas de honorarios: ${hon}`);
    return partes.length ? { tipo: 'incompleta', motivo: partes.join(' ') } : null;
};

const ms = (v) => (v ? new Date(v).getTime() : 0);

/**
 * El tipo de una falla YA guardada. Manda el texto: el 15-12-2026 se anotaron 25
 * como «otro» cuando todavía no existía «servidor», y decirle a la persona «falló
 * el SII» cuando nunca se entró al SII la manda a revisar una clave que está bien.
 */
export const tipoDeFallaGuardada = (motivo, guardado = null) => {
    const porTexto = tipoFallaExtraccion(motivo);
    // Se anotó como clave hasta el 24-12-2026: la clave estaba bien.
    if (porTexto !== 'otro' || esMaximoDeSesiones(motivo)) return porTexto;
    return SITUACION_SII[guardado]?.problema ? guardado : 'otro';
};

/** El motivo en una línea y en español, también el de los registros antiguos. */
export const motivoLegible = (motivo) => {
    const t = resumirFallaNavegador(motivo);
    if (!t) return null;
    return /^[\x20-\x7e]*(timed? ?out|net::|navigation|target closed|protocol error)/i.test(t)
        ? 'El SII no respondió a tiempo. Suele pasar cuando el portal está lento.' : t;
};

/**
 * En qué está la empresa con el SII, mirando su ficha y su ÚLTIMA extracción.
 * La ficha manda primero: sin clave no hay extracción posible, diga lo que diga
 * la historia. Y una clave cambiada DESPUÉS de la falla no puede seguir saliendo
 * como «rechazada»: todavía no se prueba.
 *
 * `rechazo`: la última vez que el SII rechazó la clave, si después no entró bien.
 * Va aparte de `ultima` porque lo que pase después sin probar la clave (un
 * servidor sin recursos, un F29 que se recalculó con lo ya descargado) no la
 * vuelve buena.
 * `huella`: la de la clave de hoy y la de la que se probó (credencialesSii.js). La
 * fecha sola no sirve: la fila también cambia al guardar la clave de Previred.
 */
export const situacionSii = ({ esPrincipal = false, tieneRut, tieneClave, huella = null, claveCambiadaAt = null, ultima = null, rechazo = null }) => {
    if (esPrincipal) return 'propia';
    if (!tieneRut) return 'datos';
    if (!tieneClave) return 'sin_clave';
    if (!ultima) return 'sin_extraer';
    const tipo = ultima.ok ? null : tipoDeFallaGuardada(ultima.motivo, ultima.tipo);
    const malo = rechazo || (tipo === 'clave' ? ultima : null);
    if (malo) {
        const cambio = malo.huella ? malo.huella !== huella : ms(claveCambiadaAt) > ms(malo.at);
        return cambio ? 'clave_nueva' : 'clave';
    }
    if (ultima.ok) return 'al_dia';
    if (tipo === 'sin_clave' || tipo === 'datos') return 'clave_nueva';
    return tipo;
};

/**
 * ¿Su última extracción buena ya cubre esos meses y es de las últimas 24 horas?
 * Para no repetirla. No es «hoy»: un lote que empieza en la noche cruza las doce.
 */
export const yaExtraidaReciente = (fila, desde, hasta, ahora = new Date()) => {
    const u = fila?.ultima;
    if (!u?.ok || !u.desde || !u.hasta || u.desde > desde || u.hasta < hasta) return false;
    return ahora - new Date(u.at) < 24 * 3600 * 1000;
};

/** ¿Le falta algo por contabilizar? Ventas, compras, boletas de honorarios o gastos menores. */
export const leFalta = (f) => f.pendientes > 0 || f.honorariosPendientes > 0 || f.gastosPendientes > 0;
export const tieneAlgo = (f) => f.docs > 0 || f.honorarios > 0 || f.gastosPendientes > 0;

const TOTALES = ['docsVentas', 'docsCompras', 'montoVentas', 'montoCompras', 'docs', 'contabilizados', 'pendientes', 'montoPendiente',
    'notasPendientes', 'honorarios', 'honorariosPendientes', 'montoHonorarios', 'gastosPendientes', 'montoGastos'];

/** Los totales de arriba salen de las filas de abajo: nunca pueden decir otra cosa. */
export const totalesDelPanel = (filas = []) => {
    const t = Object.fromEntries(TOTALES.map(k => [k, 0]));
    for (const f of filas) for (const k of TOTALES) t[k] += Number(f[k]) || 0;
    return {
        ...t,
        empresas: filas.length,
        conDocumentos: filas.filter(tieneAlgo).length,
        alDia: filas.filter(f => tieneAlgo(f) && !leFalta(f)).length,
        conPendientes: filas.filter(leFalta).length,
        sinDocumentos: filas.filter(f => !tieneAlgo(f)).length,
        conProblema: filas.filter(f => SITUACION_SII[f.situacion]?.problema).length,
        extraibles: filas.filter(entraAlLote).length,
    };
};
