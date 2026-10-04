// =====================================================================
// PERSONAS DE UNA EMPRESA · y quién pagó cada factura
// ---------------------------------------------------------------------
// EL PEDIDO
// «Añadir a una empresa nombres de personas externas o internas, para no tener
// problemas de quién me pagó por esa factura.»
//
// POR QUÉ NO ES EL REPRESENTANTE LEGAL
// El representante es una figura jurídica: quien firma ante el SII, y de quien
// el robot toma el RUT para entrar al portal. La persona con la que uno habla
// todos los días, o la que transfiere el pago, suele ser OTRA — el contador
// externo, la secretaria, el socio. Mezclarlos habría roto la extracción del
// SII, que lee de `empresa_representante`.
//
// EL NOMBRE SE CONGELA AL PAGAR
// En el cobro se guardan las dos cosas: el id del contacto y su nombre en
// texto. El nombre porque quien pagó en marzo pagó en marzo — aunque después
// esa persona deje la empresa y su ficha se corrija o se borre. Un registro
// contable no puede cambiar hacia atrás.
// =====================================================================
import { pool } from '../database/db.js';
import { encrypt, decrypt, generateHash } from '../utils/crypto.js';
import { cleanRut, validateRut } from '../lib/rut.js';
import { registrar } from '../utils/bitacora.js';
import { esFechaValida, hoyChile } from '../lib/hoyChile.js';
import { empresaPermitida, empresasVisibles } from '../utils/scope.js';
import { ES_UUID } from '../middleware/uuid.middleware.js';

const ROLES = ['contacto', 'pagador', 'contador', 'representante', 'otro'];
const MEDIOS = ['transferencia', 'efectivo', 'cheque', 'tarjeta', 'otro'];

/** Descifra sin tumbar la respuesta si un dato viejo no se puede leer. */
const verRut = (v) => { try { return v ? decrypt(v) : null; } catch { return null; } };

/** La empresa es de mi organización. Sin esto se verían contactos ajenos.
 *
 *  Y además una de MIS empresas, si solo veo las asignadas (rol Cliente o quien
 *  entra «desde cero»): antes se miraba solo la organización, así que la lista
 *  del CRM venía recortada pero los contactos, las facturas y las tareas de
 *  cualquier empresa de la firma se podían pedir por id. (02-10-2026)
 *  El segundo argumento se conserva para no tocar las llamadas. */
const empresaEsMia = async (empresaId, _organizacionId, req) =>
    !!(await empresaPermitida(req, empresaId));

// Texto opcional: null/undefined/'' → null. `.trim()` sobre un número o un
// objeto reventaba con un 500; lo que no es texto se rechaza antes (`noEsTexto`).
const textoOpcional = (v, max = 255) => {
    if (v === undefined || v === null) return null;
    const t = String(v).trim();
    return t ? t.slice(0, max) : null;
};
const noEsTexto = (...vs) => vs.some(v => v !== undefined && v !== null && typeof v !== 'string' && typeof v !== 'number');

// ---------------------------------------------------------------
export const listarContactos = async (req, res) => {
    try {
        const { empresaId } = req.params;
        if (!await empresaEsMia(empresaId, req.user?.organizacionId, req)) {
            return res.status(404).json({ success: false, message: 'Empresa no encontrada.' });
        }

        const { rows } = await pool.query(
            `SELECT id, nombre, rol, externo, rut_encrypted, email, telefono, nota, activo
               FROM empresa_contacto
              WHERE empresa_id = $1
              ORDER BY activo DESC, rol = 'pagador' DESC, nombre`, [empresaId]);

        return res.json({
            success: true,
            contactos: rows.map(c => ({
                id: c.id, nombre: c.nombre, rol: c.rol, externo: c.externo === true,
                rut: verRut(c.rut_encrypted), email: c.email, telefono: c.telefono,
                nota: c.nota, activo: c.activo !== false,
            })),
            roles: ROLES,
        });
    } catch (error) {
        console.error('❌ Error listando contactos:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudieron cargar los contactos.' });
    }
};

