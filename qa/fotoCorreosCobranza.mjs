// Los correos de cobranza con datos fijos, para comparar letra por letra.
// Lo que depende del día (hoy, el mes que viene) se cambia por una marca.
const RUTA = '../src/components/facturacion/scripts/revisar para envios/';
const MES = 'enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre';

export async function fotoCorreos(extra = {}) {
  const { construirCorreoRecordatorio } = await import(`${RUTA}recordatorio_pago.mjs`);
  const { armarCorreoFactura } = await import(`${RUTA}mensajes_facturador_masivo.mjs`);
  const base = { folio: '1721', monto: 267750, periodo: '2026-11', fechaLimite: '5 de diciembre', vence: '2026-12-05', anio: '2026' };
  const FLOW = 'https://www.flow.cl/app/web/pay.php?token=ABC';
  // El vencimiento de la factura es fijo; todo otro día sale de «hoy».
  const sinHoy = (o) => JSON.parse(JSON.stringify(o).replace(new RegExp(`\\d{1,2} de (${MES})( de \\d{4})?`, 'g'),
    (t) => (t === '5 de diciembre de 2026' ? t : '«día»')));
  const factura = { folio: '1721', razonSocial: 'CLIENTE & QA SPA', rut: '76123456-0', neto: '225000', planContable: 'Plan Pyme' };
  return {
    recordatorio: construirCorreoRecordatorio('CLIENTE & QA SPA', { ...base, enlacePago: FLOW, ...extra }),
    recordatorioSinFlow: construirCorreoRecordatorio('CLIENTE & QA SPA', { ...base, ...extra }),
    suspension: sinHoy(construirCorreoRecordatorio('CLIENTE & QA SPA', { ...base, enlacePago: FLOW, tipo: 'suspension', ...extra })),
    factura: sinHoy(armarCorreoFactura({ ...factura, enlacePago: FLOW, ...extra })),
    facturaSinFlow: sinHoy(armarCorreoFactura({ ...factura, ...extra })),
    facturaPagada: armarCorreoFactura({ ...factura, pagada: true, ...extra }),
  };
}
