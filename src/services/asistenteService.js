// ============================================================================
// SERVICIO DEL ASISTENTE · VSV AI
// ----------------------------------------------------------------------------
// El frontend le habla al backend de VSV PRO, como cualquier otro módulo. El
// backend hace de puente hacia VSV AI, que corre aparte porque está en Python.
//
//   este archivo → /api/asistente/* → backend → VSV AI → modelo
//
// Por eso acá no hay ninguna URL propia ni cabeceras a mano: se usa
// `fetchWithAuth`, igual que cobrosService o accountingService.
// ============================================================================
import { fetchWithAuth } from './apiClient.js';

// El modelo hace dos pasadas —decide y redacta— y la primera consulta del día
// lo encuentra en frío. Cortar a los 30 s daría «no responde» con el asistente
// todavía trabajando.
const TIEMPO_LIMITE_MS = 155_000;   // un poco más que el puente (150 s): que corte el servidor, con su mensaje

/** Mensaje legible desde una respuesta de error, sin filtrar detalles internos. */
async function mensajeDeError(res, porOmision) {
  try {
    const cuerpo = await res.json();
    return cuerpo?.message || porOmision;
  } catch {
    return porOmision;
  }
}

export async function preguntar({ mensaje, conversacionId, modo = 'texto', sessionId, empresaId, signal }) {
  const abortador = new AbortController();
  const temporizador = setTimeout(() => abortador.abort(), TIEMPO_LIMITE_MS);
  // Se combina el corte por tiempo con el que venga de afuera (cerrar el panel).
  signal?.addEventListener('abort', () => abortador.abort(), { once: true });

  try {
    const res = await fetchWithAuth('/asistente/chat', sessionId, {
      method: 'POST',
      body: { mensaje, conversacionId, modo },
      signal: abortador.signal,
    }, empresaId);

    if (res.status === 401) throw new Error('Tu sesión expiró. Vuelve a entrar.');
    if (!res.ok) {
      throw new Error(await mensajeDeError(res, 'No pude responder. Inténtalo de nuevo.'));
    }
    return await res.json();
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error('La consulta demoró demasiado. Inténtalo de nuevo.');
    }
    throw error;
  } finally {
    clearTimeout(temporizador);
  }
}

/** Borra el hilo en el servidor. Si falla no se avisa: el usuario ya vació la
 *  pantalla y un error acá no le sirve de nada. */
export async function olvidarConversacion({ conversacionId, sessionId }) {
  try {
    await fetchWithAuth(`/asistente/chat/${encodeURIComponent(conversacionId)}`, sessionId, {
      method: 'DELETE',
    });
  } catch { /* no molestar al usuario por esto */ }
}

/**
 * Si el asistente puede responder ahora mismo. El panel lo consulta al abrirse
 * para desactivar la entrada en vez de aceptar una pregunta y fallar después.
 *
 * `motivo` distingue tres situaciones que se ven igual desde afuera pero no lo
 * son: no está habilitado en este ambiente, el servicio no responde, o el
 * servicio está bien y el modelo no.
 */
export async function estadoAsistente({ sessionId } = {}) {
  try {
    const res = await fetchWithAuth('/asistente/estado', sessionId, { method: 'GET' });
    if (!res.ok) return { disponible: false, motivo: 'servicio_caido' };
    return await res.json();
  } catch {
    return { disponible: false, motivo: 'servicio_caido' };
  }
}

/**
 * Audio del micrófono → texto. El texto que vuelve se manda después por
 * `preguntar`, como si se hubiera escrito: la voz no es un segundo camino
 * hacia los datos.
 */
export async function transcribir({ audioBase64, formato, sessionId, empresaId, signal }) {
  const res = await fetchWithAuth('/asistente/transcribir', sessionId, {
    method: 'POST',
    body: { audioBase64, formato },
    signal,
  }, empresaId);

  if (res.status === 401) throw new Error('Tu sesión expiró. Vuelve a entrar.');
  if (!res.ok) {
    throw new Error(await mensajeDeError(res, 'No se pudo transcribir el audio. Inténtalo de nuevo.'));
  }
  return await res.json();
}

/** Ejecuta o descarta lo que el asistente dejó armado. Se manda solo el id:
 *  lo que se ejecuta es lo que se mostró, guardado del lado del servidor. */
async function resolverAccion(id, que, { sessionId, empresaId }) {
  const res = await fetchWithAuth(`/asistente/acciones/${encodeURIComponent(id)}/${que}`, sessionId, {
    method: 'POST', body: {},
  }, empresaId);
  if (res.status === 401) throw new Error('Tu sesión expiró. Vuelve a entrar.');
  if (!res.ok) throw new Error(await mensajeDeError(res, 'No se pudo completar la acción.'));
  return await res.json();
}