// El correo de un contacto se usa para mandarle facturas y avisos: uno mal
// escrito («malo») se aceptaba sin decir nada y el envío fallaba después.
const correoInvalido = (v) => {
    const t = String(v ?? '').trim();
    return t !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t);
};

// RUT de un contacto: opcional, pero si viene tiene que ser válido. Uno mal
// escrito generaba un `rut_hash` que después no encontraba a nadie.
// Devuelve { error } o { limpio } (null si vino vacío).
const rutContacto = (v) => {
    if (v === undefined || v === null || String(v).trim() === '') return { limpio: null };
    if (!validateRut(String(v))) return { error: 'El RUT no es válido (revisa el dígito verificador).' };
    return { limpio: cleanRut(String(v)) };
};

export const crearContacto = async (req, res) => {
    try {
        const { empresaId } = req.params;
        if (!await empresaEsMia(empresaId, req.user?.organizacionId, req)) {
            return res.status(404).json({ success: false, message: 'Empresa no encontrada.' });
        }

        if (noEsTexto(req.body?.nombre, req.body?.email, req.body?.telefono, req.body?.nota, req.body?.rut)) {
            return res.status(400).json({ success: false, message: 'Hay un dato que no es texto.' });
        }
        const nombre = String(req.body?.nombre || '').trim();
        if (!nombre) return res.status(400).json({ success: false, message: 'La persona necesita un nombre.' });
        if (nombre.length > 200) return res.status(400).json({ success: false, message: 'El nombre es muy largo.' });
        if (correoInvalido(req.body?.email)) return res.status(400).json({ success: false, message: 'El correo no es válido.' });

        // Un rol inventado se guardaba como «contacto» sin avisar (al editar sí se
        // rechazaba). Sin rol sigue siendo «contacto»; con uno inválido, 400.
        const rolPedido = req.body?.rol;
        if (rolPedido !== undefined && rolPedido !== null && rolPedido !== '' && !ROLES.includes(rolPedido)) {
            return res.status(400).json({ success: false, message: `Rol no válido. Debe ser: ${ROLES.join(', ')}.` });
        }
        const rol = rolPedido || 'contacto';
        const rut = rutContacto(req.body?.rut);
        if (rut.error) return res.status(400).json({ success: false, message: rut.error });
        const limpio = rut.limpio;

        const { rows } = await pool.query(
            `INSERT INTO empresa_contacto
                (empresa_id, nombre, rol, externo, rut_encrypted, rut_hash, email, telefono, nota)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
             RETURNING id, nombre, rol, externo, email, telefono, nota, activo`,
            [empresaId, nombre, rol, req.body?.externo === true,
             limpio ? encrypt(limpio) : null, limpio ? generateHash(limpio) : null,
             textoOpcional(req.body?.email), textoOpcional(req.body?.telefono, 50),
             textoOpcional(req.body?.nota, 2000)]);

        await registrar(req, {
            modulo: 'crm', accion: 'crear', entidad: 'contacto', entidadId: rows[0].id,
            descripcion: `Agregó a «${nombre}» (${rol}) como contacto de la empresa.`,
        });
        return res.status(201).json({ success: true, contacto: { ...rows[0], rut: limpio } });
    } catch (error) {
        console.error('❌ Error creando contacto:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo agregar la persona.' });
    }
};

