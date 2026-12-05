// ============================================================================
// RESEND · LA ÚNICA PUERTA A SU API · 04-12-2026
// ----------------------------------------------------------------------------
// Antes cada envío hacía su propio fetch a api.resend.com. Sin un lugar común
// no había cómo:
//
//   · RESPETAR EL RITMO. Resend acepta pocas peticiones por segundo (2 por
//     omisión, también en Pro). Una campaña y un recordatorio a la vez se
//     pasaban y empezaban los 429. Acá todas las llamadas hacen una sola fila.
//   · REINTENTAR BIEN. Un 429 o un 5xx se reintenta respetando Retry-After; un
//     400 (dirección mala, adjunto inválido) no: reintentarlo es gastar tiempo.
//   · NO DUPLICAR. Con `Idempotency-Key`, si un reintento llega dos veces,
//     Resend manda UN correo y devuelve el mismo id las dos veces (24 h).
//
// RESEND_RPS cambia el ritmo si Resend sube el límite de la cuenta.
// ============================================================================

const API = 'https://api.resend.com';
const RPS = Math.max(1, Number(process.env.RESEND_RPS) || 2);
const INTERVALO_MS = Math.ceil(1000 / RPS) + 20;   // un margen: el reloj de ellos no es el nuestro

let cola = Promise.resolve();
let ultimo = 0;

/** Espera su turno: nunca más de RPS llamadas por segundo, en todo el proceso. */
function turno() {
    const p = cola.then(async () => {
        const espera = ultimo + INTERVALO_MS - Date.now();
        if (espera > 0) await new Promise(r => setTimeout(r, espera));
        ultimo = Date.now();
    });
    cola = p.catch(() => {});
    return p;
}

export class ErrorResend extends Error {
    constructor(status, cuerpo, mensaje) {
        super(mensaje || `Resend API ${status}: ${typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo)}`);
        this.status = status;
        this.cuerpo = cuerpo;
        // 4xx que no sea 429: el problema es el correo, no la red. Ni reintentar
        // ni caer a otra vía cambia el resultado.
        this.definitivo = status >= 400 && status < 500 && status !== 429;
    }
}

/**
 * Llamada genérica. Reintenta 429 y 5xx hasta 3 veces.
 * @returns el JSON de la respuesta (o {} si no trae).
 */
export async function llamarResend(metodo, ruta, { cuerpo, idempotencia, intentos = 3 } = {}) {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) throw new ErrorResend(0, '', 'Falta RESEND_API_KEY.');
    let ultimoError;
    for (let i = 1; i <= intentos; i++) {
        await turno();
        let res;
        try {
            res = await fetch(`${API}${ruta}`, {
                method: metodo,
                headers: {
                    Authorization: `Bearer ${apiKey}`,
                    'Content-Type': 'application/json',
                    'User-Agent': 'octopus-correo/1.0',
                    ...(idempotencia ? { 'Idempotency-Key': String(idempotencia).slice(0, 256) } : {}),
                },
                ...(cuerpo !== undefined ? { body: JSON.stringify(cuerpo) } : {}),
            });
        } catch (e) {
            // Sin respuesta (red caída): se reintenta. Con Idempotency-Key no
            // hay riesgo de duplicar si en realidad sí había llegado.
            ultimoError = e;
            await new Promise(r => setTimeout(r, 800 * i));
            continue;
        }
        const txt = await res.text().catch(() => '');
        let json = {};
        try { json = txt ? JSON.parse(txt) : {}; } catch { json = { bruto: txt }; }
        if (res.ok) return json;

        ultimoError = new ErrorResend(res.status, json?.message ? json : txt);
        if (ultimoError.definitivo) throw ultimoError;
        const retry = Number(res.headers.get('retry-after'));
        await new Promise(r => setTimeout(r, Number.isFinite(retry) && retry > 0 ? retry * 1000 : 1000 * i));
    }
    throw ultimoError || new ErrorResend(0, '', 'Resend no respondió.');
}

// ---- Envío ------------------------------------------------------------------
export const enviarEmail = (payload, { idempotencia } = {}) =>
    llamarResend('POST', '/emails', { cuerpo: payload, idempotencia });

// ---- Programados ------------------------------------------------------------
export const cancelarProgramado = (id) => llamarResend('POST', `/emails/${encodeURIComponent(id)}/cancel`);

// ---- Recibidos (respuestas de clientes) --------------------------------------
// El aviso `email.received` trae solo los datos de cabecera; el cuerpo se
// pide aparte. Necesita una clave «Full access»: con «Sending access» da 401.
export const verRecibido = (id) => llamarResend('GET', `/emails/receiving/${encodeURIComponent(id)}`);
