// QUÉ HAY QUE HACER CON CADA PAGO DE LA BANDEJA · 07-10-2026
// Lógica pura de «Pagos por aprobar» (src/components/bancos/BandejaPagos.jsx),
// aparte para poder probarla: qa/casos/bandeja-pagos.test.mjs.
import { sumarDias } from './hoyChile.js';
import { textoPagoDoble } from './pagoDeCobro.js';

export const grupoDe = (it) => {
  const p = it?.propuesta || {};
  if (p.confianza === 'registrado' && p.aplicaciones?.length) return 'ligar';
  if (it?.ventaNueva || p.aplicaciones?.length > 0) return 'aprobar';
  if (p.candidatas?.length > 0) return 'elegir';
  return 'sinFactura';
};

// El motivo es un párrafo; en la fila se muestran sus avisos en dos o tres
// palabras. El párrafo completo queda en el «?» de la fila.
export const avisosDe = (motivo = '') => {
  motivo = String(motivo || '');
  const a = [];
  // «sobran $47.600.»: el punto final de la oración no es parte del monto.
  const sobran = motivo.match(/sobran (\$\d{1,3}(?:\.\d{3})*)/);
  if (sobran) a.push({ texto: `Sobran ${sobran[1]}`, tono: 'amber' });
  if (/abono parcial/i.test(motivo)) a.push({ texto: 'Abono parcial', tono: 'amber' });
  if (/posible pago doble/i.test(motivo)) a.push({ texto: 'Posible pago doble', tono: 'amber' });
  if (/anterior a la factura/i.test(motivo)) a.push({ texto: 'Pagó antes de la factura', tono: 'amber' });
  if (/no es la más antigua|no son las más antiguas/i.test(motivo)) a.push({ texto: 'No es la más antigua', tono: 'amber' });
  const enN = motivo.match(/está en (\d+) empresas/);
  if (enN) a.push({ texto: `Correo en ${enN[1]} empresas`, tono: 'slate' });
  if (/No se sabe quién pagó/i.test(motivo)) a.push({ texto: 'No se sabe quién pagó', tono: 'slate' });
  if (/pago adelantado/i.test(motivo)) a.push({ texto: '¿Pago adelantado?', tono: 'slate' });
  if (/ninguna factura pendiente calza/i.test(motivo)) a.push({ texto: 'Ninguna factura calza', tono: 'slate' });
  if (/orden de Flow|La orden es/i.test(motivo)) a.push({ texto: 'Orden de Flow', tono: 'emerald' });
  if (/menciona el N°/i.test(motivo)) a.push({ texto: 'Menciona el folio', tono: 'emerald' });
  return a;
};

// Los avisos del motivo más el de PAGO DOBLE que cruza el servidor (11-11-2026:
// misma persona, mismo monto, poco tiempo entre ellos). El motor solo lo decía
// cuando la factura ya figuraba pagada; dos pagos sueltos no levantaban nada.
export const avisosDelPago = (it) => {
  // Los de la transferencia (05-12-2026, services/bancos/abonos.js) van primero:
  // «posible pago doble» importa más que cómo se calzó la factura.
  const delMotivo = avisosDe(it?.propuesta?.motivo);
  const banco = it?.avisosBanco || [];
  const a = [...banco, ...delMotivo.filter((x) => !banco.some((b) => b.texto === x.texto))];
  if (!it?.posibleDoble) return a;
  const titulo = textoPagoDoble(it.posibleDoble);
  const ya = a.find((x) => /pago doble/i.test(x.texto));
  if (ya) { ya.titulo = titulo; return a; }
  return [{ texto: 'Posible pago doble', tono: 'amber', titulo }, ...a];
};

