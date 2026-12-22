// ============================================================================
// EN QUÉ PASO VA LA FACTURACIÓN MENSUAL · 22-12-2026
// ----------------------------------------------------------------------------
// «¿Y la facturación mensual, dónde quedó?». En diciembre Cobranza decía «Todo
// facturado» con 26 cobros, cuando un mes completo tiene unos 110: los cobros
// del mes todavía no se creaban, y crearlos estaba en Herramientas con el
// nombre «Sincronizar con CRM». La facturación del mes tiene DOS pasos:
//   1) preparar: se crea el cobro de cada cliente con plan (no emite nada);
//   2) facturar: se revisa la lista y se emiten en el SII.
// Puro, para probarlo: qa/casos/facturacion-mensual.test.mjs.
// ============================================================================
const s = (n) => (n === 1 ? '' : 's');
const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;

/** 'AAAA-MM' → «diciembre». */
export const nombreMes = (periodo) => new Date(`${periodo}-02T12:00:00`).toLocaleDateString('es-CL', { month: 'long' });

/**
 * @param {object|null} r  la respuesta de /cobros/resumen
 * @returns {{paso: 'cargando'|'preparar'|'facturar'|'revisar'|'lista'|'vacia', texto: string, n: number}}
 */
export function pasoFacturacionMensual(r) {
  if (!r) return { paso: 'cargando', texto: 'Leyendo el mes…', n: 0 };
  const faltan = Number(r.sinCrear) || 0;
  const listos = Number(r.facturables) || 0;
  const conDeuda = Number(r.bloqueadosMora) || 0;
  const total = Number(r.total) || 0;
  const emitidas = Math.max(0, total - (Number(r.porEmitir) || 0) - (Number(r.pagadasSinFactura) || 0));
  if (faltan > 0) {
    return { paso: 'preparar', n: faltan, texto: `Falta preparar ${faltan} cobro${s(faltan)} · ${pesos(r.montoSinCrear)} neto` };
  }
  if (listos > 0) {
    const neto = (Number(r.montoPorEmitir) || 0) - (Number(r.montoBloqueadoMora) || 0);
    return { paso: 'facturar', n: listos, texto: `${listos} lista${s(listos)} para facturar · ${pesos(neto)} neto` };
  }
  if (conDeuda > 0) return { paso: 'revisar', n: conDeuda, texto: `Solo quedan ${conDeuda} sin emitir, porque deben facturas anteriores` };
  if (total === 0) return { paso: 'vacia', n: 0, texto: 'Este mes no tiene cobros' };
  // Sin el dato de lo que falta crear (servidor anterior) no se afirma que esté completa.
  const texto = `${emitidas} factura${s(emitidas)} emitida${s(emitidas)}`;
  return { paso: 'lista', n: emitidas, texto: r.sinCrear === undefined ? texto : `Completa: ${texto}` };
}
