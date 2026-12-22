// EL RESUMEN DEL MES EN PDF · 22-12-2026
// Las mismas cifras que la pantalla (las arma getDashboardData): el mes, los 12
// meses y a quién se le compró. Una hoja.
import PDFDocument from 'pdfkit';

const pesos = (n) => `${n < 0 ? '-' : ''}$${Math.abs(Math.round(Number(n) || 0)).toLocaleString('es-CL')}`;
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
export const mesEnPalabras = (k) => { const [a, m] = String(k).split('-').map(Number); return `${MESES[m - 1]} de ${a}`; };
const TINTA = '#1f2937'; const GRIS = '#6b7280'; const LINEA = '#e5e7eb'; const VERDE = '#147f3f';

export function resumenPdf({ nombre, rut = null, mes, parcial = null, datos, hechoPor = null, ahora = new Date() }) {
  const doc = new PDFDocument({ size: 'LETTER', margins: { top: 54, bottom: 40, left: 56, right: 56 }, info: { Title: `Resumen ${mesEnPalabras(mes)} · ${nombre}`, Author: 'Octopus' } });
  const partes = []; doc.on('data', (b) => partes.push(b));
  const fin = new Promise((ok, mal) => { doc.on('end', () => ok(Buffer.concat(partes))); doc.on('error', mal); });
  const X = 56; const ancho = doc.page.width - X * 2;
  const titulo = (t) => { doc.moveDown(1.1); doc.font('Helvetica-Bold').fontSize(11).fillColor(TINTA).text(t, X); doc.moveDown(0.4); };
  // Una fila: el primer texto a la izquierda, los números a la derecha.
  const fila = (celdas, { cabeza = false } = {}) => {
    const y = doc.y; const primera = celdas.length === 3 ? 300 : 190; const c = (ancho - primera) / (celdas.length - 1);
    doc.font(cabeza ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).fillColor(cabeza ? GRIS : TINTA);
    doc.text(celdas[0], X, y, { width: primera - 8, height: 12, ellipsis: true, lineBreak: false });
    celdas.slice(1).forEach((t, i) => doc.text(t, X + primera + c * i, y, { width: c, align: 'right', lineBreak: false }));
    doc.moveTo(X, y + 14).lineTo(X + ancho, y + 14).lineWidth(0.5).strokeColor(LINEA).stroke();
    doc.x = X; doc.y = y + 19;
  };

  doc.font('Helvetica-Bold').fontSize(16).fillColor(TINTA).text(nombre, X, 54, { width: ancho });
  doc.font('Helvetica').fontSize(10).fillColor(GRIS).text(`${rut ? `RUT ${rut} · ` : ''}Resumen de ${mesEnPalabras(mes)}${parcial ? ` · ${parcial}` : ''}`, { width: ancho });

  const ventas = Number(datos.ingresosMes) || 0; const compras = Number(datos.gastosMes) || 0; const resultado = ventas - compras;
  doc.moveDown(1);
  const y0 = doc.y; const c = ancho / 4;
  [['Ventas', pesos(ventas)], ['Compras', pesos(compras)], ['Resultado', pesos(resultado)], ['Documentos emitidos', String(datos.dteEmitidos || 0)]].forEach(([t, v], i) => {
    doc.font('Helvetica').fontSize(9).fillColor(GRIS).text(t, X + c * i, y0, { width: c - 8 });
    doc.font('Helvetica-Bold').fontSize(14).fillColor(i === 2 ? (resultado < 0 ? '#b91c1c' : VERDE) : TINTA).text(v, X + c * i, y0 + 13, { width: c - 8, lineBreak: false });
  });
  doc.x = X; doc.y = y0 + 34;
  if (ventas) doc.font('Helvetica').fontSize(9).fillColor(GRIS).text(`Margen del mes: ${Math.round((resultado / ventas) * 100)} %`, X);

  if (datos.serie?.length) {
    titulo('Últimos 12 meses');
    fila(['Mes', 'Ventas', 'Compras', 'Resultado'], { cabeza: true });
    for (const m of datos.serie) fila([mesEnPalabras(m.mes), pesos(m.ingresos), pesos(m.gastos), pesos(m.resultado)]);
  }
  titulo('Principales proveedores del mes');
  if (datos.proveedores?.length) {
    fila(['Proveedor', 'Documentos', 'Monto'], { cabeza: true });
    for (const p of datos.proveedores) fila([p.nombre, String(p.documentos), pesos(p.monto)]);
  } else doc.font('Helvetica').fontSize(9).fillColor(GRIS).text('Sin compras registradas en el mes.', X);

  const cuando = ahora.toLocaleString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  doc.moveDown(1.2);
  doc.font('Helvetica').fontSize(8).fillColor(GRIS).text(`Suma los documentos registrados en Octopus; las notas de crédito restan. Generado el ${cuando}${hechoPor ? ` por ${hechoPor}` : ''}.`, X, undefined, { width: ancho });
  doc.end();
  return fin;
}