// «Sin factura que calce», en una línea y un detalle, en vez del párrafo del
// motor (07-10-2026: «no se entiende nada»). Lo que importa es a QUIÉN se le
// atribuye el pago y POR QUÉ no calza.
export const resumenSinFactura = (motivo = '') => {
  motivo = String(motivo || '');
  const cliente = motivo.match(/es de (.+?), pero no tiene facturas/);
  if (cliente) return { titulo: cliente[1], detalle: 'Es cliente, pero no tiene facturas por este monto. ¿Pago adelantado?' };
  const enN = motivo.match(/está en (\d+) empresas y ninguna tiene facturas/);
  if (enN) return { titulo: `Correo en ${enN[1]} empresas`, detalle: 'Ninguna tiene facturas por este monto. ¿Pago adelantado o de otra cosa?' };
  if (/Ninguna factura pendiente calza/i.test(motivo)) return { titulo: 'Pagador desconocido', detalle: 'El correo no es de ningún cliente y ninguna factura pendiente tiene este monto.' };
  if (/no tiene monto/i.test(motivo)) return { titulo: 'Pago sin monto', detalle: motivo };
  return { titulo: 'Sin factura propuesta', detalle: motivo };
};

// ─── 19-10-2026 · «necesito entender a qué corresponde cada plata» ───────────
// Felipe: «que periodo, que factura, que correo, que persona viene». Cada fila
// se lee ahora como un recorrido: quién pagó → qué dice el pago → cómo se supo
// de quién era → a qué factura (y de qué mes de servicio) se aplica.

const MINUSCULAS = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e', 'da', 'van', 'von']);
/** 'CAMILA XIMENA  SOLEDAD REYES' → 'Camila Ximena Soledad Reyes'. */
export const nombrePropio = (s) => String(s || '').trim().split(/\s+/).filter(Boolean)
  .map((p, i) => {
    const m = p.toLocaleLowerCase('es-CL');
    return i > 0 && MINUSCULAS.has(m) ? m : m.charAt(0).toLocaleUpperCase('es-CL') + m.slice(1);
  }).join(' ');

/**
 * Qué botón lleva la fila. Solo «aprobar» va en verde lleno: es cuando la
 * coincidencia es segura (orden de Flow o cliente identificado, sin avisos).
 * Una sugerencia con algo raro dice «Revisar» y abre el detalle primero.
 */
export const accionDe = (it) => {
  const g = grupoDe(it);
  if (g === 'ligar') return 'vincular';
  if (g === 'elegir') return 'elegir';
  if (g === 'sinFactura') return 'buscar';
  const p = it?.propuesta || {};
  if (it?.ventaNueva) return 'aprobar';
  const seguro = ['exacta', 'alta'].includes(p.confianza) && !(Number(p.excedente) > 0);
  const raro = avisosDelPago(it).some((a) => a.tono === 'amber');
  return seguro && !raro ? 'aprobar' : 'revisar';
};

/**
 * ¿Se puede aprobar sin abrirlo? (22-12-2026) Los mismos que en la fila dicen
 * «Aprobar» y no «Revisar». La usan la pantalla y el servidor: antes cada uno
 * tenía su regla y el servidor no miraba el posible pago doble de Flow.
 */
export const vaEnBloque = (it) => !it?.contratos && accionDe(it) === 'aprobar' && (it.propuesta?.aplicaciones?.length || 0) > 0;

/** Cómo supo el sistema de quién era el pago, en una frase. */
export const pistaDe = (it) => {
  const m = String(it?.propuesta?.motivo || '');
  if (it?.ventaNueva) return { clave: 'whatsapp', texto: 'Venta nueva cerrada por WhatsApp' };
  if (/La orden de Flow es de la|La orden es de la/.test(m)) return { clave: 'orden', texto: 'El enlace de pago era de esa factura' };
  if (/menciona el N°/.test(m)) return { clave: 'folio', texto: 'El pago menciona el número de factura' };
  const orden = /La factura de la orden ya no está pendiente/.test(m);
  const via = it?.pagadorBanco?.via;
  if (via && !/menciona el N°/.test(m)) {
    return {
      clave: 'banco',
      texto: { aprendido: 'Ya se le aprobó antes a ese cliente', rut: 'El RUT de la transferencia es del cliente', nombre: 'El nombre de la transferencia calza con el cliente' }[via],
    };
  }
  if (/El correo \S+ es de|El pago es de |está en \d+ empresas/.test(m)) {
    return { clave: 'correo', texto: `${orden ? 'El enlace era de una factura ya pagada; ' : ''}el correo está registrado en el cliente` };
  }
  if (/No se sabe quién pagó/.test(m)) return { clave: 'monto', texto: 'Solo calza el monto: no se sabe quién pagó' };
  return { clave: 'ninguna', texto: orden ? 'El enlace era de una factura que ya no está pendiente' : 'Nada lo identifica' };
};

