// ============================================================================
// A QUIÉN SE LE MANDA UNA FACTURA POR WHATSAPP  ·  18-09-2026
// ----------------------------------------------------------------------------
// «Enviar por WhatsApp más rápido» — FACTURADOR. Definido por Mati el 04-09:
//
//   P5 · el botón abre WhatsApp Web con el contacto y el mensaje ya escritos;
//        él adjunta el PDF y le da enviar. Gratis, sin la API de pago.
//   P6 · «debe poder seleccionarse el número: el del representante legal o el
//        de otro contacto asociado a la empresa».
//
// Esto devuelve la lista de números de UN cliente, ya normalizados, para que la
// pantalla los ofrezca. No manda nada: el envío lo hace la persona.
//
// SE BUSCA POR RUT Y NO POR empresa_id, a propósito. En el libro de la firma
// (`documentos_emitidos`) `empresa_id` es el cliente facturado, pero en el de las
// demás empresas (`documentos_emitidos_empresa`) es el EMISOR — ver
// docs/…documentos-libros-por-empresa. El RUT del receptor dice lo mismo en los
// dos. Medido el 18-09-2026: 112 de 112 RUTs facturados en 60 días se resuelven
// a su empresa por rut_hash.
// ============================================================================
import { pool } from '../database/db.js';
import { generateHash } from '../utils/crypto.js';
import { empresaPermitida } from '../utils/scope.js';
import { numeroParaWhatsapp } from '../lib/whatsapp.js';

export const destinosWhatsapp = async (req, res) => {
    try {
        const rut = String(req.query.rut || '').replace(/\./g, '').trim().toUpperCase();
        if (!/^\d{7,8}-[\dK]$/.test(rut)) {
            return res.status(400).json({ success: false, message: 'RUT no válido.' });
        }
        const organizacionId = req.user?.organizacionId || null;

        const { rows: [empresa] } = await pool.query(
            `SELECT id, razon_social, whatsapp, telefono_corporativo
               FROM empresa
              WHERE rut_hash = $1 AND organizacion_id IS NOT DISTINCT FROM $2::uuid
              LIMIT 1`,
            [generateHash(rut), organizacionId]);

        // Aislamiento: la empresa tiene que ser de la organización de quien pide
        // y, si el usuario solo ve sus empresas asignadas, una de ellas. Se
        // contesta 404 igual que si no existiera: decir «existe pero no es tuya»
        // ya es contar algo que no corresponde.
        if (!empresa || !(await empresaPermitida(req, empresa.id))) {
            return res.status(404).json({ success: false, message: 'No hay un cliente con ese RUT en tu organización.' });
        }

        const { rows: reps } = await pool.query(
            `SELECT nombre, telefono FROM empresa_representante
              WHERE empresa_id = $1 ORDER BY principal DESC NULLS LAST, orden NULLS LAST`, [empresa.id]);
        const { rows: contactos } = await pool.query(
            `SELECT nombre, rol, telefono FROM empresa_contacto
              WHERE empresa_id = $1 AND activo IS NOT FALSE`, [empresa.id]);
        const { rows: personas } = await pool.query(
            `SELECT trim(concat_ws(' ', ps.nombre, ps.apellidos)) AS nombre, pe.cargo, pt.telefono
               FROM persona_empresa pe
               JOIN persona ps ON ps.id = pe.persona_id
               JOIN persona_telefono pt ON pt.persona_id = ps.id
              WHERE pe.empresa_id = $1
              ORDER BY pe.principal DESC NULLS LAST, pt.principal DESC NULLS LAST`, [empresa.id]);

        // Se arma en el orden en que Mati los nombró, y sin repetir un número:
        // si el teléfono de la empresa es el mismo del representante —pasa
        // seguido en las EIRL—, aparece una vez, con el nombre de la persona.
        const destinos = [];
        const vistos = new Map();
        const agregar = (tipo, nombre, crudo) => {
            const numero = numeroParaWhatsapp(crudo);
            if (!numero) return;
            if (vistos.has(numero)) {
                const previo = vistos.get(numero);
                if (!previo.nombre && nombre) previo.nombre = nombre;
                return;
            }
            const d = { tipo, nombre: nombre || '', numero };
            vistos.set(numero, d);
            destinos.push(d);
        };
        agregar('WhatsApp de la empresa', '', empresa.whatsapp);
        for (const r of reps) agregar('Representante legal', r.nombre, r.telefono);
        agregar('Teléfono de la empresa', '', empresa.telefono_corporativo);
        for (const c of contactos) agregar(c.rol ? `Contacto · ${c.rol}` : 'Contacto', c.nombre, c.telefono);
        for (const p of personas) agregar(p.cargo ? `Contacto · ${p.cargo}` : 'Contacto', p.nombre, p.telefono);

        return res.json({ success: true, empresa: { id: empresa.id, razonSocial: empresa.razon_social }, destinos });
    } catch (err) {
        console.error('❌ Error armando los destinos de WhatsApp:', err.message);
        return res.status(500).json({ success: false, message: 'Error al buscar los números del cliente.' });
    }
};
