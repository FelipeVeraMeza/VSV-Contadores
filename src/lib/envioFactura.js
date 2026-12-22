// EL CORREO DE CADA FACTURA · 21-12-2026
// Cobro del Mes y Envío de facturas se unieron en «Cobranza»: cada fila dice
// ahora, además del pago, si la factura le llegó al cliente. La regla vive acá,
// sin base ni navegador, para probarla (qa/casos/cobranza-unificada.test.mjs).

// Desde cuándo TODO envío queda en `correos_facturas`. El facturador masivo
// anota desde el 29-06-2026, pero el individual recién desde el 11-08-2026
// (commit 66805f8). Una factura anterior sin registro NO es «nunca se envió»: no
// se sabe. El 21-12-2026 la pantalla acusaba así a facturas de junio ya pagadas.
export const INICIO_REGISTRO_CORREOS = '2026-08-11T18:55:00Z';

const CORREO = /^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/;
const FALSO = /falta_correo|No_encontrado|Error_al_leer/i;

/** ¿Hay al menos una dirección de verdad en el texto? («a@b.cl; c@d.cl» vale). */
export const correoValido = (texto) => String(texto || '').split(/[;,\s]+/)
  .some((x) => CORREO.test(x) && !FALSO.test(x));

/** A qué dirección va la factura: la del último envío o, si no sirve, la de la ficha. */
export const correoParaEnviar = (c) => {
  if (correoValido(c?.correoEnvio?.correo)) return c.correoEnvio.correo;
  return correoValido(c?.correo) ? c.correo : '';
};

export const ENVIO = {
  enviado:      { label: 'Enviado',      tono: 'ok' },
  fallido:      { label: 'Falló',        tono: 'error' },
  omitido:      { label: 'Omitido',      tono: 'aviso' },
  pendiente:    { label: 'Sin enviar',   tono: 'aviso' },
  sin_registro: { label: 'Sin registro', tono: 'neutro' },
};

/**
 * Cómo quedó el correo de la factura de este cobro. null = no corresponde
 * (todavía no se emite, o se anuló: esa no se manda).
 * Devuelve { estado, label, tono, motivo, fecha }.
 */
export const envioDe = (c) => {
  if (!c?.folio || c.estado === 'POR_EMITIR') return null;
  const e = c.correoEnvio;
  const armar = (estado, motivo, fecha = null) => ({ estado, ...ENVIO[estado], motivo, fecha });
  if (e?.estado && ENVIO[e.estado]) {
    // Una anulada con envío fallido no pide nada; enviada, se sigue diciendo.
    if (c.estado === 'ANULADA' && e.estado !== 'enviado') return null;
    const sinCorreo = e.estado === 'fallido' && /no tiene correo cargado|falta_correo|No_encontrado/i.test(String(e.motivo || ''));
    if (sinCorreo && !correoValido(e.correo) && correoValido(c.correo)) {
      return armar('fallido', `Ya tiene correo en su ficha (${c.correo}). Falta enviarla.`, e.fecha);
    }
    return armar(e.estado, e.motivo || (e.estado === 'enviado' ? 'El correo salió con la factura en PDF.' : ''), e.fecha);
  }
  if (c.estado === 'ANULADA') return null;
  if (c.fechaEmision && new Date(c.fechaEmision) < new Date(INICIO_REGISTRO_CORREOS)) {
    return armar('sin_registro', 'Es anterior al 11-08-2026, cuando se empezó a anotar cada envío: no se sabe si salió.');
  }
  return armar('pendiente', correoValido(c.correo)
    ? 'La factura se emitió y no hay ningún envío registrado.'
    : 'No se ha enviado y el cliente no tiene correo en su ficha.');
};

/** El cliente no recibió su factura y hay algo que hacer. */
export const correoConProblema = (c) => ['fallido', 'omitido', 'pendiente'].includes(envioDe(c)?.estado);

/** Se puede mandar la factura con su PDF. */
export const puedeEnviarFactura = (c) => Boolean(c?.folio) && c.estado !== 'POR_EMITIR' && c.estado !== 'ANULADA';

/** Pendiente de pago y todavía dentro del plazo. */
export const enPlazo = (c) => c?.estado === 'PENDIENTE_PAGO' && !c.vencido;

/** Lo que espera el servidor para reenviar: manda el correo de hoy, no el de la emisión. */
export const itemDeReenvio = (c) => ({
  folio: String(c.folio),
  datos: {
    ...(c.correoEnvio?.datos || {}),
    razonSocial: c.razonSocial || c.correoEnvio?.datos?.razonSocial,
    rut: c.rut || c.correoEnvio?.datos?.rut,
    correo: correoParaEnviar(c) || c.correoEnvio?.datos?.correo,
  },
});

/**
 * Una factura SIN cobro (viene de /dte/correos-log) con la forma de una fila de
 * Cobranza. Se ve y se puede enviar, pero no se cobra: no hay cobro que marcar.
 */
export const filaSinCobro = (x) => ({
  id: `sin-cobro-${x.folio}`, sinCobro: true, estado: 'SIN_COBRO', empresaId: null,
  folio: String(x.folio), razonSocial: x.razonSocial || '', rut: x.rut || '',
  correo: x.correoFicha || x.correo || '', plan: '', personas: [], nombreRep: '',
  montoBruto: Number(x.montoFactura) || 0, montoEsperado: 0, pagado: 0, falta: 0, vencido: false,
  correoEnvio: x.estado === 'pendiente' ? null
    : { estado: x.estado, motivo: x.motivo, fecha: x.fecha, correo: x.correo, datos: x.datos },
  fechaEmision: x.estado === 'pendiente' ? x.fecha : null,
});

/**
 * Los enlaces viejos siguen sirviendo: ?sub=cobros y ?sub=envios llegan a
 * Cobranza con el filtro equivalente. Devuelve los parámetros nuevos, o null si
 * no hay nada que traducir.
 */
const FILTRO_DE_ENVIOS = {
  deben: 'PENDIENTE_PAGO', pagaron: 'PAGADA', todos: 'TODOS', correo: 'CORREO',
  por_cobrar: 'EN_PLAZO', vencidas: 'PENDIENTE_PAGO', anuladas: 'ANULADA', sin_cobro: 'SIN_COBRO',
};
export const traducirEnlaceViejo = (search) => {
  const p = new URLSearchParams(search);
  const sub = p.get('sub');
  if (!['cobros', 'envios', 'correos'].includes(sub)) return null;
  p.set('sub', 'cobranza');
  if (sub !== 'cobros') {
    const f = FILTRO_DE_ENVIOS[p.get('pago') || 'deben'];
    if (f && !p.get('filtro')) p.set('filtro', f);
  }
  p.delete('pago');
  return p.toString();
};
