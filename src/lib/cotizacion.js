// ============================================================================
// COTIZACIÓN · LÓGICA PURA · 01-12-2026
// ----------------------------------------------------------------------------
// Totales, validación y los textos que se envían. Sin base ni red: lo usan el
// servidor (para guardar y enviar) y la pantalla (vista previa en vivo), y se
// prueba sin nada levantado (qa/casos/cotizaciones.test.mjs).
// ============================================================================

export const IVA = 0.19;
export const VALIDEZ_POR_DEFECTO = 15;
export const MAX_ITEMS = 20;

const PERIODO = {
    mensual: 'mensual', anual: 'anual', trienal: 'por 3 años', quinquenal: 'por 5 años', unico: 'pago único',
};
export const textoPeriodo = (p) => PERIODO[String(p || '').toLowerCase()] || '';

const entero = (v) => {
    // Pesos chilenos: el punto es de miles («30.000»), no decimal. Antes se leía 30.
    const n = Math.round(Number(String(v ?? '').replace(/[^0-9-]/g, '')));
    return Number.isFinite(n) ? n : 0;
};

/** Deja cada línea con la forma que se guarda (y descarta las vacías). */
export function normalizarItems(items) {
    return (Array.isArray(items) ? items : [])
        .map((x) => ({
            planId: x?.planId || null,
            descripcion: String(x?.descripcion || '').trim().slice(0, 200),
            periodicidad: x?.periodicidad ? String(x.periodicidad).toLowerCase() : null,
            cantidad: Math.max(1, Math.min(999, entero(x?.cantidad) || 1)),
            precioNeto: Math.max(0, entero(x?.precioNeto)),
        }))
        .filter((x) => x.descripcion);
}

/** Neto, IVA y total. El IVA se calcula sobre el neto total (como en la factura). */
export function totalesDe(items, { afectaIva = true } = {}) {
    const neto = normalizarItems(items).reduce((s, x) => s + x.cantidad * x.precioNeto, 0);
    const iva = afectaIva ? Math.round(neto * IVA) : 0;
    return { neto, iva, total: neto + iva };
}

/** Problemas que impiden guardar. Vacío = se puede. */
export function problemasDeCotizacion({ items, validezDias } = {}) {
    const p = [];
    const lineas = normalizarItems(items);
    if (!lineas.length) p.push('Agrega al menos un servicio.');
    if (lineas.length > MAX_ITEMS) p.push(`Máximo ${MAX_ITEMS} líneas.`);
    if (lineas.some((x) => x.precioNeto <= 0)) p.push('Cada servicio necesita un precio mayor a $0.');
    const v = entero(validezDias || VALIDEZ_POR_DEFECTO);
    if (v < 1 || v > 180) p.push('La validez va de 1 a 180 días.');
    return p;
}

export const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;

/** Fecha hasta la que vale (texto dd-mm-aaaa), contando desde `desde`. */
export function validaHasta(desde, dias) {
    const f = new Date(desde || Date.now());
    f.setDate(f.getDate() + (Number(dias) || VALIDEZ_POR_DEFECTO));
    return f.toLocaleDateString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric' });
}

