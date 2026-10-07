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
