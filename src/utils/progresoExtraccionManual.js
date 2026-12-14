// AVANCE DE LA EXTRACCIÓN MANUAL DEL SII (01-12-2026)
// -----------------------------------------------------------------------------
// El botón «Extraer del SII» de Contabilidad manda un robot que entra al portal y
// recorre mes por mes. Hasta hoy la pantalla solo decía
// «Extrayendo datos...» y no había forma de saber en qué mes ni en qué módulo
// iba, ni si seguía vivo. Lo único que lo contaba era la consola del servidor.
//
// Esto guarda en memoria el último paso que avisó el robot, por empresa, y lo
// traduce a un porcentaje. Vive en memoria a propósito: es de una sola corrida,
// y si el servidor se reinicia la extracción también murió.
//
// Cómo se reparte el 100 %:
//   0-5    entrar al SII y elegir la empresa
//   5-90   los meses, en partes iguales (dentro de cada mes, compras primero
//          y ventas después)
//   90-100 cerrar la sesión y recalcular el F29
//
// OJO: el robot recorre los meses de ATRÁS HACIA ADELANTE. Con Enero→Diciembre
// empieza por Diciembre y termina en Enero.
// -----------------------------------------------------------------------------

export const progresoManual = new Map();

export const claveProgresoManual = (organizacionId, empresaId) =>
    `${organizacionId ?? 'sin-org'}:${empresaId ?? ''}`;

const PORCENTAJE_FIJO = {
    inicio: 1, login: 2, empresa: 4, 'fin-portal': 90, f29: 95, fin: 100,
};

export function calcularPorcentaje(p) {
    if (p.etapa === 'periodo') {
        const total = Math.max(1, Number(p.totalPeriodos) || 1);
        const hechos = Number(p.periodosHechos) || 0;
        const dentroDelMes = p.modulo === 'ventas' ? 0.55 : p.modulo === 'compras' ? 0.15 : 0;
        return Math.min(90, Math.round(5 + 85 * ((hechos + dentroDelMes) / total)));
    }
    // Boletas de honorarios (14-12-2026): después del RCV, entre 90 y 94.
    if (p.etapa === 'honorarios') {
        const total = Math.max(1, Number(p.totalPeriodos) || 1);
        return Math.min(94, 90 + Math.round(4 * ((Number(p.periodosHechos) || 0) / total)));
    }
    return PORCENTAJE_FIJO[p.etapa] ?? 0;
}

export function marcarProgresoManual(clave, datos) {
    const previo = progresoManual.get(clave) || {};
    // Una corrida nueva empieza de cero: no hereda el mes de la anterior.
    const base = datos.etapa === 'inicio' ? { iniciadoEn: new Date().toISOString() } : previo;
    const siguiente = { ...base, ...datos, actualizadoEn: new Date().toISOString() };
    // El mes y el módulo solo tienen sentido mientras se recorren los meses.
    if (datos.etapa !== 'periodo') { delete siguiente.modulo; }
    // El porcentaje nunca retrocede (por ejemplo, al pasar de 'periodo' a 'bd').
    siguiente.porcentaje = Math.max(previo.porcentaje && datos.etapa !== 'inicio' ? previo.porcentaje : 0,
        calcularPorcentaje(siguiente));
    progresoManual.set(clave, siguiente);
    return siguiente;
}
