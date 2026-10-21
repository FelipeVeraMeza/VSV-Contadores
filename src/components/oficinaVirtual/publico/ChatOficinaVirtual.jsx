// OFICINA VIRTUAL · EL CHATBOT FLOTANTE · 20-10-2026
// Solo en la web y solo de la oficina virtual: no deriva a WhatsApp (Matías,
// 19-10-2026). Si no sabe, responde que se está verificando y Simple Pyme
// recibe la alerta (src/services/ov/chat.js). En el celular se abre como una
// hoja desde abajo; el botón queda en la esquina y no tapa «Contratar ahora».
import React, { useEffect, useRef, useState } from 'react';
import { MessageCircle, X, Send, Loader2 } from 'lucide-react';
import { ovPublico } from '@/services/ovApi';
import { sesionChat } from './sesionOv';

const SALUDO = '¡Hola! Soy el asistente de Simple Pyme. Te ayudo con la oficina virtual en Providencia. ¿Qué quieres saber?';
const SUGERENCIAS = ['¿Cuánto cuesta?', '¿Dónde queda?', '¿Sirve para la patente?', '¿Cómo se firma?'];

export default function ChatOficinaVirtual({ token = null, saludo = SALUDO }) {
  const [abierto, setAbierto] = useState(false);
  const [mensajes, setMensajes] = useState([]);
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);
  const fin = useRef(null);
  const entrada = useRef(null);

  useEffect(() => { if (abierto) { fin.current?.scrollIntoView({ block: 'end' }); entrada.current?.focus(); } }, [abierto, mensajes.length]);

  const enviar = async (t) => {
    const m = String(t ?? texto).trim();
    if (!m || enviando) return;
    setTexto('');
    setMensajes((x) => [...x, { rol: 'cliente', texto: m }]);
    setEnviando(true);
    try {
      const r = await ovPublico.chat(sesionChat(), m.slice(0, 500), token);
      setMensajes((x) => [...x, { rol: 'bot', texto: r.respuesta }]);
    } catch (e) {
      setMensajes((x) => [...x, { rol: 'bot', texto: e.status === 429 ? e.message : 'No pude responder en este momento. Inténtalo de nuevo en un rato.' }]);
    } finally {
      setEnviando(false);
    }
  };

  if (!abierto) {
    return (
      <button type="button" onClick={() => setAbierto(true)} aria-label="Abrir el chat de ayuda"
        className="fixed bottom-4 right-4 z-40 flex h-12 w-12 items-center justify-center rounded-full bg-[#2f3a40] text-white shadow-lg transition-transform hover:scale-105 sm:h-auto sm:w-auto sm:gap-2 sm:px-4 sm:py-3">
        <MessageCircle size={20} />
        <span className="hidden text-[14px] font-medium sm:inline">¿Dudas? Pregúntame</span>
      </button>
    );
  }

  return (
    <div role="dialog" aria-label="Chat de ayuda"
      className="fixed inset-x-0 bottom-0 z-50 flex max-h-[85vh] flex-col rounded-t-2xl border border-slate-200 bg-white shadow-2xl sm:inset-x-auto sm:bottom-4 sm:right-4 sm:w-[380px] sm:rounded-2xl">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <div className="min-w-0">
          <p className="text-[14px] font-semibold text-[#2f3a40]">Asistente Simple Pyme</p>
          <p className="text-[12px] text-slate-500">Oficina virtual en Providencia</p>
        </div>
        <button type="button" onClick={() => setAbierto(false)} aria-label="Cerrar el chat" className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X size={18} /></button>
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto px-4 py-3" aria-live="polite">
        <Burbuja rol="bot" texto={saludo || SALUDO} />
        {mensajes.length === 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {SUGERENCIAS.map((s) => (
              <button key={s} type="button" onClick={() => enviar(s)}
                className="rounded-full border border-[#1fa34a]/40 px-3 py-1 text-[13px] text-[#188a3e] hover:bg-[#1fa34a]/5">{s}</button>
            ))}
          </div>
        )}
        {mensajes.map((m, i) => <Burbuja key={i} {...m} />)}
        {enviando && <p className="flex items-center gap-1.5 text-[12px] text-slate-400"><Loader2 size={13} className="animate-spin" /> Escribiendo…</p>}
        <div ref={fin} />
      </div>
      <form onSubmit={(e) => { e.preventDefault(); enviar(); }} className="flex items-end gap-2 border-t border-slate-100 p-3">
        <textarea ref={entrada} value={texto} onChange={(e) => setTexto(e.target.value.slice(0, 500))} rows={1}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviar(); } }}
          placeholder="Escribe tu pregunta" aria-label="Tu pregunta"
          className="max-h-28 min-h-[40px] flex-1 resize-none rounded-lg border border-slate-300 px-3 py-2 text-[15px] outline-none focus:border-[#1fa34a]" />
        <button type="submit" disabled={!texto.trim() || enviando} aria-label="Enviar"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#1fa34a] text-white disabled:opacity-40"><Send size={17} /></button>
      </form>
      <p className="px-4 pb-2 text-[11px] text-slate-400">Nunca te pediremos claves por este chat.</p>
    </div>
  );
}

function Burbuja({ rol, texto }) {
  const bot = rol === 'bot';
  return (
    <div className={`flex ${bot ? 'justify-start' : 'justify-end'}`}>
      <p className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-[14px] leading-snug ${
        bot ? 'rounded-tl-sm bg-slate-100 text-[#2f3a40]' : 'rounded-tr-sm bg-[#1fa34a] text-white'}`}>{texto}</p>
    </div>
  );
}
