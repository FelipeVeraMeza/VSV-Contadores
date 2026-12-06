// =============================================================================
// LA CARTOLA COMO LA LEE UN CONTADOR · 07-10-2026
// -----------------------------------------------------------------------------
// Puras, sin base ni navegador: las usan el servidor (al guardar), la pantalla
// de Bancos (al mostrar) y las pruebas (qa/casos/cuentas-bancarias.test.mjs).
//
// 1. EL ORDEN DEL DÍA. El banco entrega los movimientos de un mismo día en
//    cualquier orden (la cartola BCI del 29-05 trae 8 filas revueltas), así que
//    «el saldo de la última fila» no es el saldo del día. Pero cada fila trae el
//    saldo DESPUÉS de ella: saldo − abono + cargo es el saldo de ANTES. Encadenar
//    «el antes de una = el después de la anterior» da el orden verdadero.
//
// 2. LA CUADRATURA. Saldo inicial + abonos − cargos = saldo final. Si no cuadra,
//    o si la cadena se corta (el «antes» de una fila no es el «después» de
//    ninguna), falta un movimiento en la cartola: es lo primero que revisa un
//    contador antes de conciliar.
//
// 3. LEER EL EXCEL DE CUALQUIER BANCO. El lector buscaba las columnas exactas
//    de la cartola BCI (FECHA, MOVIMIENTO, N DOCUMENTO…). Santander, Chile,
//    Estado, Itaú y Scotiabank las llaman distinto (Descripción, Detalle, Glosa,
//    Cargos, Abonos, Depósitos, Giros, Monto con signo…).
// =============================================================================

const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
};
const redondo = (n) => Math.round(n * 100) / 100;
const igual = (a, b) => Math.abs(a - b) < 0.5;

// El saldo que había justo antes de este movimiento.
export const saldoPrevio = (m) => redondo(num(m.saldo) - num(m.abono) + num(m.cargo));

// Un camino que use TODAS las filas, cada una partiendo del saldo en que dejó
// la anterior. Con vueltas atrás: el 11-05 el saldo pasa por $871 tres veces
// (abono de 13.000 y cargo de 13.000 el mismo día) y la primera fila que
// «calza» no siempre es la buena. Las filas de un día son pocas; el tope de
// pasos evita que un día raro se coma el navegador.
const camino = (quedan, actual, pasos) => {
    if (!quedan.length) return [];
    if (++pasos.n > 20000) return null;
    const probadas = new Set();
    for (const m of quedan) {
        if (!igual(saldoPrevio(m), actual)) continue;
        const llave = `${num(m.cargo)}|${num(m.abono)}|${num(m.saldo)}`;
        if (probadas.has(llave)) continue;      // dos filas idénticas: probar una basta
        probadas.add(llave);
        const resto = camino(quedan.filter((x) => x !== m), num(m.saldo), pasos);
        if (resto) return [m, ...resto];
    }
    return null;
};

// Ordena las filas de UN día. `saldoAnterior` es el cierre del día previo (o
// null si no se conoce). Cuando no hay cómo encadenar (falta una fila), las
// ordena lo mejor posible: nunca pierde ni duplica una.
export const ordenarDia = (movs, saldoAnterior = null) => {
    if (movs.length <= 1) return [...movs];
    const pasos = { n: 0 };
    // 1. Partiendo del cierre del día anterior.
    if (saldoAnterior !== null) {
        const r = camino(movs, saldoAnterior, pasos);
        if (r) return r;
    }
    // 2. Sin cierre que sirva: probar como primera las filas cuyo «antes» no es
    //    el «después» de ninguna otra del día, y después cualquiera.
    const sinAntecesor = movs.filter((m) => !movs.some((o) => o !== m && igual(num(o.saldo), saldoPrevio(m))));
    for (const inicio of [...sinAntecesor, ...movs.filter((m) => !sinAntecesor.includes(m))]) {
        const r = camino(movs, saldoPrevio(inicio), pasos);
        if (r) return r;
        if (pasos.n > 20000) break;
    }
    // 3. No hay camino completo: encadenar mientras se pueda y seguir.
    const quedan = [...movs];
    const orden = [];
    let previo = saldoAnterior;
    if (previo === null || !quedan.some((m) => igual(saldoPrevio(m), previo))) {
        previo = sinAntecesor[0] ? saldoPrevio(sinAntecesor[0]) : null;
    }
    while (quedan.length) {
        const i = previo === null ? -1 : quedan.findIndex((m) => igual(saldoPrevio(m), previo));
        const siguiente = i >= 0 ? quedan.splice(i, 1)[0] : quedan.shift();
        orden.push(siguiente);
        previo = num(siguiente.saldo);
    }
    return orden;
};

