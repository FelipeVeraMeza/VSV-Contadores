import { fetchWithAuth } from './apiClient';

// `enCartera`: '' (la cartera vigente, por defecto) · 'fuera' (las que salieron
// de la planilla y no aparecían en ninguna pestaña) · 'todas'.
export const getCrmDataApi = (sessionId, empresaId = null, enCartera = '') => {
  const qs = enCartera ? `?enCartera=${encodeURIComponent(enCartera)}` : '';
  return fetchWithAuth(`/clientes/crm${qs}`, sessionId, {}, empresaId);
}

// LAS CLAVES DEL SII, DE A UNA (11-09-2026).
//
// Antes venían dentro de la lista completa: cada carga del CRM traía las claves
// de las 94 empresas que las tienen cargadas. Ahora se piden solo al abrir una
// ficha, y cada consulta queda en la bitácora del servidor.
export const getCredencialesClienteApi = (sessionId, empresaId) =>
  fetchWithAuth(`/clientes/crm/${empresaId}/credenciales`, sessionId);

export const updateClienteApi = (sessionId, empresaId, clientData) => {
  return fetchWithAuth(`/clientes/crm/${empresaId}`, sessionId, {
    method: 'PUT',
    body: clientData
  });
};

export const crearEmpresaApi = (sessionId, empresaData) => {
  return fetchWithAuth('/clientes/crm', sessionId, {
    method: 'POST',
    body: empresaData
  });
};

export const eliminarEmpresaApi = (sessionId, empresaId) => {
  return fetchWithAuth(`/clientes/crm/${empresaId}`, sessionId, {
    method: 'DELETE'
  });
};

export const createNotaApi = (sessionId, empresaId, texto, tipo = 'conversacion', meta = {}) => {
  return fetchWithAuth(`/clientes/crm/${empresaId}/notas`, sessionId, {
    method: 'POST',
    body: { texto, tipo, ...meta }
  });
};

export const editarNotaApi = (sessionId, notaId, data) => {
  return fetchWithAuth(`/clientes/crm/notas/${notaId}`, sessionId, {
    method: 'PATCH',
    body: data
  });
};

export const eliminarNotaApi = (sessionId, notaId) => {
  return fetchWithAuth(`/clientes/crm/notas/${notaId}`, sessionId, {
    method: 'DELETE'
  });
};

export const toggleTicketApi = (sessionId, notaId, resuelto) => {
  return fetchWithAuth(`/clientes/crm/notas/${notaId}/resuelto`, sessionId, {
    method: 'PATCH',
    body: { resuelto }
  });
};

export const cambiarPlanApi = (sessionId, empresaId, planId, motivo = '') => {
  return fetchWithAuth(`/clientes/crm/${empresaId}/plan`, sessionId, {
    method: 'PUT',
    body: { planId, motivo }
  });
};

// Planes contratados, uno por uno (28-10-2026): cada plan genera su cobro.
export const agregarPlanApi = (sessionId, empresaId, planId, precioPactado = null) =>
  fetchWithAuth(`/clientes/crm/${empresaId}/planes`, sessionId, { method: 'POST', body: { planId, precioPactado } });

export const precioPlanApi = (sessionId, empresaPlanId, precioPactado) =>
  fetchWithAuth(`/clientes/crm/planes/${empresaPlanId}`, sessionId, { method: 'PATCH', body: { precioPactado } });

export const bajaPlanApi = (sessionId, empresaPlanId, motivo = '') =>
  fetchWithAuth(`/clientes/crm/planes/${empresaPlanId}/baja`, sessionId, { method: 'POST', body: { motivo } });

/**
 * ¿El RUT ya es representante legal de otra empresa? Devuelve las empresas y,
 * si el mismo RUT figura con nombres distintos, lo marca: eso es un error de
 * carga y hace que el robot del SII entre a la cuenta equivocada.
 */
export const representanteExistenteApi = (sessionId, rut, excluirEmpresaId = null) => {
  const p = new URLSearchParams({ rut });
  if (excluirEmpresaId) p.set('excluirEmpresaId', excluirEmpresaId);
  return fetchWithAuth(`/clientes/crm/representante-existente?${p}`, sessionId);
};

