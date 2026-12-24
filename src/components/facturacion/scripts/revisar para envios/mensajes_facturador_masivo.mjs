import puppeteer from 'puppeteer';
import nodemailer from 'nodemailer';
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import pdf from 'pdf-parse/lib/pdf-parse.js';
import { pool } from '../../../../database/db.js';
import { cerrarSesionSii } from '../../../../utils/siiSesion.js';
import { enlaceParaCorreo } from '../../../../services/flow/pagosFlow.js';
import { tarjetaParaCorreo } from '../../../../services/flow/tarjetaCorreos.js';
import { TEXTO_AUTORIZACION, textoCargoProgramado } from '../../../../lib/cargoTarjeta.js';
import { rutDelReceptor, empresaDelReceptor } from '../../../../lib/receptorDeFactura.js';
import crypto from 'crypto';
import { enviarEmail } from '../../../../services/correo/resendApi.js';
import { pegarProveedor } from '../../../../utils/registroEnvio.js';
import {
    htmlATexto, etiquetasResend, encabezadosBaja, urlBajaApiDesde,
    direccionRespuesta, unirResponderA, tipoValido,
} from '../../../../lib/correoResend.js';
import { conMarca } from '../../../../lib/correoReglas.js';

// Sin «onboarding@resend.dev» (04-12-2026): ver enviarPorResend.
const REMITENTE_POR_OMISION = '"Matias Olivos" <matias.olivos@vsvconsultores.com>';
// La API pública: el botón «darse de baja» de Gmail le pega acá directo.
const PUBLIC_API_CORREO = (process.env.PUBLIC_API_URL || 'https://vsv-contadores-production-b077.up.railway.app/api').replace(/\/+$/, '');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const delay = (ms) => new Promise(res => setTimeout(res, ms));

// Cierra sesión en el SII de forma segura antes de matar el navegador.
async function cerrarSesionSiiSimple(page) {
    if (!page || page.isClosed?.()) return;
    // Cierra la AUTENTICACIÓN, no solo Mi SII: ver utils/siiSesion.js.
    if (await cerrarSesionSii(page)) {
        await delay(1500);
        console.log('   🔒 [SII] Sesión cerrada correctamente.');
    } else {
        // Respaldo: limpiar cookies para que no quede sesión "fantasma".
        try {
            const client = await page.target().createCDPSession();
            await client.send('Network.clearBrowserCookies');
            console.log('   🧹 [SII] Cookies limpiadas (logout de respaldo).');
        } catch (e2) {}
    }
}

// =====================================================================
// ⚙️ CONFIGURACIONES PRINCIPALES
// =====================================================================

const FOLIOS_PERMITIDOS = [
    "1115",
    "1113",
    "1112",
    "1111",
    "1110",
    "1109",
    "1108",
    "1106",
    "1105",
    "1104",
    "1102",
    "1101",
    "1100",
    "1098",
    "1097",
    "1096",
    "1095",
    "1093",
    "1092",
    "1091",
    "1090",
    "1089",
    "1088",
    "1087",
    "1086",
    "1085",
    "1084",
    "1083",
    "1082",
    "1081",
    "1080",
    "1078",
    "1076",
    "1075",
    "1073",
    "1072",
    "1071",
    "1070",
    "1069",
    "1068",
    "1066",
    "1064",
    "1063",
    "1061",
    "1060",
    "1059",
    "1057",
    "1056",
    "1054",
    "1053",
    "1052",
    "1051",
    "1050",
    "1049",
    "1048",
    "1047",
    "1046",
    "1044",
    "1042",
    "1041",
    "1040",
    "1038",
    "1037",
    "1035",
    "1033",
    "1032",
    "1030",
    "1029",
    "1028",
    "1027",
    "1026",
    "1025",
    "1024",
    "1023",
    "1022",
    "1020",
    "1019",
    "1018",
    "1017",
    "1016",
    "1015",
    "1014",
    "1013",
    "1012",
    "1011",
    "1010",
    "1009"
];

// =====================================================================
// 📁 CONFIGURACIÓN DE CARPETAS UNIVERSAL
// =====================================================================

const carpetaDescargasTemporal = path.join(__dirname, 'pdf_descargados');
if (!fs.existsSync(carpetaDescargasTemporal)) fs.mkdirSync(carpetaDescargasTemporal);

// BARRIDO DE PDFs VIEJOS.
//
// El PDF se baja solo para adjuntarlo al correo y se borra al terminar, pero si
// la emisión falla a medio camino el archivo queda ahí para siempre. Son
// FACTURAS REALES de clientes acumulándose dentro de `src/`: el 28-08-2026
// había cinco, y tres se habían commiteado al repositorio.
//
// Se borran los de más de 24 horas: los del día pueden estar en uso por un lote
// en curso o servir para reintentar un envío que falló hace un rato.
export function limpiarPdfsViejos(horas = 24) {
    try {
        const limite = Date.now() - horas * 3600 * 1000;
        let n = 0;
        for (const f of fs.readdirSync(carpetaDescargasTemporal)) {
            if (!f.toLowerCase().endsWith('.pdf')) continue;
            const ruta = path.join(carpetaDescargasTemporal, f);
            if (fs.statSync(ruta).mtimeMs < limite) { fs.unlinkSync(ruta); n++; }
        }
        if (n) console.log(`🧹 ${n} PDF(s) temporales de más de ${horas}h eliminados.`);
    } catch (e) {
        console.log(`⚠️ No se pudieron limpiar los PDFs temporales: ${e.message}`);
    }
}

let rutaBaseDescargas = path.join(os.homedir(), 'Downloads');
if (!fs.existsSync(rutaBaseDescargas)) {
    rutaBaseDescargas = path.join(os.homedir(), 'Descargas'); 
}

const carpetaDescargasPC = path.join(rutaBaseDescargas, 'facturacion masiva');
if (!fs.existsSync(carpetaDescargasPC)) {
    fs.mkdirSync(carpetaDescargasPC, { recursive: true });
}

// =====================================================================
// 📒 REGISTRO DE CORREOS ENVIADOS (para mostrarlo en la página)
// Guarda cada intento de correo en un JSON en la raíz del proyecto.
// =====================================================================
const RUTA_LOG_CORREOS = path.join(process.cwd(), 'correos_facturas_log.json');

export async function registrarCorreoEnLog({ folio, rut, razonSocial, correo, estado, motivo, datos }) {
    const folioStr = folio ? String(folio) : '';

    // 1) GUARDAR EN LA BASE DE DATOS (1 fila por folio: se actualiza en cada envío/reenvío)
    if (folioStr) {
        try {
            await pool.query(
                // La organización sale del cobro del cliente. Se busca primero por
                // folio y, si no aparece, por el RUT de la empresa.
                //
                // POR QUÉ EL RESPALDO POR RUT: en el lote masivo el correo se
                // registra apenas sale, y el folio recién se escribe en
                // `cobro_mensual` al final, cuando corre `vincularFolios`. Buscar
                // solo por folio no encontraba nada y la fila quedaba con
                // organizacion_id NULL —invisible en Correo Masivo, que filtra por
                // organización—. El 28-08-2026 los 95 correos del lote quedaron
                // así y la pantalla mostraba "aún no hay correos registrados".
                `INSERT INTO correos_facturas (folio, rut, razon_social, correo, estado, motivo, datos, fecha, organizacion_id)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(),
                         COALESCE(
                           (SELECT cm.organizacion_id FROM cobro_mensual cm
                             WHERE TRIM(cm.folio) = TRIM($1) ORDER BY cm.periodo DESC LIMIT 1),
                           -- Respaldo por el documento emitido, que sí tiene el
                           -- folio y el RUT desde el momento de la emisión.
                           (SELECT e.organizacion_id
                              FROM documentos_emitidos de JOIN empresa e ON e.id = de.empresa_id
                             WHERE de.folio::text = TRIM($1) AND de.tipo_dte IN (33, 34)
                             ORDER BY de.fecha_emision DESC LIMIT 1),
                           -- ÚLTIMO RESPALDO: POR EL RUT DEL CLIENTE.
                           --
                           -- Los dos de arriba dependen de que la factura ya esté
                           -- guardada, y eso puede no haber pasado todavía: si el
                           -- guardado falla —el 31-08-2026 la 1476 no llegó ni a
                           -- documentos_emitidos ni a cobro_mensual— los dos
                           -- devuelven NULL y la fila queda invisible en Correo
                           -- Masivo, que filtra por organización.
                           --
                           -- El RUT, en cambio, se conoce desde el primer momento:
                           -- es a quién se le está facturando. Por eso sirve de
                           -- red cuando todo lo demás falló.
                           (SELECT e.organizacion_id FROM empresa e
                             WHERE e.rut_hash = encode(sha256(TRIM($2)::bytea), 'hex')
                             LIMIT 1)
                         ))
                 ON CONFLICT (folio) DO UPDATE SET
                    rut = EXCLUDED.rut,
                    razon_social = EXCLUDED.razon_social,
                    correo = EXCLUDED.correo,
                    estado = EXCLUDED.estado,
                    motivo = EXCLUDED.motivo,
                    datos = COALESCE(EXCLUDED.datos, correos_facturas.datos),
                    organizacion_id = COALESCE(EXCLUDED.organizacion_id, correos_facturas.organizacion_id),
                    fecha = NOW()`,
                [folioStr, rut || '', razonSocial || '', correo || '', estado || 'desconocido', motivo || '', datos ? JSON.stringify(datos) : null]
            );
        } catch (e) {
            console.log(`⚠️ [LOG CORREOS BD] No se pudo registrar en BD: ${e.message}`);
        }
    }

    // 2) RESPALDO EN ARCHIVO JSON (por si la BD estuviera caída)
    try {
        let registros = [];
        if (fs.existsSync(RUTA_LOG_CORREOS)) {
            try { registros = JSON.parse(fs.readFileSync(RUTA_LOG_CORREOS, 'utf-8')) || []; }
            catch (e) { registros = []; }
        }
        registros.push({
            fecha: new Date().toISOString(),
            folio: folioStr, rut: rut || '', razonSocial: razonSocial || '',
            correo: correo || '', estado: estado || 'desconocido', motivo: motivo || '', datos: datos || null
        });
        if (registros.length > 1000) registros = registros.slice(-1000);
        fs.writeFileSync(RUTA_LOG_CORREOS, JSON.stringify(registros, null, 2));
    } catch (e) { /* el respaldo es opcional */ }
}

