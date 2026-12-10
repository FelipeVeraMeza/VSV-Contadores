// ============================================================================
// CÓDIGO PARA CORREGIR EL FORMULARIO DE RENTA · 09-12-2026
// ----------------------------------------------------------------------------
// El formulario es público y un RUT lo conoce cualquiera. El PRIMER envío se
// acepta sin más (el equipo lo revisa), pero CORREGIR uno ya enviado reemplaza
// lo que el equipo usa para la declaración: retiros, claves, RUT del
// representante. Para eso se pide un código de 6 dígitos que llega al correo
// que la oficina YA tiene (el de la ficha; en una externa, el de su primer
// envío). Quien solo sabe el RUT no puede corregir.
//
// En memoria, a propósito: el servidor es uno solo y el código dura 30
// minutos. Si se reinicia, el cliente pide otro. Nunca se guarda el código:
// solo su hash.
// ============================================================================
import { randomInt, createHash, timingSafeEqual } from 'node:crypto';
import { escaparValor as esc } from '../../utils/htmlCorreo.js';

// 30 minutos: con el código verificado el cliente todavía llena el formulario
// completo, y el código se gasta recién al enviarlo.
export const VIGENCIA_MS = 30 * 60_000;
export const MAX_INTENTOS = 5;
export const ESPERA_REENVIO_MS = 60_000;
export const MAX_CODIGOS_HORA = 5;

const codigos = new Map();   // clave → { hash, creado, vence, intentos }
const pedidos = new Map();   // clave → [instantes en que se pidió]

const hash = (codigo) => createHash('sha256').update(String(codigo)).digest();

/** La clave de una empresa del CRM o de una externa (por el hash de su RUT), en un año. */
export const claveEmpresa = (empresaId, anio) => `e:${empresaId}:${anio}`;
export const claveExterna = (rutHash, anio) => `x:${rutHash}:${anio}`;

const limpiarViejos = (ahora) => {
  if (codigos.size < 500) return;
  for (const [k, c] of codigos) if (c.vence < ahora) codigos.delete(k);
  for (const [k, l] of pedidos) if (!l.some((t) => t > ahora - 3600_000)) pedidos.delete(k);
};

/**
 * Un código nuevo para esa clave. Devuelve { codigo }, o { espera: segundos }
 * si pidió otro hace menos de un minuto, o { bloqueado: true } si ya pidió
 * demasiados en la última hora.
 */
export function generar(clave, ahora = Date.now()) {
  limpiarViejos(ahora);
  const previo = codigos.get(clave);
  if (previo && previo.creado > ahora - ESPERA_REENVIO_MS) {
    return { espera: Math.ceil((previo.creado + ESPERA_REENVIO_MS - ahora) / 1000) };
  }
  const recientes = (pedidos.get(clave) || []).filter((t) => t > ahora - 3600_000);
  if (recientes.length >= MAX_CODIGOS_HORA) return { bloqueado: true };
  const codigo = String(randomInt(0, 1_000_000)).padStart(6, '0');
  codigos.set(clave, { hash: hash(codigo), creado: ahora, vence: ahora + VIGENCIA_MS, intentos: 0 });
  pedidos.set(clave, [...recientes, ahora]);
  return { codigo };
}

/**
 * 'ok' | 'incorrecto' | 'vencido' | 'bloqueado'. Con `consumir`, un código
 * correcto se borra: sirve para UN envío.
 */
export function revisar(clave, codigo, { consumir = false, ahora = Date.now() } = {}) {
  const c = codigos.get(clave);
  if (!c || c.vence < ahora) return 'vencido';
  if (c.intentos >= MAX_INTENTOS) return 'bloqueado';
  const limpio = String(codigo ?? '').replace(/\D/g, '');
  if (limpio.length !== 6 || !timingSafeEqual(hash(limpio), c.hash)) {
    c.intentos += 1;
    return c.intentos >= MAX_INTENTOS ? 'bloqueado' : 'incorrecto';
  }
  if (consumir) codigos.delete(clave);
  return 'ok';
}

export const MENSAJE_CODIGO = {
  incorrecto: 'El código no calza. Revísalo e intenta de nuevo.',
  vencido: 'El código venció o no existe. Pide uno nuevo.',
  bloqueado: 'Demasiados intentos con ese código. Pide uno nuevo.',
};

export const olvidar = (clave) => { codigos.delete(clave); };

/** Solo para las pruebas. */
export const _reiniciar = () => { codigos.clear(); pedidos.clear(); };

// ---------------------------------------------------------------------------
// EL CORREO
// ---------------------------------------------------------------------------
// Las pruebas reemplazan el envío: ningún correo sale de verdad.
export const envioCodigo = { fn: null };

export const correoCodigo = ({ codigo, razonSocial, anio }) => ({
  // El código NO va en el asunto: se vería en la vista previa de la bandeja.
  subject: `Tu código para corregir la Operación Renta ${anio - 1}`,
  html: `<div style="font-family:system-ui,-apple-system,'Segoe UI',Arial,sans-serif;font-size:15px;line-height:1.6;color:#1f2937;max-width:520px">
<p>Hola,</p>
<p>Alguien pidió corregir el formulario de la Operación Renta ${anio - 1}${razonSocial ? ` de <strong>${esc(razonSocial)}</strong>` : ''}. Para seguir, escribe este código en la página:</p>
<p style="font-size:28px;font-weight:700;letter-spacing:6px;margin:18px 0">${esc(codigo)}</p>
<p>Vence en 30 minutos.</p>
<p style="font-size:13px;color:#64748b">Si no fuiste tú, no hagas nada: sin el código no se puede cambiar lo que nos enviaste. Si te preocupa, responde este correo.</p>
<p style="font-size:13px;color:#64748b">Equipo Simple Pyme</p>
</div>`,
});

/** Lo manda a los correos de la ficha (hasta tres). El cuerpo NO queda guardado en el registro de correos. */
export async function mandarCodigo({ correos, codigo, razonSocial, anio, organizacionId = null, empresaId = null }) {
  const opciones = {
    to: correos.join(', '), ...correoCodigo({ codigo, razonSocial, anio }),
    tipo: 'sistema', registro: { tipo: 'sistema', organizacionId, empresaId },
  };
  if (envioCodigo.fn) return envioCodigo.fn(opciones);
  const { enviarCorreo } = await import('../../utils/mailer.js');
  return enviarCorreo(opciones);
}
