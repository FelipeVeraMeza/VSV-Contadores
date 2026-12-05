// LÓGICA PURA DE LA COBRANZA · 27-10-2026
// «Hay que ver qué podemos mejorar en la cobranza» (Felipe): tramos de mora,
// candidatos a suspender, promesas de pago, recordatorios programados e
// indicadores. Vive acá, sin base ni navegador, para que la pantalla y el
// servidor digan lo mismo y para probarlo (qa/casos/cobranza.test.mjs).

/** Días entre dos 'AAAA-MM-DD' (b − a). Al mediodía UTC para que el horario de verano no corra un día. */
export const diasEntre = (a, b) => {
  if (!a || !b) return null;
  const d = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), 12);
  return Math.round((d(String(b)) - d(String(a))) / 864e5);
};

/** Días de atraso de un cobro a la fecha `hoy`. 0 si no está vencido. */
export const diasDeAtraso = (c, hoy) => {
  if (!c || c.estado !== 'PENDIENTE_PAGO' || !c.fechaVencimiento) return 0;
  const n = diasEntre(String(c.fechaVencimiento).slice(0, 10), hoy);
  return n > 0 ? n : 0;
};

// Los tramos con que se mira una cartera: lo reciente se cobra con un correo,
// lo de 90+ días ya es otra conversación.
export const TRAMOS = [
  { id: '1-30', desde: 1, hasta: 30, label: '1 a 30 días' },
  { id: '31-60', desde: 31, hasta: 60, label: '31 a 60 días' },
  { id: '61-90', desde: 61, hasta: 90, label: '61 a 90 días' },
  { id: '90+', desde: 91, hasta: Infinity, label: 'Más de 90 días' },
];

export const tramoDe = (dias) => (dias > 0 ? TRAMOS.find((t) => dias >= t.desde && dias <= t.hasta)?.id || null : null);

/** { '1-30': { n, falta }, ... } sobre los cobros vencidos. */
export const resumenTramos = (cobros = [], hoy) => {
  const r = Object.fromEntries(TRAMOS.map((t) => [t.id, { n: 0, falta: 0 }]));
  for (const c of cobros) {
    const t = tramoDe(diasDeAtraso(c, hoy));
    if (!t) continue;
    r[t].n += 1;
    r[t].falta += Number(c.falta ?? c.montoBruto ?? 0) || 0;
  }
  return r;
};

/**
 * Agrupa los cobros por empresa: una fila por cliente con su deuda total.
 * Rovira con ocho facturas impagas es UNA conversación, no ocho.
 */
export const agruparPorEmpresa = (cobros = [], hoy) => {
  const m = new Map();
  for (const c of cobros) {
    const k = c.empresaId || c.razonSocial;
    if (!m.has(k)) m.set(k, { empresaId: c.empresaId, razonSocial: c.razonSocial, rut: c.rut, cobros: [], falta: 0, maxAtraso: 0 });
    const g = m.get(k);
    g.cobros.push(c);
    g.falta += Number(c.falta) || 0;
    g.maxAtraso = Math.max(g.maxAtraso, diasDeAtraso(c, hoy));
  }
  return [...m.values()].sort((a, b) => b.falta - a.falta);
};

// CANDIDATO A SUSPENDER: dos o más facturas vencidas, o una con más de 60
// días. No suspende a nadie: dice a quién conviene revisar. La decisión es
// de una persona.
export const MIN_VENCIDAS_SUSPENDER = 2;
export const DIAS_SUSPENDER = 60;
export const motivoSuspension = (grupo) => {
  if (!grupo) return null;
  const vencidas = grupo.cobros.filter((c) => c.vencido).length;
  if (vencidas >= MIN_VENCIDAS_SUSPENDER) return `${vencidas} facturas vencidas`;
  if (grupo.maxAtraso > DIAS_SUSPENDER) return `una factura con ${grupo.maxAtraso} días de atraso`;
  return null;
};

