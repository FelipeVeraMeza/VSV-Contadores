// EL ASISTENTE DEL FORMULARIO DE RENTA · 10-12-2026
// Botón flotante «¿Dudas? Pregúntanos» → panel de chat (en el celular, una hoja
// desde abajo). Responde el servidor (/api/renta/publico/ayuda) solo con lo que
// sabe del formulario; lo demás, al WhatsApp de la oficina. Sabe en qué
// pregunta estaba la persona (el último campo que tocó), así «¿qué pongo
// aquí?» tiene sentido. Reglas y textos: src/lib/rentaChat.js.
import React, { useEffect, useRef, useState } from 'react';
import { Loader2, MessageCircle, Send, X } from 'lucide-react';
import { API_BASE_URL } from '../../../config.js';
import { CHAT_LIMITES, WHATSAPP_RENTA, enlaceWhatsappRenta } from '@/lib/rentaChat';

const BIENVENIDA = {
  de: 'asistente', bienvenida: true,
  texto: 'Hola, soy el asistente de Simple Pyme. Te ayudo a llenar el formulario: pregúntame qué significa una pregunta o qué poner.',
};
const SUGERENCIAS = [
  '¿Qué son los retiros?',
  '¿La oficina virtual cuenta como arriendo?',
  '¿Puedo corregir después de enviar?',
  'No tengo la clave del SII',
];
const VERDE = 'bg-[#15803f] hover:bg-[#126535]';

const BotonWhatsapp = ({ chico = false }) => (
  <a href={enlaceWhatsappRenta()} target="_blank" rel="noreferrer"
    className={`inline-flex items-center gap-1.5 rounded-lg ${VERDE} font-medium text-white ${chico ? 'px-2.5 py-1 text-[12px]' : 'mt-2 px-3 py-1.5 text-[13px]'}`}>
    <MessageCircle size={chico ? 13 : 15} aria-hidden /> Escribir por WhatsApp
  </a>
);

