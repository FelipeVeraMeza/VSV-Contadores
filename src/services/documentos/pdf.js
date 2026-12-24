// ============================================================================
// EL PDF DE UN DOCUMENTO CON FIRMA PROPIA · 24-12-2026
// ----------------------------------------------------------------------------
// Con pdfkit, como la oficina virtual: los mismos datos dan el mismo archivo y la
// misma huella SHA-256. El firmado repite el texto del original, agrega las firmas
// y una hoja de constancia con la huella del original que se le mostró al cliente.
// ============================================================================
import PDFDocument from 'pdfkit';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const LOGO = fileURLToPath(new URL('../../lib/ov/logo-oficinas-tributarias.png', import.meta.url));
let logo = null;
const leerLogo = () => { if (logo === null) { try { logo = readFileSync(LOGO); } catch { logo = false; } } return logo || null; };

const VERDE = '#1fa34a'; const GRIS = '#2f3a40'; const SUAVE = '#6b7280';
const M = { top: 92, bottom: 64, left: 64, right: 64 };
export const sha256 = (b) => createHash('sha256').update(b).digest('hex');

/**
 * @param {object} d titulo, bloques [{tipo, texto}], codigo, version, fecha (AAAA-MM-DD), pie
 *   partes: [{ nombre, rut, cargo, imagen? }]  los dos recuadros de firma
 *   constancia: null | { filas: [[etiqueta, valor]], nota }  solo el firmado
 *   marca: texto en diagonal (las pruebas)
 */
export async function documentoPdf({ titulo, bloques, codigo, version = 1, fecha, pie, partes = [], constancia = null, marca = null }) {
  const dia = new Date(`${fecha}T12:00:00Z`);
  const doc = new PDFDocument({
    size: 'LETTER', margins: M, bufferPages: true,
    info: { Title: titulo, Author: 'Simple Pyme', Subject: `${codigo} · versión ${version}`, Creator: 'Octopus', Producer: 'Octopus', CreationDate: dia, ModDate: dia },
  });
  doc._id = createHash('md5').update(JSON.stringify({
    titulo, bloques, codigo, version, fecha, constancia, marca,
    partes: partes.map((p) => ({ ...p, imagen: p.imagen ? sha256(p.imagen) : null })),
  })).digest();
  const trozos = []; doc.on('data', (b) => trozos.push(b));
  const fin = new Promise((ok, mal) => { doc.on('end', ok); doc.on('error', mal); });
  const ancho = doc.page.width - M.left - M.right;
  const cabe = (alto) => { if (doc.y > doc.page.height - M.bottom - alto) doc.addPage(); };

  doc.font('Helvetica-Bold').fontSize(13).fillColor(GRIS).text(titulo, M.left, M.top, { width: ancho, align: 'center' });
  doc.moveDown(0.3).font('Helvetica').fontSize(9).fillColor(SUAVE).text(`Documento ${codigo}`, { width: ancho, align: 'center' });
  doc.moveDown(1);
  for (const b of bloques) {
    if (b.tipo === 'titulo') {
      cabe(60);
      doc.moveDown(0.3).font('Helvetica-Bold').fontSize(10.5).fillColor(VERDE).text(b.texto, M.left, undefined, { width: ancho });
      doc.moveDown(0.3);
    } else {
      const sangria = b.tipo === 'punto' ? 14 : 0;
      cabe(28);
      if (sangria) { const y = doc.y; doc.circle(M.left + 5, y + 5, 1.6).fill(GRIS); doc.y = y; }
      doc.font('Helvetica').fontSize(10).fillColor(GRIS).text(b.texto, M.left + sangria, undefined, { width: ancho - sangria, align: 'justify', lineGap: 1.5 });
      doc.moveDown(sangria ? 0.3 : 0.6);
    }
  }

  // Las firmas, siempre juntas.
  cabe(150); doc.y += 74;
  const y0 = doc.y; const col = (ancho - 40) / 2;
  partes.slice(0, 2).forEach((p, i) => {
    const x = M.left + i * (col + 40);
    if (p.imagen) { try { doc.image(p.imagen, x + 10, y0 - 66, { fit: [col - 20, 62], align: 'center', valign: 'bottom' }); } catch { /* sin trazo legible queda el nombre */ } }
    doc.moveTo(x, y0).lineTo(x + col, y0).lineWidth(0.7).strokeColor(GRIS).stroke();
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor(GRIS).text(p.nombre || '', x, y0 + 6, { width: col, align: 'center' });
    doc.font('Helvetica').fontSize(9);
    for (const l of [p.rut ? `RUT ${p.rut}` : null, p.cargo].filter(Boolean)) doc.text(l, x, undefined, { width: col, align: 'center' });
  });

  if (constancia) {
    doc.addPage();
    doc.font('Helvetica-Bold').fontSize(12).fillColor(VERDE).text('Constancia de firma electrónica', M.left, M.top, { width: ancho });
    doc.moveDown(0.8);
    for (const [k, v] of constancia.filas) {
      const y = doc.y; const izq = 165; const valor = String(v ?? '—');
      const alto = Math.max(doc.font('Helvetica-Bold').fontSize(9).heightOfString(k, { width: izq - 12 }), doc.font('Helvetica').fontSize(9).heightOfString(valor, { width: ancho - izq - 12 })) + 10;
      doc.rect(M.left, y, izq, alto).fill('#f3f4f6'); doc.rect(M.left, y, ancho, alto).lineWidth(0.5).strokeColor('#d1d5db').stroke();
      doc.font('Helvetica-Bold').fillColor(GRIS).text(k, M.left + 6, y + 5, { width: izq - 12 });
      doc.font('Helvetica').text(valor, M.left + izq + 6, y + 5, { width: ancho - izq - 12 });
      doc.y = y + alto;
    }
    doc.moveDown(0.8).font('Helvetica').fontSize(8.5).fillColor(SUAVE).text(constancia.nota, M.left, undefined, { width: ancho, align: 'justify' });
  }

  const r = doc.bufferedPageRange(); const bytes = leerLogo(); const img = bytes ? doc.openImage(bytes) : null;
  for (let i = r.start; i < r.start + r.count; i++) {
    doc.switchToPage(i);
    if (img) doc.image(img, M.left, 30, { width: 200 });
    if (marca) {
      const { width: w, height: h } = doc.page;
      doc.save().rotate(-35, { origin: [w / 2, h / 2] }).fillOpacity(0.18).fillColor('#dc2626').font('Helvetica-Bold').fontSize(48)
        .text(marca, 0, h / 2 - 30, { width: w, align: 'center', lineBreak: false }).restore();
    }
    const inf = doc.page.margins.bottom; doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(8).fillColor(SUAVE).text(`${pie}  |  Página ${i + 1} de ${r.count}`, M.left, doc.page.height - 40, { width: ancho, align: 'center', lineBreak: false });
    doc.page.margins.bottom = inf;
  }
  doc.end(); await fin;
  const pdf = Buffer.concat(trozos);
  return { pdf, sha256: sha256(pdf), paginas: r.count };
}