/**
 * Qué decía el pago: el enlace de una factura, una venta por WhatsApp, el
 * botón de la web (que no dice la factura) o la glosa de la transferencia.
 */
export const conceptoDe = (it) => {
  const detalle = String(it?.detalle || '').trim();
  if (it?.origen === 'banco') {
    return { titulo: 'Transferencia', detalle: [detalle, it.documento ? `doc. ${it.documento}` : ''].filter(Boolean).join(' · ') || 'Sin glosa' };
  }
  if (it?.tipo === 'cobro' || /^Factura N° /.test(detalle)) {
    const f = detalle.match(/^Factura N° (\S+)(?: · ([^·]+))?/);
    if (f) return { titulo: `Enlace de la factura ${f[1]}`, detalle: f[2] ? f[2].trim() : '', folio: f[1] };
  }
  if (it?.tipo === 'whatsapp') return { titulo: 'Venta por WhatsApp', detalle };
  if (it?.tipo === 'manual') return { titulo: 'Enlace creado a mano', detalle };
  if (it?.tipo === 'historico' || /unidad de SERVICIOS/i.test(detalle)) {
    return { titulo: 'Botón de pago de la web', detalle: 'No dice qué factura paga' };
  }
  return { titulo: 'Pago por Flow', detalle };
};

/**
 * Las facturas que se pueden elegir en el detalle: primero las propuestas,
 * después las otras candidatas, sin repetir. `propuesta` marca las que el
 * sistema ya eligió.
 */
export const facturasDe = (it) => {
  const p = it?.propuesta || {};
  const lista = [];
  const vistos = new Set();
  for (const a of p.aplicaciones || []) {
    if (!a?.cobro || vistos.has(a.cobroId)) continue;
    vistos.add(a.cobroId);
    lista.push({ ...a.cobro, id: a.cobroId, propuesta: true, aplicar: a.monto });
  }
  for (const c of p.candidatas || []) {
    if (!c?.id || vistos.has(c.id)) continue;
    vistos.add(c.id);
    lista.push({ ...c, propuesta: false });
  }
  return lista;
};

/** Cuánto debe (o debía) la factura: el saldo si está pendiente, el total si ya se pagó. */
export const debeDe = (f) => Math.round(Number(f?.pagada ? (f.monto ?? f.saldo) : f?.saldo) || 0);

/** Pago contra lo que se elige: calza, abono parcial o sobra plata. */
export const cuadre = (monto, facturas = []) => {
  const pago = Math.round(Number(monto) || 0);
  const debe = facturas.reduce((s, f) => s + debeDe(f), 0);
  const dif = pago - debe;
  if (!facturas.length) return { tipo: 'nada', dif: 0, debe: 0 };
  if (Math.abs(dif) <= 1) return { tipo: 'exacto', dif: 0, debe };
  return dif > 0 ? { tipo: 'sobra', dif, debe } : { tipo: 'parcial', dif: -dif, debe };
};

/**
 * Tocar una factura en el detalle de un pago (04-11-2026). Si ya estaba elegida,
 * sale. Si no, se suma cuando al pago le queda plata y son pendientes de la misma
 * empresa; en cualquier otro caso reemplaza a las elegidas, como antes.
 */
export const alternarFactura = (elegidas = [], id, facturas = [], monto = 0) => {
  if (elegidas.includes(id)) return elegidas.filter((x) => x !== id);
  const nueva = facturas.find((f) => f.id === id);
  const actuales = facturas.filter((f) => elegidas.includes(f.id));
  const cubierto = actuales.reduce((s, f) => s + debeDe(f), 0) >= Math.round(Number(monto) || 0) - 1;
  const seSuma = nueva && actuales.length > 0 && !cubierto && !nueva.pagada
    && actuales.every((f) => !f.pagada && f.empresaId === nueva.empresaId);
  return seSuma ? [...elegidas, id] : [id];
};

/** Meses de servicio de las facturas involucradas en un pago ('2026-09'…). */
export const mesesDe = (it) => [...new Set(facturasDe(it).map((f) => f.periodo).filter(Boolean))];

