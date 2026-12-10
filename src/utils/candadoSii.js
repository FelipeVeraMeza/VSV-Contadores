// ============================================================================
// CANDADO DEL SII — POR CUENTA, NO GLOBAL
// ----------------------------------------------------------------------------
// El problema real es que el portal del SII no admite DOS sesiones abiertas con
// la MISMA cuenta: si dos robots entran con el mismo RUT, el portal bota una y
// el documento puede quedar a medio emitir.
//
// Con cuentas DISTINTAS no hay conflicto: son sesiones independientes. Por eso
// el candado se toma por cuenta y no para todo el sistema. Así, si Victor está
// facturando con su RUT, Mati puede facturar con el suyo al mismo tiempo.
//
// Mientras alguien no haya cargado sus credenciales y caiga al respaldo del
// `.env`, comparte cuenta con quien también esté en el respaldo: ahí sí se
// esperan entre ellos, que es justamente lo que hay que evitar.
//
// Ojo: esto vive en la memoria del proceso. Si algún día se levanta más de una
// instancia del servidor, cada una tendría su propio candado y habría que
// moverlo a la base de datos.
// ============================================================================

// clave (RUT del SII) → { etiqueta, quien, desde, termino? }
const enUso = new Map();

// Si un robot se cuelga y nunca suelta, el candado no puede quedarse tomado
// para siempre. Una emisión normal tarda entre 1 y 3 minutos.
const EXPIRA_MS = 20 * 60 * 1000;

/** Identifica la cuenta del SII a partir de las credenciales resueltas. */
export const claveDeCuenta = (credenciales) => {
    const rut = String(credenciales?.DTE_RUT || '').replace(/[^0-9kK]/gi, '');
    // En mayúscula (10-12-2026): la extracción arma la clave desde un RUT
    // completo y la «k» puede venir en minúscula; tiene que dar la misma cuenta.
    const dv = String(credenciales?.DTE_DV || '').replace(/[^0-9kK]/gi, '').toUpperCase();
    return rut ? `${rut}-${dv}` : 'sin-cuenta';
};

const vencido = (uso) => Date.now() - uso.desde > EXPIRA_MS;

/** Devuelve quién la está usando, o null si está libre. */
export const cuentaOcupada = (clave) => {
    const uso = enUso.get(clave);
    if (!uso) return null;
    if (vencido(uso)) {
        console.warn(`⚠️  El candado del SII de la cuenta ${clave} llevaba más de 20 minutos tomado (${uso.etiqueta}). Se libera.`);
        enUso.delete(clave);
        return null;
    }
    return uso;
};

/** Intenta tomar la cuenta. Devuelve true si quedó tomada por ti. */
export const tomarCuenta = (clave, etiqueta, quien = null) => {
    if (cuentaOcupada(clave)) return false;
    enUso.set(clave, { etiqueta, quien, desde: Date.now() });
    return true;
};

export const soltarCuenta = (clave) => enUso.delete(clave);

/** Mensaje listo para devolverle al usuario cuando la cuenta está ocupada. */
export const motivoOcupada = (uso) => {
    const quien = uso.quien ? ` (${uso.quien})` : '';
    const minutos = Math.max(1, Math.round((Date.now() - uso.desde) / 60000));
    return `esa cuenta del SII ya está en uso${quien}: ${uso.etiqueta}, hace ${minutos} min`;
};

/** Para diagnóstico: qué cuentas están ocupadas ahora mismo. */
export const cuentasEnUso = () =>
    [...enUso.entries()]
        .filter(([, uso]) => !vencido(uso))
        .map(([clave, uso]) => ({ cuenta: clave, ...uso }));