// =====================================================================
// FUNCIONES AUXILIARES
// =====================================================================

async function extraerDatosDelPDF(rutaPDF) {
    try {
        const dataBuffer = fs.readFileSync(rutaPDF);
        const data = await pdf(dataBuffer);
        
        const lineas = data.text.split('\n').map(l => l.trim()).filter(l => l !== '');
        const textoLimpio = data.text.replace(/\n/g, ' ');

        let correo = "No_encontrado@falta_correo.cl";
        const lineaContacto = lineas.find(l => l.toUpperCase().includes('CONTACTO:'));
        if (lineaContacto) {
            const emailMatch = lineaContacto.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
            if (emailMatch) correo = emailMatch[0];
        }

        const netoMatch = textoLimpio.match(/MONTO NETO\s*\$\s*([\d.]+)/i);
        const ivaMatch = textoLimpio.match(/I\.V\.A\.\s*19%\s*\$\s*([\d.]+)/i);
        const totalMatch = textoLimpio.match(/TOTAL\s*\$\s*([\d.]+)/i);

        let descripcionList = [];
        let enTabla = false;
        
        for (let i = 0; i < lineas.length; i++) {
            // Se sacan los bordes de la tabla («|», «-----»), NO los guiones de
            // adentro: borrarlos dejaba «Vigencia del 22102026 al 21102027.
            // Solicitud OV20260023» en el correo (factura 1615, 22-10-2026).
            let L = lineas[i].replace(/\|/g, '').replace(/^[-_\s]+|[-_\s]+$/g, '').trim();
            let upperL = L.toUpperCase();
            
            if (!enTabla && (upperL === 'VALOR' || upperL === 'VALOR $' || upperL.endsWith('VALOR'))) {
                enTabla = true;
                continue;
            }
            
            if (enTabla) {
                if (upperL.includes('FORMA DE PAGO') || upperL.includes('MONTO NETO') || upperL.includes('TIMBRE ELECTR')) {
                    break;
                }
                
                if (L === '' || L === '_') continue;
                if (/^[\$%\d.,\s]+$/.test(L)) continue; 
                
                if (upperL.includes('SERVICIOS CORRESPONDIENTES')) {
                    continue;
                }
                
                descripcionList.push(L);
            }
        }
        
        let descripcion = descripcionList.join(' ').trim();
        if (!descripcion) descripcion = "Servicio Contable";

        return {
            correo: correo,
            neto: netoMatch ? netoMatch[1] : "0",
            iva: ivaMatch ? ivaMatch[1] : "0",
            total: totalMatch ? totalMatch[1] : "0",
            descripcion: descripcion
        };
    } catch (e) {
        return {
            correo: "Error_al_leer@pdf.cl",
            neto: "0",
            iva: "0",
            total: "0",
            descripcion: "Servicio Contable"
        };
    }
}

// Formatea un monto a pesos chilenos con puntos de mil. "11819816" -> "11.819.816"
function fmtMoneda(valor) {
    const n = parseInt(String(valor ?? "").replace(/[^0-9]/g, ""), 10);
    if (!n || isNaN(n)) return "0";
    return n.toLocaleString("es-CL");
}

// Formatea un RUT a "77.904.639-7"
function fmtRut(rut) {
    const limpio = String(rut ?? "").toUpperCase().replace(/[^0-9K]/g, "");
    if (limpio.length < 2) return String(rut ?? "");
    const cuerpo = limpio.slice(0, -1).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    return `${cuerpo}-${limpio.slice(-1)}`;
}

// Crea un transporter de Gmail por puerto (587 STARTTLS o 465 SSL) con timeouts cortos.
function crearTransporterGmail(port) {
    return nodemailer.createTransport({
        host: 'smtp.gmail.com',
        port,
        secure: port === 465, // 465 = SSL directo; 587 = STARTTLS
        family: 4, // 🔧 FORZAR IPv4: la red no tiene IPv6 (daba "ENETUNREACH" a una IP v6)
        auth: {
            user: process.env.GMAIL_EMAIL_PRINCIPAL,
            pass: process.env.GMAIL_PASSWORD_PRINCIPAL
        },
        connectionTimeout: 15000, // 15s: si el puerto está bloqueado, fallamos rápido y probamos el otro
        greetingTimeout: 15000,
        socketTimeout: 20000,
        tls: { rejectUnauthorized: false }
    });
}

// ============================================================
// 📧 ENVÍO POR LA API DE GMAIL (HTTPS) — el correo SALE de tu Gmail,
// pero por HTTPS en vez de SMTP, así NO lo bloquea Railway.
// Requiere: GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN.
// ============================================================
async function obtenerAccessTokenGmail() {
    const res = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            client_id: process.env.GMAIL_CLIENT_ID,
            client_secret: process.env.GMAIL_CLIENT_SECRET,
            refresh_token: process.env.GMAIL_REFRESH_TOKEN,
            grant_type: 'refresh_token'
        })
    });
    const data = await res.json().catch(() => ({}));
    if (!data.access_token) {
        throw new Error(`No se obtuvo access_token de Google (${res.status}): ${JSON.stringify(data)}`);
    }
    return data.access_token;
}

// Arma el mensaje MIME crudo (con adjuntos/firma) usando nodemailer SIN enviarlo.
function construirMime(mailOptions) {
    return new Promise((resolve, reject) => {
        const t = nodemailer.createTransport({ streamTransport: true, newline: 'unix', buffer: true });
        t.sendMail(mailOptions, (err, info) => {
            if (err) return reject(err);
            resolve(info.message); // Buffer con el MIME completo
        });
    });
}

async function enviarPorGmailApi(mailOptions) {
    const accessToken = await obtenerAccessTokenGmail();
    const mime = await construirMime(mailOptions);
    // base64url (sin +, /, ni = al final), como exige la API de Gmail.
    const raw = mime.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

    const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ raw })
    });
    if (!res.ok) {
        const txt = await res.text().catch(() => '');
        throw new Error(`Gmail API ${res.status}: ${txt}`);
    }
    return true;
}

