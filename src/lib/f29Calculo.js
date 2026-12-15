// src/lib/f29Calculo.js
//
// EL CÁLCULO DEL F29 · 20-10-2026
//
// Funciones puras: reciben cifras y devuelven cifras. Las usa el servidor al
// guardar y la pantalla al editar, para que el total que uno ve mientras
// escribe sea exactamente el que se va a guardar.
//
// Reemplaza a src/components/contabilidad/scripts/revisar/calculo_f29.mjs,
// que tenía la tasa de PPM fija en 1 % para todos los clientes, no restaba el
// remanente del mes anterior y no sumaba retenciones ni impuesto único.
//
// LOS CÓDIGOS del formulario que se citan (538, 537, 504, 77, 89, 563, 115,
// 62, 151, 48, 91) se validan contra el F29 vigente antes de usarse en una
// declaración real: están en un solo lugar (LINEAS_SII) para corregirlos fácil.

const n = (v) => {
    const x = Number(v);
    return Number.isFinite(x) ? x : 0;
};
const r = (v) => Math.round(n(v));

// Los campos que se ingresan (del SII, de remuneraciones o a mano). Todo lo
// demás se calcula desde estos.
export const CAMPOS_ENTRADA_F29 = [
    'ventas_netas', 'ventas_exentas', 'debito_fiscal', 'dte_emitidos',
    'compras_netas', 'compras_exentas', 'credito_compras', 'dte_recibidos',
    'remanente_anterior', 'utm_anterior', 'utm_actual',
    'tasa_ppm', 'honorarios_brutos', 'tasa_retencion', 'impuesto_unico',
];

export const ETIQUETA_CAMPO_F29 = {
    ventas_netas: 'Ventas netas (afectas)',
    ventas_exentas: 'Ventas exentas',
    debito_fiscal: 'Débito fiscal',
    dte_emitidos: 'DTE emitidos',
    compras_netas: 'Compras netas (afectas)',
    compras_exentas: 'Compras exentas',
    credito_compras: 'IVA de compras con derecho a crédito',
    dte_recibidos: 'DTE recibidos',
    remanente_anterior: 'Remanente del mes anterior',
    utm_anterior: 'UTM del mes anterior',
    utm_actual: 'UTM del mes',
    tasa_ppm: 'Tasa PPM (%)',
    honorarios_brutos: 'Honorarios brutos recibidos',
    tasa_retencion: 'Tasa de retención (%)',
    impuesto_unico: 'Impuesto único trabajadores',
};

/**
 * Calcula el F29 desde las cifras de entrada (claves en snake_case, como la
 * tabla f29_declaracion). Devuelve solo los campos calculados.
 */
