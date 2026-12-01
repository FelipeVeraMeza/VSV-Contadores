import { pool } from "../database/db.js";
import { diaDe } from '../lib/hoyChile.js';
import * as XLSX from 'xlsx';
import PDFDocument from 'pdfkit';
import { decrypt } from '../utils/crypto.js';
import { clienteSinEmpresa, empresaPermitida, empresasVisibles, empresaEsValida, veSoloAsignadas } from '../utils/scope.js';
import { registrarMovimientoCaja, medioInvalido } from '../utils/caja.js';
import { registrar } from '../utils/bitacora.js';
import {
    upsertComprobante, construirGlosa, buscarDocumentosAfectables,
    normalizarClase, normalizarTipoDte, normalizarFolio, esNota, TIPO_DTE_LABEL,
} from '../utils/comprobantes.js';

// =============================================================================
// EL PORTERO DE ESTE MÓDULO
// -----------------------------------------------------------------------------
// Hasta el 19-08-2026 los endpoints de acá tomaban `empresaId` del query y lo
// usaban tal cual: no comprobaban ni que la empresa fuera de la organización de
// quien preguntaba, ni que la tuviera asignada. Bastaba escribir el id en la
// URL para leer la contabilidad de cualquier empresa.
//
// `puedeVerEmpresa` resuelve las dos cosas de una vez y devuelve el motivo del
// rechazo, o null si puede seguir. Va al principio de CADA endpoint que reciba
// una empresa concreta.
// =============================================================================
const puedeVerEmpresa = async (req, empresaId) => {
    if (!empresaEsValida(empresaId)) return null;   // vista consolidada: se acota aparte
    const empresa = await empresaPermitida(req, empresaId);
    return empresa ? null : 'No tienes acceso a la contabilidad de esa empresa.';
};

// Respuesta única para el rechazo, para que todos los endpoints contesten igual.
const sinAcceso = (res, motivo) => res.status(403).json({ ok: false, message: motivo });

export const getAccountingMetrics = async (req, res) => {
    const { empresaId } = req.query;
    
    if (!empresaId || empresaId === 'undefined') {
        return res.status(400).json({ message: "ID de entidad no válido para el búnker" });
    }
    // EL PORTERO TAMBIÉN ACÁ · 03-10-2026
    // Era el único endpoint del módulo sin `puedeVerEmpresa`: con el id de
    // cualquier empresa —de otra organización incluso— devolvía su activo, su
    // pasivo y su patrimonio. Y «Todas» ('ALL') reventaba con un 500 al
    // convertir el texto a uuid; ahora es el consolidado, acotado igual que el
    // balance.
    if (clienteSinEmpresa(req, empresaId)) {
        return res.json({ totalActivos: 0, totalPasivos: 0, patrimonio: 0, asientosMes: 0, asientosTotal: 0,
                          variacion: null, status: 'Sin asientos', sinDatos: true });
    }
    const negado = await puedeVerEmpresa(req, empresaId);
    if (negado) return sinAcceso(res, negado);
    const empId = empresaEsValida(empresaId) ? empresaId : null;
    const { sql: empCond, params: empParams } = condicionEmpresaComprobante(
        empId, req.user?.organizacionId, empId ? null : await empresasVisibles(req));

    // LOS TOTALES SALEN DEL LIBRO MAYOR, NO DE LITERALES (10-09-2026).
    //
    // Antes esto devolvía siempre lo mismo para cualquier empresa:
    //     activos $15.500.000 · pasivos $8.200.000 · 48 asientos · «Sincronizado»
    //
    // Con `comprobantes` en CERO filas —comprobado ese día— esos números no
    // podían ser ciertos ni por casualidad. Un panel contable que inventa el
    // activo y el pasivo es de lo peor que puede tener el sistema: alguien
    // mira el patrimonio y decide.
    //
    // Ahora se suma el debe y el haber reales de los asientos de la empresa.
    // Si no hay asientos, los totales son 0 y `sinDatos` lo dice: cero es la
    // verdad cuando no hay contabilidad cargada.
    try {
        // SALDOS, NO SOLO UN LADO · 03-10-2026
        // El activo sumaba solo el DEBE de la clase 1 y el pasivo solo el HABER
        // de la clase 2: cobrar una factura (abono a Clientes) no bajaba el
        // activo, y pagar a un proveedor no bajaba el pasivo. El panel crecía
        // con cada movimiento. El saldo es debe − haber (activo) y haber − debe
        // (pasivo), lo mismo que usa el balance.
        const { rows } = await pool.query(
            `SELECT
                COALESCE(SUM(d.debe - d.haber) FILTER (WHERE LEFT(d.cuenta_codigo,1) = '1'), 0)::float8 AS activos,
                COALESCE(SUM(d.haber - d.debe) FILTER (WHERE LEFT(d.cuenta_codigo,1) = '2'), 0)::float8 AS pasivos,
                COUNT(DISTINCT c.id) FILTER (
                    WHERE c.fecha >= date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date))::int AS asientos_mes,
                COUNT(DISTINCT c.id)::int AS asientos_total
               FROM comprobantes c
               LEFT JOIN comprobantes_detalle d ON d.comprobante_id = c.id
              WHERE ${empCond}`,
            empParams);

        const m = rows[0] || {};
        const activos = Number(m.activos || 0);
        const pasivos = Number(m.pasivos || 0);

        res.json({
            totalActivos: activos,
            totalPasivos: pasivos,
            patrimonio: activos - pasivos,
            asientosMes: Number(m.asientos_mes || 0),
            asientosTotal: Number(m.asientos_total || 0),
            // Sin asientos no se inventa una variación ni un estado: se dice
            // que no hay con qué calcularlos.
            variacion: null,
            status: Number(m.asientos_total || 0) > 0 ? 'Calculado' : 'Sin asientos',
            sinDatos: Number(m.asientos_total || 0) === 0,
        });
    } catch (error) {
        console.error("❌ Error en Métricas:", error);
        res.status(500).json({ message: "Fallo en el cálculo de estados financieros" });
    }
};

export const getChartOfAccounts = async (req, res) => {
    const { empresaId } = req.query;
    // 🔒 Un cliente sin empresa no ve el plan global del búnker
    if (clienteSinEmpresa(req, empresaId)) return res.json({ plan: [] });
    const motivo = await puedeVerEmpresa(req, empresaId);
    if (motivo) return sinAcceso(res, motivo);
    try {
        const usarEmpresa = empresaEsValida(empresaId);
        // Sin empresa seleccionada la consulta no llevaba filtro: devolvía el plan de
        // cuentas de TODAS las empresas del sistema, también las de otras
        // organizaciones. Ahora "global" se acota a las empresas de la organización
        // (más las cuentas base compartidas, empresa_id IS NULL).
        //
        // Y para quien solo ve lo asignado, "global" se acota además a SUS
        // empresas: las cuentas base compartidas quedan fuera porque no son suyas.
        const visibles = usarEmpresa ? null : await empresasVisibles(req);

        let query, params;
        if (usarEmpresa) {
            query = `SELECT id, codigo, descripcion, tipo_cuenta, grupo, normativa, clasificacion_contable, es_editable
                     FROM plan_cuentas
                     WHERE empresa_id = $1 OR empresa_id IS NULL
                     ORDER BY empresa_id NULLS LAST, codigo ASC`;
            params = [empresaId];
        } else if (visibles) {
            query = `SELECT id, codigo, descripcion, tipo_cuenta, grupo, normativa, clasificacion_contable, es_editable
                     FROM plan_cuentas
                     WHERE empresa_id = ANY($1::uuid[])
                     ORDER BY codigo ASC`;
            params = [visibles];
        } else {
            query = `SELECT id, codigo, descripcion, tipo_cuenta, grupo, normativa, clasificacion_contable, es_editable
                     FROM plan_cuentas
                     WHERE empresa_id IS NULL
                        OR empresa_id IN (
                              SELECT id FROM empresa
                               WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid)
                     ORDER BY empresa_id NULLS LAST, codigo ASC`;
            params = [req.user?.organizacionId || null];
        }

        const { rows } = await pool.query(query, params);
        res.json({ plan: rows });
    } catch (error) {
        console.error("❌ Error al obtener plan de cuentas:", error.message);
        res.status(500).json({ message: "Error al obtener plan de cuentas" });
    }
};