const escapar = (s) => String(s ?? '').replace(/[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** El mensaje de WhatsApp (texto plano, con negritas de WhatsApp). */
export function textoWhatsapp(cot, { nombre, remitente } = {}) {
    const lineas = normalizarItems(cot.items).map((x) =>
        `• ${x.descripcion}${x.cantidad > 1 ? ` × ${x.cantidad}` : ''}: ${pesos(x.cantidad * x.precioNeto)} + IVA${textoPeriodo(x.periodicidad) ? ` (${textoPeriodo(x.periodicidad)})` : ''}`);
    return [
        `Hola${nombre ? ` ${String(nombre).split(' ')[0]}` : ''}, te comparto la cotización N° ${cot.numero} de Simple Pyme:`,
        '',
        ...lineas,
        '',
        cot.afectaIva !== false
            ? `*Total: ${pesos(cot.total)}* (neto ${pesos(cot.neto)} + IVA ${pesos(cot.iva)})`
            : `*Total: ${pesos(cot.total)}* (exento de IVA)`,
        `Válida hasta el ${validaHasta(cot.enviadaAt || cot.createdAt, cot.validezDias)}.`,
        ...(cot.notas ? ['', String(cot.notas).trim()] : []),
        '',
        `Cualquier duda me escribes por aquí.${remitente ? ` ${remitente}` : ''}`,
    ].join('\n');
}

/** El correo (HTML simple, que se ve bien en Gmail y Outlook). */
export function htmlCorreo(cot, { nombre, remitente } = {}) {
    const filas = normalizarItems(cot.items).map((x) => `
      <tr>
        <td style="padding:8px 10px;border-bottom:1px solid #efe8dd">${escapar(x.descripcion)}${textoPeriodo(x.periodicidad) ? `<br><span style="color:#64748b;font-size:12px">${escapar(textoPeriodo(x.periodicidad))}</span>` : ''}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #efe8dd;text-align:center">${x.cantidad}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #efe8dd;text-align:right">${pesos(x.precioNeto)}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #efe8dd;text-align:right">${pesos(x.cantidad * x.precioNeto)}</td>
      </tr>`).join('');
    const afecta = cot.afectaIva !== false;
    return `
<div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;color:#1a1c1e">
  <div style="background:#199b4d;color:#fff;padding:18px 24px;border-radius:12px 12px 0 0">
    <div style="font-size:12px;opacity:.85">Simple Pyme</div>
    <div style="font-size:20px;font-weight:bold">Cotización N° ${escapar(cot.numero)}</div>
  </div>
  <div style="border:1px solid #efe8dd;border-top:0;padding:20px 24px;border-radius:0 0 12px 12px">
    <p>Hola${nombre ? ` ${escapar(String(nombre).split(' ')[0])}` : ''},</p>
    <p>Te comparto la cotización que conversamos:</p>
    <table style="width:100%;border-collapse:collapse;font-size:14px;margin:12px 0">
      <thead><tr style="background:#f8f5ef;text-align:left">
        <th style="padding:8px 10px">Servicio</th><th style="padding:8px 10px;text-align:center">Cant.</th>
        <th style="padding:8px 10px;text-align:right">Precio neto</th><th style="padding:8px 10px;text-align:right">Subtotal</th>
      </tr></thead>
      <tbody>${filas}</tbody>
    </table>
    <table style="width:100%;font-size:14px">
      <tr><td style="text-align:right;padding:2px 10px;color:#64748b">Neto</td><td style="text-align:right;width:120px;padding:2px 10px">${pesos(cot.neto)}</td></tr>
      ${afecta ? `<tr><td style="text-align:right;padding:2px 10px;color:#64748b">IVA 19%</td><td style="text-align:right;padding:2px 10px">${pesos(cot.iva)}</td></tr>` : ''}
      <tr><td style="text-align:right;padding:6px 10px;font-weight:bold">Total${afecta ? '' : ' (exento)'}</td><td style="text-align:right;padding:6px 10px;font-weight:bold;font-size:16px;color:#199b4d">${pesos(cot.total)}</td></tr>
    </table>
    <p style="font-size:13px;color:#52514e">Válida hasta el ${escapar(validaHasta(cot.enviadaAt || cot.createdAt, cot.validezDias))}.</p>
    ${cot.notas ? `<p style="white-space:pre-wrap;font-size:14px">${escapar(cot.notas)}</p>` : ''}
    <p>Si quieres avanzar, responde este correo y te ayudamos con el siguiente paso.</p>
    ${remitente ? `<p style="margin-top:20px">${escapar(remitente)}</p>` : ''}
  </div>
</div>`;
}