export const calcularF29 = (e = {}) => {
    // Remanente: se reajusta por la variación de la UTM entre el mes en que
    // quedó y el mes que se declara. Sin las dos UTM no se reajusta (y la
    // revisión lo avisa como alerta). El que viene de la propuesta del SII
    // (código 504) YA está reajustado: no se reajusta dos veces.
    const remAnt = r(e.remanente_anterior);
    const utmA = n(e.utm_anterior);
    const utmB = n(e.utm_actual);
    const remanenteReajustado = (remAnt > 0 && utmA > 0 && utmB > 0 && !e.remanente_ya_reajustado)
        ? r(remAnt * utmB / utmA)
        : remAnt;

    const debito = r(e.debito_fiscal);
    const creditoFiscal = r(e.credito_compras) + remanenteReajustado;
    const ivaDeterminado = debito - creditoFiscal;
    const ivaPagar = Math.max(0, ivaDeterminado);
    const remanenteSiguiente = Math.max(0, -ivaDeterminado);

    // PPM sobre los ingresos brutos del giro: ventas netas + exentas.
    const basePpm = Math.max(0, r(e.ventas_netas) + r(e.ventas_exentas));
    const tasaPpm = n(e.tasa_ppm);
    const ppm = r(basePpm * tasaPpm / 100);

    // Con las boletas de honorarios del SII, la retención es la SUMA de la de
    // cada boleta (el SII redondea boleta a boleta: Entre Planchas 11-2026,
    // brutos 5.425.906 × 15,25 % = 827.451, pero el SII dice 827.440).
    const retencion = e.retencion_boletas !== undefined && e.retencion_boletas !== null && e.retencion_boletas !== ''
        ? r(e.retencion_boletas)
        : r(n(e.honorarios_brutos) * n(e.tasa_retencion) / 100);
    const impuestoUnico = r(e.impuesto_unico);

    // ANTICIPO CAMBIO DE SUJETO (598, 15-12-2026): el IVA anticipado en compras
    // (harina, carne…) se descuenta del total. MR. PASTA 11-2026: 50.880. Hoy
    // sale de la propuesta del SII (556/598); no puede pasar del IVA a pagar.
    const anticipo = Math.min(Math.max(0, r(e.anticipo_imputar)), ivaPagar);

    const totalPagar = ivaPagar - anticipo + ppm + retencion + impuestoUnico;

    const sinMovimiento = [e.ventas_netas, e.ventas_exentas, e.debito_fiscal, e.compras_netas,
        e.compras_exentas, e.credito_compras, e.honorarios_brutos, e.impuesto_unico]
        .every(v => r(v) === 0);

    return {
        remanente_reajustado: remanenteReajustado,
        credito_fiscal: creditoFiscal,
        iva_determinado: ivaDeterminado,
        iva_pagar: ivaPagar,
        remanente_siguiente: remanenteSiguiente,
        base_ppm: basePpm,
        ppm,
        retencion_honorarios: retencion,
        anticipo_imputar: anticipo,
        total_pagar: totalPagar,
        sin_movimiento: sinMovimiento,
    };
};

/**
 * Lo que el cálculo necesita saber de DÓNDE vino una cifra (14-12-2026), y que
 * queda en `origen` de la declaración (no son columnas):
 *   honorarios_brutos.retencion   suma de la retención de las boletas del SII
 *   remanente_anterior.reajustado el remanente ya viene reajustado (504 del SII)
 *   anticipo_imputar.valor        anticipo cambio de sujeto a imputar (598 del SII)
 * Acepta `origen` en snake_case (servidor) o camelCase (pantalla). Si la cifra
 * se escribió a mano, su origen ya no trae estos datos y se calcula como antes.
 */
export const extrasDeOrigen = (origen = {}) => {
    const de = (snake, camel) => origen?.[snake] || origen?.[camel] || null;
    const hon = de('honorarios_brutos', 'honorariosBrutos');
    const rem = de('remanente_anterior', 'remanenteAnterior');
    const out = {};
    if (hon && hon.fuente !== 'manual' && hon.retencion !== undefined && hon.retencion !== null) out.retencion_boletas = n(hon.retencion);
    if (rem && rem.fuente !== 'manual' && rem.reajustado) out.remanente_ya_reajustado = true;
    const ant = de('anticipo_imputar', 'anticipoImputar');
    if (ant && ant.valor !== undefined && ant.valor !== null) out.anticipo_imputar = n(ant.valor);
    return out;
};

/**
 * Las líneas en el orden del formulario, para copiarlas al SII.
 * `d` es la declaración completa (entrada + calculados).
 */
