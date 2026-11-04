// LÓGICA PURA DE LOS LIBROS AUXILIARES · 28-10-2026
//
// «Necesito un módulo de auxiliares —ventas, compras, honorarios, clientes,
// proveedores, inventario, remuneraciones, activos fijos y retiros— dentro de
// una reportería en Contabilidad» (Felipe).
//
// Un libro auxiliar es el DETALLE de una cuenta de control del Mayor: la suma
// de los saldos por cliente tiene que dar el saldo de 1104-01, la de los
// proveedores el de 2116-01, la del kardex el de 1109-01, etc. Por eso cada
// auxiliar se calcula A UNA FECHA DE CORTE y trae su cuadre contra el Mayor.
//
// Vive acá, sin base ni navegador, para que el servidor y las pruebas digan lo
// mismo (qa/casos/libros-auxiliares.test.mjs).

import { diasEntre } from './cobranza.js';

// ─────────────────────────────────────────────────────────── normalización

/** RUT solo con dígitos y K: cada origen lo guarda distinto (puntos, guion, minúscula). */
export const normRut = (r) => String(r ?? '').toUpperCase().replace(/[^0-9K]/g, '');

/** Folio solo con dígitos. */
export const normFolio = (f) => String(f ?? '').replace(/[^0-9]/g, '');

/** 'AAAA-MM-DD' de un Date, un timestamp o un texto con hora. */
export const dia = (v) => {
    if (!v) return null;
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    return String(v).slice(0, 10);
};

const redondear = (n) => Math.round(Number(n) || 0);

// ─────────────────────────────────────────────────────────── tipos de documento

// Nota de crédito: resta. Factura de compra (46) y liquidación factura (43) se
// tratan como facturas. La nota de débito (56) suma.
export const TIPOS_NOTA_CREDITO = [61, 112];
export const esNotaCredito = (tipo) => TIPOS_NOTA_CREDITO.includes(Number(tipo));
export const signoDocumento = (tipo) => (esNotaCredito(tipo) ? -1 : 1);

// No generan cuenta por cobrar ni por pagar: la boleta (39/41) y el comprobante
// de pago electrónico (48, el voucher de tarjeta) son ventas AL CONTADO, y la
// guía de despacho (52) no es un cobro. Siguen en el libro de ventas/compras.
// (MR. PASTA: sin esta regla salían $62 M de «Boletas del mes» como deuda.)
export const TIPOS_SIN_CREDITO = [39, 41, 48, 52];
export const generaCredito = (tipo) => !TIPOS_SIN_CREDITO.includes(Number(tipo));

// Sin IVA: exenta (34), boleta exenta (41), y las de exportación (110-112).
const TIPOS_EXENTOS = [34, 41, 110, 111, 112];
export const esExento = (tipo) => TIPOS_EXENTOS.includes(Number(tipo));

export const NOMBRE_DTE = {
    33: 'Factura', 34: 'Factura exenta', 39: 'Boleta', 41: 'Boleta exenta',
    43: 'Liquidación factura', 46: 'Factura de compra', 48: 'Comprobante pago electrónico',
    52: 'Guía de despacho', 56: 'Nota de débito', 61: 'Nota de crédito',
    110: 'Factura exportación', 111: 'ND exportación', 112: 'NC exportación',
};

/**
 * Montos de un documento con su signo. La nota de crédito sale en negativo, así
 * cualquier suma de un libro ya viene neta de devoluciones.
 * (Sumar documentos sin restar las NC infló las ventas un 14% en julio 2026.)
 */
export const montosDocumento = (d) => {
    const s = signoDocumento(d.tipoDte);
    const neto = Number(d.neto) || 0;
    const iva = esExento(d.tipoDte) ? 0 : (d.iva !== null && d.iva !== undefined && d.iva !== '' ? Number(d.iva) || 0 : Math.round(neto * 0.19));
    const total = Number(d.total) || (neto + iva);
    return {
        afecto: esExento(d.tipoDte) ? 0 : s * neto,
        exento: esExento(d.tipoDte) ? s * total : 0,
        iva: s * iva,
        total: s * total,
    };
};