// Envía por la API HTTPS de Resend (funciona donde SMTP está bloqueado, ej: Railway).
// Reusa el mismo mailOptions de nodemailer: los adjuntos (PDF) van como adjuntos y
// la firma va como imagen EN LÍNEA, referenciada desde el HTML con cid:.
//
// 04-12-2026 (Resend Pro): la llamada pasa por services/correo/resendApi.js,
// que lleva el ritmo y los reintentos, y el correo sale con:
//   · Idempotency-Key  → un reintento nunca le duplica el correo al cliente.
//   · text             → versión en texto plano (menos puntos de spam).
//   · tags             → para filtrar en el panel de Resend.
//   · headers          → List-Unsubscribe, solo en los masivos.
//   · scheduled_at     → envío con hora.
//   · reply_to         → la casilla de la persona + la de seguimiento.
async function enviarPorResend(mailOptions) {
    const html = mailOptions.html;
    const attachments = [];

    for (const att of (mailOptions.attachments || [])) {
        try {
            const content = fs.readFileSync(att.path);
            if (att.cid) {
                // IMAGEN EN LÍNEA (la firma).
                //
                // Antes se embebía como data URI dentro del HTML, y por eso la
                // firma NO se veía en Gmail. Dos motivos, cada uno suficiente:
                //
                //   1. Gmail elimina las imágenes `data:` al mostrar el correo.
                //   2. Una firma de 130 KB en base64 deja el HTML sobre los
                //      102 KB que Gmail recorta, y lo que recorta es el final
                //      del correo: justo donde va la firma.
                //
                // Como adjunto con `content_id` la imagen viaja aparte, el HTML
                // vuelve a pesar un par de KB y el cliente la muestra en su
                // lugar. Es la forma estándar de meter imágenes en un correo.
                attachments.push({
                    filename: att.filename,
                    content: content.toString('base64'),
                    content_id: att.cid,
                });
            } else {
                attachments.push({ filename: att.filename, content: content.toString('base64') });
            }
        } catch (e) {
            console.log(`   ⚠️ [RESEND] No se pudo leer adjunto ${att.filename}: ${e.message}`);
        }
    }

    // El remitente que pide QUIEN ENVÍA manda sobre la variable de entorno.
    // Estaba al revés, y así `RESEND_FROM` pisaba el remitente de cada persona:
    // escribiera quien escribiera, al cliente le llegaba a nombre de Matías.
    // `RESEND_FROM` queda como valor por omisión para quien no pide ninguno.
    //
    // 04-12-2026: sin el respaldo `onboarding@resend.dev`. Es la casilla de
    // pruebas de Resend: un correo a un cliente desde ahí parece phishing, y
    // con la cuenta en Pro solo sale si el dominio es nuestro.
    const from = mailOptions.from || process.env.RESEND_FROM || REMITENTE_POR_OMISION;
    const replyTo = normalizarDestinatarios(mailOptions.replyTo || []);
    const payload = {
        from,
        // Resend exige un arreglo de direcciones, no una cadena con varias.
        to: normalizarDestinatarios(mailOptions.to),
        subject: mailOptions.subject,
        html,
        ...(mailOptions.text || html ? { text: mailOptions.text || htmlATexto(html) } : {}),
        ...(attachments.length ? { attachments } : {}),
        // A DÓNDE CONTESTA EL CLIENTE.
        // Faltaba, y era la razón de que las respuestas no llegaran: sin esto el
        // cliente le responde a la dirección del remitente —una casilla
        // @vsvconsultores.com que vive en el servidor del hosting— en vez de al
        // correo que la persona lee todos los días.
        ...(replyTo.length ? { reply_to: replyTo } : {}),
        // COPIA OCULTA. Sirve para dejar en la casilla propia el registro de lo
        // que salió. Oculta y no CC a propósito: en CC el cliente ve que uno se
        // copió, y queda una dirección interna a la vista de todos.
        ...(mailOptions.bcc ? { bcc: normalizarDestinatarios(mailOptions.bcc) } : {}),
        ...(mailOptions.headers && Object.keys(mailOptions.headers).length ? { headers: mailOptions.headers } : {}),
        ...(mailOptions.tags?.length ? { tags: mailOptions.tags } : {}),
        ...(mailOptions.programadoPara ? { scheduled_at: mailOptions.programadoPara } : {}),
    };

    const data = await enviarEmail(payload, { idempotencia: mailOptions.idempotencia || null });

    // EL ID QUE DEVUELVE EL PROVEEDOR.
    // Se anota SOBRE el `mailOptions` que llegó, en vez de cambiar lo que
    // devuelve la función: `enviarConReintentos` responde `true` y hay una
    // decena de llamadores que lo tratan como booleano. Quien quiera el id lo
    // lee del objeto que ya tiene en la mano.
    //
    // Sirve para preguntarle después a Resend si el correo fue ENTREGADO o
    // rebotó. Sin guardarlo, lo único que sabemos es que se lo entregamos al
    // proveedor sin error, que no es lo mismo que haya llegado.
    mailOptions.proveedorId = data?.id || null;
    return true;
}