export const lineasSii = (d = {}) => [
    { codigo: '538', glosa: 'Total débitos', valor: r(d.debito_fiscal) },
    { codigo: '504', glosa: 'Remanente de crédito fiscal mes anterior (reajustado)', valor: r(d.remanente_reajustado) },
    { codigo: '537', glosa: 'Total créditos', valor: r(d.credito_fiscal) },
    { codigo: '89',  glosa: 'IVA determinado', valor: Math.max(0, r(d.iva_determinado)) },
    { codigo: '77',  glosa: 'Remanente de crédito fiscal para el período siguiente', valor: r(d.remanente_siguiente) },
    { codigo: '563', glosa: 'Base imponible PPM (ingresos brutos)', valor: r(d.base_ppm) },
    { codigo: '115', glosa: 'Tasa PPM (%)', valor: n(d.tasa_ppm), esTasa: true },
    { codigo: '62',  glosa: 'PPM neto determinado', valor: r(d.ppm) },
    { codigo: '151', glosa: 'Retención de honorarios (2.ª categoría)', valor: r(d.retencion_honorarios) },
    { codigo: '48',  glosa: 'Impuesto único de los trabajadores', valor: r(d.impuesto_unico) },
    ...(r(d.anticipo_imputar) > 0 ? [{ codigo: '598', glosa: 'Anticipo cambio de sujeto a imputar', valor: r(d.anticipo_imputar) }] : []),
    { codigo: '91',  glosa: 'Total a pagar dentro del plazo', valor: r(d.total_pagar), total: true },
];

/**
 * Alertas de revisión. Devuelve [{ codigo, nivel: 'error'|'aviso', texto }].
 *
 * @param d         declaración ya calculada
 * @param anterior  declaración del mes anterior (o null)
 * @param ctx       { docsSinPeriodo, liquidacionesSinAprobar, trabajadores,
 *                    moroso, umbralVariacion, historial3, tasaPpmSinDato,
 *                    bajadoAMedias: fecha de la descarga si fue antes de cerrar el mes }
 */
export const alertasF29 = (d = {}, anterior = null, ctx = {}) => {
    const out = [];
    const umbral = n(ctx.umbralVariacion) || 50;

    // EL MES A MEDIAS · 04-12-2026. MR. PASTA: septiembre se bajó el día 21 y su
    // F29 quedó «Datos listos» con dos tercios de los documentos.
    if (ctx.bajadoAMedias) {
        const dia = new Date(ctx.bajadoAMedias).toLocaleDateString('es-CL', { timeZone: 'America/Santiago', day: 'numeric', month: 'long' });
        out.push({ codigo: 'mes_incompleto', nivel: 'error',
            texto: `Mes incompleto: los documentos se descargaron el ${dia}, antes de que terminara el mes. Extrae del SII de nuevo.` });
    }
    if (r(d.remanente_anterior) > 0 && (!n(d.utm_anterior) || !n(d.utm_actual))) {
        out.push({ codigo: 'utm', nivel: 'aviso',
            texto: 'Falta la UTM de uno de los dos meses: el remanente no se reajustó.' });
    }
    if (anterior && r(anterior.remanente_siguiente) !== r(d.remanente_anterior)) {
        out.push({ codigo: 'remanente', nivel: 'error',
            texto: `El remanente anterior ($${r(d.remanente_anterior).toLocaleString('es-CL')}) no calza con el que dejó el mes pasado ($${r(anterior.remanente_siguiente).toLocaleString('es-CL')}).` });
    }
    // LA TASA DEL PPM (código 115) · 17-11-2026
    // Al 17-11 ningún cliente tenía la tasa en su ficha: los 223 F29 de
    // septiembre y octubre calculaban PPM $0. Era un aviso amarillo y pasaba
    // de largo. Ahora se distinguen dos casos:
    //   · NO HAY TASA (la ficha está vacía y nadie la ingresó a mano): es un
    //     error, porque declarar así deja el PPM sin pagar.
    //   · LA TASA ES 0 A PROPÓSITO (la ficha dice 0 %, p. ej. suspensión por
    //     pérdida tributaria): queda como aviso, para que se vea.
    if (ctx.tasaPpmSinDato && r(d.base_ppm) > 0) {
        out.push({ codigo: 'ppm_falta', nivel: 'error',
            texto: 'Falta la tasa de PPM (código 115) de este cliente: el PPM quedó en $0. Cárgala en «Ficha del cliente» o escríbela en «Tasa PPM».' });
    } else if (n(d.tasa_ppm) === 0 && r(d.base_ppm) > 0) {
        out.push({ codigo: 'ppm', nivel: 'aviso', texto: 'Hay ingresos pero la tasa de PPM es 0 % (así está en la ficha del cliente).' });
    }
    if (r(d.honorarios_brutos) > 0 && n(d.tasa_retencion) === 0) {
        out.push({ codigo: 'retencion', nivel: 'error', texto: 'Hay honorarios recibidos pero la tasa de retención es 0 %.' });
    }
    if (ctx.docsSinPeriodo > 0) {
        out.push({ codigo: 'periodo', nivel: 'aviso',
            texto: `${ctx.docsSinPeriodo} documento(s) sin período tributario: se ubicaron por fecha de emisión. Vuelve a extraer del SII para confirmarlos.` });
    }
    if (ctx.trabajadores > 0 && ctx.liquidacionesSinAprobar > 0) {
        out.push({ codigo: 'liquidaciones', nivel: 'aviso',
            texto: `${ctx.liquidacionesSinAprobar} liquidación(es) del mes sin aprobar: el impuesto único puede cambiar.` });
    }
    if (ctx.moroso) {
        out.push({ codigo: 'moroso', nivel: 'aviso', texto: 'El cliente tiene honorarios impagos o el servicio suspendido.' });
    }
    if (r(d.compras_netas) > 0 && r(d.ventas_netas) === 0 && r(d.ventas_exentas) === 0) {
        out.push({ codigo: 'sin_ventas', nivel: 'aviso', texto: 'Tiene compras pero ninguna venta en el mes.' });
    }
    // Variación contra el promedio de los últimos meses (o contra el anterior).
    const base = Array.isArray(ctx.historial3) && ctx.historial3.length
        ? ctx.historial3.reduce((s, h) => s + r(h.total_pagar), 0) / ctx.historial3.length
        : (anterior ? r(anterior.total_pagar) : null);
    if (base && base > 0) {
        const variacion = ((r(d.total_pagar) - base) / base) * 100;
        if (Math.abs(variacion) >= umbral) {
            out.push({ codigo: 'variacion', nivel: 'aviso',
                texto: `El total a pagar varía ${variacion > 0 ? '+' : ''}${Math.round(variacion)} % contra el promedio de los meses anteriores.` });
        }
    }
    return out;
};