// ─────────────────────────────────────────────────────────── antigüedad de saldos

// Antigüedad desde la EMISIÓN. Los documentos del SII no traen vencimiento, y
// suponer uno («30 días») inventaría morosidad que el cliente no pactó. La
// antigüedad desde la emisión es lo que pide una circularización de auditoría.
export const TRAMOS_ANTIGUEDAD = [
    { id: '0-30', desde: 0, hasta: 30, label: '0 a 30 días' },
    { id: '31-60', desde: 31, hasta: 60, label: '31 a 60 días' },
    { id: '61-90', desde: 61, hasta: 90, label: '61 a 90 días' },
    { id: '91-180', desde: 91, hasta: 180, label: '91 a 180 días' },
    { id: '180+', desde: 181, hasta: Infinity, label: 'Más de 180 días' },
];

export const tramoAntiguedad = (dias) => {
    const d = Math.max(0, Number(dias) || 0);
    return TRAMOS_ANTIGUEDAD.find((t) => d >= t.desde && d <= t.hasta).id;
};

const tramosVacios = () => Object.fromEntries(TRAMOS_ANTIGUEDAD.map((t) => [t.id, 0]));

// ─────────────────────────────────────────────────────────── partidas abiertas

/**
 * Auxiliar de clientes (cuentas por cobrar) o de proveedores (por pagar).
 *
 * documentos: [{ id, tipoDte, folio, rut, nombre, fecha, neto, iva, total, folioRef?, tipoDteRef? }]
 * pagos:      [{ rut?, folio?, tipoDte?, monto?, liquida?, fecha, origen }]
 *             `liquida: true` = el pago salda el documento entero (un cobro del
 *             mes marcado PAGADA no guarda el monto, guarda que se pagó).
 * corte:      'AAAA-MM-DD'. Solo cuenta lo emitido y pagado hasta ese día.
 *
 * Reglas:
 *  1. El pago se aplica al documento por FOLIO + RUT (+ tipo si lo trae). Por
 *     folio a secas no: dos proveedores pueden tener la misma factura 1520, y
 *     los folios de las NC son otra serie que choca con los de las facturas.
 *  2. Un pago sin RUT se aplica solo si su folio calza con UN único documento;
 *     si calza con varios queda como «pago sin documento» (ambiguo), a la vista.
 *  3. Lo pagado de más, y lo pagado sin documento, queda como saldo a favor
 *     del RUT (un anticipo), no se pierde.
 *  4. Una NC que dice a qué documento afecta, le descuenta a ese documento;
 *     una que no lo dice queda como partida negativa del mismo RUT.
 */