export const actualizarContacto = async (req, res) => {
    try {
        const { contactoId } = req.params;
        const { rows: mio } = await pool.query(
            `SELECT c.id, c.empresa_id FROM empresa_contacto c JOIN empresa e ON e.id = c.empresa_id
              WHERE c.id = $1 AND e.organizacion_id IS NOT DISTINCT FROM $2::uuid`,
            [contactoId, req.user?.organizacionId || null]);
        if (!mio.length || !await empresaEsMia(mio[0].empresa_id, null, req)) {
            return res.status(404).json({ success: false, message: 'Contacto no encontrado.' });
        }
        if (noEsTexto(req.body?.nombre, req.body?.email, req.body?.telefono, req.body?.nota, req.body?.rut)) {
            return res.status(400).json({ success: false, message: 'Hay un dato que no es texto.' });
        }

        // Sin cuerpo JSON `req.body` es undefined y Object.hasOwn reventaba con 500.
        const body = req.body || {};
        const sets = [], vals = [];
        if (Object.hasOwn(body, 'nombre')) {
            const n = String(body.nombre || '').trim();
            if (!n) return res.status(400).json({ success: false, message: 'La persona necesita un nombre.' });
            if (n.length > 200) return res.status(400).json({ success: false, message: 'El nombre es muy largo.' });
            sets.push(`nombre = $${vals.push(n)}`);
        }
        if (Object.hasOwn(body, 'rol')) {
            if (!ROLES.includes(body.rol)) {
                return res.status(400).json({ success: false, message: `Rol no válido. Debe ser: ${ROLES.join(', ')}.` });
            }
            sets.push(`rol = $${vals.push(body.rol)}`);
        }
        if (Object.hasOwn(body, 'externo')) sets.push(`externo = $${vals.push(body.externo === true)}`);
        if (Object.hasOwn(body, 'email') && correoInvalido(body.email)) {
            return res.status(400).json({ success: false, message: 'El correo no es válido.' });
        }
        if (Object.hasOwn(req.body, 'email')) sets.push(`email = $${vals.push(textoOpcional(req.body.email))}`);
        if (Object.hasOwn(req.body, 'telefono')) sets.push(`telefono = $${vals.push(textoOpcional(req.body.telefono, 50))}`);
        if (Object.hasOwn(req.body, 'nota')) sets.push(`nota = $${vals.push(textoOpcional(req.body.nota, 2000))}`);
        // Se desactiva en vez de borrarse cuando ya pagó algo: ver eliminarContacto.
        if (Object.hasOwn(body, 'activo')) sets.push(`activo = $${vals.push(body.activo !== false)}`);
        if (Object.hasOwn(body, 'rut')) {
            const rut = rutContacto(body.rut);
            if (rut.error) return res.status(400).json({ success: false, message: rut.error });
            sets.push(`rut_encrypted = $${vals.push(rut.limpio ? encrypt(rut.limpio) : null)}`);
            sets.push(`rut_hash = $${vals.push(rut.limpio ? generateHash(rut.limpio) : null)}`);
        }
        if (!sets.length) return res.status(400).json({ success: false, message: 'No hay nada que cambiar.' });

        sets.push('updated_at = NOW()');
        vals.push(contactoId);
        const { rows } = await pool.query(
            `UPDATE empresa_contacto SET ${sets.join(', ')} WHERE id = $${vals.length}
             RETURNING id, nombre, rol, externo, email, telefono, nota, activo`, vals);

        await registrar(req, {
            modulo: 'crm', accion: 'editar', entidad: 'contacto', entidadId: contactoId,
            descripcion: `Editó al contacto «${rows[0].nombre}».`,
        });
        return res.json({ success: true, contacto: rows[0] });
    } catch (error) {
        console.error('❌ Error actualizando contacto:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo actualizar la persona.' });
    }
};

