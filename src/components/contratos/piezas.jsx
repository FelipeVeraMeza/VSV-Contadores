import { ESTADOS } from '@/lib/documentoFirma';

const TONO = { firmado: 'bg-emerald-500', enviado: 'bg-sky-500', visto: 'bg-sky-500', generado: 'bg-slate-400', por_revisar: 'bg-amber-400', por_validar: 'bg-amber-400', observado: 'bg-amber-400', datos_pendientes: 'bg-amber-400', error_envio: 'bg-red-500', rechazado: 'bg-red-500' };
export const Estado = ({ estado }) => (
  <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-slate-700"><span className={`h-2 w-2 shrink-0 rounded-full ${TONO[estado] || 'bg-slate-300'}`} />{ESTADOS[estado] || estado}</span>
);
export const dia = (v) => (v ? new Date(v).toLocaleDateString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
export const diaHora = (v) => (v ? new Date(v).toLocaleString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).replace(',', '') : '');
export const PASO = { generar: 'Contrato generado', aprobar: 'Listo para enviar', enviar: 'Contrato enviado', anular: 'Contrato anulado', revocar: 'El enlace dejó de servir', validar: 'Listo' };
export const EVENTO = {
  generado: 'Generado', aprobado: 'Revisado', enviado: 'Enviado', error_envio: 'No salió el correo', visto: 'El cliente lo abrió', codigo_enviado: 'Se mandó el código', codigo_malo: 'Código equivocado',
  firmado: 'Firmado', copia_enviada: 'Copia enviada', error_copia: 'No salió la copia', observado: 'El cliente pidió corregir', rechazado: 'Rechazado', subido: 'El cliente subió el firmado', devuelto: 'Devuelto al cliente',
  anulado: 'Anulado', enlace_revocado: 'Enlace desactivado', recordatorio: 'Recordatorio', alerta: 'Alerta al equipo', cargado: 'Cargado por el equipo',
};