// anio: el año tributario que está llenando (15-12-2026: puede ser uno atrasado).
export default function ChatRenta({ anio = null }) {
  const [abierto, setAbierto] = useState(false);
  const [mensajes, setMensajes] = useState([BIENVENIDA]);
  const [texto, setTexto] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const campo = useRef(null);
  const lista = useRef(null);
  const entrada = useRef(null);

  // El último campo del formulario que tocó (no los del chat).
  useEffect(() => {
    const f = (e) => {
      const id = e.target?.id;
      if (id && !e.target.closest?.('[data-chat-renta]')) campo.current = id;
    };
    document.addEventListener('focusin', f);
    return () => document.removeEventListener('focusin', f);
  }, []);

  useEffect(() => {
    if (abierto) setTimeout(() => entrada.current?.focus(), 50);
  }, [abierto]);
  useEffect(() => {
    lista.current?.scrollTo({ top: lista.current.scrollHeight, behavior: 'smooth' });
  }, [mensajes, ocupado]);
  useEffect(() => {
    if (!abierto) return undefined;
    const f = (e) => { if (e.key === 'Escape') setAbierto(false); };
    document.addEventListener('keydown', f);
    return () => document.removeEventListener('keydown', f);
  }, [abierto]);

  const preguntar = async (pregunta) => {
    const q = String(pregunta || '').trim().slice(0, CHAT_LIMITES.mensaje);
    if (!q || ocupado) return;
    const historial = mensajes.filter((m) => !m.bienvenida).map(({ de, texto: t }) => ({ de, texto: t }));
    setMensajes((m) => [...m, { de: 'cliente', texto: q }]);
    setTexto('');
    setOcupado(true);
    try {
      const r = await fetch(`${API_BASE_URL}/renta/publico/ayuda`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mensaje: q, historial, campo: campo.current, ...(anio ? { anio } : {}) }),
      });
      const d = await r.json().catch(() => ({}));
      const respuesta = d.respuesta || d.message || `No pude responder. Escríbenos por WhatsApp al ${WHATSAPP_RENTA.legible}.`;
      setMensajes((m) => [...m, { de: 'asistente', texto: respuesta, whatsapp: Boolean(d.whatsapp || !r.ok) }]);
    } catch {
      setMensajes((m) => [...m, { de: 'asistente', texto: `No hay conexión. Revisa tu internet o escríbenos por WhatsApp al ${WHATSAPP_RENTA.legible}.`, whatsapp: true }]);
    } finally {
      setOcupado(false);
      entrada.current?.focus();
    }
  };

  if (!abierto) {
    return (
      <button type="button" onClick={() => setAbierto(true)} data-chat-renta=""
        className={`fixed bottom-4 right-4 z-40 flex items-center gap-2 rounded-full ${VERDE} px-4 py-3 text-[15px] font-semibold text-white shadow-lg`}>
        <MessageCircle size={20} aria-hidden /> ¿Dudas? Pregúntanos
      </button>
    );
  }

  const soloBienvenida = mensajes.length === 1;
  return (
    <div data-chat-renta="" role="dialog" aria-label="Asistente del formulario"
      className="fixed inset-x-0 bottom-0 z-40 flex h-[85dvh] flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-2xl sm:inset-x-auto sm:bottom-4 sm:right-4 sm:h-[560px] sm:w-[380px] sm:rounded-2xl">
      <div className="flex items-center gap-3 border-b border-slate-100 bg-[#f7f5f0] px-4 py-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#15803f] text-[13px] font-bold text-white" aria-hidden>SP</span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold text-slate-900">Asistente Simple Pyme</p>
          <p className="text-[12px] text-slate-500">Dudas sobre el formulario de renta</p>
        </div>
        <button type="button" onClick={() => setAbierto(false)} aria-label="Cerrar el asistente" className="rounded-full p-1.5 text-slate-500 hover:bg-slate-200/60">
          <X size={18} aria-hidden />
        </button>
      </div>

      <div ref={lista} className="flex-1 space-y-3 overflow-y-auto px-4 py-4" aria-live="polite">
        {mensajes.map((m, i) => (
          <div key={i} className={`flex ${m.de === 'cliente' ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[85%] whitespace-pre-line rounded-2xl px-3.5 py-2.5 text-[14px] leading-snug ${m.de === 'cliente'
              ? 'rounded-br-sm bg-[#15803f] text-white' : 'rounded-bl-sm bg-slate-100 text-slate-800'}`}>
              {m.texto}
              {m.whatsapp && <div><BotonWhatsapp /></div>}
            </div>
          </div>
        ))}
        {soloBienvenida && (
          <div className="flex flex-wrap gap-2 pt-1">
            {SUGERENCIAS.map((s) => (
              <button key={s} type="button" onClick={() => preguntar(s)}
                className="rounded-full border border-[#199b4d]/40 bg-white px-3 py-1.5 text-[13px] text-[#158240] hover:bg-[#199b4d]/5">{s}</button>
            ))}
          </div>
        )}
        {ocupado && (
          <div className="flex justify-start">
            <div className="flex items-center gap-2 rounded-2xl rounded-bl-sm bg-slate-100 px-3.5 py-2.5 text-[13px] text-slate-500">
              <Loader2 size={14} className="animate-spin" aria-hidden /> Escribiendo…
            </div>
          </div>
        )}
      </div>

      <form onSubmit={(e) => { e.preventDefault(); preguntar(texto); }} className="border-t border-slate-100 px-3 pb-3 pt-2">
        <div className="flex items-end gap-2">
          <label htmlFor="chat-renta-texto" className="sr-only">Tu pregunta</label>
          <textarea id="chat-renta-texto" ref={entrada} rows={1} value={texto} maxLength={CHAT_LIMITES.mensaje}
            onChange={(e) => setTexto(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); preguntar(texto); } }}
            placeholder="Escribe tu pregunta…"
            className="max-h-28 min-h-[42px] flex-1 resize-none rounded-xl border border-slate-300 px-3 py-2.5 text-[15px] outline-none focus:border-[#199b4d] focus:ring-2 focus:ring-[#199b4d]/20" />
          <button type="submit" disabled={ocupado || !texto.trim()} aria-label="Enviar pregunta"
            className={`flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-xl ${VERDE} text-white disabled:opacity-40`}>
            <Send size={17} aria-hidden />
          </button>
        </div>
        <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-400">
          <span>No escribas claves en el chat.</span>
          <BotonWhatsapp chico />
        </div>
      </form>
    </div>
  );
}
