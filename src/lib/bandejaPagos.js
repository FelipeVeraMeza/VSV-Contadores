// QUÉ HAY QUE HACER CON CADA PAGO DE LA BANDEJA · 07-10-2026
// Lógica pura de «Pagos por aprobar» (src/components/bancos/BandejaPagos.jsx),
// aparte para poder probarla: qa/casos/bandeja-pagos.test.mjs.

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