export const partidasAbiertas = ({ documentos = [], pagos = [], corte }) => {
    const enCorte = (f) => !corte || (dia(f) && dia(f) <= corte);

    const partidas = documentos
        .filter((d) => enCorte(d.fecha) && generaCredito(d.tipoDte))
        .map((d) => {
            const m = montosDocumento(d);
            return {
                id: d.id, tipoDte: Number(d.tipoDte), folio: normFolio(d.folio),
                rut: normRut(d.rut), nombre: d.nombre || '', fecha: dia(d.fecha),
                folioRef: d.folioRef ? normFolio(d.folioRef) : null,
                tipoDteRef: d.tipoDteRef ? Number(d.tipoDteRef) : null,
                total: m.total, notas: 0, pagado: 0, saldo: m.total, origenPago: [],
            };
        });

    // 4 · NC con referencia → descuenta al documento que anula o corrige.
    const facturaDe = (rut, folio, tipo) =>
        partidas.find((p) => !esNotaCredito(p.tipoDte) && p.folio === folio && (!tipo || p.tipoDte === tipo) && (!rut || p.rut === rut));
    for (const nc of partidas.filter((p) => esNotaCredito(p.tipoDte) && p.folioRef)) {
        const f = facturaDe(nc.rut, nc.folioRef, nc.tipoDteRef);
        if (!f) continue;
        f.notas += nc.total;          // negativo
        f.saldo += nc.total;
        nc.aplicadaA = f.folio;
        nc.saldo = 0;
    }

    // 1-2 · Pagos. Primero los de monto (caja, abonos), después los que liquidan.
    const sinDocumento = [];
    const ordenados = pagos.filter((p) => enCorte(p.fecha))
        .sort((a, b) => (a.liquida ? 1 : 0) - (b.liquida ? 1 : 0));
    for (const pg of ordenados) {
        const folio = normFolio(pg.folio);
        const rut = normRut(pg.rut);
        const tipo = pg.tipoDte ? Number(pg.tipoDte) : null;
        const candidatos = folio
            ? partidas.filter((p) => !esNotaCredito(p.tipoDte) && p.folio === folio
                && (!tipo || p.tipoDte === tipo) && (!rut || p.rut === rut))
            : [];
        if (candidatos.length !== 1) {
            if (!pg.liquida && Number(pg.monto) > 0) {
                sinDocumento.push({ ...pg, rut, folio, motivo: candidatos.length > 1 ? 'ambiguo' : 'sin documento' });
            }
            continue;
        }
        const p = candidatos[0];
        const monto = pg.liquida ? Math.max(0, p.saldo) : Number(pg.monto) || 0;
        if (!monto) continue;
        p.pagado += monto;
        p.saldo -= monto;
        p.origenPago.push(pg.origen || 'caja');
    }

    // 3 · Saldo negativo en una factura → el exceso pasa a saldo a favor del
    // mismo RUT, con su causa. Son dos cosas distintas y se dicen distinto: una
    // NC que excede la factura suele ser una NC DUPLICADA (la 1472 de la firma
    // tiene dos, la 127 y la 128); lo pagado de más es plata que entró de más.
    const anticipos = [];
    for (const p of partidas) {
        if (p.saldo < -1 && !esNotaCredito(p.tipoDte)) {
            const porNotas = p.total + p.notas < -1;
            anticipos.push({
                rut: p.rut, nombre: p.nombre, monto: -p.saldo, fecha: p.fecha,
                causa: porNotas ? 'notas' : 'pago',
                motivo: porNotas ? `notas de crédito exceden el folio ${p.folio}` : `pagado de más en folio ${p.folio}`,
            });
            if (porNotas) { p.notas -= p.saldo; } else { p.pagado += p.saldo; }
            p.saldo = 0;
        }
    }
    for (const s of sinDocumento) {
        anticipos.push({ rut: s.rut, nombre: s.nombre || '', monto: Number(s.monto) || 0, fecha: dia(s.fecha), causa: 'pago', motivo: s.motivo + (s.folio ? ` (folio ${s.folio})` : '') });
    }

    for (const p of partidas) {
        p.saldo = redondear(p.saldo);
        p.dias = corte && p.fecha ? Math.max(0, diasEntre(p.fecha, corte)) : 0;
        p.tramo = tramoAntiguedad(p.dias);
        p.estado = Math.abs(p.saldo) <= 1 ? 'saldada' : p.pagado > 0 || p.notas < 0 ? 'parcial' : (p.saldo < 0 ? 'a favor' : 'pendiente');
        p.origenPago = [...new Set(p.origenPago)];
    }

    return { partidas, anticipos, ...resumirPorRut(partidas, anticipos) };
};