export const addServicioApi = (sessionId, empresaId, data) => {
  // data: { servicioId, precioPactado, periodicidad, primeraFacturacion }
  return fetchWithAuth(`/clientes/crm/${empresaId}/servicios`, sessionId, {
    method: 'POST',
    body: data
  });
};

export const removeServicioApi = (sessionId, empresaServicioId) => {
  return fetchWithAuth(`/clientes/crm/servicios/${empresaServicioId}`, sessionId, {
    method: 'DELETE'
  });
};

/**
 * Modifica un servicio ya contratado: precio, periodicidad o 1ª facturación.
 * Solo viaja lo que se quiere cambiar; lo que no se manda queda como estaba.
 */
export const editarServicioApi = (sessionId, empresaServicioId, data) => {
  return fetchWithAuth(`/clientes/crm/servicios/${empresaServicioId}`, sessionId, {
    method: 'PATCH',
    body: data
  });
};

export const reactivarServicioApi = (sessionId, empresaServicioId) => {
  return fetchWithAuth(`/clientes/crm/servicios/${empresaServicioId}/reactivar`, sessionId, {
    method: 'PATCH'
  });
};

// ============================================================
// Dashboard: métricas y meta mensual
// ============================================================
export const getMetricasCrmApi = (sessionId, { periodo = '', scope = '', seguimientoDias = '', desde = '', hasta = '' } = {}) => {
  const p = new URLSearchParams();
  if (periodo) p.set('periodo', periodo);
  if (scope) p.set('scope', scope);
  if (seguimientoDias) p.set('seguimientoDias', seguimientoDias);
  if (desde) p.set('desde', desde);
  if (hasta) p.set('hasta', hasta);
  const qs = p.toString();
  return fetchWithAuth(`/crm/metricas${qs ? `?${qs}` : ''}`, sessionId);
};

export const guardarMetaCrmApi = (sessionId, metaMensual) =>
  fetchWithAuth('/crm/meta', sessionId, { method: 'PUT', body: { metaMensual } });

// ============================================================
// Tareas / actividades (dashboard, WhatsApp, automatización)
// ============================================================
// Los filtros se pasan tal cual, sin lista blanca.
//
// Antes esta función destructuraba solo los parámetros que conocía, así que
// `proyectoId` y `soloRaiz` se perdían en silencio: filtrar por proyecto no
// hacía nada y las subtareas aparecían como filas sueltas en la lista
// principal. El backend ya valida cada parámetro; repetir la lista acá solo
// servía para que se desincronizaran.
export const listarTareasApi = (sessionId, filtros = {}) => {
  const p = new URLSearchParams();
  for (const [clave, valor] of Object.entries(filtros)) {
    if (valor !== '' && valor !== null && valor !== undefined) p.set(clave, valor);
  }
  const qs = p.toString();
  return fetchWithAuth(`/crm/tareas${qs ? `?${qs}` : ''}`, sessionId);
};

// Buscar empresas por nombre o RUT, para vincular una tarea a un cliente.
export const buscarEmpresasApi = (sessionId, q) =>
  fetchWithAuth(`/clientes/crm/buscar?q=${encodeURIComponent(q)}`, sessionId);

// Personas de una empresa y quién pagó cada factura.
export const contactosApi = (sessionId, empresaId) =>
  fetchWithAuth(`/clientes/crm/${empresaId}/contactos`, sessionId);
export const crearContactoApi = (sessionId, empresaId, data) =>
  fetchWithAuth(`/clientes/crm/${empresaId}/contactos`, sessionId, { method: 'POST', body: data });
export const actualizarContactoApi = (sessionId, contactoId, data) =>
  fetchWithAuth(`/clientes/crm/contactos/${contactoId}`, sessionId, { method: 'PUT', body: data });
export const eliminarContactoApi = (sessionId, contactoId) =>
  fetchWithAuth(`/clientes/crm/contactos/${contactoId}`, sessionId, { method: 'DELETE' });
export const ultimasFacturasApi = (sessionId, empresaId, limite = 3) =>
  fetchWithAuth(`/clientes/crm/${empresaId}/facturas?limite=${limite}`, sessionId);
export const registrarPagoApi = (sessionId, cobroId, data) =>
  fetchWithAuth(`/clientes/crm/cobros/${cobroId}/pago`, sessionId, { method: 'PATCH', body: data });