// Quien ya figura como pagador de una factura NO se borra: se desactiva.
// Borrarlo dejaría el cobro sin poder decir quién pagó, y eso es dato contable.
export const eliminarContacto = async (req, res) => {
    try {
        const { contactoId } = req.params;
        const { rows: mio } = await pool.query(
            `SELECT c.id, c.nombre, c.empresa_id FROM empresa_contacto c JOIN empresa e ON e.id = c.empresa_id
              WHERE c.id = $1 AND e.organizacion_id IS NOT DISTINCT FROM $2::uuid`,
            [contactoId, req.user?.organizacionId || null]);
        if (!mio.length || !await empresaEsMia(mio[0].empresa_id, null, req)) {
            return res.status(404).json({ success: false, message: 'Contacto no encontrado.' });
        }

        const { rows: [u] } = await pool.query(
            `SELECT COUNT(*)::int AS n FROM cobro_mensual WHERE pagado_por_contacto_id = $1`,
            [contactoId]);

        if (u.n > 0) {
            await pool.query(
                `UPDATE empresa_contacto SET activo = FALSE, updated_at = NOW() WHERE id = $1`,
                [contactoId]);
            await registrar(req, {
                modulo: 'crm', accion: 'editar', entidad: 'contacto', entidadId: contactoId,
                descripcion: `Desactivó a «${mio[0].nombre}» (figura como pagador de ${u.n} factura(s)).`,
            });
            return res.json({
                success: true, desactivado: true,
                message: `Figura como pagador de ${u.n} factura(s), así que se desactivó en vez de borrarse.`,
            });
        }

        await pool.query('DELETE FROM empresa_contacto WHERE id = $1', [contactoId]);
        await registrar(req, {
            modulo: 'crm', accion: 'eliminar', entidad: 'contacto', entidadId: contactoId,
            descripcion: `Eliminó al contacto «${mio[0].nombre}».`,
        });
        return res.json({ success: true, desactivado: false });
    } catch (error) {
        console.error('❌ Error eliminando contacto:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo eliminar la persona.' });
    }
};

// ---------------------------------------------------------------
// QUIÉN PAGÓ ESTA FACTURA
// ---------------------------------------------------------------
// Marca el cobro como pagado y deja registrado quién lo pagó. Es la respuesta a
// «¿quién me pagó por esa factura?», que hasta ahora no se podía contestar.
export const registrarPago = async (req, res) => {
    try {
        const { cobroId } = req.params;
        const { rows: cobro } = await pool.query(
            `SELECT c.id, c.empresa_id, c.folio, c.estado, e.razon_social
               FROM cobro_mensual c JOIN empresa e ON e.id = c.empresa_id
              WHERE c.id = $1 AND e.organizacion_id IS NOT DISTINCT FROM $2::uuid`,
            [cobroId, req.user?.organizacionId || null]);
        if (!cobro.length || !await empresaEsMia(cobro[0].empresa_id, null, req)) {
            return res.status(404).json({ success: false, message: 'Cobro no encontrado.' });
        }

        // NO TODO COBRO SE PUEDE MARCAR PAGADO · 02-10-2026
        // Esto escribía PAGADA sobre cualquier estado:
        //   · ANULADA — la factura se dio de baja con una nota de crédito; un
        //     «pago» sobre ella es plata que no corresponde a ningún documento.
        //   · POR_EMITIR — todavía no hay factura. Marcarlo pagado lo saca de la
        //     facturación del mes: el cliente pagó y la factura no se emite nunca.
        // Un cobro ya PAGADO sí se acepta: es corregir quién pagó o el medio,
        // y su fecha de pago se conserva salvo que se mande otra.
        const PAGABLES = ['PENDIENTE_PAGO', 'PENDIENTE_RECIBO', 'PAGADA'];
        if (!PAGABLES.includes(cobro[0].estado)) {
            return res.status(409).json({
                success: false,
                message: cobro[0].estado === 'ANULADA'
                    ? 'Esa factura está anulada por una nota de crédito: no se le puede registrar un pago.'
                    : 'Ese cobro todavía no tiene factura emitida. Emítela antes de registrar el pago.',
            });
        }
        if (req.body?.contactoId && !ES_UUID.test(String(req.body.contactoId))) {
            return res.status(400).json({ success: false, message: 'Esa persona no es contacto de esta empresa.' });
        }

        const medio = MEDIOS.includes(req.body?.medioPago) ? req.body.medioPago : null;
        if (req.body?.medioPago && !medio) {
            return res.status(400).json({ success: false, message: `Medio de pago no válido. Debe ser: ${MEDIOS.join(', ')}.` });
        }

        // El pagador puede venir como contacto ya guardado o como nombre suelto.
        // Las dos formas sirven: obligar a crear un contacto para poder marcar un
        // pago haría que nadie marcara los pagos.
        let contactoId = req.body?.contactoId || null;
        let nombre = String(req.body?.pagadoPor || '').trim() || null;

        if (contactoId && !ES_UUID.test(String(contactoId))) {
            return res.status(400).json({ success: false, message: 'Esa persona no es contacto de esta empresa.' });
        }
        if (contactoId) {
            const { rows: c } = await pool.query(
                `SELECT nombre FROM empresa_contacto WHERE id = $1 AND empresa_id = $2`,
                [contactoId, cobro[0].empresa_id]);
            if (!c.length) {
                return res.status(400).json({ success: false, message: 'Esa persona no es contacto de esta empresa.' });
            }
            // El nombre se congela acá: si mañana el contacto cambia, el registro
            // de quién pagó esta factura sigue diciendo lo mismo.
            nombre = c[0].nombre;
        }

        // «2026-09-15» a secas es medianoche UTC: en Chile se veía «pagado el 14».
        // Un día suelto se guarda a mediodía de Chile; si viene con hora, tal cual.
        const fp = req.body?.fechaPago;
        const soloDia = typeof fp === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fp);
        // Sin fecha nueva, un cobro que ya estaba pagado conserva la suya: corregir
        // el pagador no puede mover el día en que entró la plata.
        const conservar = !fp && cobro[0].estado === 'PAGADA';
        const fecha = !fp ? new Date()
            : soloDia ? (esFechaValida(fp) ? new Date(`${fp}T12:00:00-04:00`) : new Date(NaN))
            : new Date(fp);
        if (Number.isNaN(fecha.getTime())) {
            return res.status(400).json({ success: false, message: 'La fecha de pago no es válida.' });
        }
        // Igual que en los abonos: un pago que todavía no ocurrió no es un pago.
        if (fecha.toLocaleDateString('en-CA', { timeZone: 'America/Santiago' }) > hoyChile()) {
            return res.status(400).json({ success: false, message: 'La fecha de pago no puede ser futura.' });
        }

        const { rows } = await pool.query(
            `UPDATE cobro_mensual
                SET estado = 'PAGADA',
                    fecha_pago = CASE WHEN $6::boolean THEN COALESCE(fecha_pago, $1) ELSE $1 END,
                    pagado_por_contacto_id = $2, pagado_por_nombre = $3, medio_pago = $4,
                    updated_at = NOW()
              WHERE id = $5
              RETURNING id, folio, fecha_pago, pagado_por_nombre, medio_pago`,
            [fecha, contactoId, nombre, medio, cobroId, conservar]);

        await registrar(req, {
            modulo: 'cobros', accion: 'editar', entidad: 'cobro', entidadId: cobroId,
            descripcion: `Marcó pagada la factura ${cobro[0].folio || '(sin folio)'} de ${cobro[0].razon_social}` +
                         (nombre ? `, pagada por ${nombre}.` : '.'),
            detalle: { medioPago: medio, pagadoPor: nombre },
        });
        return res.json({ success: true, cobro: rows[0] });
    } catch (error) {
        console.error('❌ Error registrando el pago:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo registrar el pago.' });
    }
};