// Varios clientes tienen más de un correo en su ficha, separados por ";", "," o
// simplemente por un espacio. Tal cual, esa cadena viaja como UNA dirección y el
// envío falla (Resend la rechaza y el MIME queda mal formado). Aquí se separa en
// una lista de direcciones limpias.
const normalizarDestinatarios = (to) => {
    const lista = (Array.isArray(to) ? to : [to])
        .flatMap(x => String(x || '').split(/[;,\s]+/))
        .map(x => x.trim())
        .filter(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
    return [...new Set(lista)];
};

// ============================================================================
// ENVÍA EL CORREO · LA ÚNICA SALIDA DE TODO EL SISTEMA
// ----------------------------------------------------------------------------
// Orden de vías (04-12-2026, con Resend Pro pagado):
//   1. Resend por HTTPS        — la principal: es la que avisa si llegó.
//   2. API de Gmail por HTTPS  — respaldo, si está configurada.
//   3. Gmail SMTP              — último respaldo (solo sirve en local).
// Antes Gmail API iba primero: si alguien la configuraba, los correos dejaban
// de pasar por Resend sin que nadie lo notara, y con ellos el seguimiento.
//
// Un correo PROGRAMADO solo puede ir por Resend: si Resend falla no se cae a
// otra vía, porque esas mandan AHORA y el cliente recibiría el correo antes de
// tiempo.
//
// REGISTRO (04-12-2026): todo lo que sale queda en `correo_envio` con el id de
// Resend, salvo que quien llama pida `registro: false`. Antes solo se anotaban
// las campañas y algunos avisos: las facturas, cotizaciones y respuestas
// gastaban cupo de Resend sin quedar en ninguna parte.
//
// Opciones nuevas en mailOptions (todas opcionales):
//   registro: { campanaId, organizacionId, empresaId, razonSocial, tipo,
//               cobroId, folio, envioId }   o  false para no anotar.
//               Con `envioId`, la fila ya existe (campañas): solo se le pega
//               el id del proveedor.
//   programadoPara  ISO; urlBaja (página de baja: activa List-Unsubscribe);
//   etiquetas {k:v}; idempotencia; seguimiento:false (sin Reply-To de
//   seguimiento); seguimientoId: id de la fila que quien llama va a anotar por
//   su cuenta (con registro:false), para que la respuesta se amarre igual.
// ============================================================================
export async function enviarConReintentos(mailOptions) {
    const original = mailOptions;
    const reg = mailOptions.registro === false ? null : (mailOptions.registro || {});
    const tipo = tipoValido(reg?.tipo || mailOptions.tipo);
    const envioId = reg?.envioId || mailOptions.seguimientoId || crypto.randomUUID();
    const destinatarios = normalizarDestinatarios(mailOptions.to);

    if (destinatarios.length === 0) {
        console.log(`   ⚠️ Sin destinatario válido (${mailOptions.to || 'vacío'}), no se envía.`);
        if (reg && !reg.envioId) {
            await registrarSalida({ id: envioId, reg, tipo, mailOptions, estado: 'omitido', motivo: 'sin dirección de correo válida' });
        }
        return false;
    }

    // Lo que necesita el proveedor y que se arma UNA vez para todas las vías.
    mailOptions = prepararCorreo({ ...mailOptions, to: destinatarios.join(', ') }, { envioId, tipo, reg });
    if (destinatarios.length > 1) console.log(`   📧 ${destinatarios.length} destinatarios: ${destinatarios.join(', ')}`);

    let ultimoError = null;
    let via = null;

    // 1) RESEND por HTTPS (no bloqueado por los PaaS).
    if (process.env.RESEND_API_KEY) {
        try {
            await enviarPorResend(mailOptions);
            via = 'resend';
            console.log(`   ✅ Enviado vía Resend (HTTPS)${mailOptions.programadoPara ? `, programado para ${mailOptions.programadoPara}` : ''}.`);
        } catch (err) {
            ultimoError = err;
            if (mailOptions.programadoPara) {
                await anotarResultado(reg, envioId, tipo, mailOptions, 'fallido', err.message);
                throw new Error(`No se pudo programar en Resend: ${err.message}`);
            }
            console.log(`   ⚠️ Resend falló: ${err.message}. Probando otros métodos...`);
        }
    } else if (mailOptions.programadoPara) {
        throw new Error('Programar un envío necesita Resend (RESEND_API_KEY).');
    }

    // 2) API de GMAIL por HTTPS (el correo sale de tu Gmail; no bloqueado por Railway).
    if (!via && process.env.GMAIL_REFRESH_TOKEN && process.env.GMAIL_CLIENT_ID && process.env.GMAIL_CLIENT_SECRET) {
        try {
            await enviarPorGmailApi(paraNodemailer(mailOptions));
            via = 'gmail';
            console.log('   ✅ Enviado vía API de Gmail (HTTPS).');
        } catch (err) {
            ultimoError = err;
            console.log(`   ⚠️ Gmail API falló: ${err.message}. Probando por SMTP...`);
        }
    }

    // 3) Gmail SMTP (funciona en local; bloqueado en muchos PaaS como Railway).
    if (!via) {
        salir:
        for (let ronda = 1; ronda <= 2; ronda++) {
            for (const port of [587, 465]) {
                try {
                    const transporter = crearTransporterGmail(port);
                    await transporter.sendMail(paraNodemailer(mailOptions));
                    if (port !== 587 || ronda !== 1) console.log(`   ✅ Enviado por SMTP puerto ${port}.`);
                    via = 'smtp';
                    break salir;
                } catch (err) {
                    ultimoError = err;
                    console.log(`   ⚠️ SMTP falló (puerto ${port}, ronda ${ronda}): ${err.message}`);
                    await new Promise(r => setTimeout(r, 1500));
                }
            }
        }
    }

    // Lo que necesita quien llamó, en SU objeto (antes se perdía: se anotaba
    // en una copia y por eso ninguna campaña guardó nunca el id de Resend).
    original.proveedorId = mailOptions.proveedorId || null;
    original.envioId = reg ? envioId : null;

    if (!via) {
        await anotarResultado(reg, envioId, tipo, mailOptions, 'fallido', ultimoError?.message || 'no salió por ninguna vía');
        throw ultimoError || new Error('No se pudo enviar el correo.');
    }
    await anotarResultado(reg, envioId, tipo, mailOptions,
        mailOptions.programadoPara ? 'programado' : 'enviado',
        via === 'resend' ? null : `salió por ${via}: sin seguimiento de entrega`);
    return true;
}

// Lo que el proveedor necesita y que no depende de la vía.
function prepararCorreo(m, { envioId, tipo, reg }) {
    // El texto plano sale del correo sin la cabecera de marca.
    const salida = { ...m, text: m.text || htmlATexto(m.html), html: conMarca(m.html, tipo) };
    // Masivos: «darse de baja con un clic» que piden Gmail y Yahoo.
    const urlApi = urlBajaApiDesde(m.urlBaja, PUBLIC_API_CORREO);
    salida.headers = { ...(m.headers || {}), ...encabezadosBaja(urlApi) };
    // Seguimiento de respuestas: la casilla de la persona + r-<envío>@respuestas.
    // Si quien llama no pidió casilla de respuesta, va la del remitente: es la
    // que lee la persona (Matías lee matias.olivos@, 10-11-2026). Sin eso, la
    // respuesta del cliente iría SOLO a Octopus.
    const dominioResp = process.env.CORREO_RESPUESTAS_DOMINIO;
    if (dominioResp && (reg || m.seguimientoId) && m.seguimiento !== false && tipo !== 'interno') {
        const seguimiento = direccionRespuesta(envioId, dominioResp, secretoRespuestas());
        const propia = m.replyTo || (String(m.from || '').match(/<([^>]+)>/)?.[1] || m.from);
        salida.replyTo = unirResponderA(propia, seguimiento).join(', ');
    }
    salida.tags = etiquetasResend({
        tipo,
        ...(m.etiquetas || {}),
        ...(reg?.folio ? { folio: reg.folio } : {}),
        entorno: process.env.NODE_ENV === 'production' ? 'produccion' : 'local',
    });
    // La clave de idempotencia es la fila del registro: única por correo. Si un
    // reintento interno llega dos veces, Resend manda uno solo.
    salida.idempotencia = m.idempotencia || `envio-${envioId}`;
    return salida;
}

// nodemailer y Gmail no entienden lo propio de Resend; se les pasa lo suyo.
function paraNodemailer(m) {
    const { registro, tags, etiquetas, idempotencia, programadoPara, urlBaja, seguimiento, seguimientoId, tipo, proveedorId, envioId, ...resto } = m;
    return resto;
}

const secretoRespuestas = () => process.env.CORREO_RESPUESTAS_SECRETO || process.env.ENCRYPTION_KEY || '';

// Anota el resultado: crea la fila o, si ya existía (campañas), le pega el id.
async function anotarResultado(reg, envioId, tipo, mailOptions, estado, motivo) {
    if (!reg) return;
    if (reg.envioId) {
        if (mailOptions.proveedorId) await pegarProveedor(reg.envioId, { proveedorId: mailOptions.proveedorId, programadoPara: mailOptions.programadoPara || null });
        return;
    }
    await registrarSalida({ id: envioId, reg, tipo, mailOptions, estado, motivo });
}

// La fila de `correo_envio` de un correo que no venía anotado. La organización
// y la empresa, si quien llama no las sabe, salen del cobro.
async function registrarSalida({ id, reg, tipo, mailOptions, estado, motivo }) {
    try {
        await pool.query(
            `INSERT INTO correo_envio
                (id, campana_id, organizacion_id, empresa_id, razon_social, destinatario,
                 asunto_final, cuerpo_final, estado, motivo, enviado_at, es_prueba, con_copia,
                 proveedor_id, tipo, cobro_id, folio, programado_para, estado_entrega)
             VALUES ($1, $2,
                     COALESCE($3::uuid, (SELECT organizacion_id FROM cobro_mensual WHERE id = $12::uuid)),
                     COALESCE($4::uuid, (SELECT empresa_id FROM cobro_mensual WHERE id = $12::uuid)),
                     COALESCE($5, (SELECT e.razon_social FROM cobro_mensual c JOIN empresa e ON e.id = c.empresa_id WHERE c.id = $12::uuid)),
                     $6, $7, $8, $9, $10, now(), false, $11, $13, $14, $12::uuid, $15, $16,
                     $17)
             ON CONFLICT (id) DO NOTHING`,
            [id, reg.campanaId || null, reg.organizacionId || null, reg.empresaId || null,
             reg.razonSocial ? String(reg.razonSocial).slice(0, 255) : null,
             String(mailOptions.to || '').slice(0, 320),
             mailOptions.subject ? String(mailOptions.subject).slice(0, 300) : null,
             // El CUERPO se guarda solo si lo piden: por aquí pasan también los
             // correos de recuperar contraseña y las liquidaciones de sueldo, y
             // Enviados lo abre cualquier administrador.
             reg.guardarCuerpo === true ? (mailOptions.html || null) : null,
             estado, motivo ? String(motivo).slice(0, 500) : null,
             !!mailOptions.bcc, reg.cobroId || null,
             mailOptions.proveedorId ? String(mailOptions.proveedorId).slice(0, 120) : null,
             tipo, reg.folio != null ? String(reg.folio).slice(0, 30) : null,
             mailOptions.programadoPara || null, estado === 'programado' ? 'programado' : null]);
    } catch (e) {
        // Nunca corta un envío que ya salió.
        console.error(`⚠️ [REGISTRO] No se pudo anotar el correo a ${mailOptions.to}: ${e.message}`);
    }
}

// El botón genérico de Flow: el cliente escribe el monto y el pago llega sin
// factura. Queda SOLO de respaldo, para una factura que no tiene cobro en el
// sistema (31-10-2026).
export const ENLACE_FLOW_GENERICO = 'https://www.flow.cl/btn.php?token=xe78c9acb73c3eff5e917d5c932a4a2f7f971abe';

// EL ENLACE DE PAGO DE ESTA FACTURA · 31-10-2026
// El cobro de la factura (cobro_mensual) ya existe cuando sale el correo: el
// facturador lo registra antes (asegurarCobroDeFactura). Manda el folio: es lo
// que de verdad quedó emitido. El cobroId que pasa el robot es el respaldo (si
// la búsqueda por folio no decide). Sin cobro, null: el correo lleva el genérico.
export async function cobroDelCorreo(folio, datos = {}, db = pool) {
    const porFolio = await cobroPorFolio(folio, datos, db);
    return porFolio || (datos.cobroId ? String(datos.cobroId) : null);
}

async function cobroPorFolio(folio, datos, db) {
    const folioStr = String(folio || '').trim();
    if (!folioStr) return null;
    const tipo = datos.tipoDte || datos.tipo_documento || null;
    try {
        const { rows } = await db.query(
            `SELECT cm.id, e.rut_hash
               FROM cobro_mensual cm JOIN empresa e ON e.id = cm.empresa_id
              WHERE TRIM(cm.folio) = $1 AND cm.es_prueba IS NOT TRUE
                AND ($2::text IS NULL OR cm.tipo_dte IS NULL OR cm.tipo_dte::text = $2::text)
              ORDER BY cm.created_at DESC LIMIT 5`,
            [folioStr, tipo ? String(tipo) : null]);
        if (rows.length === 1) return rows[0].id;
        // Una factura y una exenta pueden compartir número: decide el RUT.
        if (rows.length > 1 && datos.rut) {
            const { rows: [h] } = await db.query(
                `SELECT encode(sha256(TRIM($1)::bytea), 'hex') AS a`, [String(datos.rut)]);
            const { generateHash } = await import('../../../../utils/crypto.js');
            const { cleanRut } = await import('../../../../lib/rut.js');
            const hashes = new Set([h?.a, generateHash(cleanRut(String(datos.rut)))].filter(Boolean));
            const delRut = rows.filter((r) => hashes.has(r.rut_hash));
            if (delRut.length === 1) return delRut[0].id;
        }
    } catch (e) {
        console.log(`   ⚠️ No se pudo buscar el cobro del folio ${folioStr}: ${e.message}`);
    }
    return null;
}

// El asunto y el texto del correo de la factura. Aparte del envío para poder
// verlo y probarlo sin emitir nada (29-09-2026).
export function armarCorreoFactura(datosFactura = {}, datosExtraidos = {}) {
    const razonSocial = datosFactura.razonSocial || "Estimado cliente";
    const rutEmpresa = datosFactura.rut ? fmtRut(datosFactura.rut) : "";
    const plan = datosFactura.planContable || datosExtraidos.descripcion || "Servicio Contable";

    const netoNum = parseInt(String(datosFactura.neto ?? "").replace(/[^0-9]/g, ""), 10)
        || parseInt(String(datosExtraidos.neto ?? "").replace(/[^0-9]/g, ""), 10) || 0;
    const brutoNum = parseInt(String(datosFactura.bruto ?? "").replace(/[^0-9]/g, ""), 10)
        || parseInt(String(datosExtraidos.total ?? "").replace(/[^0-9]/g, ""), 10)
        || Math.round(netoNum * 1.19);

    const ivaNum = Math.max(0, brutoNum - netoNum);
    // Vencimiento: el 5 del mes siguiente al de la emisión (las facturas del
    // Cobro del Mes se emiten a fin de mes).
    const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
                   'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
    const hoy = new Date();
    const mesVencimiento = MESES[(hoy.getMonth() + 1) % 12];

    const asunto = datosFactura.pagada
        ? `Factura N°${datosFactura.folio} (pagada) - ${plan} - Simple Pyme`
        : `Factura N°${datosFactura.folio} - Servicio Contabilidad ${plan} - Simple Pyme`;

    // FACTURA YA PAGADA · 23-10-2026. La de la oficina virtual se emite DESPUÉS
    // de que el cliente pagó por Flow: decirle «disponible para pago», con
    // vencimiento y enlace de pago, era pedirle que pagara dos veces.
    if (datosFactura.pagada) {
        const textoPagada = `Estimados ${razonSocial}${rutEmpresa ? `, RUT ${rutEmpresa}` : ""}

Junto con saludar, adjuntamos la factura N°${datosFactura.folio} correspondiente a ${plan}.

✅ Esta factura ya se encuentra PAGADA. No tiene que realizar ningún pago.

VALOR: $${fmtMoneda(netoNum)} + IVA ($${fmtMoneda(ivaNum)}) = $${fmtMoneda(brutoNum)}

Muchas gracias por su confianza. Ante cualquier duda sobre esta factura, responda este correo y lo revisamos.

Saludos cordiales,
Simple Pyme`;
        return { asunto, textoCorreo: textoPagada };
    }

    // EL DETALLE DEL HONORARIO · 29-09-2026
    // Viene de la planilla mensual, ya redactado para el cliente (ver
    // src/lib/motivoPrecio.js): si sube, baja o se mantiene, y por qué. Va
    // junto al valor porque es lo que explica ese número. Si no hay detalle
    // (o el monto se editó al facturar), el correo queda como siempre.
    const motivo = String(datosFactura.motivoPrecio || '').trim();
    const bloqueMotivo = motivo ? `\n📊 Detalle de nuestros honorarios\n${motivo}\n` : '';

    const textoCorreo = `Estimados ${razonSocial}${rutEmpresa ? `, RUT ${rutEmpresa}` : ""}

Junto con saludar, informamos que ya hemos emitido la factura N°${datosFactura.folio} correspondiente al servicio de contabilidad ${plan}, la cual se encuentra disponible para pago.

📅 Fecha de vencimiento: 5 de ${mesVencimiento}

Le agradecemos realizar el pago antes de esa fecha para mantener la continuidad normal de sus procesos contables y tributarios.

VALOR: $${fmtMoneda(netoNum)} + IVA ($${fmtMoneda(ivaNum)}) = $${fmtMoneda(brutoNum)}
${bloqueMotivo}
🔄 Mecanismos de pago

Transferencia bancaria:
VOLLAIRE & OLIVOS SIMPLE PYME LTDA
Banco BCI
Cuenta Corriente
RUT: 78.306.207-0
N° Cuenta: 70809538
Correo: MATIAS.OLIVOS@VSVCONSULTORES.COM

${bloquePagoEnLinea(datosFactura)}

Una vez realizado el pago, agradecemos enviar el comprobante para su registro.

Ante cualquier duda sobre esta factura, responda este correo y lo revisamos.

Saludos cordiales,
Simple Pyme`;
    return { asunto, textoCorreo };
}

// TARJETA INSCRITA · 23-12-2026 (services/flow/tarjetaCorreos.js · tarjetaParaCorreo).
// Con el cobro automático apagado `datosFactura.tarjeta` no existe y el correo
// queda igual que siempre. Con él se AGREGA algo al pago de siempre: a quien no la
// tiene, el enlace para registrarla y lo que autoriza (registrarla no paga esta
// factura, decidido el 23-12); a quien ya la tiene, qué día se le va a cargar, si
// alguien ya pidió el cobro.
const TITULO_TARJETA = '💳 Registrar una tarjeta para sus próximos pagos:';
function bloquePagoEnLinea({ enlacePago, tarjeta }) {
    const enLinea = `🌐 Pago en línea:\n${enlacePago || ENLACE_FLOW_GENERICO}`;
    if (tarjeta && !tarjeta.inscrita && tarjeta.enlace) return `${enLinea}\n\n${TITULO_TARJETA}\n${tarjeta.enlace}\n${TEXTO_AUTORIZACION}`;
    if (!tarjeta?.inscrita) return enLinea;
    return [enLinea,
        tarjeta.dia ? `💳 ${textoCargoProgramado(tarjeta)}` : null,
        tarjeta.miTarjeta ? `Ver, cambiar o dar de baja la tarjeta:\n${tarjeta.miTarjeta}` : null].filter(Boolean).join('\n\n');
}

/** El correo en HTML. El enlace para registrar la tarjeta va con nombre, no como dirección. */
export function htmlCorreoFactura(textoCorreo, { tarjeta } = {}) {
    let cuerpo = textoCorreo.replace(/\n/g, '<br>');
    if (tarjeta && !tarjeta.inscrita && tarjeta.enlace) {
        cuerpo = cuerpo.replace(`${TITULO_TARJETA}<br>${tarjeta.enlace}<br>${TEXTO_AUTORIZACION}`,
            `<a href="${tarjeta.enlace}" target="_blank" style="color:#199b4d;font-weight:bold">Registrar una tarjeta para sus próximos pagos</a><br><span style="color:#5f6b72;font-size:12px">${TEXTO_AUTORIZACION}</span>`);
    }
    return `<div style="font-family: Arial, sans-serif; color: #333; line-height: 1.5;">
                    ${cuerpo}
                    <br><br>
                    <img src="cid:firma_mati" style="width: 200px; height: auto;">
                   </div>`;
}

// EL ENLACE DE FLOW DE ESTA FACTURA · 31-10-2026
// Un cobro creado con la API de Flow por el saldo de la factura, en vez del
// botón genérico. Sin vencimiento: sirve aunque el cliente pague meses después.
// Va acá, en el único punto por donde sale todo correo de factura (manual,
// masivo, lote del Cobro del Mes, reenvío individual y masivo, robot por
// folios), para que ninguno quede con el genérico. Si no hay cobro en el
// sistema o Flow no responde, el genérico, como antes.
export async function ponerEnlacePago(datosFactura = {}, correo = null, { crear = enlaceParaCorreo, tarjeta = tarjetaParaCorreo } = {}) {
    if (datosFactura.pagada || datosFactura.enlacePago) return datosFactura;
    const cobroId = await cobroDelCorreo(datosFactura.folio, {
        cobroId: datosFactura.cobroId, tipoDte: datosFactura.tipoDte, rut: datosFactura.rut,
    });
    // null con el cobro con tarjeta apagado.
    datosFactura.tarjeta = cobroId ? await tarjeta({ cobroId }) : null;
    const r = cobroId ? await crear({ cobroId, correos: correo }) : null;
    datosFactura.enlacePago = r?.enlace || null;
    console.log(datosFactura.enlacePago
        ? `   💳 Enlace de Flow de la factura ${datosFactura.folio} por $${fmtMoneda(r.monto)}${r.reutilizado ? ' (el mismo de antes)' : ''}: ${datosFactura.enlacePago}`
        : `   ⚠️ Sin enlace de Flow para el folio ${datosFactura.folio}${cobroId ? '' : ' (no tiene cobro en el sistema)'}: el correo lleva el botón genérico.`);
    return datosFactura;
}

async function enviarCorreo(datosFactura, datosExtraidos, rutaPDF) {
    try {
        await ponerEnlacePago(datosFactura, datosExtraidos.correo);
        const { asunto, textoCorreo } = armarCorreoFactura(datosFactura, datosExtraidos);

        const mailOptions = {
            // En Enviados y en la cuota: hasta el 04-12-2026 la factura solo quedaba
            // en correos_facturas, sin saber si llegó.
            registro: {
                tipo: 'factura', folio: datosFactura.folio, guardarCuerpo: true,
                cobroId: await cobroDelCorreo(datosFactura.folio, { cobroId: datosFactura.cobroId, tipoDte: datosFactura.tipoDte, rut: datosFactura.rut }),
            },
            from: `"Matias Olivos" <matias.olivos@vsvconsultores.com>`,
            to: datosExtraidos.correo,
            subject: asunto,
            html: htmlCorreoFactura(textoCorreo, datosFactura),
            attachments: [
                { filename: `Factura_${datosFactura.folio}.pdf`, path: rutaPDF },
                { filename: 'firma mati.jpeg', path: './src/components/facturacion/data/firma mati.jpeg', cid: 'firma_mati' }
            ]
        };
        
        await enviarConReintentos(mailOptions);

        console.log(`   🔍 DATOS LEÍDOS DEL PDF:`);
        console.log(`      - Descripción : ${datosExtraidos.descripcion}`);
        console.log(`   ✅ ¡ENVÍO EXITOSO! Correo entregado al cliente: ${datosExtraidos.correo}`);

        return true;

    } catch (error) {
        console.error('   ❌ ERROR EN LA PREPARACIÓN/ENVÍO DEL CORREO:', error.message);
        return false;
    }
}

// =====================================================================
// 📧 ENVÍO DE UN CORREO REUSANDO UNA SESIÓN YA ABIERTA
// Recibe la 'page' de Puppeteer que YA está logueada en el SII (la del
// facturador). Va al portal de documentos emitidos, busca el folio, descarga
// su PDF con las mismas cookies, y envía el correo. NO abre otro navegador
// ni vuelve a iniciar sesión (así no choca con la sesión de emisión).
// =====================================================================
export async function enviarCorreoFacturaEnSesion(page, folio, datos = {}) {
    const folioStr = String(folio).trim();
    try {
        console.log(`   📧 [CORREO EN SESIÓN] Buscando folio ${folioStr} en el portal de emitidos...`);

        // 1. Ir al portal de selección/documentos emitidos
        await page.goto(
            'https://www1.sii.cl/cgi-bin/Portal001/mipeSelEmpresa.cgi?DESDE_DONDE_URL=OPCION%3D2%26TIPO%3D4',
            { waitUntil: 'domcontentloaded', timeout: 30000 }
        );

        // 2. Si pide elegir empresa emisora, elegimos la nuestra (78306207)
        const seleccionoEmpresa = await page.evaluate(() => {
            const select = document.querySelector('select');
            if (select) {
                const opt = Array.from(select.options).find(o => o.text.includes('78306207'));
                if (opt) {
                    select.value = opt.value;
                    const btn = document.querySelector('input[type="submit"], button[type="submit"], input[name="btnContinuar"]');
                    if (btn) { btn.click(); return true; }
                }
            }
            return false;
        });
        // Solo esperamos navegación si realmente hicimos clic en "Continuar" (si no, evitamos 30s muertos).
        if (seleccionoEmpresa) {
            await page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
        }

        // 2b. EL LISTADO FILTRADO POR FOLIO Y TIPO · 30-11-2026.
        // Antes se leía solo la primera página del portal, que trae los últimos
        // documentos. Con la serie en la 1828, la 1717 y la 1722 (inicios de
        // noviembre) quedaron páginas atrás y el reenvío las daba por «no
        // aparecidas»: Omitido, sin mandar nada. Es el mismo arreglo que ya tenía
        // descargarDocumentoSii.mjs (folio 119 de junio, 08-2026). El tipo importa:
        // cada tipo de documento lleva su propia serie de folios.
        const tipoBuscado = Number(datos.tipoDte || datos.tipo_documento) || 33;
        await page.goto(
            'https://www1.sii.cl/cgi-bin/Portal001/mipeAdminDocsEmi.cgi'
            + `?RUT_RECP=&FOLIO=${encodeURIComponent(folioStr)}&RZN_SOC=`
            + `&FEC_DESDE=&FEC_HASTA=&TPO_DOC=${encodeURIComponent(tipoBuscado)}`
            + '&ESTADO=&ORDEN=&NUM_PAG=1',
            { waitUntil: 'domcontentloaded', timeout: 30000 }
        ).catch((e) => console.log(`   ⚠️ [CORREO EN SESIÓN] No se pudo abrir el listado filtrado: ${e.message}`));

        // 3. Esperar la tabla y ubicar la fila del folio
        console.log(`   📂 [CORREO EN SESIÓN] Portal abierto. Cargando la tabla de documentos...`);
        try {
            await page.waitForSelector('table tbody tr', { timeout: 20000 });
        } catch (eTabla) {
            console.log(`   ⚠️ [CORREO EN SESIÓN] La tabla de emitidos no cargó (¿sesión/empresa?). Folio ${folioStr} omitido.`);
            await registrarCorreoEnLog({
                folio: folioStr, rut: datos.rut || '', razonSocial: datos.razonSocial || '',
                correo: datos.correo || '', estado: 'omitido',
                motivo: 'No cargó la tabla de documentos emitidos en el SII.',
                datos
            });
            return false;
        }

        const docInfo = await page.evaluate((folioBuscado) => {
            const filas = Array.from(document.querySelectorAll('table tbody tr'));
            for (const fila of filas) {
                const celdas = fila.querySelectorAll('td');
                const folioCelda = celdas?.[4]?.innerText.trim();
                if (folioCelda === folioBuscado) {
                    const hrefOriginal = celdas?.[0]?.querySelector('a')?.href;
                    const razonSocial = celdas?.[2]?.innerText.trim();
                    let codigo = null;
                    if (hrefOriginal) {
                        const urlParams = new URLSearchParams(hrefOriginal.split('?')[1]);
                        codigo = urlParams.get('CODIGO');
                    }
                    return { codigo, folio: folioCelda, razonSocial };
                }
            }
            return null;
        }, folioStr);

        if (!docInfo || !docInfo.codigo) {
            console.log(`   ⚠️ [CORREO EN SESIÓN] No encontré el folio ${folioStr} en la tabla (puede que aún no aparezca). Correo omitido.`);
            await registrarCorreoEnLog({
                folio: folioStr, rut: datos.rut || '', razonSocial: datos.razonSocial || '',
                correo: datos.correo || '', estado: 'omitido',
                motivo: 'El folio no apareció en el portal de emitidos al momento de enviar.',
                datos
            });
            return false;
        }

        // 4. Descargar el PDF con las cookies de la sesión actual
        console.log(`   📄 [CORREO EN SESIÓN] Folio ${folioStr} encontrado. Descargando PDF...`);
        const urlDescarga = `https://www1.sii.cl/cgi-bin/Portal001/mipeDisplayPDF.cgi?DHDR_CODIGO=${docInfo.codigo}`;
        const cookies = await page.cookies();
        const cookieString = cookies.map(c => `${c.name}=${c.value}`).join('; ');
        const response = await fetch(urlDescarga, { headers: { 'Cookie': cookieString } });
        const buffer = Buffer.from(await response.arrayBuffer());

        const rutaTemporal = path.join(carpetaDescargasTemporal, `${folioStr}.pdf`);
        fs.writeFileSync(rutaTemporal, buffer);

        // Copia de respaldo en la carpeta del PC
        const rutaPC = path.join(carpetaDescargasPC, `Factura_${folioStr}.pdf`);
        fs.copyFileSync(rutaTemporal, rutaPC);

        // 5. Extraer datos del PDF + datos que mandó el facturador
        const datosExtraidos = await extraerDatosDelPDF(rutaTemporal);

        if (datos.razonSocial) docInfo.razonSocial = datos.razonSocial;
        // El RUT puede venir armado (`rut`) o en dos partes, como lo guarda el
        // Facturador (`rutReceptor` + `dvReceptor`). Ver lib/receptorDeFactura.js.
        docInfo.rut = rutDelReceptor(datos) || docInfo.rut || '';
        // El concepto que se facturó, tal como se escribió (23-10-2026). Leído
        // del PDF del SII llega cortado en líneas y sin formato.
        docInfo.planContable = datos.planContable
            || [datos.producto?.nombre, datos.producto?.descripcion].filter((x) => String(x || '').trim()).join(' · ')
            || '';
        // Una factura que ya se pagó (venta online por Flow, o «el cliente ya
        // pagó» en el Facturador) no se cobra en el correo.
        docInfo.pagada = datos.pagada === true || !!datos.pagoPrevio;
        // EL COBRO DICE SI ESTÁ PAGADA · 30-11-2026. Al reenviar la 1481, 1475
        // y 1374 (ya PAGADAS) el correo salió «disponible para pago» con
        // vencimiento y botón de pago: la marca solo venía en `datos` cuando el
        // Facturador la ponía al emitir, y un reenvío no la trae. Ahora se mira
        // el cobro de la factura: si está PAGADA, el correo lo dice.
        if (!docInfo.pagada) {
            try {
                const cobroId = await cobroDelCorreo(folioStr, datos);
                if (cobroId) {
                    const { rows: [cb] } = await pool.query('SELECT estado FROM cobro_mensual WHERE id = $1', [cobroId]);
                    if (cb?.estado === 'PAGADA') docInfo.pagada = true;
                }
            } catch (e) {
                console.log(`   ⚠️ No se pudo revisar si el folio ${folioStr} está pagado: ${e.message}`);
            }
        }
        docInfo.neto = datos.neto || '';
        docInfo.bruto = datos.bruto || '';
        docInfo.compras = datos.compras || '';
        docInfo.ventas = datos.ventas || '';
        docInfo.totalFacturacion = datos.totalFacturacion || '';
        docInfo.tramo = datos.tramo || '';
        docInfo.trabajadores = datos.trabajadores || '';
        docInfo.motivoPrecio = datos.motivoPrecio || '';
        // Para el enlace de pago de esta factura (lo pone enviarCorreo).
        docInfo.cobroId = datos.cobroId || null;
        docInfo.tipoDte = datos.tipoDte || datos.tipo_documento || null;

        const esMarcador = (c) =>
            !c || !c.includes('@') || c.includes('No_encontrado') || c.includes('Error_al_leer');

        const correoPDFInvalido = esMarcador(datosExtraidos.correo);
        if (datos.correo && datos.correo.includes('@') && correoPDFInvalido) {
            console.log(`   📨 Usando correo del facturador: ${datos.correo}`);
            datosExtraidos.correo = datos.correo;
        }

        // ÚLTIMO RECURSO: BUSCAR EL CORREO EN LA FICHA DEL CLIENTE.
        //
        // El correo sale del PDF de la factura (la línea "CONTACTO:"). Si esa
        // factura se emitió sin correo, el PDF no lo trae y queda el marcador
        // `No_encontrado@falta_correo.cl`, que Gmail rechaza con un 553.
        //
        // Antes eso no tenía salida: aunque alguien cargara el correo en la ficha
        // del CRM, el reenvío seguía leyendo el mismo PDF viejo y volvía a fallar
        // contra la misma casilla mala. Le pasó a la 1476 el 01-09-2026.
        //
        // Se busca por la empresa facturada (`empresa_id`) y, si no viene, por el
        // RUT del receptor. Antes solo se miraba `datos.rut`, que el Facturador
        // deja vacío (guarda rutReceptor + dvReceptor): la 1717 y la 1722 decían
        // «no tiene correo cargado» con la ficha llena (30-11-2026).
        if (esMarcador(datosExtraidos.correo)) {
            const rutBusca = rutDelReceptor(datos);
            const empresaId = empresaDelReceptor(datos);
            if (rutBusca || empresaId) {
                try {
                    const { rows } = await pool.query(
                        `SELECT email_corporativo FROM empresa
                          WHERE (id = $2::uuid
                                 OR ($1 <> '' AND rut_hash = encode(sha256($1::bytea), 'hex')))
                            AND ($3::uuid IS NULL OR organizacion_id = $3::uuid)
                            AND coalesce(trim(email_corporativo),'') <> ''
                          ORDER BY (id = $2::uuid) DESC NULLS LAST
                          LIMIT 1`,
                        [rutBusca, empresaId, empresaDelReceptor({ empresa_id: datos.organizacion_id })]);
                    if (rows[0]?.email_corporativo) {
                        datosExtraidos.correo = rows[0].email_corporativo.trim();
                        console.log(`   📨 Correo tomado de la ficha del cliente: ${datosExtraidos.correo}`);
                    }
                } catch (e) {
                    console.log(`   ⚠️ No se pudo leer el correo de la ficha: ${e.message}`);
                }
            }
        }

        // Sin una dirección válida no se intenta el envío: cuatro reintentos
        // contra una casilla inválida son cuatro fallos garantizados y un log
        // que no dice qué hacer. Mejor decirlo derecho.
        if (esMarcador(datosExtraidos.correo)) {
            throw new Error(
                `El cliente no tiene correo cargado (folio ${folio}). ` +
                `Ponle el correo en su ficha del CRM y reenvía.`);
        }

        // 6. Enviar el correo
        console.log(`   ✉️  [CORREO EN SESIÓN] Enviando correo a ${datosExtraidos.correo}...`);
        const enviado = await enviarCorreo(docInfo, datosExtraidos, rutaTemporal);

        // EL CORREO QUE FUNCIONÓ SE GUARDA EN LA FICHA (15-09-2026).
        //
        // Hasta acá el flujo era de una sola dirección: la dirección sale del PDF
        // de la factura, se usa, se registra en el log… y la ficha del cliente
        // nunca se entera. El sistema APRENDÍA el correo de un cliente al
        // facturarle y lo olvidaba.
        //
        // Eso se paga en la cobranza, que lee `empresa.email_corporativo`: el
        // 15-09 cinco empresas activas quedaron fuera del correo masivo de
        // cobranza —SYMMES, JESÚSTEAMA, GYF COSMETIC, MADSAL y CONSTRUCTORA
        // AJV— teniendo el sistema su dirección y habiéndoles llegado la factura
        // sin problema. MADSAL además aparecía en rojo con «no tiene correo
        // cargado» mientras su correo estaba en el log de la factura anterior.
        //
        // Se guarda SOLO si el envío salió bien —una dirección que rebota no se
        // aprende— y SOLO si la ficha está vacía: un correo puesto a mano por
        // alguien del equipo no se pisa nunca con el que venía en un PDF.
        //
        // 01-12-2026: la ficha se busca igual que al leerla (arriba): por la
        // empresa facturada y, si no viene, por el RUT del receptor. Solo con el
        // RUT, seis clientes activos (PROVISUAL, TECNOCIELO, OVIEDO, SMARTER,
        // BEDOMAX, MOISES PEREZ) recibieron su factura y la ficha siguió vacía.
        if (enviado) {
            const rutFicha = (docInfo.rut || rutDelReceptor(datos) || '').trim();
            const empresaFicha = empresaDelReceptor(datos);
            const correoOk = (datosExtraidos.correo || '').trim();
            if ((rutFicha || empresaFicha) && correoOk && !esMarcador(correoOk)) {
                try {
                    const { rowCount } = await pool.query(
                        `UPDATE empresa
                            SET email_corporativo = $2, updated_at = NOW()
                          WHERE id = (SELECT id FROM empresa
                                       WHERE (id = $3::uuid
                                              OR ($1 <> '' AND rut_hash = encode(sha256(TRIM($1)::bytea), 'hex')))
                                         AND ($4::uuid IS NULL OR organizacion_id = $4::uuid)
                                       ORDER BY (id = $3::uuid) DESC NULLS LAST
                                       LIMIT 1)
                            AND coalesce(trim(email_corporativo), '') = ''`,
                        [rutFicha, correoOk, empresaFicha, empresaDelReceptor({ empresa_id: datos.organizacion_id })]);
                    if (rowCount > 0) {
                        console.log(`   💾 Correo guardado en la ficha del cliente: ${correoOk}`);
                    }
                } catch (e) {
                    // Nunca tumba el envío: la factura ya salió y el correo ya llegó.
                    console.log(`   ⚠️ No se pudo guardar el correo en la ficha: ${e.message}`);
                }
            }
        }

        // 📒 Registrar el resultado para mostrarlo en la página.
        await registrarCorreoEnLog({
            folio: folioStr,
            rut: docInfo.rut || datos.rut || '',
            razonSocial: docInfo.razonSocial || datos.razonSocial || '',
            correo: datosExtraidos.correo || datos.correo || '',
            estado: enviado ? 'enviado' : 'fallido',
            motivo: enviado ? '' : 'Falló el envío del correo (revisa el correo destino o las credenciales de Gmail).',
            datos
        });

        if (enviado && fs.existsSync(rutaTemporal)) {
            fs.unlinkSync(rutaTemporal);
        }
        return enviado;

    } catch (error) {
        console.log(`   ❌ [CORREO EN SESIÓN] Error con el folio ${folioStr}: ${error.message}`);
        await registrarCorreoEnLog({
            folio: folioStr, rut: datos.rut || '', razonSocial: datos.razonSocial || '',
            correo: datos.correo || '', estado: 'fallido',
            motivo: `Error: ${error.message}`,
            datos
        });
        return false;
    }
}

// =====================================================================
// 📧 REENVÍO MANUAL DE UN SOLO CORREO (desde la página)
// Abre su propio navegador, inicia sesión en el SII, y reusa
// enviarCorreoFacturaEnSesion (que descarga el PDF, envía y registra en el log).
// =====================================================================
export async function reenviarCorreoIndividual(folio, datos = {}, headless = true) {
    const folioStr = String(folio).trim();
    console.log(`\n🔁 [REENVÍO] Iniciando reenvío del correo del Folio ${folioStr}...`);

    const browser = await puppeteer.launch({
        headless,
        defaultViewport: null,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--start-maximized', '--disable-blink-features=AutomationControlled']
    });

    let page;
    try {
        page = (await browser.pages())[0];
        page.setDefaultNavigationTimeout(60000);
        page.on('dialog', async d => await d.accept());

        // 1) Iniciar sesión en el SII
        console.log("🔑 [REENVÍO] Iniciando sesión en el SII...");
        await page.goto('https://misiir.sii.cl/cgi_misii/siihome.cgi', { waitUntil: 'domcontentloaded' });

        const rutLimpio = `${process.env.DTE_RUT}${process.env.DTE_DV}`.replace(/[^0-9kK]/gi, '');
        const rutElement = await page.waitForSelector('#rut, #rutcntr', { timeout: 20000 });
        const idRealRut = await page.evaluate(el => el.id, rutElement);

        await page.type(`#${idRealRut}`, rutLimpio, { delay: 50 });
        await page.type('#clave', process.env.DTE_PASS, { delay: 50 });
        await Promise.all([
            page.click('#bt_ingresar'),
            page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {})
        ]);
        await delay(2000);

        // 2) Enviar el correo reutilizando la lógica que ya descarga PDF + envía + registra
        const enviado = await enviarCorreoFacturaEnSesion(page, folioStr, datos);

        console.log(`🔁 [REENVÍO] Resultado del Folio ${folioStr}: ${enviado ? 'ENVIADO ✅' : 'NO ENVIADO ❌'}`);
        return enviado;

    } catch (error) {
        console.log(`❌ [REENVÍO] Error con el Folio ${folioStr}: ${error.message}`);
        await registrarCorreoEnLog({
            folio: folioStr, rut: datos.rut || '', razonSocial: datos.razonSocial || '',
            correo: datos.correo || '', estado: 'fallido',
            motivo: `Error en reenvío: ${error.message}`
        });
        return false;
    } finally {
        // 🔒 Cerramos la sesión del SII ANTES de matar el navegador (no dejar sesión abierta).
        await cerrarSesionSiiSimple(page);
        try { await browser.close(); } catch (e) {}
    }
}

