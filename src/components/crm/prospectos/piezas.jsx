// Piezas comunes de Prospectos (08-12-2026). Texto en letra normal, mínimo
// 11 px y sin mayúsculas forzadas (#21, #44): la pantalla anterior usaba
// 9-10 px en mayúsculas negras y se leía mal.
import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Phone, Flame, Thermometer, Snowflake, X, MessageCircle } from 'lucide-react';
import { iniciales, colorDe, formatearTelefono, TEMPERATURAS } from '@/lib/embudoProspectos';
import { numeroParaWhatsapp } from '@/lib/whatsapp';

export const BTN = 'inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-lg text-[12px] font-medium border border-[#e5ddd0] bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap transition-colors';
export const BTN_VERDE = 'inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-lg text-[12px] font-medium bg-[#199b4d] text-white hover:bg-[#147a3d] disabled:opacity-40 whitespace-nowrap transition-colors';
export const BTN_CHICO = 'inline-flex items-center justify-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium border border-[#e5ddd0] bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap';
export const INPUT = 'w-full bg-white border border-[#e5ddd0] rounded-lg px-2.5 py-1.5 text-[13px] text-slate-900 outline-none focus:border-[#199b4d] placeholder:text-slate-400';

// Para los filtros: sin w-full (con INPUT + w-auto ganaba el ancho completo).
export const SELECT = 'h-8 bg-white border border-[#e5ddd0] rounded-lg px-2 text-[12px] text-slate-800 outline-none focus:border-[#199b4d] max-w-[220px]';

export const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
export const fechaCorta = (v) => {
  if (!v) return '';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('es-CL', { day: '2-digit', month: 'short' }).replace('.', '');
};
export const hace = (v) => {
  if (!v) return '';
  const min = Math.round((Date.now() - new Date(v).getTime()) / 60000);
  if (min < 1) return 'recién';
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? 'ayer' : `hace ${d} días`;
};

export function Avatar({ nombre, clave, tam = 32 }) {
  const { fondo, tinta } = colorDe(clave || nombre);
  return (
    <span className="shrink-0 rounded-full flex items-center justify-center font-semibold select-none"
      style={{ width: tam, height: tam, background: fondo, color: tinta, fontSize: Math.round(tam * 0.38) }}
      aria-hidden="true">
      {iniciales(nombre)}
    </span>
  );
}

const ESTILO_ETAPA = {
  Nuevo: 'bg-slate-100 text-slate-700 border-slate-200',
  Contactado: 'bg-sky-50 text-sky-800 border-sky-200',
  'Propuesta enviada': 'bg-violet-50 text-violet-800 border-violet-200',
  Negociando: 'bg-amber-50 text-amber-800 border-amber-200',
  Ganado: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  Perdido: 'bg-rose-50 text-rose-700 border-rose-200',
};
export const EtapaChip = ({ etapa }) => (
  <span className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${ESTILO_ETAPA[etapa] || ESTILO_ETAPA.Nuevo}`}>{etapa}</span>
);

// Temperatura: siempre con ícono y palabra, nunca solo color.
const TEMP = {
  caliente: { icono: Flame, clase: 'text-rose-700 bg-rose-50 border-rose-200' },
  tibio: { icono: Thermometer, clase: 'text-amber-800 bg-amber-50 border-amber-200' },
  frio: { icono: Snowflake, clase: 'text-sky-800 bg-sky-50 border-sky-200' },
};
export function TempChip({ t, conTexto = true }) {
  if (!t) return null;
  const { icono: I, clase } = TEMP[t];
  return (
    <span title={`Temperatura: ${TEMPERATURAS[t]}`} className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${clase}`}>
      <I size={11} />{conTexto && TEMPERATURAS[t]}
    </span>
  );
}

/** Teléfono con formato y los atajos en la misma línea (#25, #26). */
export function Contacto({ persona, onWhatsapp }) {
  const tel = (persona.telefonos || [])[0] || '';
  const wa = numeroParaWhatsapp(tel);
  if (!tel) return <span className="text-[12px] text-slate-400">Sin teléfono</span>;
  return (
    <span className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
      <span className="text-[12px] text-slate-700 tabular-nums whitespace-nowrap">{formatearTelefono(tel)}</span>
      {wa && (
        <button type="button" onClick={() => onWhatsapp?.(persona)} title={`Escribir por WhatsApp a ${formatearTelefono(tel)}`}
          aria-label="WhatsApp" className="h-7 w-7 inline-flex items-center justify-center rounded-md text-[#199b4d] hover:bg-emerald-50">
          <MessageCircle size={15} />
        </button>
      )}
      <a href={`tel:+${String(tel).replace(/\D/g, '')}`} title={`Llamar a ${formatearTelefono(tel)}`} aria-label="Llamar"
        className="h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-600 hover:bg-slate-100">
        <Phone size={14} />
      </a>
    </span>
  );
}

/** Ventana centrada (o pantalla completa en el celular). Cierra con Escape. */
export function Ventana({ titulo, subtitulo, onCerrar, children, pie, ancho = 'max-w-lg', ocupado = false }) {
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape' && !ocupado) onCerrar?.(); };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [onCerrar, ocupado]);
  return createPortal(
    <div className="fixed inset-0 z-[170] bg-black/40 flex items-end sm:items-center justify-center sm:p-4" onMouseDown={() => !ocupado && onCerrar?.()}>
      <div role="dialog" aria-modal="true" aria-label={titulo}
        className={`w-full ${ancho} bg-white sm:rounded-xl rounded-t-xl border border-[#efe8dd] shadow-2xl max-h-[92vh] flex flex-col`}
        onMouseDown={(e) => e.stopPropagation()}>
        <div className="px-4 py-3 border-b border-[#efe8dd] flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="text-[14px] font-semibold text-slate-900">{titulo}</h3>
            {subtitulo && <p className="text-[12px] text-slate-500 mt-0.5">{subtitulo}</p>}
          </div>
          <button onClick={onCerrar} disabled={ocupado} aria-label="Cerrar" className="p-1 rounded text-slate-400 hover:text-slate-700"><X size={16} /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-3">{children}</div>
        {pie && <div className="px-4 py-3 border-t border-[#efe8dd] flex items-center justify-end gap-2">{pie}</div>}
      </div>
    </div>,
    document.body);
}

/** Botones de opción (una sola elegida). */
export function Opciones({ opciones, valor, onCambio, chico = false }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {opciones.map(([k, t]) => (
        <button key={k} type="button" onClick={() => onCambio(k)} aria-pressed={valor === k}
          className={`${chico ? 'h-7 px-2 text-[11px]' : 'h-8 px-2.5 text-[12px]'} rounded-lg border font-medium transition-colors ${valor === k
            ? 'bg-[#199b4d] text-white border-[#199b4d]' : 'bg-white text-slate-700 border-[#e5ddd0] hover:bg-slate-50'}`}>
          {t}
        </button>
      ))}
    </div>
  );
}

export const PROXIMOS = [['hoy', 'Hoy'], ['manana', 'Mañana'], ['3d', 'En 3 días'], ['semana', 'Próxima semana']];