// ---------------------------------------------------------------
// LAS ÚLTIMAS FACTURAS DE UNA EMPRESA
// ---------------------------------------------------------------
// «Una empresa puede ser facturada hasta 4 veces al mes, y si se le hizo una
// nota de crédito debe salir que fue anulada.»
//
// Por eso NO se muestra solo la del mes: se muestran las últimas, cada una con
// su folio, su fecha, quién la pagó y si quedó anulada.
export const ultimasFacturas = async (req, res) => {
    try {
        const { empresaId } = req.params;
        if (!await empresaEsMia(empresaId, req.user?.organizacionId, req)) {
            return res.status(404).json({ success: false, message: 'Empresa no encontrada.' });
        }
        const limite = Math.min(Math.max(parseInt(req.query.limite, 10) || 3, 1), 12);

        const { rows } = await pool.query(
            `SELECT c.id, c.periodo, c.folio, c.tipo_dte, c.estado,
                    c.monto_esperado, c.monto_facturado, c.monto_anulado,
                    c.fecha_emision, c.fecha_vencimiento, c.fecha_pago,
                    c.pagado_por_nombre, c.medio_pago
               FROM cobro_mensual c
              WHERE c.empresa_id = $1
              ORDER BY COALESCE(c.fecha_emision, c.periodo) DESC, c.created_at DESC
              LIMIT $2`, [empresaId, limite]);

        return res.json({
            success: true,
            facturas: rows.map(f => ({
                id: f.id,
                periodo: f.periodo,
                folio: f.folio,
                tipoDte: f.tipo_dte,
                estado: f.estado,
                // `anulada` es lo que la pantalla necesita saber de un vistazo:
                // hubo nota de crédito sobre esta factura.
                anulada: f.estado === 'ANULADA' || Number(f.monto_anulado || 0) > 0,
                montoAnulado: Number(f.monto_anulado || 0),
                montoEsperado: Number(f.monto_esperado || 0),
                montoFacturado: Number(f.monto_facturado || 0),
                fechaEmision: f.fecha_emision,
                fechaVencimiento: f.fecha_vencimiento,
                fechaPago: f.fecha_pago,
                pagadoPor: f.pagado_por_nombre,
                medioPago: f.medio_pago,
            })),
        });
    } catch (error) {
        console.error('❌ Error listando las últimas facturas:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudieron cargar las facturas.' });
    }
};