/** Saldo por RUT con su antigüedad, y el total por tramo. */
export const resumirPorRut = (partidas, anticipos = []) => {
    const porRut = new Map();
    const fila = (rut, nombre) => {
        if (!porRut.has(rut)) porRut.set(rut, { rut, nombre, documentos: 0, abiertos: 0, total: 0, pagado: 0, anticipos: 0, saldo: 0, tramos: tramosVacios(), maxDias: 0 });
        const f = porRut.get(rut);
        if (!f.nombre && nombre) f.nombre = nombre;
        return f;
    };
    const tramos = tramosVacios();
    for (const p of partidas) {
        const f = fila(p.rut, p.nombre);
        f.documentos += 1;
        f.total += p.total;
        f.pagado += p.pagado;
        if (Math.abs(p.saldo) > 1) {
            f.abiertos += 1;
            f.saldo += p.saldo;
            f.tramos[p.tramo] += p.saldo;
            tramos[p.tramo] += p.saldo;
            if (p.saldo > 0) f.maxDias = Math.max(f.maxDias, p.dias);
        }
    }
    for (const a of anticipos) {
        const f = fila(a.rut, a.nombre);
        f.anticipos += a.monto;
        f.saldo -= a.monto;
    }
    const filas = [...porRut.values()].sort((a, b) => b.saldo - a.saldo);
    const totales = filas.reduce((t, f) => ({
        documentos: t.documentos + f.documentos, abiertos: t.abiertos + f.abiertos,
        total: t.total + f.total, pagado: t.pagado + f.pagado,
        anticipos: t.anticipos + f.anticipos, saldo: t.saldo + f.saldo,
    }), { documentos: 0, abiertos: 0, total: 0, pagado: 0, anticipos: 0, saldo: 0 });
    return { porRut: filas, tramos, totales };
};

// ─────────────────────────────────────────────────────────── libro de ventas / compras

/**
 * Auxiliar de un libro (ventas o compras) en un período: por contraparte y por
 * mes, con las NC ya restadas.
 */
export const resumenLibro = (documentos = [], { desde, hasta } = {}) => {
    const dentro = documentos.filter((d) => {
        const f = dia(d.fecha);
        return f && (!desde || f >= desde) && (!hasta || f <= hasta);
    });
    const porRut = new Map();
    const porMes = new Map();
    const totales = { documentos: 0, notasCredito: 0, afecto: 0, exento: 0, iva: 0, total: 0 };
    for (const d of dentro) {
        const m = montosDocumento(d);
        const rut = normRut(d.rut);
        if (!porRut.has(rut)) porRut.set(rut, { rut, nombre: d.nombre || '', documentos: 0, notasCredito: 0, afecto: 0, exento: 0, iva: 0, total: 0, ultimo: null });
        const f = porRut.get(rut);
        const mes = dia(d.fecha).slice(0, 7);
        if (!porMes.has(mes)) porMes.set(mes, { mes, documentos: 0, afecto: 0, exento: 0, iva: 0, total: 0 });
        const pm = porMes.get(mes);
        for (const t of [f, pm, totales]) {
            t.documentos += 1;
            t.afecto += m.afecto; t.exento += m.exento; t.iva += m.iva; t.total += m.total;
        }
        if (esNotaCredito(d.tipoDte)) { f.notasCredito += 1; totales.notasCredito += 1; }
        if (!f.ultimo || dia(d.fecha) > f.ultimo) f.ultimo = dia(d.fecha);
    }
    return {
        porRut: [...porRut.values()].sort((a, b) => b.total - a.total),
        porMes: [...porMes.values()].sort((a, b) => a.mes.localeCompare(b.mes)),
        totales,
    };
};

// ─────────────────────────────────────────────────────────── honorarios

/**
 * Retención de una boleta de honorarios. La tasa es la del AÑO de la boleta
 * (Ley 21.133: 13,75% en 2024 → 17% en 2028; en la base: parametro_tributario_anual).
 * Redondeo al peso, como lo calcula el SII en la BHE.
 */
export const calcularRetencion = (bruto, tasa) => {
    const b = redondear(bruto);
    const retencion = Math.round(b * (Number(tasa) || 0) / 100);
    return { bruto: b, retencion, liquido: b - retencion };
};

// ─────────────────────────────────────────────────────────── asientos

// Las cuentas de los asientos que nacen de un auxiliar. Mismas cuentas de control
// contra las que cuadra cada libro: si difirieran, el asiento no arreglaría el cuadre.
export const CTA_GASTO_HONORARIOS = '4201-02';
export const CTA_RETENCION = '2108-04';
export const CTA_HONORARIOS_POR_PAGAR = '2105-04';
export const CTA_RETIRO = { retiro: '1111-01', reinversion: '1111-02' };

