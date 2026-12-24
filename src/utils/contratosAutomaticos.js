// ============================================================================
// CONTRATOS: RECORDATORIOS Y GENERACIÓN AUTOMÁTICA · 24-12-2026
// ----------------------------------------------------------------------------
// Todos los días hábiles a las 10:00 (hora de Chile). Los dos interruptores están
// en la pantalla (CRM, Contratos, Ajustes) y parten APAGADOS:
//   recordatorios  a los 3, 7 y 15 días sin firmar; a los 30 avisa al equipo.
//   automático     genera el contrato de los planes asignados DESDE que se encendió.
//                  Queda «Pendiente de revisión»: nunca le llega solo al cliente.
// Firmar, anular, rechazar, observar o subir el firmado detiene los recordatorios.
// En un computador de desarrollo no corre: usa la misma base que producción.
// ============================================================================
import cron from 'node-cron';
import { pool } from '../database/db.js';
import { hoyChile, diaDe } from '../lib/hoyChile.js';
import { TIPO, FIRMABLES, VIVOS, loQueToca } from '../lib/documentoFirma.js';
import { hayFirma, leerConfig, anotar } from '../services/documentos/base.js';
import { enviar, generar, listar } from '../services/documentos/contratos.js';
import { administradores } from '../services/bancos/avisos.js';
import { notificarA } from './notificaciones.js';

const SISTEMA = { nombre: 'Sistema (automático)' };
const TOPE = 60; // correos o contratos por pasada

export async function pasadaRecordatorios(org, { hoy = hoyChile(), avisar = notificarA } = {}) {
  const cfg = await leerConfig(org);
  const r = { recordados: 0, alertas: [], errores: 0 };
  if (!cfg.recordatorios_activos) return r;
  const { rows } = await pool.query(
    `SELECT id, codigo, razon_social, enviado_at, recordatorios, recordatorio_at, alerta_at, (enlace_vence_at < now()) AS vencido FROM firma_documento
      WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND tipo = $2 AND NOT es_prueba AND estado = ANY($3::text[]) AND enviado_at IS NOT NULL ORDER BY enviado_at`, [org, TIPO, FIRMABLES]);
  for (const d of rows) {
    const toca = loQueToca({ enviadoEl: diaDe(d.enviado_at), hoy, plazos: cfg.recordatorios, enviados: d.recordatorios, ultimoEl: d.recordatorio_at ? diaDe(d.recordatorio_at) : null, alertaDias: cfg.alerta_dias, alertado: Boolean(d.alerta_at) });
    if (toca === 'alertar') {
      await pool.query('UPDATE firma_documento SET alerta_at = now() WHERE id = $1', [d.id]);
      await anotar(pool, d.id, 'alerta', { detalle: `${cfg.alerta_dias} días sin firmar.`, actor: SISTEMA.nombre });
      r.alertas.push(d.razon_social);
    } else if (toca === 'recordar' && !d.vencido && r.recordados + r.errores < TOPE) {
      // Un enlace vencido no se recuerda: hay que enviarlo de nuevo.
      try { await enviar(org, d.id, SISTEMA, { recordatorio: true }); r.recordados += 1; } catch (e) { r.errores += 1; console.warn(`⚠️ [CONTRATOS] Recordatorio ${d.codigo}:`, e.message); }
    }
  }
  // UN aviso por pasada, no uno por contrato.
  if (r.alertas.length) await avisar(await administradores(org), { tipo: 'contrato_firma', organizacionId: org, entidad: 'contrato', prioridad: 'alta',
    titulo: `${r.alertas.length} contrato${r.alertas.length === 1 ? ' lleva' : 's llevan'} ${cfg.alerta_dias} días sin firmar`, descripcion: r.alertas.slice(0, 8).join(', ') + (r.alertas.length > 8 ? ` y ${r.alertas.length - 8} más` : '') });
  return r;
}

export async function pasadaGeneracion(org, { avisar = notificarA } = {}) {
  const cfg = await leerConfig(org);
  const r = { generados: [], incompletos: [] };
  if (!cfg.automatico || !cfg.automatico_desde) return r;
  // Solo planes asignados desde que se encendió: nunca la cartera antigua.
  const { rows } = await pool.query(
    `SELECT DISTINCT empresa_id, plan_id FROM empresa_plan WHERE fecha_termino IS NULL AND created_at >= $1`, [cfg.automatico_desde]);
  const nuevos = new Set(rows.map((x) => `${x.empresa_id}:${x.plan_id}`));
  if (!nuevos.size) return r;
  const { items } = await listar(org);
  for (const i of items.filter((x) => nuevos.has(`${x.empresaId}:${x.planId}`)).slice(0, TOPE)) {
    if (VIVOS.includes(i.estado) || (i.estado === 'firmado' && !i.cambioPlan)) continue;
    // Uno anulado o rechazado por una persona no se vuelve a generar solo.
    if (['anulado', 'rechazado'].includes(i.doc?.estado) && i.doc.planId === i.planId) continue;
    if (i.faltan.length || !i.conPlantilla) { r.incompletos.push(i.empresa); continue; }
    try { await generar(org, i.empresaId, SISTEMA, { motivo: i.cambioPlan ? 'cambio_plan' : 'nuevo' }); r.generados.push(i.empresa); } catch (e) { r.incompletos.push(i.empresa); console.warn('⚠️ [CONTRATOS] No se generó:', e.message); }
  }
  if (r.generados.length) await avisar(await administradores(org), { tipo: 'contrato_firma', organizacionId: org, entidad: 'contrato', prioridad: 'media',
    titulo: `${r.generados.length} contrato${r.generados.length === 1 ? '' : 's'} por revisar`, descripcion: `Se generaron por un plan nuevo: ${r.generados.slice(0, 8).join(', ')}.` });
  return r;
}

export async function pasadaContratos() {
  try {
    if (!await hayFirma()) return { omitida: 'sin migración' };
    const { rows } = await pool.query('SELECT organizacion_id FROM firma_config WHERE recordatorios_activos OR automatico');
    const salida = [];
    for (const { organizacion_id: org } of rows) {
      const g = await pasadaGeneracion(org); const a = await pasadaRecordatorios(org);
      console.log(`📄 Contratos: ${g.generados.length} generado(s), ${a.recordados} recordatorio(s), ${a.alertas.length} alerta(s).`);
      salida.push({ org, ...g, ...a });
    }
    return salida;
  } catch (e) { console.error('⚠️  Contratos automáticos:', e.message); return { error: e.message }; }
}

let tarea = null;
export function iniciarContratosAutomaticos(env = process.env) {
  if (tarea || !(env.NODE_ENV === 'production' || env.RAILWAY_ENVIRONMENT_NAME)) return;
  tarea = cron.schedule('0 10 * * 1-5', () => { pasadaContratos(); }, { timezone: 'America/Santiago' });
}