// ---------------------------------------------------------------
// BUSCAR EMPRESAS · para vincular una tarea a un cliente
// ---------------------------------------------------------------
// Devuelve solo id, razón social y RUT. La lista completa del CRM trae decenas
// de campos por empresa —cobranza, F29, renta, credenciales— y para elegir un
// nombre en un desplegable eso es traer un camión para mover una caja.
export const buscarEmpresas = async (req, res) => {
    try {
        const q = String(req.query.q || '').trim();
        if (q.length < 2) return res.json({ success: true, empresas: [] });
        // Quien solo ve sus empresas asignadas solo puede buscar entre ellas.
        // `null` = sin recorte por usuario. (02-10-2026)
        const visibles = await empresasVisibles(req);

        const { rows } = await pool.query(
            `SELECT id, razon_social, rut_encrypted, activo
               FROM empresa
              WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid
                AND es_principal = false
                AND razon_social ILIKE $2
                AND ($3::uuid[] IS NULL OR id = ANY($3::uuid[]))
              ORDER BY activo DESC, razon_social
              LIMIT 8`,
            // Se escapan los comodines de LIKE para que un guion bajo o un %
            // escritos por el usuario se busquen como texto y no como patrón.
            [req.user?.organizacionId || null, `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`, visibles]);

        return res.json({
            success: true,
            empresas: rows.map(e => ({
                id: e.id,
                razonSocial: e.razon_social,
                rut: verRut(e.rut_encrypted),
                activo: e.activo !== false,
            })),
        });
    } catch (error) {
        console.error('❌ Error buscando empresas:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudo buscar.' });
    }
};