/** Devengo de la boleta: el gasto es el bruto; se debe la retención al SII y el líquido al prestador. */
export const lineasHonorario = ({ bruto, retencion, liquido }) => [
    { cuenta: CTA_GASTO_HONORARIOS, debe: bruto, haber: 0 },
    { cuenta: CTA_RETENCION, debe: 0, haber: retencion },
    { cuenta: CTA_HONORARIOS_POR_PAGAR, debe: 0, haber: liquido },
].filter((l) => l.debe || l.haber);          // una tasa 0% no deja una línea en cero

/** Pago de la boleta: se paga el líquido; la retención se salda aparte, con el F29. */
export const lineasPagoHonorario = ({ liquido, ctaDinero }) => [
    { cuenta: CTA_HONORARIOS_POR_PAGAR, debe: liquido, haber: 0 },
    { cuenta: ctaDinero, debe: 0, haber: liquido },
];

export const lineasRetiro = ({ monto, tipo, ctaDinero }) => [
    { cuenta: CTA_RETIRO[tipo] || CTA_RETIRO.retiro, debe: monto, haber: 0 },
    { cuenta: ctaDinero, debe: 0, haber: monto },
];

// ─────────────────────────────────────────────────────────── activo fijo

const mesIndice = (f) => Number(f.slice(0, 4)) * 12 + Number(f.slice(5, 7)) - 1;

/**
 * Vida útil en meses. Acelerada = un tercio de la normal, despreciando la
 * fracción de año y nunca menos de 1 año (art. 31 N°5 LIR).
 */
export const vidaUtilMeses = ({ vidaUtilAnios, metodo = 'normal' }) => {
    const anios = Number(vidaUtilAnios) || 0;
    if (metodo === 'sin' || anios <= 0) return 0;
    if (metodo === 'acelerada') return Math.max(1, Math.floor(anios / 3)) * 12;
    return Math.round(anios * 12);
};

/**
 * Depreciación lineal de un bien a la fecha de corte.
 *
 * Supuesto que va escrito en la pantalla: se deprecia por MESES DE USO, desde
 * el mes de adquisición inclusive hasta el mes de corte (o de baja) inclusive.
 * Sin corrección monetaria: las Pro Pyme (14 D) no la aplican, y para el
 * régimen general es un ajuste aparte.
 */
export const depreciacionActivo = (a, corte) => {
    const valor = Number(a.valorAdquisicion) || 0;
    const residual = Number(a.valorResidual ?? 1) || 0;
    const depreciable = Math.max(0, valor - residual);
    const vida = vidaUtilMeses(a);
    const adq = dia(a.fechaAdquisicion);
    const baja = dia(a.fechaBaja);
    const vacio = { mesesUso: 0, vidaMeses: vida, cuotaMensual: 0, depEjercicio: 0, depAcumulada: 0, valorLibro: valor, vigente: false };
    if (!adq || !corte || adq > corte) return vacio;

    const fin = baja && baja <= corte ? baja : corte;
    const cuota = vida ? depreciable / vida : 0;
    const acumuladaHasta = (f) => {
        if (!vida || f < adq) return 0;
        const meses = Math.min(vida, mesIndice(f) - mesIndice(adq) + 1);
        return Math.min(depreciable, Math.round(cuota * meses));
    };
    const acumulada = acumuladaHasta(fin);
    const cierreAnterior = `${Number(corte.slice(0, 4)) - 1}-12-31`;
    const mesesUso = Math.max(0, mesIndice(fin) - mesIndice(adq) + 1);
    const dadoDeBaja = !!(baja && baja <= corte);
    return {
        mesesUso: vida ? Math.min(vida, mesesUso) : mesesUso,
        vidaMeses: vida,
        cuotaMensual: Math.round(cuota),
        depEjercicio: acumulada - acumuladaHasta(cierreAnterior),
        depAcumulada: acumulada,
        // Dado de baja: sale del activo, su valor libro ya no está en el balance.
        valorLibro: dadoDeBaja ? 0 : valor - acumulada,
        vigente: !dadoDeBaja,
        dadoDeBaja,
    };
};