export const crearCuenta = async (req, res) => {
    const { empresaId, codigo, descripcion, tipo_cuenta, normativa = 'LOCAL', grupo } = req.body;
    if (!codigo || !descripcion || !tipo_cuenta) {
        return res.status(400).json({ message: "codigo, descripcion y tipo_cuenta son requeridos" });
    }
    // UNA CUENTA NUEVA ES DE UNA EMPRESA · 03-10-2026
    // Sin empresa («Todas») la cuenta nacía con empresa_id NULL: entraba al plan
    // BASE, que comparten todas las empresas de TODAS las organizaciones, y
    // además editable. Un administrador de otra firma podía agregar, renombrar o
    // borrar cuentas en el plan de esta. El plan base se mantiene por migración.
    if (!empresaEsValida(empresaId)) {
        return res.status(400).json({ message: 'Elige la empresa a la que pertenece la cuenta. El plan base es compartido y no se modifica desde aquí.' });
    }
    const motivo = await puedeVerEmpresa(req, empresaId);
    if (motivo) return sinAcceso(res, motivo);
    try {
        const { rows: [exists] } = await pool.query(
            `SELECT id FROM plan_cuentas WHERE codigo = $1 AND (empresa_id = $2 OR empresa_id IS NULL)`,
            [codigo, empresaId || null]
        );
        if (exists) return res.status(409).json({ message: `El código ${codigo} ya existe en el plan de cuentas.` });

        const { rows: [nueva] } = await pool.query(
            `INSERT INTO plan_cuentas (id, empresa_id, codigo, descripcion, tipo_cuenta, normativa, grupo, es_editable)
             VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, true) RETURNING *`,
            [empresaId || null, codigo, descripcion.toUpperCase(), tipo_cuenta, normativa, grupo || null]
        );
        res.status(201).json({ cuenta: nueva });
    } catch (error) {
        // 23505 = el chequeo de arriba y el INSERT no son atómicos: entre los dos,
        // otra request pudo crear el mismo código, y ahí salta el índice único o el
        // trigger sin_pisar_codigo_compartido. Es un choque, no una falla del
        // servidor: va el mismo 409 que da el camino normal.
        if (error.code === '23505') {
            return res.status(409).json({
                message: error.message.startsWith('El código')
                    ? error.message
                    : `El código ${codigo} ya existe en el plan de cuentas.`
            });
        }
        console.error("❌ Error creando cuenta:", error.message);
        res.status(500).json({ message: "Error al crear la cuenta" });
    }
};

// Las cuentas se identifican por id, no por empresa, así que la comprobación va
// contra la empresa DUEÑA de la cuenta. Sin esto, sabiendo el id se podía editar
// o borrar una cuenta de cualquier empresa.
const cuentaFueraDeAlcance = async (req, cuentaId) => {
    let rows;
    // Un id con formato inválido hace fallar la consulta; se trata como
    // "no existe" y lo resuelve el 404 que ya tenía cada endpoint.
    try { ({ rows } = await pool.query('SELECT empresa_id FROM plan_cuentas WHERE id = $1', [cuentaId])); }
    catch { return null; }
    if (!rows.length) return null;
    const empresaId = rows[0].empresa_id;
    if (!empresaId) {                                  // cuenta base compartida
        // Es de todas las organizaciones: ninguna la cambia por su cuenta.
        return 'Esa cuenta es del plan base compartido y no se modifica desde aquí.';
    }
    return await puedeVerEmpresa(req, empresaId);
};

export const editarCuenta = async (req, res) => {
    const { id } = req.params;
    const { descripcion, tipo_cuenta, normativa, grupo } = req.body;
    if (!descripcion) return res.status(400).json({ message: "descripcion es requerida" });
    const motivo = await cuentaFueraDeAlcance(req, id);
    if (motivo) return sinAcceso(res, motivo);
    try {
        const { rows: [cuenta] } = await pool.query(
            `UPDATE plan_cuentas SET descripcion=$1, tipo_cuenta=COALESCE($2, tipo_cuenta), normativa=COALESCE($3, normativa), grupo=COALESCE($4, grupo)
             WHERE id=$5 AND es_editable=true RETURNING *`,
            [descripcion.toUpperCase(), tipo_cuenta, normativa, grupo, id]
        );
        if (!cuenta) return res.status(404).json({ message: "Cuenta no encontrada o no editable" });
        res.json({ cuenta });
    } catch (error) {
        console.error("❌ Error editando cuenta:", error.message);
        res.status(500).json({ message: "Error al editar la cuenta" });
    }
};

export const eliminarCuenta = async (req, res) => {
    const { id } = req.params;
    const motivo = await cuentaFueraDeAlcance(req, id);
    if (motivo) return sinAcceso(res, motivo);
    try {
        const { rowCount } = await pool.query(
            `DELETE FROM plan_cuentas WHERE id=$1 AND es_editable=true`,
            [id]
        );
        if (rowCount === 0) return res.status(404).json({ message: "Cuenta no encontrada o protegida" });
        res.json({ success: true });
    } catch (error) {
        console.error("❌ Error eliminando cuenta:", error.message);
        res.status(500).json({ message: "Error al eliminar la cuenta" });
    }
};

export const eliminarComprobante = async (req, res) => {
    const { id } = req.params;
    // Igual que con las cuentas: el comprobante se pide por id, así que la
    // comprobación va contra la empresa a la que pertenece.
    let duenio;
    try { ({ rows: [duenio] } = await pool.query('SELECT empresa_id, clase FROM comprobantes WHERE id = $1', [id])); }
    catch { return res.status(404).json({ message: 'Comprobante no encontrado' }); }
    // ASIENTOS QUE NACEN DE OTRO MÓDULO · 02-10-2026
    // El de un movimiento de caja quedaba borrado mientras el movimiento seguía
    // en Recaudaciones/Pagos (la FK lo deja en NULL): la caja mostraba el pago y
    // el balance ya no. El de la centralización de remuneraciones se llevaba,
    // por CASCADE, el registro de que el período estaba centralizado. Se
    // eliminan desde su módulo, que deshace las dos cosas juntas.
    if (duenio?.clase === 'caja') {
        return res.status(409).json({ message: 'Este asiento lo generó un movimiento de caja. Elimínalo desde Recaudaciones/Pagos.' });
    }
    if (duenio?.clase === 'auxiliar') {
        return res.status(409).json({ message: 'Este asiento lo generó un libro auxiliar. Deshazlo desde Reportería (Honorarios o Retiros).' });
    }
    if (duenio?.clase === 'remuneraciones') {
        return res.status(409).json({ message: 'Este asiento es la centralización de remuneraciones. Reviértela desde Remuneraciones.' });
    }
    if (duenio?.empresa_id) {
        const motivo = await puedeVerEmpresa(req, duenio.empresa_id);
        if (motivo) return sinAcceso(res, motivo);
    } else if (duenio && veSoloAsignadas(req)) {
        // Comprobante sin empresa: es de la carga global de la firma, no suyo.
        return sinAcceso(res, 'Ese comprobante no pertenece a tus empresas.');
    }
    try {
        await pool.query(`DELETE FROM comprobantes_detalle WHERE comprobante_id = $1`, [id]);
        const { rowCount } = await pool.query(`DELETE FROM comprobantes WHERE id = $1`, [id]);
        if (rowCount === 0) return res.status(404).json({ message: 'Comprobante no encontrado' });
        res.json({ success: true });
    } catch (error) {
        console.error('❌ Error eliminando comprobante:', error.message);
        res.status(500).json({ message: 'Error al eliminar el comprobante' });
    }
};

