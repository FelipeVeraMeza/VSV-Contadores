// ============================================================================
// OFICINA VIRTUAL · BARRIDO CADA 10 MINUTOS · 20-10-2026
// ----------------------------------------------------------------------------
// Dos cosas que no pueden depender de que alguien mire:
//   1. Pagos que Flow confirmó sin avisar al expediente (la sincronización
//      diaria de Flow no dispara los efectos del pago): pasan a «pagada» y el
//      cliente recibe el correo con el enlace para seguir.
//   2. Facturas pendientes porque la cuenta del SII estaba ocupada, y las que
//      quedaron colgadas a mitad del robot (esas NO se reintentan: se mandan a
//      revisar, ver src/services/ov/documentoTributario.js).
//   3. Lo mismo con el robot de MiGrup, que además requiere MIGRUP_AUTOMATICO=1
//      (src/services/ov/firmaMigrup.js).
//   4. Los contratos que ya firmaron todos en MiGrup: se descargan y siguen solos
//      al correo final (barridoFirmados, cada 30 minutos como máximo, 05-11-2026).
// Nunca lanza: es mantenimiento y no puede tumbar el servidor.
// Se apaga con OV_BARRIDO=0; la emisión automática de facturas, con OV_EMISION_AUTO=0.
// ============================================================================
import cron from 'node-cron';
import { barridoPagos } from '../services/ov/solicitudes.js';
import { barridoDocumentos } from '../services/ov/documentoTributario.js';
import { avisosDeRenovacion } from '../services/ov/renovacion.js';
import { barridoFirmas, barridoFirmados } from '../services/ov/firmaMigrup.js';

let corriendo = false;

export async function pasadaOficinaVirtual({ pagos = barridoPagos, documentos = barridoDocumentos, renovaciones = avisosDeRenovacion, firmas = barridoFirmas, firmados = barridoFirmados, env = process.env } = {}) {
  if (corriendo) return { omitida: 'ya hay una pasada en curso' };
  corriendo = true;
  try {
    const r = { pagos: null, documentos: null, renovaciones: null, firmas: null, firmados: null };
    try { r.pagos = await pagos(); } catch (e) { console.error('❌ [OV] barrido de pagos:', e.message); }
    // 3. El aviso de renovación (60 y 15 días antes del vencimiento).
    try { r.renovaciones = await renovaciones(); } catch (e) { console.error('❌ [OV] avisos de renovación:', e.message); }
    if (env.OV_EMISION_AUTO !== '0') {
      try { r.documentos = await documentos(); } catch (e) { console.error('❌ [OV] barrido de documentos:', e.message); }
    }
    try { r.firmas = await firmas(); } catch (e) { console.error('❌ [OV] barrido de firmas:', e.message); }
    try { r.firmados = await firmados(); } catch (e) { console.error('❌ [OV] barrido de firmados:', e.message); }
    return r;
  } finally {
    corriendo = false;
  }
}

export function iniciarBarridoOficinaVirtual() {
  if (process.env.OV_BARRIDO === '0') return;
  cron.schedule('*/10 * * * *', () => { pasadaOficinaVirtual(); }, { timezone: 'America/Santiago' });
}