/** Estado de una promesa a la fecha `hoy`: 'pendiente' | 'vencida' | 'cumplida' | 'incumplida'. */
export const estadoPromesa = (p, hoy) => {
  if (!p) return null;
  if (p.promesaEstado === 'cumplida' || p.promesaEstado === 'incumplida') return p.promesaEstado;
  return p.promesaFecha && String(p.promesaFecha).slice(0, 10) < hoy ? 'vencida' : 'pendiente';
};

/**
 * ¿Toca el recordatorio programado hoy? Solo los días configurados, una vez
 * por día. `dias` = [5, 10, 20] → el 5, el 10 y el 20 de cada mes.
 */
export const tocaRecordatorio = ({ activo, dias = [], ultimoEnvio = null }, hoy) => {
  if (!activo) return false;
  const dia = Number(String(hoy).slice(8, 10));
  if (!dias.map(Number).includes(dia)) return false;
  return String(ultimoEnvio || '').slice(0, 10) !== hoy;
};

/** Valida los días del recordatorio: enteros del 1 al 28, sin repetir, ordenados. */
export const normalizarDias = (dias) => {
  const arr = (Array.isArray(dias) ? dias : String(dias || '').split(/[,\s]+/))
    .map((d) => Number(d)).filter((d) => Number.isInteger(d) && d >= 1 && d <= 28);
  return [...new Set(arr)].sort((a, b) => a - b);
};

// TOPE DEL DÍA del recordatorio automático. Eran 80 por el plan gratis de Resend
// (100 al día). Con Pro (04-12-2026) no hay tope diario: 500 cubre la cartera
// entera y queda solo de freno, por si un error seleccionara de más.
export const TOPE_AUTOMATICO = 500;

/**
 * Los indicadores del mes a partir de los cobros emitidos.
 * - tasa: lo cobrado sobre lo emitido (con IVA), en %.
 * - diasPromedioPago: de la emisión al pago, de las pagadas.
 */
export const indicadoresDe = (cobros = []) => {
  const emitidos = cobros.filter((c) => c.estado !== 'POR_EMITIR' && c.estado !== 'ANULADA');
  const emitido = emitidos.reduce((s, c) => s + (Number(c.montoBruto) || 0), 0);
  const cobrado = emitidos.reduce((s, c) => s + (Number(c.pagado) || 0), 0);
  const plazos = emitidos
    .filter((c) => c.estado === 'PAGADA' && c.fechaEmision && c.fechaPago)
    .map((c) => diasEntre(String(c.fechaEmision).slice(0, 10), String(c.fechaPago).slice(0, 10)))
    .filter((n) => n !== null && n >= 0);
  return {
    emitidos: emitidos.length,
    emitido, cobrado,
    tasa: emitido > 0 ? Math.round((cobrado / emitido) * 1000) / 10 : null,
    diasPromedioPago: plazos.length ? Math.round(plazos.reduce((a, b) => a + b, 0) / plazos.length) : null,
  };
};

/** Teléfono chileno para wa.me: solo dígitos, con 56 adelante. null si no sirve. */
export const telefonoWhatsapp = (tel) => {
  let d = String(tel || '').replace(/\D/g, '');
  if (!d) return null;
  // El 56 es código de país solo si el número lo trae ADEMÁS de sus 8 o 9
  // dígitos: «56547490» es un celular antiguo de 8 dígitos, no «+56 547490».
  if (d.startsWith('56') && (d.length === 11 || d.length === 10)) d = d.slice(2);
  if (d.length === 8) d = `9${d}`;
  return d.length === 9 ? `56${d}` : null;
};

/** El texto del WhatsApp de cobranza de UNA factura. */
export const mensajeWhatsappCobro = (c, { enlace = null } = {}) => {
  const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
  const quien = c.contacto || c.razonSocial || '';
  return [
    `Hola${quien ? ` ${quien}` : ''}, le escribimos de Simple Pyme.`,
    `Le recordamos que la factura N° ${c.folio}${c.razonSocial ? ` de ${c.razonSocial}` : ''} por ${pesos(c.falta ?? c.montoBruto)} (IVA incluido) se encuentra pendiente de pago.`,
    enlace ? `Puede pagarla aquí: ${enlace}` : null,
    'Si ya la pagó, por favor envíenos el comprobante. ¡Gracias!',
  ].filter(Boolean).join('\n\n');
};
