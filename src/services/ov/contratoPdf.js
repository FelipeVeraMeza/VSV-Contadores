// OFICINA VIRTUAL · EL CONTRATO EN PDF · 20-10-2026
// ----------------------------------------------------------------------------
// Con pdfkit y no con Chromium: es determinista (el mismo contenido da el mismo
// archivo y el mismo sha256) y no levanta un navegador por cada borrador. El
// sha256 es lo que queda como constancia de QUÉ aceptó el cliente (RF-08), así
// que el PDF no puede cambiar entre dos generaciones con los mismos datos: la
// fecha de creación del archivo es la del contrato, no «ahora», y el
// identificador del archivo se deriva del contenido.
//
// Formato del modelo de Matías: logo de «Oficinas Tributarias Simple Pyme» en
// el encabezado de cada página y al pie «SIMPLE PYME · RAZÓN SOCIAL | Página N
// de M».
// ============================================================================
import PDFDocument from 'pdfkit';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { armarContrato } from '../../lib/ovContrato.js';

const LOGO = fileURLToPath(new URL('../../lib/ov/logo-oficinas-tributarias.png', import.meta.url));
let logo = null;
const leerLogo = () => {
  if (logo === null) { try { logo = readFileSync(LOGO); } catch { logo = false; } }
  return logo || null;
};

const VERDE = '#1fa34a';
const GRIS = '#2f3a40';
const MARGEN = { top: 92, bottom: 64, left: 64, right: 64 };
const ESPACIO_SOBRE_FIRMAS = 85;

export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/**
 * El PDF del contrato. Devuelve { pdf: Buffer, sha256, version }.
 * `marca` (05-11-2026): un texto en diagonal sobre cada página. Solo lo usa el
 * robot de MiGrup para las solicitudes PRUEBA-… («PRUEBA — NO FIRMAR»), así un
 * envío de prueba nunca parece un contrato real. Sin marca, el PDF es el de siempre.
 */
export async function generarContratoPdf(datos, { marca = null } = {}) {
  const c = armarContrato(datos);
  const fecha = new Date(`${datos.fechaContrato}T12:00:00Z`);
  const doc = new PDFDocument({
    size: 'LETTER', margins: MARGEN, bufferPages: true, autoFirstPage: true,
    info: { Title: c.titulo, Author: 'Simple Pyme', Subject: `Contrato ${c.version}`, Creator: 'Simple Pyme', Producer: 'Simple Pyme', CreationDate: fecha, ModDate: fecha },
  });
  // pdfkit arma el /ID del archivo con los metadatos (que llevan la fecha fija).
  // Se deriva además del contenido: dos contratos distintos del mismo día no
  // comparten identificador, y dos generaciones idénticas dan el mismo archivo.
  doc._id = createHash('md5').update(JSON.stringify(c)).digest();

  const partes = [];
  doc.on('data', (b) => partes.push(b));
  const fin = new Promise((resolve) => doc.on('end', resolve));

  const ancho = doc.page.width - MARGEN.left - MARGEN.right;
  const parrafo = (t, { negrita = false, sangria = false, despues = 6, tam = 10 } = {}) => {
    doc.font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(tam).fillColor(GRIS)
      .text(t, MARGEN.left + (sangria ? 18 : 0), undefined, { width: ancho - (sangria ? 18 : 0), align: 'justify', lineGap: 1.5 });
    doc.moveDown(despues / 10);
  };

  doc.font('Helvetica-Bold').fontSize(13).fillColor(GRIS).text(c.titulo, MARGEN.left, MARGEN.top, { width: ancho, align: 'center' });
  doc.moveDown(0.6);
  for (const linea of c.encabezado) doc.font('Helvetica-Bold').fontSize(10.5).fillColor(GRIS).text(linea, { width: ancho, align: 'center' });
  doc.moveDown(0.8);
  parrafo(c.lugarFecha, { negrita: true });
  for (const p of c.comparecencia) parrafo(p);
  doc.moveDown(0.3);

  for (const cl of c.clausulas) {
    // Que el título no quede solo al pie de una página.
    if (doc.y > doc.page.height - MARGEN.bottom - 60) doc.addPage();
    doc.font('Helvetica-Bold').fontSize(10.5).fillColor(VERDE).text(`${cl.numero}  ${cl.titulo}`, MARGEN.left, undefined, { width: ancho });
    doc.moveDown(0.3);
    for (const p of cl.parrafos) {
      if (typeof p === 'string') parrafo(p);
      else parrafo(p.texto, { sangria: p.sangria });
    }
    doc.moveDown(0.3);
  }

  // Firmas: las dos columnas juntas, nunca partidas entre páginas.
  // 04-11-2026: el sello de MiGrup mide 53 pt y va sobre la línea. Con moveDown(3)
  // pisaba 5 pt el último párrafo (medido en qa/casos/ov-firma-posicion). Los
  // contratos ya aceptados no cambian: se guardan como bytes en ov_documento.
  if (doc.y > doc.page.height - MARGEN.bottom - (ESPACIO_SOBRE_FIRMAS + 70)) doc.addPage();
  doc.y += ESPACIO_SOBRE_FIRMAS;
  const y0 = doc.y;
  const col = (ancho - 40) / 2;
  c.firmas.forEach((lineas, i) => {
    const x = MARGEN.left + i * (col + 40);
    doc.moveTo(x, y0).lineTo(x + col, y0).lineWidth(0.7).strokeColor(GRIS).stroke();
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor(GRIS).text(lineas[0], x, y0 + 6, { width: col, align: 'center' });
    doc.font('Helvetica').fontSize(9.5);
    for (const l of lineas.slice(1)) doc.text(l, x, undefined, { width: col, align: 'center' });
  });

  // Encabezado y pie de cada página, al final: recién ahora se sabe el total.
  const rango = doc.bufferedPageRange();
  // `openImage` una sola vez: con el Buffer suelto pdfkit metía una copia del
  // logo por página (348 KB un contrato de 5 páginas).
  const bytesLogo = leerLogo();
  const imagen = bytesLogo ? doc.openImage(bytesLogo) : null;
  for (let i = rango.start; i < rango.start + rango.count; i++) {
    doc.switchToPage(i);
    if (imagen) doc.image(imagen, MARGEN.left, 30, { width: 200 });
    if (marca) {
      const { width: w, height: h } = doc.page;
      doc.save().rotate(-35, { origin: [w / 2, h / 2] }).fillOpacity(0.18).fillColor('#dc2626')
        .font('Helvetica-Bold').fontSize(60)
        .text(String(marca), 0, h / 2 - 30, { width: w, align: 'center', lineBreak: false })
        .restore();
    }
    // El pie va dentro del margen inferior: se baja el margen un momento para
    // que pdfkit no abra una página nueva al escribirlo.
    const margenInf = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(8).fillColor('#6b7280')
      .text(`${c.pie}  |  Página ${i + 1} de ${rango.count}`, MARGEN.left, doc.page.height - 40, { width: ancho, align: 'center', lineBreak: false });
    doc.page.margins.bottom = margenInf;
  }
  doc.end();
  await fin;
  const pdf = Buffer.concat(partes);
  return { pdf, sha256: sha256(pdf), version: c.version };
}