// ─────────────────────────────────────────────────────────── inventario (kardex)

/**
 * Kardex a COSTO PROMEDIO PONDERADO (uno de los dos métodos que acepta el SII
 * para existencias, art. 30 y 41 LIR; el otro es FIFO).
 *
 *   entrada → suma cantidad y valor; el promedio se recalcula.
 *   salida  → sale al promedio vigente; el promedio no cambia.
 *   ajuste  → cantidad + o −, al promedio vigente (diferencia de toma de inventario).
 *
 * Una salida mayor que el saldo no se bloquea —el kardex refleja lo que se
 * registró— pero queda marcada: stock negativo es un hallazgo, no un número.
 */
export const kardex = (movimientos = [], corte = null) => {
    const ordenados = movimientos
        .filter((m) => !corte || dia(m.fecha) <= corte)
        .slice()
        .sort((a, b) => dia(a.fecha).localeCompare(dia(b.fecha)) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
    let cantidad = 0;
    let valor = 0;
    let negativo = false;
    const filas = ordenados.map((m) => {
        const q = Number(m.cantidad) || 0;
        const promedioAntes = cantidad > 0 ? valor / cantidad : 0;
        let entra = 0, sale = 0, costo = 0;
        if (m.tipo === 'entrada' || (m.tipo === 'ajuste' && q > 0)) {
            costo = m.tipo === 'entrada' ? Number(m.costoUnitario) || 0 : promedioAntes;
            entra = q;
            cantidad += q;
            valor += q * costo;
        } else {
            const qs = Math.abs(q);
            costo = promedioAntes;
            sale = qs;
            cantidad -= qs;
            valor -= qs * costo;
        }
        if (cantidad < -1e-9) negativo = true;
        if (Math.abs(cantidad) < 1e-9) { cantidad = 0; valor = 0; }
        return {
            id: m.id, fecha: dia(m.fecha), tipo: m.tipo, documento: m.documento || '', glosa: m.glosa || '',
            entrada: entra, salida: sale, costoUnitario: Math.round(costo * 100) / 100,
            valorMovimiento: Math.round((entra || sale) * costo) * (sale ? -1 : 1),
            saldoCantidad: Math.round(cantidad * 1000) / 1000,
            saldoValor: Math.round(valor),
            costoPromedio: cantidad > 0 ? Math.round((valor / cantidad) * 100) / 100 : 0,
        };
    });
    return { filas, cantidad: Math.round(cantidad * 1000) / 1000, valor: Math.round(valor), costoPromedio: cantidad > 0 ? Math.round((valor / cantidad) * 100) / 100 : 0, stockNegativo: negativo };
};

// ─────────────────────────────────────────────────────────── remuneraciones

// Columnas del libro de remuneraciones a partir del detalle de la liquidación
// (códigos de rem_concepto).
const COLUMNA_REM = { '200': 'afp', '201': 'salud', '202': 'salud', '205': 'impuestoUnico', AFC: 'cesantia' };

export const columnasLiquidacion = (detalle = []) => {
    const c = { afp: 0, salud: 0, cesantia: 0, impuestoUnico: 0, otrosDescuentos: 0 };
    for (const d of detalle) {
        if (d.naturaleza !== 'DESCUENTO') continue;
        const col = COLUMNA_REM[String(d.codigo)] || 'otrosDescuentos';
        c[col] += Number(d.monto) || 0;
    }
    return c;
};

// ─────────────────────────────────────────────────────────── cuadre con el Mayor

/** Diferencia entre el auxiliar y su cuenta de control. Cuadra con tolerancia de $1 por redondeo. */
export const cuadre = (saldoMayor, saldoAuxiliar) => {
    const m = redondear(saldoMayor);
    const a = redondear(saldoAuxiliar);
    return { saldoMayor: m, saldoAuxiliar: a, diferencia: a - m, cuadra: Math.abs(a - m) <= 1 };
};