export const confirmarAccion = (id, opciones) => resolverAccion(id, 'confirmar', opciones);
export const cancelarAccion = (id, opciones) => resolverAccion(id, 'cancelar', opciones);

/** El resumen del día: el asistente habla primero. */
export async function resumenDelDia({ conversacionId, modo, sessionId, empresaId, signal }) {
  const res = await fetchWithAuth('/asistente/resumen', sessionId, {
    method: 'POST', body: { conversacionId, modo }, signal,
  }, empresaId);
  if (!res.ok) throw new Error(await mensajeDeError(res, 'No pude armar el resumen del día.'));
  return await res.json();
}

// ── Lo que el asistente aprendió ─────────────────────────────────────────────
// Vive en la base de VSV PRO (ia_conocimiento), no en VSV AI: se lee y se borra
// directo, sin pasar por el modelo.
export async function listarConocimiento({ sessionId, empresaId } = {}) {
  const res = await fetchWithAuth('/asistente/conocimiento', sessionId, { method: 'GET' }, empresaId);
  if (!res.ok) throw new Error(await mensajeDeError(res, 'No pude leer lo que sé.'));
  return (await res.json()).conocimientos || [];
}

export async function ensenarConocimiento({ texto, alcance = 'equipo', sessionId, empresaId }) {
  const res = await fetchWithAuth('/asistente/conocimiento', sessionId, {
    method: 'POST', body: { texto, alcance, origen: 'manual' },
  }, empresaId);
  if (!res.ok) throw new Error(await mensajeDeError(res, 'No pude guardarlo.'));
  return await res.json();
}

export async function olvidarConocimiento(id, { sessionId, empresaId } = {}) {
  const res = await fetchWithAuth(`/asistente/conocimiento/${encodeURIComponent(id)}`, sessionId, {
    method: 'DELETE',
  }, empresaId);
  if (!res.ok) throw new Error(await mensajeDeError(res, 'No pude olvidarlo.'));
  return await res.json();
}

// ── La memoria del motor propio: reglas, base, ejemplos, errores y modelos ───
const ia = async (metodo, ruta, { sessionId, empresaId } = {}, cuerpo, porOmision = 'No pude hacerlo. Inténtalo de nuevo.') => {
  const res = await fetchWithAuth(`/asistente/ia${ruta}`, sessionId, {
    method: metodo, ...(cuerpo ? { body: cuerpo } : {}),
  }, empresaId);
  if (!res.ok) throw new Error(await mensajeDeError(res, porOmision));
  return await res.json();
};

export const estadoMemoria = (cred) => ia('GET', '/estado', cred);
export const listarReglas = async (cred) => (await ia('GET', '/reglas', cred)).reglas || [];
export const olvidarRegla = (id, cred) => ia('DELETE', `/reglas/${encodeURIComponent(id)}`, cred, null, 'No pude olvidarlo.');
export const leerBase = async (cred) => (await ia('GET', '/base', cred)).entradas || [];
export const corregirEntrada = (id, datos, cred) => ia('PUT', `/base/${encodeURIComponent(id)}`, cred, datos, 'No pude guardar la corrección.');
export const revisarEntrada = (id, cred) => ia('POST', `/base/${encodeURIComponent(id)}/revisar`, cred);
export const retirarEntrada = (id, cred) => ia('DELETE', `/base/${encodeURIComponent(id)}`, cred);
export const leerEjemplos = (estado, cred, uso) => ia('GET', `/ejemplos?estado=${estado}${uso ? `&uso=${uso}` : ''}`, cred);
export const proponerEjemplo = (datos, cred) => ia('POST', '/ejemplos', cred, datos);
export const decidirEjemplo = (id, decision, cred) => ia('POST', `/ejemplos/${encodeURIComponent(id)}/${decision}`, cred);
export const panelDeErrores = (dias, cred) => ia('GET', `/errores?dias=${dias}`, cred);
export const leerModelos = (cred) => ia('GET', '/modelos', cred);
export const entrenarCandidato = (cred) => ia('POST', '/modelos/entrenar', cred, {}, 'No se pudo entrenar el modelo.');
export const activarModelo = (id, motivo, cred) => ia('POST', `/modelos/${encodeURIComponent(id)}/activar`, cred, { motivo }, 'No se pudo activar.');
export const descartarModelo = (id, cred) => ia('POST', `/modelos/${encodeURIComponent(id)}/descartar`, cred, {});