/** Resumen por tipo de documento → cifras de entrada del F29. */
export const TIPOS_NC = new Set([61, 112]);          // notas de crédito (nacional y de exportación)
export const TIPOS_ND = new Set([56, 111]);          // notas de débito
export const TIPOS_EXENTOS = new Set([34, 41, 110]); // factura exenta, boleta exenta, exportación

/**
 * Convierte filas de documentos (tipo_dte, neto, iva, total, n) en cifras del
 * F29. Las notas de crédito restan. Lo exento es lo que el total trae por sobre
 * neto + IVA (la tabla no tiene columna de exento).
 */
export const resumirDocumentos = (filas = []) => {
    let neto = 0, exento = 0, iva = 0, cantidad = 0;
    for (const f of filas) {
        const tipo = Number(f.tipo_dte);
        const signo = TIPOS_NC.has(tipo) ? -1 : 1;
        const fNeto = r(f.neto);
        const fIva = r(f.iva);
        const fTotal = r(f.total);
        // En un documento exento el SII deja el neto en 0 y el monto en el
        // total; en uno afecto, lo exento es lo que sobra del total.
        const fExento = TIPOS_EXENTOS.has(tipo)
            ? Math.max(0, fTotal - fIva)
            : Math.max(0, fTotal - fNeto - fIva);
        neto += signo * (TIPOS_EXENTOS.has(tipo) ? 0 : fNeto);
        exento += signo * fExento;
        iva += signo * fIva;
        cantidad += n(f.cantidad) || 1;
    }
    return { neto, exento, iva, cantidad };
};