// ---------------------------------------------------------------
// LAS TAREAS DE UNA EMPRESA · 17-09-2026
// ---------------------------------------------------------------
// Pedido del dueño: «necesito que todo esté unido, es decir, si hay cambios en
// uno haga cambios en el otro».
//
// QUÉ ESTABA PASANDO, MEDIDO
// La ficha del cliente tenía un botón «Tareas» que decía «ver las tareas
// pendientes con este cliente» y llevaba a /tareas?sub=todas: la lista COMPLETA,
// sin filtrar por el cliente que uno tenía abierto. Prometía una cosa y hacía
// otra.
//
// Y el vínculo ya existía en los dos lados: la tabla `tarea` tiene `empresa_id`
// y el panel de tareas ya deja elegir la empresa al crearla (buscarEmpresas, acá
// arriba). Lo que faltaba era el camino de vuelta: abrir un cliente y ver qué se
// está haciendo por él. Por eso de 661 tareas ninguna tenía empresa: se podía
// vincular, pero el vínculo no se veía en ninguna parte, así que nadie lo usaba.
//
// LAS SUBTAREAS NO SE LISTAN APARTE
// Una tarea madre con 20 subtareas llenaría la ficha con 21 filas de lo mismo.
// Se muestran las madres y, en cada una, cuántas subtareas le quedan abiertas.
export const tareasDeEmpresa = async (req, res) => {
    try {
        const { empresaId } = req.params;
        if (!await empresaEsMia(empresaId, req.user?.organizacionId, req)) {
            return res.status(404).json({ success: false, message: 'Empresa no encontrada.' });
        }
        const limite = Math.min(Math.max(parseInt(req.query.limite, 10) || 8, 1), 50);

        const { rows } = await pool.query(
            `SELECT t.id, t.titulo, t.estado, t.prioridad, t.vence_at, t.completed_at,
                    u.nombre AS responsable,
                    (SELECT COUNT(*) FROM tarea s
                      WHERE s.parent_id = t.id
                        AND s.archivada_at IS NULL
                        AND s.estado NOT IN ('completada','cancelada')) AS subtareas_abiertas
               FROM tarea t
               LEFT JOIN usuario u ON u.id = t.responsable_id
              WHERE t.empresa_id = $1
                AND t.archivada_at IS NULL
                AND t.parent_id IS NULL
                -- Las PRIVADAS solo para quien está metido en ellas o un
                -- administrador: la ficha del cliente mostraba sus títulos a
                -- cualquiera que la abriera. (02-10-2026)
                AND (t.visibilidad <> 'privada' OR $3::boolean
                     OR t.responsable_id = $4 OR t.creado_por = $4
                     OR EXISTS (SELECT 1 FROM tarea_colaborador tc WHERE tc.tarea_id = t.id AND tc.usuario_id = $4))
              -- Lo que está vivo primero, y dentro de eso lo más urgente: una
              -- tarea vencida tiene que saltar a la vista antes que una recién
              -- creada. Las cerradas van al final, como referencia.
              ORDER BY (t.estado IN ('completada','cancelada')) ASC,
                       t.vence_at ASC NULLS LAST,
                       t.created_at DESC
              LIMIT $2`,
            [empresaId, limite, req.user?.rol === 'Administrador', req.user?.usuarioId || null]);

        // El conteo va aparte del listado: el listado está limitado y la ficha
        // necesita decir «3 de 12», no «3».
        const { rows: [tot] } = await pool.query(
            `SELECT COUNT(*) AS total,
                    COUNT(*) FILTER (WHERE estado NOT IN ('completada','cancelada')) AS abiertas,
                    COUNT(*) FILTER (WHERE estado NOT IN ('completada','cancelada')
                                       AND vence_at IS NOT NULL AND vence_at < NOW()) AS vencidas
               FROM tarea t
              WHERE empresa_id = $1 AND archivada_at IS NULL AND parent_id IS NULL
                AND (t.visibilidad <> 'privada' OR $2::boolean
                     OR t.responsable_id = $3 OR t.creado_por = $3
                     OR EXISTS (SELECT 1 FROM tarea_colaborador tc WHERE tc.tarea_id = t.id AND tc.usuario_id = $3))`,
            [empresaId, req.user?.rol === 'Administrador', req.user?.usuarioId || null]);

        return res.json({
            success: true,
            total: Number(tot.total || 0),
            abiertas: Number(tot.abiertas || 0),
            vencidas: Number(tot.vencidas || 0),
            tareas: rows.map(t => ({
                id: t.id,
                titulo: t.titulo,
                estado: t.estado,
                prioridad: t.prioridad,
                venceAt: t.vence_at,
                completedAt: t.completed_at,
                responsable: t.responsable,
                subtareasAbiertas: Number(t.subtareas_abiertas || 0),
                // Se calcula acá y no en la pantalla: la fecha del navegador
                // puede estar corrida, y «vencida» decide de qué color se pinta.
                vencida: t.estado !== 'completada' && t.estado !== 'cancelada'
                         && t.vence_at !== null && new Date(t.vence_at) < new Date(),
            })),
        });
    } catch (error) {
        console.error('❌ Error listando las tareas de la empresa:', error.message);
        return res.status(500).json({ success: false, message: 'No se pudieron cargar las tareas.' });
    }
};
