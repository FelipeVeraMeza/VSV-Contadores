// ============================================================================
// CORREO CON RESEND PRO · LAS REGLAS PURAS · 04-12-2026
// ----------------------------------------------------------------------------
// Todo lo que decide algo y no toca ni la base ni la red vive acá, para poder
// probarlo solo (qa/casos/correo-resend.test.mjs). Lo que habla con Resend está
// en services/correo/resendApi.js; lo que procesa sus avisos, en
// services/correo/eventosResend.js.
// ============================================================================
import crypto from 'crypto';

// ----------------------------------------------------------------------------
// 1. FIRMA DEL WEBHOOK (Resend firma con Svix)
// ----------------------------------------------------------------------------
// Sin esto cualquiera que conozca la URL podría marcar un correo como «rebotado»
// y sacar a un cliente de los envíos. Se firma `id.timestamp.cuerpo` con el
// secreto (whsec_ + base64) y la cabecera trae una o varias firmas «v1,<b64>».
//
// El cuerpo tiene que ser el TEXTO CRUDO que llegó: si se vuelve a armar desde
// el JSON ya leído, cambia un espacio y la firma no calza nunca.
export const TOLERANCIA_FIRMA_SEG = 5 * 60;

export function verificarFirmaWebhook({ secreto, id, timestamp, firmas, cuerpo, ahoraSeg = Math.floor(Date.now() / 1000) }) {
    if (!secreto || !id || !timestamp || !firmas || cuerpo == null) return false;
    const ts = Number(timestamp);
    // Un aviso viejo reenviado por un tercero (ataque de repetición) no pasa.
    if (!Number.isFinite(ts) || Math.abs(ahoraSeg - ts) > TOLERANCIA_FIRMA_SEG) return false;
    let clave;
    try {
        clave = Buffer.from(String(secreto).replace(/^whsec_/, ''), 'base64');
    } catch { return false; }
    if (!clave.length) return false;
    const texto = Buffer.isBuffer(cuerpo) ? cuerpo.toString('utf8') : String(cuerpo);
    const esperada = crypto.createHmac('sha256', clave).update(`${id}.${ts}.${texto}`).digest();
    return String(firmas).split(/\s+/).some(par => {
        const [version, b64] = par.split(',');
        if (version !== 'v1' || !b64) return false;
        let recibida;
        try { recibida = Buffer.from(b64, 'base64'); } catch { return false; }
        return recibida.length === esperada.length && crypto.timingSafeEqual(recibida, esperada);
    });
}

/** Firma un cuerpo como lo haría Resend. Solo para pruebas. */
export function firmarComoResend({ secreto, id, timestamp, cuerpo }) {
    const clave = Buffer.from(String(secreto).replace(/^whsec_/, ''), 'base64');
    return 'v1,' + crypto.createHmac('sha256', clave).update(`${id}.${timestamp}.${cuerpo}`).digest('base64');
}

// ----------------------------------------------------------------------------
// 2. VERSIÓN EN TEXTO PLANO
// ----------------------------------------------------------------------------
// Un correo que es SOLO HTML suma puntos de spam, y hay clientes (y lectores de
// pantalla) que muestran el texto. Se saca del mismo HTML: si se escribiera
// aparte, tarde o temprano dirían cosas distintas.
const ENTIDADES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'",
    aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ',
    Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ', uuml: 'ü' };