/**
 * La línea «Flow se trae solo…» de la bandeja (19-10-2026). `auto` es lo que
 * manda el servidor (src/utils/sincronizacionFlow.js); `hoy` es 'AAAA-MM-DD'.
 */
export const textoAutomatico = (auto, hoy) => {
  if (!auto?.activa) return { tono: 'slate', texto: 'Flow no se trae solo en este servidor: usa «Traer pagos de Flow».' };
  // `cada` (11-11-2026): además de las 07:00 hay una pasada cada 30 minutos.
  const base = auto.cada ? `Flow se trae solo ${auto.cada}` : `Flow se trae solo cada día a las ${auto.horario || '07:00'}`;
  const u = auto.ultima;
  if (!u?.at) return { tono: 'slate', texto: `${base} · aún no corre desde que se reinició el servidor` };
  const f = new Date(u.at);
  if (Number.isNaN(f.getTime())) return { tono: 'slate', texto: base };
  const dia = f.toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
  const hora = f.toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hour12: false });
  const cuando = dia === hoy ? `hoy ${hora}` : dia === sumarDias(hoy, -1) ? `ayer ${hora}` : `el ${dia.split('-').reverse().join('-')} ${hora}`;
  if (u.error) return { tono: 'amber', texto: `${base} · la última vez (${cuando}) falló: ${u.error}` };
  const n = Number(u.nuevos) || 0;
  return { tono: 'slate', texto: `${base} · última vez ${cuando}: ${n} pago${n === 1 ? '' : 's'} nuevo${n === 1 ? '' : 's'}` };
};

// Las facturas posibles, juntas por empresa: «TELEX SPA» una vez con sus cinco
// facturas, no cinco veces. Respeta el orden en que las propone el motor.
export const candidatasPorEmpresa = (candidatas = []) => {
  const grupos = [];
  const porEmpresa = new Map();
  for (const c of candidatas || []) {
    const clave = c.empresaId || c.empresa || '—';
    if (!porEmpresa.has(clave)) {
      const g = { clave, empresa: c.empresa || 'Sin nombre', facturas: [] };
      porEmpresa.set(clave, g);
      grupos.push(g);
    }
    porEmpresa.get(clave).facturas.push(c);
  }
  return grupos;
};

/**
 * Quién transfirió, sacado de la glosa de la cartola BCI (30-11-2026). La
 * cartola oficial trae el nombre recortado a ~15 letras:
 *   'TRANSFER DE N.COPA ZARATE'                  → { nombre: 'N. Copa Zarate' }
 *   'ABONO TERCEROS 15538858-7 D.PEREZ VILLAL'   → { nombre: 'D. Perez Villal', rut: '15.538.858-7' }
 *   'TRANSFERENCIA DE FONDOS AUTOSERVICIO'        → { nombre: null, generico: 'Transferencia propia' }
 * `nombre` null = el banco no dice quién.
 */
export const pagadorDeGlosa = (glosa = '') => {
  const g = String(glosa || '').replace(/\s+/g, ' ').trim();
  const limpio = (s) => nombrePropio(String(s).replace(/\./g, '. ').replace(/#/g, 'Ñ')).replace(/\s+/g, ' ').trim();
  const rutBonito = (r) => {
    const [n, dv] = r.split('-');
    return `${Number(n).toLocaleString('es-CL')}-${dv.toUpperCase()}`;
  };
  let m = g.match(/^ABONO TERCEROS (\d{6,9}-[\dkK])\s+(.+)$/i);
  if (m) return { nombre: limpio(m[2]), rut: rutBonito(m[1]) };
  m = g.match(/^TRANSFER(?:ENCIA)? DE (?!FONDOS AUTOSERVICIO)(.+)$/i);
  if (m) return { nombre: limpio(m[1]), rut: null };
  if (/FONDOS AUTOSERVICIO/i.test(g)) return { nombre: null, rut: null, generico: 'Transferencia de fondos' };
  if (/OTRO BANCO/i.test(g)) return { nombre: null, rut: null, generico: 'Desde otro banco' };
  return { nombre: null, rut: null, generico: g ? nombrePropio(g) : 'Transferencia' };
};