const fechaDe = (m) => String(m.fecha || '').slice(0, 10);

// Toda la cartola, del más antiguo al más nuevo, con el orden real dentro de
// cada día.
export const ordenarCartola = (movs = []) => {
    const porDia = new Map();
    for (const m of movs) {
        const f = fechaDe(m);
        if (!porDia.has(f)) porDia.set(f, []);
        porDia.get(f).push(m);
    }
    const dias = [...porDia.keys()].sort();
    const salida = [];
    let cierre = null;
    for (const d of dias) {
        const delDia = ordenarDia(porDia.get(d), cierre);
        salida.push(...delDia);
        cierre = num(delDia[delDia.length - 1].saldo);
    }
    return salida;
};

// El resumen de un período (un mes, normalmente) a partir de sus movimientos.
// Los movimientos pueden venir en cualquier orden.
//   saldoInicial / saldoFinal: los del banco.
//   cuadra: saldo inicial + abonos − cargos = saldo final.
//   cortes: filas cuyo saldo de antes no calza con la anterior → falta algo.
export const resumenDelPeriodo = (movs = [], { saldoAnterior = null } = {}) => {
    if (!movs.length) {
        return { movimientos: 0, abonos: 0, cargos: 0, saldoInicial: saldoAnterior, saldoFinal: saldoAnterior, cuadra: true, diferencia: 0, cortes: [] };
    }
    const orden = ordenarCartola(movs);
    const abonos = redondo(orden.reduce((s, m) => s + num(m.abono), 0));
    const cargos = redondo(orden.reduce((s, m) => s + num(m.cargo), 0));
    const saldoInicial = saldoPrevio(orden[0]);
    const saldoFinal = num(orden[orden.length - 1].saldo);
    const cortes = [];
    if (saldoAnterior !== null && !igual(saldoAnterior, saldoInicial)) {
        cortes.push({ id: orden[0].id, fecha: fechaDe(orden[0]), esperado: saldoAnterior, encontrado: saldoInicial });
    }
    for (let i = 1; i < orden.length; i++) {
        const esperado = num(orden[i - 1].saldo);
        const encontrado = saldoPrevio(orden[i]);
        if (!igual(esperado, encontrado)) cortes.push({ id: orden[i].id, fecha: fechaDe(orden[i]), esperado, encontrado });
    }
    const diferencia = redondo(saldoInicial + abonos - cargos - saldoFinal);
    return {
        movimientos: orden.length, abonos, cargos, saldoInicial, saldoFinal,
        cuadra: igual(diferencia, 0) && cortes.length === 0, diferencia, cortes,
    };
};

// «2026-05» de una fecha AAAA-MM-DD.
export const mesDeFecha = (fecha) => fechaDe({ fecha }).slice(0, 7);

