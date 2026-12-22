// UTILIDADES DE LA PANTALLA DE COBRANZA · 27-10-2026
// El estado de cuenta en PDF y el Excel de la vista filtrada. Van aparte del
// Cobro del Mes, que ya pasa las 2.000 líneas.
import { hoyChile } from '@/lib/hoyChile';
import { diasDeAtraso } from '@/lib/cobranza';
import { enviarRecordatorios, previewRecordatorios } from '@/services/apiDTE';

const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
const fecha = (d) => (d ? new Date(String(d).length === 10 ? `${d}T12:00:00` : d).toLocaleDateString('es-CL') : '');
const mes = (p) => {
  const s = String(p || '').slice(0, 7);
  return /^\d{4}-\d{2}$/.test(s) ? new Date(`${s}-02`).toLocaleDateString('es-CL', { month: 'long', year: 'numeric' }) : '';
};
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const ESTADO = { PAGADA: 'Pagada', PENDIENTE_PAGO: 'Pendiente', PENDIENTE_RECIBO: 'Pend. recibo', POR_EMITIR: 'Por emitir', ANULADA: 'Anulada' };

/**
 * ESTADO DE CUENTA del cliente: se abre en una ventana lista para imprimir o
 * «Guardar como PDF». No se arma un PDF en el servidor: el navegador ya lo
 * hace bien y así no hay un archivo más que guardar.
 */
