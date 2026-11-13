// ============================================================================
// CADA CUÁNTO SE COBRA UN SERVICIO
// ----------------------------------------------------------------------------
// Estaba escrita a mano en tres lugares —el validador del servidor y dos
// desplegables— y por eso faltaba «una sola vez» justo donde más se nota: los
// trámites que se cobran UNA vez (inicio de actividades, constitución de la
// sociedad) no son mensuales ni anuales, y hasta ahora había que elegirles una
// periodicidad falsa.
//
// El código ya daba por hecho que existía: en el modal de crear cliente hay un
// comentario que dice «los servicios de una vez (Inicio de Actividades) no
// entran en el cobro del mes», pero la opción no estaba en ninguna lista.
//
// EL VALOR QUE SE GUARDA Y EL TEXTO QUE SE LEE VAN SEPARADOS. Las pantallas
// mostraban el valor crudo con `capitalize`, que con «una_vez» daría «Una_vez».
// ============================================================================

export const PERIODICIDADES = [
    { valor: 'mensual',       label: 'Mensual' },
    { valor: 'bimensual',     label: 'Bimensual' },
    { valor: 'trimestral',    label: 'Trimestral' },
    { valor: 'cuatrimestral', label: 'Cuatrimestral' },
    { valor: 'semestral',     label: 'Semestral' },
    { valor: 'anual',         label: 'Anual' },
    // Oficina virtual de 3 y 5 años, pago único por el período (12-11-2026).
    { valor: 'trienal',       label: 'Cada 3 años' },
    { valor: 'quinquenal',    label: 'Cada 5 años' },
    { valor: 'una_vez',       label: 'Una sola vez' },
];

export const VALORES_PERIODICIDAD = PERIODICIDADES.map(p => p.valor);

/** El texto que se muestra. Si llega un valor desconocido, se muestra tal cual. */
export const etiquetaPeriodicidad = (valor) =>
    PERIODICIDADES.find(p => p.valor === valor)?.label || valor || 'Mensual';

/**
 * ¿Este servicio suma al cobro DEL MES?
 *
 * Solo lo mensual. Un servicio anual o de una sola vez se cobra aparte: meterlo
 * en el total mensual infla el honorario del cliente todos los meses por algo
 * que se cobró una vez.
 */
export const sumaAlMes = (periodicidad) => (periodicidad || 'mensual') === 'mensual';

// ============================================================================
// PLANES QUE NO SON MENSUALES · 07-10-2026
// ----------------------------------------------------------------------------
// La Oficina Virtual se vende a $70.000 + IVA por 12 meses (manual de ventas
// v3.0, cap. 7). Como plan figuraba a $10.000 sin periodicidad y el Cobro del
// Mes se la facturaba todos los meses a quien ya había pagado el año.
//
// La regla: un plan de cada N meses se cobra en el mes en que NO hay ningún
// cobro (no anulado) en los N−1 meses anteriores. Así el año se cuenta desde
// la última factura: quien pagó en septiembre de 2026 vuelve a pagar en
// septiembre de 2027. «Una sola vez» se cobra solo si nunca se le cobró.
//
// Quien tiene honorario propio (empresa.precio_mensual) paga ese honorario
// todos los meses, sea cual sea el plan: lo pactado manda.
// ============================================================================
export const MESES_POR_PERIODICIDAD = {
    mensual: 1, bimensual: 2, trimestral: 3, cuatrimestral: 4, semestral: 6, anual: 12,
    trienal: 36, quinquenal: 60,
};

/** Cada cuántos meses se cobra. «Una sola vez» → Infinity; desconocido → mensual. */
export const mesesDePeriodicidad = (periodicidad) => {
    if (periodicidad === 'una_vez') return Infinity;
    return MESES_POR_PERIODICIDAD[periodicidad || 'mensual'] ?? 1;
};

const indiceMes = (aaaamm) => {
    const m = /^(\d{4})-(\d{2})/.exec(String(aaaamm || ''));
    return m ? Number(m[1]) * 12 + Number(m[2]) - 1 : null;
};

/**
 * ¿Le toca cobro del plan en `mes` ('YYYY-MM')?
 *   precioPropio   → honorario pactado (empresa.precio_mensual); si hay, siempre.
 *   cobrosPrevios  → meses ('YYYY-MM') de sus cobros NO anulados.
 */
export const planTocaEnMes = ({ periodicidad, precioPropio = null, cobrosPrevios = [], mes }) => {
    if (precioPropio !== null && precioPropio !== undefined && precioPropio !== '') return true;
    const n = mesesDePeriodicidad(periodicidad);
    if (n === 1) return true;
    const actual = indiceMes(mes);
    if (actual === null) return false;
    return !cobrosPrevios.some((c) => {
        const i = indiceMes(c);
        return i !== null && i < actual && (n === Infinity || i > actual - n);
    });
};

/** Texto corto del precio de un plan: «$70.000 anual», «$30.000» (mensual). */
export const precioConPeriodicidad = (precio, periodicidad) => {
    const monto = `$${Math.round(Number(precio) || 0).toLocaleString('es-CL')}`;
    return sumaAlMes(periodicidad) ? monto : `${monto} ${etiquetaPeriodicidad(periodicidad).toLowerCase()}`;
};