// ============================================================================
// EXTRACCIONES: ESPERAR EL TURNO EN VEZ DE FALLAR · 10-12-2026
// ----------------------------------------------------------------------------
// Pasó con A&L: a las 14:03 se lanzó «Extraer del SII» desde Contabilidad
// (septiembre a noviembre) y un minuto después la extracción del F29 de
// noviembre, las dos con la clave del mismo representante. La segunda botó la
// sesión de la primera y murió con «No element found for selector:
// #tabCompra». Ninguna de las dos pasaba por este candado.
//
// Para las extracciones no conviene el «ocupada, intenta después» de la
// emisión: quien lanza un F29 masivo no está mirando. Así que esperan su turno
// —avisando mientras esperan— sobre el MISMO registro de arriba, y por eso
// también respetan al facturador si usa la misma cuenta.
// ============================================================================

export const ESPERA_MAXIMA_MS = 20 * 60 * 1000;
const SONDEO_MS = 15 * 1000;
// Una extracción de un año pasa de los 20 minutos de EXPIRA_MS: mientras corre
// se renueva, para que nadie la dé por colgada y entre encima.
const RENOVAR_MS = 60 * 1000;

export const MENSAJE_ESPERA_AGOTADA = 'Otra extracción con la misma clave del SII lleva demasiado rato';

/** La clave de cuenta a partir de un RUT completo («12.345.678-9»). */
export const claveDeLogin = (rut) => {
    const s = String(rut || '').replace(/[^0-9kK]/g, '');
    return s ? claveDeCuenta({ DTE_RUT: s.slice(0, -1), DTE_DV: s.slice(-1) }) : null;
};

/** Quién usa la cuenta de ese RUT ahora, o null. */
export const quienUsaLaClave = (rut) => {
    const clave = claveDeLogin(rut);
    return clave ? cuentaOcupada(clave) : null;
};

/**
 * Corre `trabajo` cuando la cuenta del SII esté libre.
 * @param rut       RUT con el que se inicia sesión en el SII
 * @param etiqueta  qué es este trabajo, para decírselo al que espera
 * @param onEspera  (ocupante, msEsperados) => void · al empezar a esperar y en cada sondeo
 */
export async function conCandadoSii(rut, etiqueta, trabajo, { onEspera, esperaMaximaMs = ESPERA_MAXIMA_MS, sondeoMs = SONDEO_MS } = {}) {
    const clave = claveDeLogin(rut);
    // Sin RUT no hay qué proteger: el robot falla solo y dice por qué.
    if (!clave) return trabajo();

    const inicio = Date.now();
    let ocupante;
    while ((ocupante = cuentaOcupada(clave))) {
        const esperado = Date.now() - inicio;
        if (esperado >= esperaMaximaMs) {
            throw new Error(`${MENSAJE_ESPERA_AGOTADA} (${ocupante.etiqueta}, más de ${Math.round(esperaMaximaMs / 60000)} minutos). `
                + 'No se entró para no botarle la sesión; vuelve a intentar cuando termine.');
        }
        try { onEspera?.(ocupante, esperado); } catch { /* avisar es informativo */ }
        let reloj;
        await Promise.race([
            // Los que toman la cuenta con tomarCuenta no traen `termino`: a esos
            // se los sondea.
            ocupante.termino || new Promise(() => {}),
            new Promise(r => { reloj = setTimeout(r, Math.min(sondeoMs, esperaMaximaMs - esperado)); }),
        ]);
        clearTimeout(reloj);
    }

    // Entre la comprobación de arriba y esta línea no hay ningún `await`: nadie
    // más puede tomar la cuenta en medio.
    let liberar;
    const termino = new Promise(r => { liberar = r; });
    const mio = { etiqueta: etiqueta || 'otra extracción del SII', quien: null, desde: Date.now(), termino };
    enUso.set(clave, mio);
    const renovar = setInterval(() => { if (enUso.get(clave) === mio) mio.desde = Date.now(); }, RENOVAR_MS);
    renovar.unref?.();
    try {
        return await trabajo();
    } finally {
        clearInterval(renovar);
        if (enUso.get(clave) === mio) enUso.delete(clave);
        liberar();
    }
}