// ============================================================================
// APROBAR O RECHAZAR UN COMPROBANTE · el segundo par de ojos
// ----------------------------------------------------------------------------
// Hasta ahora un comprobante solo guardaba la firma de QUIEN LO HIZO. Eso dice
// a quién preguntarle, pero no que alguien más lo haya mirado.
//
// El circuito, decidido por Felipe el 01-09-2026:
//
//     Contabilizado ──► Aprobado
//           │
//           └────────► Rechazado (+ motivo) ──► se corrige ──► Contabilizado
//
// LA REGLA QUE DA SENTIDO A TODO: NADIE APRUEBA LO SUYO. Los tres usuarios son
// Administrador, así que no hay un rol que separe; la separación es esta regla,
// y va en el SERVIDOR. Si estuviera solo en la pantalla, una llamada directa la
// saltaría —que es exactamente lo que demostró el bug de la cuenta 9999-99—.
//
// Lo que NO hace: frenar los libros. El asiento suma al balance desde que se
// contabiliza; aprobar es revisión posterior. Si el balance mostrara solo lo
// aprobado, un fin de semana sin nadie dejaría los informes incompletos.
// ============================================================================
export const revisarComprobante = async (req, res) => {
    const { id } = req.params;
    const { decision, motivo } = req.body || {};
    const usuario = req.user || {};

    if (!['aprobar', 'rechazar'].includes(decision)) {
        return res.status(400).json({ message: 'La decisión debe ser «aprobar» o «rechazar».' });
    }
    // Un rechazo sin motivo no sirve de nada: quien lo hizo no sabe qué
    // corregir y el asiento queda dando vueltas.
    const motivoLimpio = String(motivo || '').trim();
    if (decision === 'rechazar' && !motivoLimpio) {
        return res.status(400).json({ message: 'Escribe por qué lo rechazas: sin el motivo, quien lo hizo no sabe qué corregir.' });
    }

    let comp;
    try {
        ({ rows: [comp] } = await pool.query(
            `SELECT id, empresa_id, estado, numero_comprobante, glosa,
                    contabilizado_por, contabilizado_por_id
               FROM comprobantes WHERE id = $1`, [id]));
    } catch {
        return res.status(404).json({ message: 'Comprobante no encontrado.' });
    }
    if (!comp) return res.status(404).json({ message: 'Comprobante no encontrado.' });

    const negado = await puedeVerEmpresa(req, comp.empresa_id);
    if (negado) return sinAcceso(res, negado);

    // CUALQUIERA PUEDE REVISAR, INCLUSO LO PROPIO. Decisión de Felipe,
    // 01-09-2026, cambiando el criterio del mismo día.
    //
    // La primera versión bloqueaba aprobar lo que uno mismo contabilizó —el
    // clásico «cuatro ojos»—. Se sacó porque el equipo son tres personas y
    // Víctor lleva Contabilidad: exigir que otro le apruebe cada asiento
    // significaba dejar el trabajo detenido cada vez que estuviera solo, que es
    // la mayor parte del tiempo. Una regla que obliga a esperar a alguien que no
    // está no se cumple: se termina buscando la vuelta.
    //
    // Lo que se conserva es la TRAZABILIDAD, que es lo que de verdad sirve
    // después: cada asiento guarda quién lo contabilizó y quién lo aprobó, con
    // fecha y hora, aunque sean la misma persona. Al leer el libro meses después
    // se ve el recorrido completo.
    //
    // Si algún día el equipo crece y se quiere volver al control de dos
    // personas, se reactiva comparando `contabilizado_por_id` con el usuario que
    // pide —por id y no por nombre: dos personas pueden llamarse igual y el
    // nombre se puede editar—.

    // Un asiento ya aprobado no se vuelve a tocar: es el punto donde queda
    // firme. Rechazar algo aprobado sería deshacer una revisión ya hecha sin
    // dejar rastro de por qué.
    if (comp.estado === 'Aprobado') {
        return res.status(409).json({ message: `El comprobante #${comp.numero_comprobante} ya está aprobado.` });
    }

    const nuevoEstado = decision === 'aprobar' ? 'Aprobado' : 'Rechazado';
    try {
        await pool.query(
            `UPDATE comprobantes
                SET estado = $2::text,
                    aprobado_por = $3, aprobado_por_id = $4, aprobado_at = NOW(),
                    -- El motivo se limpia al aprobar: si el asiento venía
                    -- rechazado y se corrigió, dejar el reproche viejo colgado
                    -- confundiría a quien lo lea después.
                    motivo_rechazo = CASE WHEN $2::text = 'Rechazado' THEN $5 ELSE NULL END
              WHERE id = $1`,
            [id, nuevoEstado, usuario.nombre || null, usuario.usuarioId || null, motivoLimpio || null]);

        await registrar(req, {
            modulo: 'contabilidad', accion: decision, entidad: 'comprobante', entidadId: id,
            descripcion: `${nuevoEstado} el comprobante #${comp.numero_comprobante}`
                + ` (lo contabilizó ${comp.contabilizado_por || 'alguien'})`
                + (motivoLimpio ? `: ${motivoLimpio}` : ''),
        });

        return res.json({ success: true, estado: nuevoEstado, numero: comp.numero_comprobante });
    } catch (error) {
        console.error('❌ Error revisando comprobante:', error.message);
        return res.status(500).json({ message: 'No se pudo registrar la revisión.' });
    }
};