// Resumen mes a mes, del más nuevo al más antiguo, encadenando el cierre de un
// mes con la apertura del siguiente (un corte ahí = falta un tramo de cartola).
export const resumenPorMes = (movs = []) => {
    const meses = new Map();
    for (const m of ordenarCartola(movs)) {
        const k = mesDeFecha(m.fecha);
        if (!/^\d{4}-\d{2}$/.test(k)) continue;
        if (!meses.has(k)) meses.set(k, []);
        meses.get(k).push(m);
    }
    const claves = [...meses.keys()].sort();
    const salida = [];
    let cierre = null;
    let anterior = null;
    for (const k of claves) {
        const r = resumenDelPeriodo(meses.get(k), { saldoAnterior: cierre });
        // HUECO DE MESES · 30-11-2026: la cartola de la oficina iba de mayo a
        // noviembre sin junio-octubre, y noviembre decía «1 corte · falta un
        // movimiento de $234.034». No falta UN movimiento: faltan cinco meses.
        // Si entre el mes anterior con cartola y este hay meses vacíos, el corte
        // de la apertura se marca como hueco y se dice qué meses faltan.
        const faltan = anterior ? mesesEntre(anterior, k) : [];
        if (faltan.length && r.cortes[0] && r.cortes[0].id === ordenarCartola(meses.get(k))[0]?.id) {
            r.cortes[0] = { ...r.cortes[0], hueco: true, faltan };
        }
        const internos = r.cortes.filter((c) => !c.hueco);
        salida.push({
            mes: k, ...r, faltan,
            // El mes cuadra por dentro (inicial + abonos − cargos = final, sin
            // cortes entre sus filas) aunque falten los meses de antes.
            cuadraMes: igual(r.diferencia, 0) && internos.length === 0,
        });
        cierre = r.saldoFinal;
        anterior = k;
    }
    return salida.reverse();
};

// Los meses AAAA-MM estrictamente entre `desde` y `hasta` ('2026-05', '2026-11' → jun a oct).
export const mesesEntre = (desde, hasta) => {
    const out = [];
    let [a, m] = desde.split('-').map(Number);
    for (;;) {
        m += 1;
        if (m > 12) { m = 1; a += 1; }
        const k = `${a}-${String(m).padStart(2, '0')}`;
        if (k >= hasta) break;
        out.push(k);
    }
    return out;
};