export const tareasDeEmpresaApi = (sessionId, empresaId, limite = 8) =>
  fetchWithAuth(`/clientes/crm/${empresaId}/tareas?limite=${limite}`, sessionId);

// ---- DOCUMENTACIÓN · los .md del proyecto, dentro de la página ----
export const documentosApi = (sessionId) =>
  fetchWithAuth('/documentacion', sessionId);
export const documentoApi = (sessionId, id) =>
  fetchWithAuth(`/documentacion/${id}`, sessionId);

// ---- INTERACCIONES · historial real (19-10-2026) ----
export const interaccionesApi = (sessionId, params = {}) => {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v));
  return fetchWithAuth(`/clientes/interacciones${q.toString() ? `?${q}` : ''}`, sessionId);
};
export const destinosInteraccionApi = (sessionId, q) =>
  fetchWithAuth(`/clientes/interacciones/destinos?q=${encodeURIComponent(q)}`, sessionId);
export const registrarInteraccionApi = (sessionId, data) =>
  fetchWithAuth('/clientes/interacciones', sessionId, { method: 'POST', body: data });

// ---- CATÁLOGO · planes, sus tramos de precio y servicios ----
export const catalogoApi = (sessionId) =>
  fetchWithAuth('/clientes/catalogo', sessionId);

export const crearPlanApi = (sessionId, data) =>
  fetchWithAuth('/clientes/catalogo/planes', sessionId, { method: 'POST', body: data });

export const actualizarPlanApi = (sessionId, id, data) =>
  fetchWithAuth(`/clientes/catalogo/planes/${id}`, sessionId, { method: 'PUT', body: data });

export const eliminarPlanApi = (sessionId, id) =>
  fetchWithAuth(`/clientes/catalogo/planes/${id}`, sessionId, { method: 'DELETE' });

// Los tramos van todos juntos: es una escalera, no filas sueltas.
export const guardarTramosApi = (sessionId, planId, tramos) =>
  fetchWithAuth(`/clientes/catalogo/planes/${planId}/tramos`, sessionId,
    { method: 'PUT', body: { tramos } });

export const crearServicioApi = (sessionId, data) =>
  fetchWithAuth('/clientes/catalogo/servicios', sessionId, { method: 'POST', body: data });

export const actualizarServicioApi = (sessionId, id, data) =>
  fetchWithAuth(`/clientes/catalogo/servicios/${id}`, sessionId, { method: 'PUT', body: data });

// Quién está conectado ahora mismo, solo de mi organización.
export const conectadosApi = (sessionId) =>
  fetchWithAuth('/crm/conectados', sessionId);

// Resumen de la pantalla Inicio: conteos + las tres listas, en una llamada.
// `extra`: { subtareas: '1', empresaId } (23-12-2026).
export const resumenInicioApi = (sessionId, ambito = 'todas', extra = {}) =>
  fetchWithAuth(`/crm/tareas/inicio?${new URLSearchParams({ ambito, ...Object.fromEntries(Object.entries(extra).filter(([, v]) => v)) })}`, sessionId);

// Cambiar varias a la vez: { ids, accion, valor, porTarea?, motivo? }.
export const tareasLoteApi = (sessionId, data) =>
  fetchWithAuth('/crm/tareas/lote', sessionId, { method: 'POST', body: data });

export const crearTareaApi = (sessionId, data) =>
  fetchWithAuth('/crm/tareas', sessionId, { method: 'POST', body: data });

export const actualizarTareaApi = (sessionId, id, data) =>
  fetchWithAuth(`/crm/tareas/${id}`, sessionId, { method: 'PUT', body: data });

export const completarTareaApi = (sessionId, id) =>
  fetchWithAuth(`/crm/tareas/${id}`, sessionId, { method: 'PUT', body: { estado: 'completada' } });

export const eliminarTareaApi = (sessionId, id) =>
  fetchWithAuth(`/crm/tareas/${id}`, sessionId, { method: 'DELETE' });

// Archivar / desarchivar (RF-TA-17). No borra: saca de la vista y se deshace.
export const archivarTareaApi = (sessionId, id, archivar = true) =>
  fetchWithAuth(`/crm/tareas/${id}/archivar`, sessionId, { method: 'PATCH', body: { archivar } });