// =====================================================================
// 📧 REENVÍO MASIVO DE CORREOS (lista de folios seleccionados)
// Abre UN navegador, inicia sesión UNA vez, y envía todos los correos en fila.
// Cada uno queda registrado en la BD por enviarCorreoFacturaEnSesion.
// =====================================================================
export async function reenviarCorreosMasivo(items, headless = true) {
    if (!Array.isArray(items) || items.length === 0) return { ok: false, enviados: 0, fallidos: 0 };
    console.log(`\n🔁 [REENVÍO MASIVO] Procesando ${items.length} correo(s)...`);

    const browser = await puppeteer.launch({
        headless,
        defaultViewport: null,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--start-maximized', '--disable-blink-features=AutomationControlled']
    });

    let enviados = 0, fallidos = 0;
    let page;
    try {
        page = (await browser.pages())[0];
        page.setDefaultNavigationTimeout(60000);
        page.on('dialog', async d => await d.accept());

        // Login UNA sola vez
        console.log("🔑 [REENVÍO MASIVO] Iniciando sesión en el SII...");
        await page.goto('https://misiir.sii.cl/cgi_misii/siihome.cgi', { waitUntil: 'domcontentloaded' });
        const rutLimpio = `${process.env.DTE_RUT}${process.env.DTE_DV}`.replace(/[^0-9kK]/gi, '');
        const rutElement = await page.waitForSelector('#rut, #rutcntr', { timeout: 20000 });
        const idRealRut = await page.evaluate(el => el.id, rutElement);
        await page.type(`#${idRealRut}`, rutLimpio, { delay: 50 });
        await page.type('#clave', process.env.DTE_PASS, { delay: 50 });
        await Promise.all([
            page.click('#bt_ingresar'),
            page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {})
        ]);
        await delay(2000);

        // Enviar cada folio en fila
        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            console.log(`📧 [REENVÍO MASIVO ${i + 1}/${items.length}] Folio ${item.folio}...`);
            try {
                const ok = await enviarCorreoFacturaEnSesion(page, item.folio, item.datos || {});
                ok ? enviados++ : fallidos++;
            } catch (e) {
                fallidos++;
                console.log(`⚠️ [REENVÍO MASIVO] Folio ${item.folio} falló: ${e.message}`);
            }
            await delay(1500);
        }
    } catch (error) {
        console.log(`❌ [REENVÍO MASIVO] Error general: ${error.message}`);
    } finally {
        // 🔒 Cerramos la sesión del SII antes de matar el navegador.
        await cerrarSesionSiiSimple(page);
        try { await browser.close(); } catch (e) {}
    }

    console.log(`✅ [REENVÍO MASIVO] Terminado. Enviados: ${enviados} | Fallidos: ${fallidos}`);
    return { ok: true, enviados, fallidos };
}