export function htmlATexto(html) {
    if (!html) return '';
    let t = String(html);
    t = t.replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '');
    // Los enlaces conservan su dirección: en texto plano es lo único que sirve
    // del botón «Pagar».
    t = t.replace(/<a\s[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, txt) => {
        const limpio = txt.replace(/<[^>]+>/g, '').trim();
        if (/^cid:|^#/.test(href)) return limpio;
        return limpio && limpio !== href ? `${limpio} (${href})` : href;
    });
    // La descripción de la imagen es lo único que queda de ella en texto plano.
    t = t.replace(/<img[^>]*>/gi, (img) => { const alt = img.match(/\balt="([^"]+)"/i)?.[1]; return alt ? `${alt}\n` : ''; });
    t = t.replace(/<br\s*\/?>/gi, '\n');
    t = t.replace(/<\/(p|div|h[1-6]|li|tr|table|blockquote)>/gi, '\n');
    t = t.replace(/<li[^>]*>/gi, '• ');
    t = t.replace(/<[^>]+>/g, '');
    t = t.replace(/&(#?\w+);/g, (m, e) => {
        if (ENTIDADES[e] != null) return ENTIDADES[e];
        if (/^#\d+$/.test(e)) return String.fromCodePoint(Number(e.slice(1)));
        return m;
    });
    return t.split('\n').map(l => l.replace(/[ \t]+/g, ' ').trim()).join('\n')
        .replace(/\n{3,}/g, '\n\n').trim();
}

// ----------------------------------------------------------------------------
// 3. ETIQUETAS (tags) PARA FILTRAR EN EL PANEL DE RESEND
// ----------------------------------------------------------------------------
// Resend solo acepta letras ASCII, números, «_» y «-», hasta 256 caracteres.
// Con una tilde rechaza el correo ENTERO, así que se limpia acá y lo que no se
// puede limpiar se descarta.
export function etiquetasResend(obj = {}) {
    const limpiar = (v) => String(v ?? '')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 256);
    return Object.entries(obj)
        .map(([k, v]) => ({ name: limpiar(k), value: limpiar(v) }))
        .filter(t => t.name && t.value)
        .slice(0, 10);
}

// ----------------------------------------------------------------------------
// 4. DARSE DE BAJA CON UN CLIC (List-Unsubscribe)
// ----------------------------------------------------------------------------
// Gmail y Yahoo lo exigen a quien manda masivos desde 2024: sin él, los correos
// masivos empiezan a ir a spam. Va SOLO en los masivos (campañas, avisos): en
// una factura o un recordatorio de pago no se ofrece darse de baja.
//
// La URL apunta a la API (POST /api/baja?t=…), que ya da de baja con el token
// firmado de la query sin pedir nada más: es justo lo que hace el botón
// «Cancelar suscripción» de Gmail.
export function encabezadosBaja(urlBajaApi) {
    if (!urlBajaApi || !/^https:\/\//i.test(urlBajaApi)) return {};
    return {
        'List-Unsubscribe': `<${urlBajaApi}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    };
}

/** La URL de la API a partir de la del enlace de la página (…/baja?t=X). */
export function urlBajaApiDesde(urlPagina, apiBase) {
    if (!urlPagina || !apiBase) return null;
    const m = String(urlPagina).match(/[?&]t=([^&#]+)/);
    if (!m) return null;
    return `${String(apiBase).replace(/\/+$/, '')}/baja?t=${m[1]}`;
}

// ----------------------------------------------------------------------------
// 5. DIRECCIÓN DE RESPUESTA POR ENVÍO
// ----------------------------------------------------------------------------
// Cada correo sale con un Reply-To extra: r-<id del envío>@<subdominio de
// respuestas>. Cuando el cliente contesta, Resend recibe la respuesta y la
// dirección dice A QUÉ correo contesta: cliente, factura, cobro.
//
// Va JUNTO a la casilla de la persona, no en vez de ella: si el subdominio
// falla, la respuesta igual le llega a Matías como hoy.
//
// Se firma (8 hex) para que nadie invente direcciones y cuelgue correos en la
// ficha de otro cliente.
const firmaCorta = (id, secreto) =>
    crypto.createHmac('sha256', String(secreto || 'sin-secreto')).update(String(id)).digest('hex').slice(0, 8);

export function direccionRespuesta(envioId, dominio, secreto) {
    if (!envioId || !dominio) return null;
    const id = String(envioId).replace(/-/g, '').toLowerCase();
    if (!/^[0-9a-f]{32}$/.test(id)) return null;
    return `r-${id}-${firmaCorta(id, secreto)}@${String(dominio).replace(/^@/, '').toLowerCase()}`;
}

/** De una lista de destinatarios, el id del envío al que contesta (o null). */
export function envioDesdeDireccion(destinatarios, secreto) {
    const lista = (Array.isArray(destinatarios) ? destinatarios : [destinatarios]).filter(Boolean);
    for (const d of lista) {
        const correo = String(d).match(/<([^>]+)>/)?.[1] || String(d);
        const m = correo.trim().toLowerCase().match(/^r-([0-9a-f]{32})-([0-9a-f]{8})@/);
        if (!m) continue;
        if (firmaCorta(m[1], secreto) !== m[2]) continue;
        const h = m[1];
        return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    }
    return null;
}

/** Une la casilla de la persona y la de seguimiento, sin repetir ni vacíos. */
export function unirResponderA(...direcciones) {
    const lista = direcciones.flat().flatMap(x => String(x || '').split(/[;,\s]+/))
        .map(x => x.trim()).filter(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
    return [...new Set(lista.map(x => x.toLowerCase()))];
}

// ----------------------------------------------------------------------------
// 6. RESPUESTAS AUTOMÁTICAS
// ----------------------------------------------------------------------------
// «Estoy de vacaciones hasta el 15» no es la respuesta de un cliente. Si se
// trata como respuesta, la cobranza anota «el cliente contestó» y nadie lo
// vuelve a llamar.
const ASUNTOS_AUTOMATICOS = [
    /fuera de (la )?oficina/i, /respuesta autom[aá]tica/i, /auto(matic)?[- ]?reply/i,
    /out of (the )?office/i, /\bautorespuesta\b/i, /vacaciones/i, /ausente/i,
    /delivery status notification/i, /undeliverable/i, /no entregado/i, /mail delivery (failed|subsystem)/i,
];
export function esRespuestaAutomatica({ asunto = '', encabezados = {}, de = '' } = {}) {
    const h = Object.fromEntries(Object.entries(encabezados || {}).map(([k, v]) => [k.toLowerCase(), String(v ?? '')]));
    if (h['auto-submitted'] && h['auto-submitted'].toLowerCase() !== 'no') return true;
    if (h['x-autoreply'] || h['x-autorespond'] || h['x-auto-response-suppress']) return true;
    if (/^(auto_reply|bulk|junk|list)$/i.test(h['precedence'] || '')) return true;
    if (/^(mailer-daemon|postmaster|no-?reply)@/i.test(String(de).match(/<([^>]+)>/)?.[1] || de)) return true;
    return ASUNTOS_AUTOMATICOS.some(re => re.test(asunto));
}

// ----------------------------------------------------------------------------
// 7. REBOTES
// ----------------------------------------------------------------------------
// Rebote DURO (la casilla no existe): no se le vuelve a mandar, se avisa para
// corregir la ficha. Rebote BLANDO (casilla llena, servidor caído): se anota y
// nada más; el próximo correo puede llegar.
export function esReboteDuro(bounce = {}) {
    const tipo = String(bounce?.type || '').toLowerCase();
    const sub = String(bounce?.subType || bounce?.sub_type || '').toLowerCase();
    if (tipo === 'permanent' || tipo === 'hard') return true;
    if (tipo === 'transient' || tipo === 'soft') return false;
    return /suppressed|onaccountsuppressionlist|general|nosuchuser|no such user/.test(sub);
}

/** ¿Una tanda ya rebota demasiado? Con pocos envíos, un rebote no es alarma. */
export function alertaRebotes({ total = 0, rebotes = 0, minimo = 3, porcentaje = 5 } = {}) {
    if (rebotes < minimo || total <= 0) return false;
    return (rebotes / total) * 100 >= porcentaje;
}

// ----------------------------------------------------------------------------
// 8. EVENTO → QUÉ CAMBIA EN EL ENVÍO
// ----------------------------------------------------------------------------
// Los avisos llegan desordenados (un «abierto» puede llegar antes que el
// «entregado»). Por eso el estado no se pisa con cualquier cosa: un correo
// abierto ya fue entregado, y un «enviado» tardío no lo devuelve atrás.
const RANGO_ENTREGA = { programado: 0, enviado: 1, demorado: 2, entregado: 3, fallido: 4, rebotado: 4, spam: 5, cancelado: 4 };

export function estadoEntregaNuevo(actual, propuesto) {
    if (!propuesto) return actual || null;
    if (!actual) return propuesto;
    return (RANGO_ENTREGA[propuesto] ?? 0) >= (RANGO_ENTREGA[actual] ?? 0) ? propuesto : actual;
}

export const ENLACE_PAGO = /(^https?:\/\/)?([a-z0-9-]+\.)*flow\.cl\//i;
export const esEnlaceDePago = (url) => ENLACE_PAGO.test(String(url || ''));

/**
 * Traduce un aviso de Resend a los cambios del envío.
 * Devuelve { entrega, columnas: {col: 'now'|valor}, sumar: {col: 1} } o null
 * si el aviso no cambia nada del envío (email.received va por otro lado).
 */
export function cambiosPorEvento(tipo, datos = {}) {
    switch (tipo) {
        case 'email.sent':             return { entrega: 'enviado', columnas: {} };
        case 'email.scheduled':        return { entrega: 'programado', columnas: {} };
        case 'email.delivered':        return { entrega: 'entregado', columnas: { entregado_at: 'now' } };
        case 'email.delivery_delayed': return { entrega: 'demorado', columnas: { demorado_at: 'now' } };
        case 'email.failed':           return { entrega: 'fallido', columnas: { rebote_detalle: String(datos?.failed?.reason || datos?.reason || '').slice(0, 500) || null } };
        case 'email.bounced':          return {
            entrega: 'rebotado',
            columnas: {
                rebotado_at: 'now',
                rebote_tipo: esReboteDuro(datos?.bounce) ? 'duro' : 'blando',
                rebote_detalle: String(datos?.bounce?.message || '').slice(0, 500) || null,
            },
        };
        case 'email.complained':       return { entrega: 'spam', columnas: { spam_at: 'now' } };
        case 'email.opened':           return { entrega: 'entregado', columnas: { abierto_at: 'primero' }, sumar: { aperturas: 1 } };
        case 'email.clicked': {
            const link = datos?.click?.link || '';
            return {
                entrega: 'entregado',
                columnas: { clic_at: 'primero', ...(esEnlaceDePago(link) ? { clic_pago_at: 'primero' } : {}) },
                sumar: { clics: 1 },
            };
        }
        default: return null;
    }
}

// ----------------------------------------------------------------------------
// 10. HORA PROGRAMADA
// ----------------------------------------------------------------------------
// Resend acepta programar hasta 30 días adelante. Menos de 2 minutos no tiene
// sentido (y el reloj del navegador puede ir atrasado): eso se manda ya.
export const MAX_DIAS_PROGRAMADO = 30;
export function validarProgramado(fecha, ahora = new Date()) {
    if (fecha == null || fecha === '') return { ok: true, fecha: null };
    const d = new Date(fecha);
    if (Number.isNaN(d.getTime())) return { ok: false, motivo: 'La fecha programada no es válida.' };
    const diff = d.getTime() - ahora.getTime();
    if (diff < 2 * 60 * 1000) return { ok: false, motivo: 'La hora programada ya pasó o es en menos de 2 minutos.' };
    if (diff > MAX_DIAS_PROGRAMADO * 24 * 3600 * 1000) return { ok: false, motivo: `Se puede programar hasta ${MAX_DIAS_PROGRAMADO} días adelante.` };
    return { ok: true, fecha: d.toISOString() };
}

// ----------------------------------------------------------------------------
// 11. UID PARA EL BUZÓN 'RESEND' DE correo_recibido
// ----------------------------------------------------------------------------
// La tabla exige un uid numérico (viene de IMAP). Para lo que llega por Resend
// se saca uno estable de su id: 48 bits caben sin problema en un bigint y en
// un Number de JS.
export function uidDesdeProveedor(id) {
    const h = crypto.createHash('sha256').update(String(id)).digest();
    return h.readUIntBE(0, 6);
}

// ----------------------------------------------------------------------------
// 12. TIPOS DE CORREO
// ----------------------------------------------------------------------------
// «interno» es lo que va al equipo (avisos, resúmenes). No se muestra en
// Enviados junto a lo que salió a clientes.
export const TIPOS_CORREO = {
    campana: 'Campaña', recordatorio: 'Recordatorio de pago', factura: 'Factura',
    aviso_pago: 'Aviso de pago', aviso_f29: 'Aviso F29', aviso_declaracion: 'Declaración',
    suspension: 'Aviso de suspensión', respuesta: 'Respuesta', cotizacion: 'Cotización',
    liquidacion: 'Liquidación', reunion: 'Reunión', ov: 'Oficina virtual', renta: 'Renta',
    contrato: 'Contrato', automatico: 'Automático', interno: 'Interno', sistema: 'Sistema',
};
export const tipoValido = (t) => (TIPOS_CORREO[t] ? t : 'sistema');