export const limpiarTareasCompletadasApi = (sessionId, scope = '') =>
  fetchWithAuth(`/crm/tareas/completadas${scope ? `?scope=${scope}` : ''}`, sessionId, { method: 'DELETE' });

// ---- Módulo de Tareas: detalle, subtareas, comentarios ----
// Guardar el orden de las subtareas tras arrastrarlas. Se manda la LISTA
// COMPLETA de ids en el orden nuevo, no «moví la 3 a la 1»: el servidor no
// tiene por qué reconstruir el estado de la pantalla, y dos personas
// arrastrando a la vez dejarían órdenes imposibles.
export const ordenarSubtareasApi = (sessionId, tareaId, orden) =>
  fetchWithAuth(`/crm/tareas/${tareaId}/orden-subtareas`, sessionId,
    { method: 'PUT', body: { orden } });

export const obtenerTareaApi = (sessionId, id) =>
  fetchWithAuth(`/crm/tareas/${id}`, sessionId);

export const agregarComentarioApi = (sessionId, tareaId, texto) =>
  fetchWithAuth(`/crm/tareas/${tareaId}/comentarios`, sessionId, { method: 'POST', body: { texto } });

export const eliminarComentarioApi = (sessionId, comentarioId) =>
  fetchWithAuth(`/crm/comentarios/${comentarioId}`, sessionId, { method: 'DELETE' });

// ---- Vínculos entre tareas ----
// «esto ya está resuelto allá», «esto me bloquea». NINGUNO cierra nada solo:
// `sugerencias` dice qué quedaría resuelto y decide la persona. Ver
// controllers/tareaVinculo.controllers.js.
export const listarVinculosApi = (sessionId, tareaId) =>
  fetchWithAuth(`/crm/tareas/${tareaId}/vinculos`, sessionId);

export const crearVinculoApi = (sessionId, tareaId, { destinoId, tipo, nota }) =>
  fetchWithAuth(`/crm/tareas/${tareaId}/vinculos`, sessionId,
    { method: 'POST', body: { destinoId, tipo, nota } });

export const eliminarVinculoApi = (sessionId, vinculoId) =>
  fetchWithAuth(`/crm/vinculos/${vinculoId}`, sessionId, { method: 'DELETE' });

export const sugerenciasVinculoApi = (sessionId, tareaId) =>
  fetchWithAuth(`/crm/tareas/${tareaId}/vinculos/sugerencias`, sessionId);

// ---- Adjuntos (binario en la base) ----
export const subirAdjuntoApi = (sessionId, tareaId, data) =>
  fetchWithAuth(`/crm/tareas/${tareaId}/adjuntos`, sessionId, { method: 'POST', body: data });

// Devuelve la Response cruda; el llamador hace .blob() para descargar.
export const descargarAdjuntoApi = (sessionId, adjuntoId) =>
  fetchWithAuth(`/crm/adjuntos/${adjuntoId}`, sessionId);

export const eliminarAdjuntoApi = (sessionId, adjuntoId) =>
  fetchWithAuth(`/crm/adjuntos/${adjuntoId}`, sessionId, { method: 'DELETE' });

// ---- Proyectos ----
export const listarProyectosApi = (sessionId) =>
  fetchWithAuth('/crm/proyectos', sessionId);

export const crearProyectoApi = (sessionId, data) =>
  fetchWithAuth('/crm/proyectos', sessionId, { method: 'POST', body: data });

export const actualizarProyectoApi = (sessionId, id, data) =>
  fetchWithAuth(`/crm/proyectos/${id}`, sessionId, { method: 'PUT', body: data });

export const eliminarProyectoApi = (sessionId, id) =>
  fetchWithAuth(`/crm/proyectos/${id}`, sessionId, { method: 'DELETE' });

// El proyecto con todo lo que cuelga, ya anidado: sus tareas, las subtareas de
// cada una y las de esas. Viene en una sola llamada a propósito — el proyecto
// más grande tiene 19 tareas y 230 subtareas, y pedirlas una por una serían 20
// viajes para pintar una pantalla.
export const arbolDelProyectoApi = (sessionId, id) =>
  fetchWithAuth(`/crm/proyectos/${id}/arbol`, sessionId);