// =====================================================================
// 🤖 ROBOT PRINCIPAL MASIVO
// =====================================================================

export async function ejecutarProcesoMasivo(opciones = {}) {
    // 🔥 Folios a buscar: los que nos pasen dinámicamente (ej: desde el Facturador
    // Masivo apenas emite) o, si se ejecuta este script solo, la lista fija FOLIOS_PERMITIDOS.
    const foliosABuscar = (Array.isArray(opciones.folios) && opciones.folios.length > 0)
        ? opciones.folios.map(f => String(f).trim())
        : FOLIOS_PERMITIDOS;

    // Datos opcionales por folio (correo / razón social) para preferirlos si el PDF no los trae.
    const datosPorFolio = opciones.datosPorFolio || {};

    console.log("==================================================");
    console.log("🚀 ROBOT MASIVO: MODO PRODUCCIÓN REAL");
    console.log(`📋 Folios a procesar para envío de correo: ${foliosABuscar.length}`);
    console.log("==================================================");

    const browser = await puppeteer.launch({
        headless: false,
        executablePath: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
        defaultViewport: null
    });

    const page = await browser.newPage();
    page.setDefaultNavigationTimeout(60000);

    try {
        console.log("🔑 [1/4] Iniciando sesión...");
        await page.goto('https://misiir.sii.cl/cgi_misii/siihome.cgi');

        const rutLimpio = `${process.env.DTE_RUT}${process.env.DTE_DV}`.replace(/[^0-9kK]/gi, '');
        const rutElement = await page.waitForSelector('#rut, #rutcntr');
        const idRealRut = await page.evaluate(el => el.id, rutElement);

        await page.type(`#${idRealRut}`, rutLimpio, { delay: 50 });
        await page.type('#clave', process.env.DTE_PASS, { delay: 50 });

        await Promise.all([
            page.click('#bt_ingresar'),
            page.waitForNavigation()
        ]);

        try {
            const btnSesion = await page.$('input[value*="Cerrar sesión"]');
            if (btnSesion) {
                await Promise.all([
                    btnSesion.click(),
                    page.waitForNavigation()
                ]);
            }
        } catch (e) {}

        console.log("📂 [2/4] Accediendo al portal de selección...");
        await page.goto('https://www1.sii.cl/cgi-bin/Portal001/mipeSelEmpresa.cgi?DESDE_DONDE_URL=OPCION%3D2%26TIPO%3D4');

        await page.evaluate(() => {
            const select = document.querySelector('select');

            if (select) {
                const opt = Array.from(select.options).find(o => o.text.includes('78306207'));

                if (opt) {
                    select.value = opt.value;

                    const btn = document.querySelector(
                        'input[type="submit"], button[type="submit"], input[name="btnContinuar"]'
                    );

                    if (btn) btn.click();
                }
            }
        });

        await page.waitForNavigation();

        console.log("⏳ [3/4] Extrayendo TODOS los documentos de la tabla...");
        await page.waitForSelector('table tbody tr');

        const listaDocumentos = await page.evaluate(() => {
            const filas = Array.from(document.querySelectorAll('table tbody tr'));

            return filas.map(fila => {
                const celdas = fila.querySelectorAll('td');

                const hrefOriginal = celdas?.[0]?.querySelector('a')?.href;
                const razonSocial = celdas?.[2]?.innerText.trim();
                const folio = celdas?.[4]?.innerText.trim();

                let codigo = null;

                if (hrefOriginal) {
                    const urlParams = new URLSearchParams(hrefOriginal.split('?')[1]);
                    codigo = urlParams.get('CODIGO');
                }

                return { codigo, folio, razonSocial };

            }).filter(doc => doc.codigo !== null);
        });

        // 🔥 FILTRAR SOLO LOS FOLIOS QUE NOS PIDIERON
        const documentosFiltrados = listaDocumentos.filter(doc =>
            foliosABuscar.includes(doc.folio)
        );

        console.log(`📌 Se encontraron ${documentosFiltrados.length} documentos permitidos.\n`);

        for (let i = 0; i < documentosFiltrados.length; i++) {

            const docInfo = documentosFiltrados[i];

            console.log(`\n⚙️ PROCESANDO [${i + 1}/${documentosFiltrados.length}] - Folio: ${docInfo.folio} - ${docInfo.razonSocial}`);

            const urlDescargaDirecta =
                `https://www1.sii.cl/cgi-bin/Portal001/mipeDisplayPDF.cgi?DHDR_CODIGO=${docInfo.codigo}`;

            const cookies = await page.cookies();
            const cookieString = cookies.map(c => `${c.name}=${c.value}`).join('; ');

            const response = await fetch(urlDescargaDirecta, {
                headers: {
                    'Cookie': cookieString
                }
            });

            const buffer = Buffer.from(await response.arrayBuffer());

            const rutaTemporal = path.join(
                carpetaDescargasTemporal,
                `${docInfo.folio}.pdf`
            );

            fs.writeFileSync(rutaTemporal, buffer);

            const rutaPC = path.join(
                carpetaDescargasPC,
                `Factura_${docInfo.folio}.pdf`
            );

            fs.copyFileSync(rutaTemporal, rutaPC);

            console.log(`   💾 Copia guardada en PC: ${rutaPC}`);

            const datosExtraidos = await extraerDatosDelPDF(rutaTemporal);

            // 🔁 Si el facturador nos pasó datos para este folio, los usamos para armar
            // el correo (razón social, rut, plan, montos, tramo, trabajadores) y como
            // respaldo del correo cuando el PDF no trae uno válido.
            const override = datosPorFolio[docInfo.folio] || {};
            if (override.razonSocial) docInfo.razonSocial = override.razonSocial;
            docInfo.rut = override.rut || docInfo.rut || "";
            docInfo.planContable = override.planContable || "";
            docInfo.neto = override.neto || "";
            docInfo.bruto = override.bruto || "";
            docInfo.compras = override.compras || "";
            docInfo.ventas = override.ventas || "";
            docInfo.totalFacturacion = override.totalFacturacion || "";
            docInfo.tramo = override.tramo || "";
            docInfo.trabajadores = override.trabajadores || "";

            const correoPDFInvalido =
                !datosExtraidos.correo ||
                !datosExtraidos.correo.includes('@') ||
                datosExtraidos.correo.includes('No_encontrado') ||
                datosExtraidos.correo.includes('Error_al_leer');

            if (override.correo && override.correo.includes('@') && correoPDFInvalido) {
                console.log(`   📨 Usando correo de respaldo del facturador: ${override.correo}`);
                datosExtraidos.correo = override.correo;
            }

            const correoEnviado = await enviarCorreo(
                docInfo,
                datosExtraidos,
                rutaTemporal
            );

            if (correoEnviado && fs.existsSync(rutaTemporal)) {
                fs.unlinkSync(rutaTemporal);
                console.log(`   🗑️ PDF temporal limpiado del código.`);
            }

            if (i < documentosFiltrados.length - 1) {
                console.log("   ⏱️ Esperando 2 segundos antes de la siguiente factura...");
                await new Promise(r => setTimeout(r, 2000));
            }
        }

    } catch (error) {
        console.error("❌ Error crítico:", error.message);

    } finally {

        console.log("\n🚪 Cerrando sesión...");

        try {
            await page.evaluate(() => {
                const btn = Array.from(
                    document.querySelectorAll('a, button')
                ).find(el =>
                    el.innerText?.toLowerCase().includes('cerrar sesi')
                );

                if (btn) {
                    btn.click();
                } else {
                    window.location.href = 'https://misiir.sii.cl/cgi_misii/siihome.cgi?fin';
                }
            });

            await new Promise(r => setTimeout(r, 2000));

        } catch (e) {}

        await browser.close();

        console.log("🛑 Robot apagado.");
    }
}

// ⚠️ Solo se ejecuta automáticamente si corres ESTE archivo directamente con node.
// Si se importa desde el facturador masivo, NO se auto-ejecuta (se llama la función).
const ejecutadoDirectamente = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (ejecutadoDirectamente) {
    ejecutarProcesoMasivo();
}