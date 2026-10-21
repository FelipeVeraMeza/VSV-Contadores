// OFICINA VIRTUAL · PIEZAS DEL MÓDULO INTERNO · 20-10-2026
// Mismo lenguaje que Bancos y Declaraciones: denso, alineado, estado como punto
// de color + palabra, sin mayúsculas-negrita (estilo Asana/Jira).
import React from 'react';
import { ETIQUETA_ESTADO } from '@/lib/ovSolicitud';

export const COLOR_ESTADO = {
  iniciada: 'bg-slate-300', pago_pendiente: 'bg-amber-400', pago_rechazado: 'bg-rose-400', pagada: 'bg-sky-500',
  datos_completos: 'bg-sky-500', borrador_generado: 'bg-sky-500', aceptada: 'bg-violet-500', en_firma: 'bg-violet-500',
  firmada: 'bg-emerald-500', entregada: 'bg-emerald-600', error: 'bg-rose-500', devolucion_solicitada: 'bg-orange-500',
  devuelta: 'bg-slate-400', rechazada: 'bg-slate-400',
};

export const EstadoOv = ({ estado }) => (
  <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] text-slate-700">
    <span className={`h-2 w-2 shrink-0 rounded-full ${COLOR_ESTADO[estado] || 'bg-slate-300'}`} />{ETIQUETA_ESTADO[estado] || estado}
  </span>
);

export const DOC_TEXTO = {
  factura: { pendiente: 'Factura por emitir', emitiendo: 'Emitiendo factura', emitido: 'Factura', tarea_manual: 'Factura: tarea', error: 'Factura con error' },
  boleta: { tarea_manual: 'Boleta: tarea manual' },
  ninguno: { tarea_manual: 'Sin documento (sin inicio)' },
};
export const textoDocumento = (tipo, estado, folio) => {
  if (!tipo) return '—';
  const t = DOC_TEXTO[tipo]?.[estado] || `${tipo} · ${estado || '—'}`;
  return estado === 'emitido' && folio ? `${t} N° ${folio}` : t;
};

export const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
export const fechaHora = (v) => (v ? new Date(v).toLocaleString('es-CL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
export const fechaCorta = (v) => (v ? new Date(String(v).length === 10 ? `${v}T12:00:00` : v).toLocaleDateString('es-CL', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
export const kb = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export const Fila = ({ etiqueta, children }) => (
  <div className="grid grid-cols-[130px_1fr] gap-2 py-1 text-[13px]">
    <dt className="text-slate-500">{etiqueta}</dt>
    <dd className="min-w-0 break-words text-slate-800">{children ?? '—'}</dd>
  </div>
);

export const Vacio = ({ children }) => <p className="py-12 text-center text-[13px] text-slate-400">{children}</p>;