export const abrirEstadoDeCuenta = ({ empresa, cobros = [], saldos = [] }) => {
  const hoy = hoyChile();
  const abiertos = cobros.filter((c) => c.estado === 'PENDIENTE_PAGO' || c.estado === 'PENDIENTE_RECIBO');
  const deuda = abiertos.reduce((a, c) => a + (Number(c.falta) || 0), 0);
  const vencida = abiertos.filter((c) => c.vencido).reduce((a, c) => a + (Number(c.falta) || 0), 0);
  const aFavor = saldos.filter((s) => s.estado === 'disponible').reduce((a, s) => a + s.monto, 0);
  const filas = cobros.filter((c) => c.estado !== 'POR_EMITIR' && c.estado !== 'ANULADA').map((c) => `
    <tr>
      <td>${esc(mes(c.periodo))}</td><td>${esc(c.folio || '—')}</td>
      <td>${esc(fecha(c.fechaEmision))}</td><td>${esc(fecha(c.fechaVencimiento))}</td>
      <td class="n">${clp(c.montoBruto)}</td><td class="n">${clp(c.pagado)}</td>
      <td class="n ${c.falta > 0 ? 'b' : ''}">${clp(c.falta)}</td>
      <td>${esc(c.vencido ? `Vencida (${diasDeAtraso(c, hoy)} días)` : ESTADO[c.estado] || c.estado)}</td>
    </tr>`).join('');
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Estado de cuenta · ${esc(empresa.razonSocial)}</title>
  <style>
    body{font-family:Arial,Helvetica,sans-serif;color:#222;margin:32px;font-size:12px}
    h1{font-size:18px;margin:0 0 4px} .sub{color:#666;margin:0 0 18px}
    .tot{display:flex;gap:24px;margin:14px 0 18px} .tot div{border:1px solid #ddd;border-radius:6px;padding:8px 12px}
    .tot b{display:block;font-size:15px} table{width:100%;border-collapse:collapse}
    th,td{border-bottom:1px solid #e5e5e5;padding:6px 4px;text-align:left} th{background:#f5f5f5;font-size:11px}
    .n{text-align:right;font-variant-numeric:tabular-nums} .b{font-weight:bold;color:#b42318}
    .pie{margin-top:22px;color:#555;line-height:1.5} @media print{button{display:none}}
  </style></head><body>
  <button onclick="window.print()" style="float:right;padding:6px 12px">Imprimir / Guardar PDF</button>
  <h1>Estado de cuenta</h1>
  <p class="sub">${esc(empresa.razonSocial)}${empresa.rut ? ` · RUT ${esc(empresa.rut)}` : ''} · al ${esc(fecha(hoy))}</p>
  <div class="tot">
    <div>Deuda total<b>${clp(deuda)}</b></div>
    <div>Vencida<b style="color:#b42318">${clp(vencida)}</b></div>
    ${aFavor > 0 ? `<div>Saldo a favor<b style="color:#199b4d">${clp(aFavor)}</b></div>` : ''}
  </div>
  <table><thead><tr><th>Servicio</th><th>Folio</th><th>Emitida</th><th>Vence</th><th class="n">Total c/IVA</th><th class="n">Pagado</th><th class="n">Saldo</th><th>Estado</th></tr></thead>
  <tbody>${filas || '<tr><td colspan="8">Sin facturas emitidas.</td></tr>'}</tbody></table>
  <p class="pie">Montos en pesos chilenos, IVA incluido. Para pagar: transferencia a VOLLAIRE &amp; OLIVOS SIMPLE PYME LTDA ·
  Banco BCI · Cuenta corriente 70809538 · RUT 78.306.207-0 · matias.olivos@vsvconsultores.com</p>
  </body></html>`;
  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.write(html);
  w.document.close();
  return true;
};

/** Excel de lo que se ve en pantalla (con contacto y teléfono, para salir a llamar). */
export const exportarCobrosExcel = async (cobros = [], gestion = {}, nombre = 'cobranza') => {
  const { utils, writeFile } = await import('xlsx');
  const hoy = hoyChile();
  const filas = cobros.map((c) => {
    const g = gestion[c.empresaId] || {};
    const cont = (c.personas || [])[0];
    return {
      Empresa: c.razonSocial, RUT: c.rut, Periodo: String(c.periodo || '').slice(0, 7), Plan: c.plan,
      Folio: c.folio || '', Estado: c.vencido ? 'Vencida' : (ESTADO[c.estado] || c.estado),
      'Neto': Number(c.montoEsperado) || 0, 'Total c/IVA': Number(c.montoBruto) || 0,
      Pagado: Number(c.pagado) || 0, Falta: Number(c.falta) || 0,
      Emitida: fecha(c.fechaEmision), Vence: fecha(c.fechaVencimiento),
      'Días de atraso': diasDeAtraso(c, hoy) || '',
      Contacto: cont?.nombre || c.nombreRep || '', Correo: c.correo || cont?.correo || '', Teléfono: g.telefono || '',
      Responsable: g.responsable || '',
      'Último contacto': g.ultimo ? `${fecha(g.ultimo.fecha)} · ${g.ultimo.tipo}` : '',
      'Promesa de pago': g.promesa ? `${fecha(g.promesa.fecha)}${g.promesa.monto ? ` · ${clp(g.promesa.monto)}` : ''}` : '',
      'Saldo a favor': g.saldoFavor || '',
    };
  });
  const hoja = utils.json_to_sheet(filas);
  hoja['!cols'] = Object.keys(filas[0] || { a: 1 }).map((k) => ({ wch: Math.max(10, Math.min(40, k.length + 4)) }));
  const libro = utils.book_new();
  utils.book_append_sheet(libro, hoja, 'Cobranza');
  writeFile(libro, `${nombre}_${hoy}.xlsx`);
};

/**
 * Manda el recordatorio de pago SOLO a estos folios. Con la lista vacía el
 * servidor le escribe a TODOS los deudores, así que acá se corta antes.
 */
export const enviarRecordatorioFolios = async (folios = []) => {
  const lista = folios.map((f) => String(f || '').trim()).filter(Boolean);
  if (!lista.length) throw new Error('No hay folios a los que mandar el recordatorio.');
  // Primero se pregunta a quién le llegaría: el tope de avisos, una promesa o una
  // disputa pueden dejarlo fuera, y decir «enviando» sin enviar engaña (21-12-2026).
  const prev = await (await previewRecordatorios(lista)).json().catch(() => ({}));
  if (prev?.ok && !prev.total) {
    throw new Error(prev.excluidos?.length ? `No se envió: ${[...new Set(prev.excluidos.map((e) => e.motivo))].join('; ')}.` : 'Ninguna de sus facturas puede recibir el recordatorio.');
  }
  const r = await enviarRecordatorios(lista);
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d?.ok === false) throw new Error(d?.error || d?.message || `El servidor respondió ${r.status}.`);
  return d;
};
