// LA ÚLTIMA PÁGINA DEL CONTRATO · 04-11-2026
// ----------------------------------------------------------------------------
// Devuelve sus textos con posición, para que src/lib/ovFirmasMigrup.js calcule
// dónde van las firmas. Se lee el PDF ACEPTADO, el mismo que se envía a firmar:
// medir otro arriesgaría un sello fuera de la línea.
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

export async function leerUltimaPagina(pdf) {
  const tarea = getDocument({ data: new Uint8Array(pdf), useSystemFonts: false, disableFontFace: true, verbosity: 0 });
  const documento = await tarea.promise;
  try {
    const paginas = documento.numPages;
    const pagina = await documento.getPage(paginas);
    const { width: ancho, height: alto } = pagina.getViewport({ scale: 1 });
    const { items } = await pagina.getTextContent();
    return {
      paginas,
      alto,
      ancho,
      items: items
        .filter((i) => typeof i.str === 'string' && i.str.trim())
        .map((i) => ({ str: i.str, x: i.transform[4], y: i.transform[5], ancho: i.width })),
    };
  } finally {
    await tarea.destroy();
  }
}
