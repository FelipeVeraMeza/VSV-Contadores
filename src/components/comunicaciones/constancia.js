// Constancia de un correo enviado: se abre lista para imprimir o guardar en PDF.
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const f = (v) => (v ? new Date(v).toLocaleString('es-CL', { dateStyle: 'long', timeStyle: 'medium', timeZone: 'America/Santiago' }) : 'Sin registro');
export function htmlConstancia(e) {
  const filas = [['Para', `${e.razonSocial || ''} <${e.destinatario}>`], ['Asunto', e.asuntoFinal], ['Enviado', f(e.enviadoAt)], ['Entregado', f(e.entregadoAt)],
    ['Abierto', f(e.abiertoAt)], ...(e.rebotadoAt ? [['Rebotó', f(e.rebotadoAt)]] : []), ['Identificador del envío', e.proveedorId || 'Sin registro']];
  return `<!doctype html><meta charset="utf-8"><title>Constancia de correo</title><style>body{font:14px/1.6 system-ui,sans-serif;max-width:720px;margin:40px auto;color:#1f2937}td{padding:6px 16px 6px 0;vertical-align:top}td:first-child{color:#6b7280}pre{white-space:pre-wrap;font:inherit;border-top:1px solid #e5e7eb;padding-top:16px}</style>
<h1 style="font-size:20px">Constancia de correo enviado</h1><table>${filas.map(([a, b]) => `<tr><td>${a}</td><td>${esc(b)}</td></tr>`).join('')}</table>
<pre>${esc(String(e.cuerpoFinal || 'El contenido de este correo no se guarda.').replace(/<img\b[^>]*>/gi, '[Imagen]\n').replace(/<br\s*\/?>|<\/(p|div|li)>/gi, '\n').replace(/<[^>]+>/g, '').trim())}</pre>`;
}
export function abrirConstancia(e) {
  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.write(htmlConstancia(e)); w.document.close(); w.focus(); w.print();
  return true;
}