// -----------------------------------------------------------------------------
// ANTI-DUPLICADOS
// -----------------------------------------------------------------------------
// La huella de un movimiento: fecha, glosa, cargo, abono y saldo. La glosa se
// compara SIN mayúsculas, tildes ni espacios repetidos: abril-2026 entró dos
// veces (Excel en MAYÚSCULAS + robot en minúsculas) porque «ABONO CUENTA BCI» y
// «Abono Cuenta BCI» parecían distintos. El saldo hace que dos transferencias
// iguales del mismo día no se confundan (cada una deja un saldo distinto).
export const glosaNormalizada = (t) => String(t ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase().replace(/\s+/g, ' ').trim();
export const huellaMovimiento = (m) => [
    fechaDe(m), glosaNormalizada(m.descripcion),
    num(m.cargo), num(m.abono), num(m.saldo),
].join('|');

// Separa los candidatos nuevos de los que ya están (o que vienen repetidos en
// el mismo archivo).
export const separarNuevos = (existentes = [], candidatos = []) => {
    const vistas = new Set(existentes.map(huellaMovimiento));
    const nuevos = [];
    let duplicados = 0;
    for (const m of candidatos) {
        const h = huellaMovimiento(m);
        if (vistas.has(h)) { duplicados++; continue; }
        vistas.add(h);
        nuevos.push(m);
    }
    return { nuevos, duplicados };
};

// -----------------------------------------------------------------------------
// EL MES EN CURSO SE LEE VARIAS VECES AL DÍA · 04-12-2026
// -----------------------------------------------------------------------------
// «Movimientos desde Última Cartola» cambia de un día para otro: hoy una
// transferencia dice «Abono Trf Desde Otro Banco en Linea» (documento 1117) y
// mañana «TRANSFER DE INVERSIONES M» con su número propio, y el orden del día
// (y con él el saldo de cada fila) también cambia. La huella con glosa y saldo
// la tomaría por nueva en cada lectura. Estas filas se marcan con la oficina
// «En línea» y se ACTUALIZAN —mismo id, así no se pierde la conciliación— hasta
// que llega la cartola cerrada del banco y quedan definitivas.
export const EN_LINEA = 'En línea';
export const esProvisorio = (m) => m.oficina === EN_LINEA;

const docLimpio = (d) => String(d ?? '').replace(/\D/g, '').replace(/^0+/, '');
// 0, 1116, 1117…: códigos del banco mientras no asigna el número real.
const docReal = (d) => docLimpio(d).length >= 6;
const llaveMonto = (m) => `${num(m.cargo)}|${num(m.abono)}`;
const diasEntre = (a, b) => Math.abs(new Date(`${fechaDe(a)}T12:00:00Z`) - new Date(`${fechaDe(b)}T12:00:00Z`)) / 86400000;

/**
 * Cruza lo leído con lo guardado en la cuenta.
 *   `cierre` ('AAAA-MM-DD'): fecha de la última cartola cerrada, cuando lo leído
 *   es el período en curso completo. Sin él, lo leído es una cartola definitiva
 *   (o un Excel) y solo puede reemplazar filas «En línea».
 * Devuelve { nuevos, cambios: [{ id, ...fila }], duplicados, sobrantes }.
 *   sobrantes: filas «En línea» del período que el banco ya no muestra (no se
 *   borran: se avisan).
 */
export const fusionarCartola = (existentes = [], leidos = [], { cierre = null } = {}) => {
    const porHuella = new Map(existentes.map((m) => [huellaMovimiento(m), m]));
    const usados = new Set();
    const vistas = new Set();
    let duplicados = 0;
    let quedan = [];
    for (const m of leidos) {
        const h = huellaMovimiento(m);
        if (vistas.has(h)) { duplicados++; continue; }
        vistas.add(h);
        const igualito = porHuella.get(h);
        // Una fila «En línea» idéntica sigue su camino: puede haber que
        // completarle el documento o dejarla definitiva.
        if (igualito && !esProvisorio(igualito)) { usados.add(igualito); duplicados++; continue; }
        quedan.push(m);
    }
    const ultima = leidos.reduce((x, m) => (fechaDe(m) > x ? fechaDe(m) : x), '');
    const libres = existentes.filter((m) => !usados.has(m)
        && (cierre ? fechaDe(m) > cierre : esProvisorio(m) && fechaDe(m) <= ultima));

    const pareja = new Map();
    const pasada = (calza) => {
        quedan = quedan.filter((m) => {
            const e = libres.find((x) => !usados.has(x) && llaveMonto(x) === llaveMonto(m) && calza(x, m));
            if (!e) return true;
            usados.add(e);
            pareja.set(m, e);
            return false;
        });
    };
    const mismoDia = (x, m) => fechaDe(x) === fechaDe(m);
    // De lo más seguro a lo menos: el número del banco, la misma glosa, una que
    // todavía no tenía número, cualquiera del día, y una sin número que cambió
    // de fecha (lo de después de las 14:00 pasa al día hábil siguiente).
    pasada((x, m) => mismoDia(x, m) && docReal(m.documento) && docLimpio(x.documento) === docLimpio(m.documento));
    pasada((x, m) => mismoDia(x, m) && glosaNormalizada(x.descripcion) === glosaNormalizada(m.descripcion));
    pasada((x, m) => mismoDia(x, m) && !docReal(x.documento));
    pasada(mismoDia);
    pasada((x, m) => esProvisorio(x) && !docReal(x.documento) && diasEntre(x, m) <= 4);

    const cambios = [];
    for (const [m, e] of pareja) {
        const igualTodo = huellaMovimiento(m) === huellaMovimiento(e)
            && docLimpio(m.documento) === docLimpio(e.documento) && (m.oficina || '') === (e.oficina || '');
        if (igualTodo || !esProvisorio(e)) { duplicados++; continue; }
        cambios.push({ ...m, id: e.id });
    }
    const sobrantes = libres.filter((x) => esProvisorio(x) && !usados.has(x)
        && (cierre || fechaDe(x) >= leidos.reduce((y, m) => (fechaDe(m) < y ? fechaDe(m) : y), '9999')));
    return { nuevos: quedan, cambios, duplicados, sobrantes };
};

// Los movimientos ya guardados que repiten a otro (los de abril). Devuelve los
// ids «sobrantes» para marcarlos en pantalla y dejarlos fuera de los totales;
// no borra nada. De cada grupo se queda la fila ya conciliada (o ignorada) y,
// si ninguna lo está, la del robot (glosa con minúsculas) — el mismo criterio
// de src/DatabaseThings/pendientes/2026-10-07_cartola_duplicados_abril.sql.
const preferencia = (m) => ((m.estado && m.estado !== 'PENDIENTE') ? 2 : 0)
    + (String(m.descripcion ?? '') !== String(m.descripcion ?? '').toUpperCase() ? 1 : 0);
export const duplicadosProbables = (movs = []) => {
    const grupos = new Map();
    for (const m of movs) {
        const h = huellaMovimiento(m);
        if (!grupos.has(h)) grupos.set(h, []);
        grupos.get(h).push(m);
    }
    const sobrantes = new Set();
    for (const g of grupos.values()) {
        if (g.length < 2) continue;
        const queda = g.reduce((a, b) => (preferencia(b) > preferencia(a) ? b : a));
        for (const m of g) if (m !== queda) sobrantes.add(m.id);
    }
    return sobrantes;
};

// -----------------------------------------------------------------------------
// LECTOR DE EXCEL
// -----------------------------------------------------------------------------
// Encabezado normalizado: sin tildes, sin signos, mayúsculas y un espacio.
export const normalizarEncabezado = (h) => String(h ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase().replace(/[^A-Z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

// Cada columna con los nombres con que la llaman los bancos chilenos. El orden
// importa: gana el primer nombre que aparezca.
const SINONIMOS = {
    fecha: ['FECHA', 'FECHA CONTABLE', 'FECHA OPERACION', 'FECHA MOVIMIENTO', 'FECHA TRANSACCION', 'FEC'],
    descripcion: ['MOVIMIENTO', 'DESCRIPCION', 'DETALLE', 'GLOSA', 'CONCEPTO', 'DESCRIPCION MOVIMIENTO', 'TRANSACCION'],
    documento: ['N DOCUMENTO', 'NRO DOCUMENTO', 'NUMERO DOCUMENTO', 'DOCUMENTO', 'N DOC', 'NRO DOC', 'N OPERACION', 'NUMERO OPERACION', 'SERIAL'],
    oficina: ['OFICINA', 'SUCURSAL', 'CANAL'],
    cargo: ['CARGO', 'CARGOS', 'GIROS', 'GIRO', 'DEBITO', 'DEBITOS', 'CARGOS CLP', 'MONTO CARGO'],
    abono: ['ABONO', 'ABONOS', 'DEPOSITOS', 'DEPOSITO', 'CREDITO', 'CREDITOS', 'ABONOS CLP', 'MONTO ABONO'],
    saldo: ['SALDO', 'SALDO DIARIO', 'SALDO CONTABLE', 'SALDO DISPONIBLE'],
    monto: ['MONTO', 'IMPORTE', 'MONTO CLP'],
};

const columnas = (encabezado) => {
    const nombres = encabezado.map(normalizarEncabezado);
    const mapa = {};
    for (const [campo, lista] of Object.entries(SINONIMOS)) {
        for (const s of lista) {
            const i = nombres.indexOf(s);
            if (i >= 0) { mapa[campo] = i; break; }
        }
    }
    return mapa;
};

// Un monto de cartola: 1.234.567 · $ 59.500 · 59500 · -20.000 · (20.000) ·
// 1.234,50. Devuelve null si no se puede leer (≠ 0: «ilegible» no es «cero»).
export const leerMonto = (v) => {
    if (v === null || v === undefined || v === '') return 0;
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    let t = String(v).trim();
    if (!t || t === '-') return 0;
    const negativo = /^\(.*\)$/.test(t) || /^-/.test(t) || /-$/.test(t);
    t = t.replace(/[()$\s]|CLP/gi, '').replace(/^-|-$/g, '');
    if (/,\d{1,2}$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
    else t = t.replace(/[.,](?=\d{3}(\D|$))/g, '');
    if (!/^\d+(\.\d+)?$/.test(t)) return null;
    const n = Number(t);
    return negativo ? -n : n;
};

// Fecha de cartola → AAAA-MM-DD: «15-09-2026», «15/09/26», «2026-09-15» o el
// número de serie de Excel (46280). null si no es una fecha.
export const leerFecha = (v) => {
    if (typeof v === 'number' && Number.isFinite(v) && v > 20000 && v < 80000) {
        return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000).toISOString().slice(0, 10);
    }
    const t = String(v ?? '').trim();
    let m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    let a; let mes; let d;
    if (m) [, a, mes, d] = m;
    else {
        m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?!\d)/);
        if (!m) return null;
        [, d, mes, a] = m;
        if (a.length === 2) a = `20${a}`;
        if (a.length !== 4) return null;
    }
    const iso = `${a}-${String(mes).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const fecha = new Date(`${iso}T12:00:00Z`);
    return Number.isNaN(fecha.getTime()) || fecha.toISOString().slice(0, 10) !== iso ? null : iso;
};

const limpiarTexto = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// Las filas de la hoja (arreglo de arreglos, como da sheet_to_json con
// header: 1) → { movimientos, ignoradas, errores, encabezado }.
//   · Busca el encabezado en las primeras 40 filas: una con «fecha» y alguna
//     columna de descripción o de monto.
//   · Una fila sin fecha legible (totales, «Saldo anterior», notas al pie) se
//     ignora. Una con fecha pero con monto ilegible es un ERROR: se informa, no
//     se guarda como $0.
//   · Con una sola columna de monto con signo, el negativo es cargo.
export const leerFilasCartola = (filas = []) => {
    let inicio = -1;
    let mapa = null;
    for (let i = 0; i < Math.min(filas.length, 40); i++) {
        if (!Array.isArray(filas[i])) continue;
        const c = columnas(filas[i]);
        if (c.fecha !== undefined && (c.descripcion !== undefined || c.cargo !== undefined || c.abono !== undefined || c.monto !== undefined)) {
            inicio = i; mapa = c; break;
        }
    }
    if (inicio < 0) {
        return { movimientos: [], ignoradas: 0, errores: [], encabezado: null, motivo: 'No se encontró la fila de encabezados (Fecha y Movimiento/Descripción/Cargo/Abono).' };
    }
    if (mapa.cargo === undefined && mapa.abono === undefined && mapa.monto === undefined) {
        return { movimientos: [], ignoradas: 0, errores: [], encabezado: mapa, motivo: 'La cartola no tiene columnas de cargo, abono ni monto.' };
    }
    const movimientos = [];
    const errores = [];
    let ignoradas = 0;
    for (let i = inicio + 1; i < filas.length; i++) {
        const f = filas[i];
        if (!Array.isArray(f) || f.every((x) => x === null || x === undefined || String(x).trim() === '')) continue;
        const fecha = leerFecha(f[mapa.fecha]);
        if (!fecha) { ignoradas++; continue; }
        let cargo = mapa.cargo !== undefined ? leerMonto(f[mapa.cargo]) : 0;
        let abono = mapa.abono !== undefined ? leerMonto(f[mapa.abono]) : 0;
        if (mapa.cargo === undefined && mapa.abono === undefined) {
            const monto = leerMonto(f[mapa.monto]);
            if (monto === null) { errores.push({ fila: i + 1, motivo: 'monto ilegible' }); continue; }
            cargo = monto < 0 ? -monto : 0;
            abono = monto > 0 ? monto : 0;
        }
        const saldo = mapa.saldo !== undefined ? leerMonto(f[mapa.saldo]) : 0;
        if (cargo === null || abono === null || saldo === null) { errores.push({ fila: i + 1, motivo: 'monto ilegible' }); continue; }
        // Algunos bancos ponen el cargo en negativo dentro de su propia columna.
        cargo = Math.abs(cargo);
        abono = Math.abs(abono);
        if (!(cargo > 0) && !(abono > 0)) { ignoradas++; continue; }
        movimientos.push({
            fecha,
            descripcion: limpiarTexto(mapa.descripcion !== undefined ? f[mapa.descripcion] : '') || 'Sin descripción',
            documento: limpiarTexto(mapa.documento !== undefined ? f[mapa.documento] : '') || '0',
            oficina: limpiarTexto(mapa.oficina !== undefined ? f[mapa.oficina] : ''),
            cargo, abono, saldo,
        });
    }
    return { movimientos, ignoradas, errores, encabezado: mapa, motivo: null };
};

// -----------------------------------------------------------------------------
// CUENTAS
// -----------------------------------------------------------------------------
export const BANCOS = [
    { id: 'BCI', nombre: 'BCI', robot: true },
    { id: 'SANTANDER', nombre: 'Santander' },
    { id: 'CHILE', nombre: 'Banco de Chile' },
    { id: 'ESTADO', nombre: 'BancoEstado' },
    { id: 'SCOTIABANK', nombre: 'Scotiabank' },
    { id: 'ITAU', nombre: 'Itaú' },
    { id: 'SECURITY', nombre: 'Security' },
    { id: 'BICE', nombre: 'BICE' },
    { id: 'FALABELLA', nombre: 'Banco Falabella' },
    { id: 'RIPLEY', nombre: 'Banco Ripley' },
    { id: 'CONSORCIO', nombre: 'Consorcio' },
    { id: 'INTERNACIONAL', nombre: 'Internacional' },
    { id: 'MERCADOPAGO', nombre: 'Mercado Pago' },
    { id: 'TENPO', nombre: 'Tenpo' },
    { id: 'OTRO', nombre: 'Otro banco' },
];
export const nombreBanco = (id) => BANCOS.find((b) => b.id === String(id || '').toUpperCase())?.nombre || String(id || '');
export const bancoConRobot = (id) => Boolean(BANCOS.find((b) => b.id === String(id || '').toUpperCase())?.robot);
export const TIPOS_CUENTA = ['corriente', 'vista', 'ahorro', 'otra'];

// El número de cuenta: solo dígitos y guiones, 4 a 30 caracteres. Vacío vale
// (la cuenta se identifica por el banco mientras no se sepa el número).
export const numeroCuentaValido = (n) => {
    if (n === null || n === undefined || String(n).trim() === '') return true;
    return /^[0-9][0-9-]{3,29}$/.test(String(n).trim());
};

// «12.345.678-9» → «12.345.***-9»: lo que se muestra de un usuario guardado.
export const enmascararUsuario = (rut) => {
    const t = String(rut || '').replace(/[^0-9kK]/g, '').toUpperCase();
    if (t.length < 3) return t ? '***' : '';
    const cuerpo = t.slice(0, -1);
    const dv = t.slice(-1);
    const visibles = cuerpo.slice(0, Math.max(0, cuerpo.length - 3));
    const conPuntos = visibles.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return `${conPuntos}${conPuntos ? '.' : ''}***-${dv}`;
};

// La etiqueta de una cuenta: «BCI · Cta. corriente 70809538» o su alias.
export const etiquetaCuenta = (c) => {
    if (!c) return '';
    const banco = nombreBanco(c.banco);
    const tipo = { corriente: 'Cta. corriente', vista: 'Cta. vista', ahorro: 'Cta. ahorro' }[c.tipo] || 'Cuenta';
    const numero = c.numeroCuenta || c.numero_cuenta;
    return c.alias ? `${c.alias} · ${banco}` : `${banco} · ${tipo}${numero ? ` ${numero}` : ''}`;
};