// ---- Cobranza desde el CRM ----
// «Este cliente pagó» se traduce en el servidor a marcar sus cobros pendientes.
// El estado de pago que muestra la ficha se calcula desde ahí: no se edita a mano.
// `medioPago` es obligatorio desde el 23-10-2026 (transferencia, efectivo,
// cheque, tarjeta u otro; con «otro», `nota` dice cuál).
export const registrarPagoClienteApi = (sessionId, empresaId, soloVencidos = false, { medioPago, nota } = {}) =>
  fetchWithAuth(`/cobros/empresa/${empresaId}/pagar${soloVencidos ? '?soloVencidos=1' : ''}`,
    sessionId, { method: 'PUT', body: { medioPago, nota } });

// ---- Integrantes del proyecto ----
// Pertenecer al proyecto es lo que da acceso a ver sus tareas, así que esto no
// es una lista informativa: es repartir permisos. Solo el responsable puede.
export const agregarIntegranteApi = (sessionId, proyectoId, usuarioId, rol = 'integrante') =>
  fetchWithAuth(`/crm/proyectos/${proyectoId}/integrantes`, sessionId, { method: 'POST', body: { usuarioId, rol } });

export const quitarIntegranteApi = (sessionId, proyectoId, usuarioId) =>
  fetchWithAuth(`/crm/proyectos/${proyectoId}/integrantes/${usuarioId}`, sessionId, { method: 'DELETE' });

// ---- Notificaciones (la campana del encabezado) ----
// `desde` y `limite` para el «ver más»: sin ellos la campana traía 30 avisos y
// no había forma de alcanzar el resto.
export const listarNotificacionesApi = (sessionId, { desde, limite, pendientes } = {}) => {
  const p = new URLSearchParams();
  if (desde) p.set('desde', desde);
  if (limite) p.set('limite', limite);
  if (pendientes) p.set('pendientes', '1');
  const qs = p.toString();
  return fetchWithAuth(`/crm/notificaciones${qs ? `?${qs}` : ''}`, sessionId);
};

// Sin id marca todas como leídas.
// «Hay que contabilizar» tras extraer del SII (10-12-2026): los sin leer.
// Con `id`, ese aviso aunque ya esté leído (lo usa la campana).
export const avisosContabilizarApi = (sessionId, id = null) =>
  fetchWithAuth(`/crm/notificaciones/contabilizar${id ? `?id=${encodeURIComponent(id)}` : ''}`, sessionId);

export const marcarNotificacionesApi = (sessionId, id = null) =>
  fetchWithAuth(`/crm/notificaciones/${id ? `${id}/leer` : 'leer'}`, sessionId, { method: 'PATCH', body: {} });

// ---- Plantillas de tareas ----
// Una plantilla guarda la estructura de un trabajo que se repite (la tarea y
// sus subtareas) para volcarla en un clic. Guarda un PLAZO EN DIAS, no una
// fecha: una fecha fija envejece y la plantilla termina mintiendo.
export const listarPlantillasApi = (sessionId) =>
  fetchWithAuth('/crm/plantillas', sessionId);

export const crearPlantillaApi = (sessionId, datos) =>
  fetchWithAuth('/crm/plantillas', sessionId, { method: 'POST', body: datos });

// Copia una tarea existente —con sus subtareas— y la deja como plantilla.
export const guardarComoPlantillaApi = (sessionId, tareaId, nombre) =>
  fetchWithAuth('/crm/plantillas', sessionId, { method: 'POST', body: { desdeTareaId: tareaId, nombre } });

export const actualizarPlantillaApi = (sessionId, id, datos) =>
  fetchWithAuth(`/crm/plantillas/${id}`, sessionId, { method: "PUT", body: datos });

export const eliminarPlantillaApi = (sessionId, id) =>
  fetchWithAuth(`/crm/plantillas/${id}`, sessionId, { method: "DELETE" });

// Crea la tarea y todas sus subtareas. Lo que va en `datos` manda sobre lo que
// guarda la plantilla: ella propone, quien la usa dispone.
export const usarPlantillaApi = (sessionId, id, datos = {}) =>
  fetchWithAuth(`/crm/plantillas/${id}/usar`, sessionId, { method: "POST", body: datos });