export const guardarComprobante = async (req, res) => {
    const {
        empresaId, tipo, clase, tipoDte, fecha, glosa, lineas, folio, rutAsociado,
        refFolio, refTipoDte, refRazon,
        // Opcional: marcar el documento como cobrado/pagado en el mismo acto.
        // { medio, fecha, monto, nombre } — ver más abajo.
        pago,
    } = req.body;
    const usuario = req.user || {};
    const empId = (empresaId === 'ALL' || empresaId === 'undefined') ? null : (empresaId || null);
    if (!lineas?.length) {
        return res.status(400).json({ message: "lineas son requeridas" });
    }
    const motivo = await puedeVerEmpresa(req, empId);
    if (motivo) return sinAcceso(res, motivo);

    // UN ASIENTO SIN EMPRESA NO SE GUARDA. Nunca, para nadie.
    //
    // Antes esto solo frenaba a quien ve únicamente sus empresas asignadas; el
    // resto podía contabilizar con «Todas las empresas» puesto en el selector y
    // el asiento quedaba con `empresa_id` en NULL: sin dueño, invisible al
    // elegir cualquier empresa y visible solo en el consolidado. El 25-08-2026
    // había 29 comprobantes así, y no era un caso de laboratorio — es lo que
    // pasa cuando uno abre el módulo, se olvida de mirar el selector y
    // contabiliza el mes de otro cliente.
    //
    // Peor todavía: sin empresa no hay forma de saber a qué libro pertenece el
    // asiento, así que tampoco se puede arreglar después sin adivinar.
    if (!empId) {
        return res.status(400).json({
            message: 'Elige una empresa antes de contabilizar. Un asiento sin empresa queda sin dueño y no se puede corregir después.',
        });
    }
    // LÍNEAS QUE NO SON CONTABILIDAD · 30-09-2026
    // Cuadrar no basta: se aceptaban montos negativos (−100 / −100 cuadra),
    // una línea con debe Y haber, un asiento entero en cero, montos en texto
    // («cien» → 0) y líneas sin cuenta (se descartaban antes de validar el
    // código y se guardaban con la cuenta en blanco).
    if (!Array.isArray(lineas)) return res.status(400).json({ message: 'Las líneas tienen que venir como lista.' });
    for (const [i, l] of lineas.entries()) {
        const d = l?.debe === '' || l?.debe == null ? 0 : Number(l.debe);
        const h = l?.haber === '' || l?.haber == null ? 0 : Number(l.haber);
        if (!Number.isFinite(d) || !Number.isFinite(h)) return res.status(400).json({ message: `La línea ${i + 1} tiene un monto que no es un número.` });
        if (d < 0 || h < 0) return res.status(400).json({ message: `La línea ${i + 1} tiene un monto negativo.` });
        if (d > 0 && h > 0) return res.status(400).json({ message: `La línea ${i + 1} tiene debe y haber a la vez.` });
        if ((d > 0 || h > 0) && !String(l?.cuenta || '').trim()) return res.status(400).json({ message: `La línea ${i + 1} no tiene cuenta.` });
    }
    if (fecha && !diaDe(fecha)) return res.status(400).json({ message: 'La fecha del asiento no es válida.' });
    const totalDebe  = lineas.reduce((s, l) => s + (Number(l.debe)  || 0), 0);
    const totalHaber = lineas.reduce((s, l) => s + (Number(l.haber) || 0), 0);
    if (totalDebe <= 0) return res.status(400).json({ message: 'El asiento no tiene montos.' });
    if (Math.abs(totalDebe - totalHaber) > 1) {
        return res.status(400).json({ message: `Asiento descuadrado: Debe ${totalDebe} ≠ Haber ${totalHaber}` });
    }

    // ── LA CUENTA TIENE QUE EXISTIR, Y TIENE QUE SER IMPUTABLE ───────────────
    //
    // `comprobantes_detalle.cuenta_codigo` es texto suelto: no hay clave foránea
    // contra el plan, y hasta ahora nadie comprobaba nada. En el QA del
    // 01-09-2026 se guardó un asiento con la cuenta inventada 9999-99 y el
    // servidor respondió 200: quedó cuadrado, firmado y apuntando a una cuenta
    // que no existe.
    //
    // No es un detalle cosmético. El libro mayor y el balance unen el detalle
    // con el plan por LEFT JOIN, así que una cuenta fantasma no revienta: la
    // fila aparece con el nombre en blanco y el monto se queda fuera de toda
    // clasificación. Los informes dejan de cuadrar y nadie sabe por qué.
    //
    // POR QUÉ VA EN EL SERVIDOR Y NO ALCANZA EL SELECTOR DE LA PANTALLA:
    // por pantalla no pasa —el desplegable solo ofrece cuentas válidas—, pero
    // el código entra igual por la carga masiva de Excel, por el generador de
    // asientos, o cuando alguien borra del plan una cuenta ya usada. La
    // pantalla es una comodidad; la regla se cumple acá.
    //
    // IMPUTABLE = tipo SUBCUENTA. GRUPO, SUBGRUPO y MAYOR son títulos del plan
    // («ACTIVOS», «DISPONIBLE»): agrupan, no reciben movimientos. Cargar contra
    // un título descuadra el balance, porque el total del grupo deja de ser la
    // suma de sus cuentas.
    const codigos = [...new Set(lineas.map(l => String(l.cuenta || '').trim()).filter(Boolean))];
    if (codigos.length !== 0) {
        const { rows: validas } = await pool.query(
            `SELECT codigo, tipo_cuenta, descripcion FROM plan_cuentas
              WHERE codigo = ANY($1::text[])
                AND (empresa_id = $2::uuid OR empresa_id IS NULL)`,
            [codigos, empId]);
        const porCodigo = new Map(validas.map(v => [v.codigo, v]));

        const inexistentes = codigos.filter(c => !porCodigo.has(c));
        if (inexistentes.length) {
            return res.status(400).json({
                message: inexistentes.length === 1
                    ? `La cuenta ${inexistentes[0]} no existe en el plan de esta empresa.`
                    : `Estas cuentas no existen en el plan de esta empresa: ${inexistentes.join(', ')}.`,
            });
        }
        const titulos = codigos.filter(c => porCodigo.get(c).tipo_cuenta !== 'SUBCUENTA');
        if (titulos.length) {
            const det = titulos.map(c => `${c} (${porCodigo.get(c).descripcion})`).join(', ');
            return res.status(400).json({
                message: titulos.length === 1
                    ? `La cuenta ${det} es un título del plan y no recibe movimientos. Elige una subcuenta.`
                    : `Estas son títulos del plan y no reciben movimientos: ${det}. Elige subcuentas.`,
            });
        }
    }

    // `clase` (venta/compra/honorario) y `tipoDte` (33/61/…) son datos distintos:
    // el tipo no se deduce de la clase ni al revés. Se acepta `tipo` como alias
    // heredado de la clase para no romper llamadas antiguas.
    const claseFinal = normalizarClase(clase ?? tipo);
    const tipoDteFinal = normalizarTipoDte(tipoDte ?? tipo);
    const folioFinal = normalizarFolio(folio);

    // Una nota de crédito o débito sin documento afectado no se puede
    // contabilizar: es el dato que permite saber a qué factura pertenece.
    if (esNota(tipoDteFinal) && !normalizarFolio(refFolio)) {
        return res.status(400).json({
            message: `Falta indicar a qué documento afecta esta ${TIPO_DTE_LABEL[tipoDteFinal].toLowerCase()}.`,
        });
    }

    // EL PAGO SE VALIDA ANTES, COMO EN RECAUDACIONES · 03-10-2026
    // Esto se revisaba DENTRO de la transacción con un throw: el usuario veía un
    // 500 «Error al guardar el comprobante» sin saber que el problema era el
    // pago. Y no se validaba el medio (uno inventado iba a la cuenta Banco) ni
    // la fecha (una imposible se guardaba en silencio como HOY).
    if (pago && Number(pago.monto) > 0) {
        if (claseFinal !== 'venta' && claseFinal !== 'compra') {
            return res.status(400).json({ message: 'Solo una venta o una compra se puede marcar como pagada.' });
        }
        if (medioInvalido(pago.medio)) return res.status(400).json({ message: 'El medio de pago no es válido.' });
        if (pago.fecha && !diaDe(pago.fecha)) return res.status(400).json({ message: 'La fecha del pago no es válida.' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const resultado = await upsertComprobante(client, {
            empresaId: empId,
            clase: claseFinal,
            tipoDte: tipoDteFinal,
            folio: folioFinal,
            rutContraparte: rutAsociado,
            // Los asientos manuales eligen el tipo a mano (ingreso/egreso/traspaso);
            // los documentos lo deducen de la clase y el tipo de DTE.
            tipoExplicito: tipo,
            fecha,
            glosa: glosa || construirGlosa({
                clase: claseFinal, tipoDte: tipoDteFinal, folio: folioFinal,
                rut: rutAsociado, refTipoDte, refFolio,
            }),
            lineas,
            usuario,
            refFolio, refTipoDte, refRazon,
        });

        // ── Pago recibido / efectuado en el mismo acto ───────────────────────
        // Va DENTRO de la misma transacción a propósito: si el movimiento de
        // caja falla, el asiento del documento tampoco queda. Nunca se guarda
        // media operación.
        let recaudacion = null;
        if (pago && Number(pago.monto) > 0) {
            if (claseFinal !== 'venta' && claseFinal !== 'compra') {
                throw new Error('Solo una venta o una compra se puede marcar como pagada.');
            }
            const { movimiento } = await registrarMovimientoCaja(client, {
                empId,
                tipo: claseFinal === 'venta' ? 'recaudacion' : 'pago',
                fecha: pago.fecha || fecha,
                rut: rutAsociado,
                nombre: pago.nombre || null,
                folioAsociado: folioFinal,
                monto: Number(pago.monto),
                medio: pago.medio,
                usuario,
            });
            recaudacion = movimiento;
        }

        await client.query('COMMIT');
        res.json({
            success: true,
            comprobanteId: resultado.id,
            numero: resultado.numero,
            accion: resultado.accion,
            recaudacion,
        });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error("❌ Error guardando comprobante:", err.message);
        res.status(500).json({ message: "Error al guardar el comprobante" });
    } finally {
        client.release();
    }
};

// Documentos que una nota de crédito/débito puede afectar (para el selector).
export const getDocumentosAfectables = async (req, res) => {
    const { empresaId, clase, rut, fecha } = req.query;
    const empId = (!empresaId || empresaId === 'ALL' || empresaId === 'undefined' || empresaId === 'null')
        ? null : empresaId;
    if (clienteSinEmpresa(req, empresaId)) return res.json({ documentos: [] });
    const motivo = await puedeVerEmpresa(req, empresaId);
    if (motivo) return sinAcceso(res, motivo);
    if (!empId && veSoloAsignadas(req)) return res.json({ documentos: [] });
    if (fecha && !diaDe(fecha)) return res.status(400).json({ message: 'La fecha no es válida.' });
    try {
        const documentos = await buscarDocumentosAfectables({
            empresaId: empId, clase, rut, fecha, organizacionId: req.user?.organizacionId || null,
        });
        res.json({ documentos });
    } catch (error) {
        console.error("❌ Error buscando documentos afectables:", error.message);
        res.status(500).json({ message: "Error al buscar los documentos" });
    }
};

// Condición de empresa para las consultas sobre `comprobantes`.
//   empresa concreta → solo la suya
//   consolidado      → TODOS los comprobantes de la organización, más los que no
//                      tienen empresa asignada (los cargados en modo global).
// Antes el consolidado era `empresa_id IS NULL`, o sea "sin empresa", no "todas":
// un comprobante contabilizado con una empresa seleccionada desaparecía de la
// vista consolidada, del Libro Diario y del Balance.
//
// `visibles` es el recorte por usuario: null = sin recorte (se filtra solo por
// organización, como siempre); un arreglo = solo esas empresas, y un arreglo
// VACÍO significa "no ve nada" — que es justamente el caso de quien entra al
// equipo desde cero. Los comprobantes sin empresa (los que cargó la firma en
// modo global) NO son suyos, así que quedan fuera de su consolidado.
const condicionEmpresaComprobante = (empId, organizacionId, visibles = null) => {
    if (empId) return { sql: 'c.empresa_id = $1', params: [empId] };
    if (visibles) return { sql: 'c.empresa_id = ANY($1::uuid[])', params: [visibles] };
    return {
        sql: `(c.empresa_id IS NULL OR c.empresa_id IN (
                  SELECT id FROM empresa WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid))`,
        params: [organizacionId || null],
    };
};

export const getComprobantes = async (req, res) => {
    const { empresaId } = req.query;
    // 🔒 Un cliente sin empresa no ve los comprobantes globales del búnker
    if (clienteSinEmpresa(req, empresaId)) return res.json({ comprobantes: [] });
    const motivo = await puedeVerEmpresa(req, empresaId);
    if (motivo) return sinAcceso(res, motivo);
    const empId = (!empresaId || empresaId === 'undefined' || empresaId === 'ALL' || empresaId === 'null')
        ? null : empresaId;
    const { sql: empCond, params: empParams } = condicionEmpresaComprobante(
        empId, req.user?.organizacionId, empId ? null : await empresasVisibles(req)
    );
    try {
        const { rows } = await pool.query(
            `SELECT c.id, c.numero_comprobante, c.fecha, c.tipo, c.glosa, c.estado, c.created_at,
                    c.contabilizado_por, c.contabilizado_por_id, c.contabilizado_at,
                    -- Quién lo revisó y, si lo devolvió, por qué. Sin esto la
                    -- pantalla no puede mostrar el estado de la revisión ni
                    -- saber a quién ocultarle el botón de aprobar.
                    c.aprobado_por, c.aprobado_at, c.motivo_rechazo,
                    c.clase, c.tipo_dte, c.folio, c.rut_contraparte,
                    c.ref_folio, c.ref_tipo_dte, c.ref_razon,
                    json_agg(json_build_object(
                        'id', cd.id, 'cuenta_codigo', cd.cuenta_codigo,
                        'descripcion', COALESCE(pc.descripcion, cd.cuenta_codigo),
                        'rut_asociado', cd.rut_asociado, 'debe', cd.debe, 'haber', cd.haber
                    ) ORDER BY cd.debe DESC) AS lineas
             FROM comprobantes c
             JOIN comprobantes_detalle cd ON cd.comprobante_id = c.id
             -- El JOIN acota la cuenta a la empresa del asiento (o a las
             -- compartidas). Por código a secas, una cuenta propia que pise un
             -- código compartido devuelve DOS filas y la línea se duplica.
             -- Medido el 24-09-2026: $100.000 al debe se mostraban como
             -- $200.000. La base también lo impide (trigger
             -- sin_pisar_codigo_compartido); esto es la otra mitad.
             LEFT JOIN plan_cuentas pc
                    ON pc.codigo = cd.cuenta_codigo
                   AND (pc.empresa_id = c.empresa_id OR pc.empresa_id IS NULL)
             WHERE ${empCond}
             GROUP BY c.id ORDER BY c.created_at DESC`,
            empParams
        );
        res.json({ comprobantes: rows });
    } catch (error) {
        console.error("❌ Error obteniendo comprobantes:", error.message);
        res.status(500).json({ message: "Error al obtener comprobantes" });
    }
};

// ========================================================
// BALANCE: Libro Mayor + Balance General + Estado de Resultados
// Clasifica por el primer dígito del código de cuenta:
//   1 = Activo · 2/3 = Pasivo+Patrimonio · 4 = Gasto · 5 = Ingreso
// ========================================================
// UN PERÍODO QUE NO ES PERÍODO · 03-10-2026
// Una fecha imposible en el rango llegaba a Postgres y el balance respondía 500;
// un mes «9» (sin el cero) armaba «2026-9», que no calza con ningún asiento, y el
// balance salía VACÍO como si no hubiera movimientos. Devuelve el motivo o null.
const periodoInvalido = ({ mes, anio, desde, hasta } = {}) => {
    if ((desde && !diaDe(desde)) || (hasta && !diaDe(hasta))) return 'El rango de fechas no es válido.';
    if (mes && !/^(0?[1-9]|1[0-2])$/.test(String(mes))) return 'El mes no es válido.';
    if (anio && !/^\d{4}$/.test(String(anio))) return 'El año no es válido.';
    return null;
};

// Calcula el balance (8 columnas) desde los comprobantes. Reutilizable por JSON y PDF.
const calcularBalanceData = async (empId, { mes, anio, desde, hasta } = {}, organizacionId = null, visibles = null) => {
    const { sql: empCond, params } = condicionEmpresaComprobante(empId, organizacionId, visibles);
    let fechaCond = '';
    if (desde && hasta) {
        fechaCond = `AND c.fecha::date BETWEEN $${params.length + 1} AND $${params.length + 2}`;
        params.push(diaDe(desde), diaDe(hasta));
    } else if (mes && anio) {
        fechaCond = `AND to_char(c.fecha, 'YYYY-MM') = $${params.length + 1}`;
        params.push(`${anio}-${String(mes).padStart(2, '0')}`);
    } else if (anio) {
        fechaCond = `AND to_char(c.fecha, 'YYYY') = $${params.length + 1}`;
        params.push(String(anio));
    }
    const { rows } = await pool.query(
        `SELECT cd.cuenta_codigo,
                COALESCE(pc.descripcion, cd.cuenta_codigo) AS nombre,
                SUM(cd.debe)  AS total_debe,
                SUM(cd.haber) AS total_haber
         FROM comprobantes c
         JOIN comprobantes_detalle cd ON cd.comprobante_id = c.id
         -- Igual que en getComprobantes: por código a secas, una cuenta propia
         -- que pise un código compartido parte el GROUP BY en dos filas (una
         -- por descripción) y el balance suma la partida dos veces.
         LEFT JOIN plan_cuentas pc
                ON pc.codigo = cd.cuenta_codigo
               AND (pc.empresa_id = c.empresa_id OR pc.empresa_id IS NULL)
         WHERE ${empCond} ${fechaCond}
         GROUP BY cd.cuenta_codigo, pc.descripcion
         ORDER BY cd.cuenta_codigo`,
        params
    );
    const cuentas = rows.map(r => {
        const codigo = r.cuenta_codigo || '';
        const debe  = Number(r.total_debe)  || 0;
        const haber = Number(r.total_haber) || 0;
        const d1 = codigo.charAt(0);
        const esDeudor = d1 === '1' || d1 === '4';        // Activo y Gasto son de naturaleza deudora
        const saldo = esDeudor ? (debe - haber) : (haber - debe);
        // BALANCE DE 8 COLUMNAS · 30-09-2026
        // Cada saldo va en la columna de su SIGNO, no de la naturaleza de la
        // cuenta: un banco sobregirado (activo con saldo acreedor) salía como
        // «activo negativo» en vez de ir a saldo acreedor y pasivo. Los totales
        // cuadran igual; lo que cambia es dónde se lee cada partida.
        const saldoDeudor = Math.max(debe - haber, 0);
        const saldoAcreedor = Math.max(haber - debe, 0);
        const deInventario = d1 === '1' || d1 === '2' || d1 === '3';
        return {
            codigo, nombre: r.nombre, debe, haber,
            naturaleza: esDeudor ? 'DEUDOR' : 'ACREEDOR',
            saldo,
            saldoDeudor,
            saldoAcreedor,
            activo:   deInventario ? saldoDeudor : 0,
            pasivo:   deInventario ? saldoAcreedor : 0,
            perdida:  deInventario ? 0 : saldoDeudor,
            ganancia: deInventario ? 0 : saldoAcreedor,
        };
    });
    const tot = cuentas.reduce((a, c) => ({
        debe: a.debe + c.debe, haber: a.haber + c.haber,
        saldoDeudor: a.saldoDeudor + c.saldoDeudor, saldoAcreedor: a.saldoAcreedor + c.saldoAcreedor,
        activo: a.activo + c.activo, pasivo: a.pasivo + c.pasivo,
        perdida: a.perdida + c.perdida, ganancia: a.ganancia + c.ganancia,
    }), { debe: 0, haber: 0, saldoDeudor: 0, saldoAcreedor: 0, activo: 0, pasivo: 0, perdida: 0, ganancia: 0 });
    const utilidad = tot.ganancia - tot.perdida;
    const cuadrado = Math.abs(tot.activo - (tot.pasivo + utilidad)) < 1;
    return { cuentas, tot, utilidad, cuadrado };
};

export const getBalance = async (req, res) => {
    const { empresaId, mes, anio, desde, hasta } = req.query;
    // 🔒 Un cliente sin empresa no ve el balance global del búnker
    if (clienteSinEmpresa(req, empresaId)) {
        return res.json({
            ok: true, periodo: 'Sin datos', libroMayor: [],
            totales: {}, balanceGeneral: { activos: [], pasivos: [], totalActivos: 0, totalPasivos: 0, utilidad: 0, cuadrado: true },
            estadoResultados: { ingresos: [], gastos: [], totalIngresos: 0, totalGastos: 0, utilidad: 0, margen: '0' }
        });
    }
    const motivo = await puedeVerEmpresa(req, empresaId);
    if (motivo) return sinAcceso(res, motivo);
    const malPeriodo = periodoInvalido({ mes, anio, desde, hasta });
    if (malPeriodo) return res.status(400).json({ ok: false, message: malPeriodo });
    const empId = (!empresaId || empresaId === 'ALL' || empresaId === 'undefined' || empresaId === 'null') ? null : empresaId;

    try {
        const { cuentas, tot, utilidad, cuadrado } = await calcularBalanceData(
            empId, { mes, anio, desde, hasta }, req.user?.organizacionId,
            empId ? null : await empresasVisibles(req)
        );

        res.json({
            ok: true,
            periodo: (desde && hasta) ? `${desde} a ${hasta}` : (mes && anio) ? `${anio}-${mes}` : (anio ? `Año ${anio}` : 'Acumulado'),
            libroMayor: cuentas,
            totales: { ...tot, utilidad, cuadrado },
            balanceGeneral: {
                activos: cuentas.filter(c => c.activo !== 0).map(c => ({ codigo: c.codigo, nombre: c.nombre, saldo: c.activo })),
                pasivos: cuentas.filter(c => c.pasivo !== 0).map(c => ({ codigo: c.codigo, nombre: c.nombre, saldo: c.pasivo })),
                totalActivos: tot.activo,
                totalPasivos: tot.pasivo,
                utilidad,
                cuadrado,
            },
            estadoResultados: {
                ingresos: cuentas.filter(c => c.ganancia !== 0).map(c => ({ codigo: c.codigo, nombre: c.nombre, monto: c.ganancia })),
                gastos:   cuentas.filter(c => c.perdida !== 0).map(c => ({ codigo: c.codigo, nombre: c.nombre, monto: c.perdida })),
                totalIngresos: tot.ganancia,
                totalGastos: tot.perdida,
                utilidad,
                margen: tot.ganancia > 0 ? ((utilidad / tot.ganancia) * 100).toFixed(1) : '0',
            },
        });
    } catch (error) {
        console.error('❌ Error calculando balance:', error.message);
        res.status(500).json({ ok: false, message: 'Error al calcular el balance' });
    }
};

const MESES_PDF = ['', 'ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];

// PDF: Balance de 8 columnas (mismo formato del reporte oficial)
export const getBalancePdf = async (req, res) => {
    const { empresaId, mes, anio, desde, hasta } = req.query;
    // 🔒 Un cliente sin empresa no puede descargar el balance global del búnker
    if (clienteSinEmpresa(req, empresaId)) {
        return res.status(403).json({ message: "Selecciona una empresa para generar el balance." });
    }
    const motivoPdf = await puedeVerEmpresa(req, empresaId);
    if (motivoPdf) return sinAcceso(res, motivoPdf);
    const malPeriodoPdf = periodoInvalido({ mes, anio, desde, hasta });
    if (malPeriodoPdf) return res.status(400).json({ message: malPeriodoPdf });
    const empId = (!empresaId || empresaId === 'ALL' || empresaId === 'undefined' || empresaId === 'null') ? null : empresaId;

    try {
        const { cuentas: cuentasData, utilidad } = await calcularBalanceData(
            empId, { mes, anio, desde, hasta }, req.user?.organizacionId,
            empId ? null : await empresasVisibles(req)
        );

        // Datos de la empresa para el encabezado
        let empresa = { nombre: 'TODAS LAS EMPRESAS — VSV CONTADORES', rut: '', direccion: '', representante: '', representanteRut: '' };
        if (empId) {
            const { rows: [e] } = await pool.query(
                `SELECT e.razon_social, e.rut_encrypted, e.nombre_rep, e.rut_rep_encrypted,
                        s.direccion, s.comuna, s.ciudad
                 FROM empresa e
                 LEFT JOIN sucursal s ON e.id = s.empresa_id AND s.es_casa_matriz = TRUE
                 WHERE e.id = $1`, [empId]);
            if (e) {
                const dec = (v) => { try { return v ? (decrypt(v) || '') : ''; } catch { return ''; } };
                empresa = {
                    nombre: e.razon_social || 'EMPRESA',
                    rut: dec(e.rut_encrypted),
                    direccion: [e.direccion, e.comuna, e.ciudad].filter(Boolean).join(', '),
                    representante: e.nombre_rep || '',
                    representanteRut: dec(e.rut_rep_encrypted),
                };
            }
        }

        const periodoLabel = (desde && hasta) ? `${desde} A ${hasta}` : (mes && anio) ? `${MESES_PDF[parseInt(mes)]} ${anio}` : (anio ? `AÑO ${anio}` : 'ACUMULADO');
        const cuentas = cuentasData.map(c => ({
            cod: c.codigo, nombre: c.nombre,
            d: c.debe, c: c.haber, sd: c.saldoDeudor, sa: c.saldoAcreedor,
            act: c.activo, pas: c.pasivo, per: c.perdida, gan: c.ganancia,
        }));

        const doc = new PDFDocument({ layout: 'landscape', size: 'LETTER', margin: 40 });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="Balance_General.pdf"`);
        doc.pipe(res);

        // --- ENCABEZADO ---
        doc.font('Helvetica-Bold').fontSize(9).text(`${empresa.rut} ${empresa.nombre}`.trim());
        if (empresa.direccion) doc.font('Helvetica').text(empresa.direccion);
        if (empresa.representante) doc.font('Helvetica').text(`Representante Legal: ${empresa.representanteRut} ${empresa.representante}`.trim());
        doc.moveDown(1);
        doc.font('Helvetica-Bold').fontSize(14).text('BALANCE GENERAL', { align: 'center' });
        doc.fontSize(10).text(`PERIODO: ${periodoLabel}`, { align: 'center' });
        doc.moveDown(2);

        // --- TABLA ---
        const tableTop = doc.y;
        const colX = [40, 220, 290, 360, 430, 500, 570, 640, 710];
        const colWidths = [180, 70, 70, 70, 70, 70, 70, 70, 70];

        // Encabezados superiores agrupados
        doc.rect(colX[1], tableTop, 140, 15).stroke();
        doc.font('Helvetica-Bold').fontSize(8).text("SUMAS", colX[1], tableTop + 4, { width: 140, align: 'center' });
        doc.rect(colX[3], tableTop, 140, 15).stroke();
        doc.text("SALDOS", colX[3], tableTop + 4, { width: 140, align: 'center' });
        doc.rect(colX[5], tableTop, 140, 15).stroke();
        doc.text("INVENTARIO", colX[5], tableTop + 4, { width: 140, align: 'center' });
        doc.rect(colX[7], tableTop, 140, 15).stroke();
        doc.text("RESULTADO", colX[7], tableTop + 4, { width: 140, align: 'center' });

        // Sub-encabezados
        const subHeaderTop = tableTop + 15;
        const headers = ["Cuenta", "Debitos", "Creditos", "Deudor", "Acreedor", "Activo", "Pasivo", "Perdidas", "Ganancias"];
        headers.forEach((h, i) => {
            doc.rect(colX[i], subHeaderTop, colWidths[i], 15).stroke();
            doc.text(h, colX[i] + 2, subHeaderTop + 4, { width: colWidths[i] - 4, align: i === 0 ? 'left' : 'right' });
        });

        // --- DATOS ---
        let currentY = subHeaderTop + 15;
        let totales = Array(8).fill(0);

        cuentas.forEach((c, idx) => {
            doc.font('Helvetica').fontSize(8);
            if (idx % 2 === 0) {
                doc.rect(colX[0], currentY, 740, 15).fill('#f9f9f9').stroke('#eee');
                doc.fill('#000');
            } else {
                doc.rect(colX[0], currentY, 740, 15).stroke('#eee');
            }
            const row = [c.cod + " " + c.nombre, c.d, c.c, c.sd, c.sa, c.act, c.pas, c.per, c.gan];
            row.forEach((val, i) => {
                const text = i === 0 ? val : (val === 0 ? "" : val.toLocaleString('es-CL'));
                doc.fillColor('#000').text(text, colX[i] + 2, currentY + 4, { width: colWidths[i] - 4, align: i === 0 ? 'left' : 'right', lineBreak: false });
                if (i > 0) totales[i - 1] += val;
            });
            currentY += 15;
        });

        // --- TOTALES Y UTILIDAD ---
        const utilidadResultado = totales[7] - totales[6];
        const utilidadPatrimonial = totales[4] - totales[5];

        doc.font('Helvetica-Bold');
        doc.rect(colX[0], currentY, 740, 15).fill('#f0f0f0').stroke();
        doc.fill('#000').text("TOTALES", colX[0] + 2, currentY + 4);
        totales.forEach((t, i) => {
            doc.text(t.toLocaleString('es-CL'), colX[i + 1] + 2, currentY + 4, { width: colWidths[i + 1] - 4, align: 'right' });
        });

        currentY += 15;
        doc.rect(colX[0], currentY, 740, 15).stroke();
        doc.text(utilidadResultado >= 0 ? "UTILIDAD DEL EJERCICIO" : "PÉRDIDA DEL EJERCICIO", colX[0] + 2, currentY + 4);
        doc.text(utilidadPatrimonial.toLocaleString('es-CL'), colX[6] + 2, currentY + 4, { width: colWidths[6] - 4, align: 'right' });
        doc.text(utilidadResultado.toLocaleString('es-CL'), colX[7] + 2, currentY + 4, { width: colWidths[7] - 4, align: 'right' });

        // Totales de cierre (cuadratura)
        currentY += 15;
        doc.rect(colX[0], currentY, 740, 15).fill('#e0e0e0').stroke();
        doc.fill('#000').text("TOTALES IGUALES", colX[0] + 2, currentY + 4);
        doc.text(totales[0].toLocaleString('es-CL'), colX[1] + 2, currentY + 4, { width: colWidths[1] - 4, align: 'right' });
        doc.text(totales[1].toLocaleString('es-CL'), colX[2] + 2, currentY + 4, { width: colWidths[2] - 4, align: 'right' });
        doc.text(totales[2].toLocaleString('es-CL'), colX[3] + 2, currentY + 4, { width: colWidths[3] - 4, align: 'right' });
        doc.text(totales[3].toLocaleString('es-CL'), colX[4] + 2, currentY + 4, { width: colWidths[4] - 4, align: 'right' });
        doc.text(totales[4].toLocaleString('es-CL'), colX[5] + 2, currentY + 4, { width: colWidths[5] - 4, align: 'right' });
        doc.text((totales[5] + utilidadPatrimonial).toLocaleString('es-CL'), colX[6] + 2, currentY + 4, { width: colWidths[6] - 4, align: 'right' });
        doc.text((totales[6] + utilidadResultado).toLocaleString('es-CL'), colX[7] + 2, currentY + 4, { width: colWidths[7] - 4, align: 'right' });
        doc.text(totales[7].toLocaleString('es-CL'), colX[8] + 2, currentY + 4, { width: colWidths[8] - 4, align: 'right' });

        // --- DECLARACIÓN Y FIRMAS ---
        currentY += 40;
        doc.font('Helvetica-Oblique').fontSize(8);
        const declaracion = "Declaro(mos) dejando constancia que el presente Balance General ha sido confeccionado con datos e informaciones que hemos proporcionado como fidedignos a mi (nuestro) Contador.";
        doc.text(declaracion, colX[0], currentY, { width: 740, align: 'left' });

        currentY += 50;
        const lineSize = 180;
        const signatureY = currentY;

        doc.moveTo(colX[0] + 50, signatureY).lineTo(colX[0] + 50 + lineSize, signatureY).stroke();
        doc.font('Helvetica-Bold').fontSize(8).text("FIRMA REPRESENTANTE LEGAL", colX[0] + 50, signatureY + 5, { width: lineSize, align: 'center' });
        doc.font('Helvetica').text(empresa.nombre, colX[0] + 50, signatureY + 15, { width: lineSize, align: 'center' });
        doc.text("RUT: " + (empresa.rut || '—'), colX[0] + 50, signatureY + 25, { width: lineSize, align: 'center' });

        doc.moveTo(colX[6] - 50, signatureY).lineTo(colX[6] - 50 + lineSize, signatureY).stroke();
        doc.font('Helvetica-Bold').fontSize(8).text("FIRMA CONTADOR", colX[6] - 50, signatureY + 5, { width: lineSize, align: 'center' });
        doc.font('Helvetica').text("NOMBRE DEL CONTADOR", colX[6] - 50, signatureY + 15, { width: lineSize, align: 'center' });
        doc.text("RUT: XX.XXX.XXX-X", colX[6] - 50, signatureY + 25, { width: lineSize, align: 'center' });

        doc.end();
    } catch (error) {
        console.error('❌ Error generando PDF de balance:', error.message);
        if (!res.headersSent) res.status(500).json({ ok: false, message: 'Error al generar el PDF' });
    }
};

export const getJournalEntries = async (req, res) => {
    const { empresaId, page = 0, search = "" } = req.query;
    // 🔒 Un cliente sin empresa no ve el libro diario global
    if (clienteSinEmpresa(req, empresaId)) return res.json({ asientos: [], total: 0, page: Number(page) });
    // EL LIBRO DIARIO SE LEE DE LA BASE (10-09-2026).
    //
    // Antes devolvía SIEMPRE los mismos dos asientos inventados:
    //     as-001  «Apertura de Caja Mensual»    $500.000  Mayorizado
    //     as-002  «Pago Proveedores Servicios»  $120.000  Pendiente
    //
    // Para cualquier empresa y cualquier búsqueda. Un libro diario falso es lo
    // más grave que puede mostrar un sistema contable: es el registro legal de
    // los movimientos, y ahí aparecían dos que nunca ocurrieron.
    //
    // El `search` y la paginación tampoco funcionaban —se recibían y se
    // ignoraban—, así que buscar cualquier cosa devolvía los mismos dos.
    // EL PORTERO, Y «TODAS» · 03-10-2026
    // Tampoco pasaba por `puedeVerEmpresa`: con el id de cualquier empresa
    // entregaba su libro diario completo. Y 'ALL' o una página que no es número
    // reventaban con 500 (texto a uuid, OFFSET NaN).
    const negado = await puedeVerEmpresa(req, empresaId);
    if (negado) return sinAcceso(res, negado);
    const empId = empresaEsValida(empresaId) ? empresaId : null;
    const pagina = Math.max(parseInt(page, 10) || 0, 0);
    const TAM = 50;
    try {
        const filtro = String(search || '').trim();
        const { sql: empCond, params: empParams } = condicionEmpresaComprobante(
            empId, req.user?.organizacionId, empId ? null : await empresasVisibles(req));
        const params = [...empParams];
        let where = empCond;
        if (filtro) {
            params.push(`%${String(filtro).replace(/[\\%_]/g, c => '\\' + c)}%`);   // «50%» o «_» se buscan como texto
            where += ` AND (c.glosa ILIKE $${params.length}
                        OR c.numero_comprobante::text ILIKE $${params.length}
                        OR c.folio::text ILIKE $${params.length})`;
        }

        const { rows: tot } = await pool.query(
            `SELECT COUNT(*)::int AS n FROM comprobantes c WHERE ${where}`, params);

        params.push(TAM, pagina * TAM);
        const { rows } = await pool.query(
            `SELECT c.id, c.fecha, c.glosa, c.numero_comprobante, c.estado,
                    c.contabilizado_por,
                    COALESCE(SUM(d.debe), 0)::float8  AS debe,
                    COALESCE(SUM(d.haber), 0)::float8 AS haber
               FROM comprobantes c
               LEFT JOIN comprobantes_detalle d ON d.comprobante_id = c.id
              WHERE ${where}
              GROUP BY c.id
              ORDER BY c.fecha DESC, c.numero_comprobante DESC
              LIMIT $${params.length - 1} OFFSET $${params.length}`, params);

        res.json({
            asientos: rows.map(r => ({
                id: r.id,
                fecha: r.fecha,
                descripcion: r.glosa,
                numero: r.numero_comprobante,
                debe: r.debe,
                haber: r.haber,
                estado: r.estado,
                usuario: r.contabilizado_por,
            })),
            total: tot[0]?.n || 0,
            page: pagina,
        });
    } catch (error) {
        console.error('❌ Error en libro diario:', error.message);
        res.status(500).json({ message: "Error al consultar el libro diario" });
    }
};

// CONCILIACION BANCARIA · NO ESTA CONSTRUIDA (auditado el 10-09-2026).
//
// LO QUE HACIA ANTES, Y POR QUE ERA LO PEOR DE TODO EL MODULO:
//
//     setTimeout(() => res.json({
//         success: true,
//         message: "IA ha procesado la cartola exitosamente",
//         matchedCount: 15, pendingCount: 2, accuracy: "98%"
//     }), 1500);
//
// Esperaba 1,5 segundos —para que PARECIERA que trabajaba— y despues informaba
// 15 movimientos conciliados con 98% de precision. Sin leer la cartola, sin
// tocar la base, sin mirar un solo movimiento.
//
// La diferencia con los otros datos inventados es que este MIENTE SOBRE UNA
// ACCION, no sobre una cifra. Quien lo usara daria por conciliada una cartola
// que nadie reviso, y la conciliacion bancaria es justamente el control que
// detecta pagos que faltan o cobros duplicados.
//
// Ademas era imposible que funcionara: `movimientos_bancarios` NO TIENE una
// columna donde marcar que un movimiento quedo conciliado. Aunque la IA
// hubiera hecho el trabajo, no habia donde guardarlo.
//
// QUE HACE FALTA PARA CONSTRUIRLA
//   1. una columna `conciliado` (y con que documento) en movimientos_bancarios
//   2. la regla de emparejamiento: por monto y fecha, por RUT, o manual
//   3. que un humano confirme antes de dar por conciliado
//
// Hay 555 movimientos bancarios cargados (feb a may 2026) esperando esto.
export const runBankReconciliationIA = async (_req, res) => {
    return res.status(501).json({
        success: false,
        implementado: false,
        message: 'La conciliación bancaria automática todavía no está construida. ' +
                 'Lo que había antes informaba movimientos conciliados sin revisar ' +
                 'la cartola, así que se retiró.',
    });
};

// --- Helpers para validación (Adaptados de insertar.js) ---
const normalizarRut = (rut) => {
    if (!rut) return null;
    let clean = String(rut).trim();
    if (!clean || clean.startsWith("#")) return null;

    clean = clean.replace(/\./g, "").replace(/-/g, "");
    if (clean.length < 2) return null;

    const cuerpo = clean.slice(0, -1);
    const dv = clean.slice(-1).toUpperCase();

    if (!/^\d+$/.test(cuerpo)) return null;
    if (!/^[0-9K]$/.test(dv)) return null;

    return `${cuerpo}-${dv}`;
};

const claveValida = (clave) => {
    if (!clave) return false;
    const clean = String(clave).trim();
    // Debe contener al menos un número
    return clean && /\d/.test(clean);
};

export const uploadAccountingExcel = async (req, res) => {
    if (!req.file) {
        return res.status(400).json({ message: "No se ha subido ningún archivo Excel." });
    }

    try {
        // 1. Leer el archivo desde el buffer
        const workbook = XLSX.read(req.file.buffer, { type: 'buffer' });
        const sheetName = workbook.SheetNames[0]; // Usar la primera hoja
        const sheet = workbook.Sheets[sheetName];
        
        // 2. Convertir a JSON (array de arrays para mantener índices de columnas)
        const data = XLSX.utils.sheet_to_json(sheet, { header: 1 });
        
        const validos = [];
        const incompletos = [];

        // 3. Procesar filas (saltando cabecera si es necesario)
        for (let i = 1; i < data.length; i++) {
            const row = data[i];
            // Índices basados en tu script anterior: 10 -> RUT, 11 -> Clave
            const rawRut = row[10]; 
            const rawClave = row[11];

            if (!rawRut && !rawClave) continue;

            const rut = normalizarRut(rawRut);
            const esClaveValida = claveValida(rawClave);

            if (rut && esClaveValida) {
                validos.push({ rut, clave: String(rawClave).trim() });
            } else {
                incompletos.push({ fila: i + 1, rawRut, rawClave });
            }
        }

        // 4. Insertar en Base de Datos
        if (validos.length > 0) {
            const client = await pool.connect();
            try {
                await client.query('BEGIN');
                for (const item of validos) {
                    // ⛔ ESTO NUNCA FUNCIONÓ Y NO SE DEBE ACTIVAR ASÍ COMO ESTÁ.
                    //
                    // La tabla `clientes` NO EXISTE en la base. El comentario
                    // original decía «Asumiendo tabla 'clientes'. Ajusta el nombre
                    // según tu DB real» y ese ajuste nunca se hizo, así que
                    // cualquier importación revienta con «relation "clientes" does
                    // not exist». Detectado el 01-09-2026 preparando todas las
                    // consultas del backend contra Postgres.
                    //
                    // Hoy no se nota porque NINGUNA pantalla llama a este endpoint
                    // (POST /accounting/importar-excel), y las 164 claves cargadas
                    // entraron por otra vía.
                    //
                    // Además guardaba la clave EN TEXTO PLANO. El destino correcto
                    // es `empresa_credenciales.sii_password_encrypted`, que es texto
                    // cifrado y va por `empresa_id`, no por RUT suelto — hay que
                    // resolver el RUT a su empresa antes de escribir.
                    //
                    // Se deja fallar a propósito, con un mensaje que explica qué
                    // pasa: silenciarlo haría creer que las claves se guardaron.
                    throw new Error(
                        'La importación de claves por Excel está sin terminar: escribía en una tabla ' +
                        'inexistente y en texto plano. Las claves del SII se cargan desde la ficha de ' +
                        'cada empresa, que las guarda cifradas.'
                    );
                    // eslint-disable-next-line no-unreachable
                    void item;
                }
                await client.query('COMMIT');
            } catch (err) {
                await client.query('ROLLBACK');
                throw err;
            } finally {
                client.release();
            }
        }

        res.json({
            success: true,
            message: "Importación de Excel completada",
            registrosProcesados: validos.length,
            registrosFallidos: incompletos.length,
            detallesFallidos: incompletos
        });

    } catch (error) {
        console.error("❌ Error procesando Excel:", error);
        res.status(500).json({ message: "Error interno al procesar el archivo" });
    }
};