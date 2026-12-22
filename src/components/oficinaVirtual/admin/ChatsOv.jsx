// OFICINA VIRTUAL · CONVERSACIONES DEL CHATBOT · 20-10-2026
// Todo lo que se preguntó en el chat de la web. Las «sin respuesta» son las que
// el asistente no supo contestar: ahí están las preguntas frecuentes que faltan.
import React, { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { toast } from '@/components/ui/use-toast';
import { ovAdmin } from '@/services/ovApi';
import { PanelLateral, Interruptor } from '@/components/admin/AdminUI';
import { fechaHora, Vacio } from './comunesOv';

export default function ChatsOv() {
  const { user } = useAuth();
  const sid = user?.sessionId;
  const [soloSin, setSoloSin] = useState(false);
  const [lista, setLista] = useState(null);
  const [abierto, setAbierto] = useState(null);
  const [mensajes, setMensajes] = useState(null);
  const cargar = useCallback(async () => {
    try { setLista((await ovAdmin.chats(sid, soloSin)).chats); }
    catch (e) { toast({ variant: 'destructive', title: 'No se pudieron cargar las conversaciones', description: e.message }); setLista([]); }
  }, [sid, soloSin]);
  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => {
    if (!abierto) return;
    setMensajes(null);
    ovAdmin.mensajes(sid, abierto.id).then((r) => setMensajes(r.mensajes)).catch(() => setMensajes([]));
  }, [sid, abierto]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between rounded-xl border border-[#efe8dd] bg-white px-4 py-2.5">
        <Interruptor checked={soloSin} onChange={setSoloSin} etiqueta="Solo las sin respuesta" ayuda="Preguntas que el asistente no supo responder (dispararon la alerta)." />
      </div>
      <div className="overflow-hidden rounded-xl border border-[#efe8dd] bg-white">
        {!lista ? <div className="flex justify-center py-12"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div>
          : !lista.length ? <Vacio>{soloSin ? 'Ninguna conversación sin respuesta.' : 'Todavía nadie escribió en el chat.'}</Vacio> : (
            <div className="overflow-x-auto">
              <table className="tarjetas w-full min-w-[720px] border-collapse text-left">
                <thead className="bg-slate-50"><tr className="text-[12px] text-slate-500">
                  <th className="py-2 pl-4 pr-2 font-medium">Primera pregunta</th><th className="px-3 py-2 font-medium">Mensajes</th>
                  <th className="px-3 py-2 font-medium">Contacto</th><th className="px-3 py-2 font-medium">Alerta</th><th className="py-2 pl-3 pr-4 font-medium">Última actividad</th>
                </tr></thead>
                <tbody>
                  {lista.map((c) => (
                    <tr key={c.id} onClick={() => setAbierto(c)} className="cursor-pointer border-t border-[#f5f0e8] text-[13px] hover:bg-slate-50/70">
                      <td className="max-w-[320px] py-2 pl-4 pr-2">
                        <span className="flex items-center gap-1.5">{c.sinRespuesta && <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" title="Sin respuesta" />}<span className="truncate text-slate-800">{c.primera || '—'}</span></span>
                        {c.solicitudCodigo && <span className="block text-xs text-slate-400">Solicitud {c.solicitudCodigo}</span>}
                      </td>
                      <td className="px-3 py-2 tabular-nums text-slate-600">{c.mensajes}</td>
                      <td className="px-3 py-2 text-slate-600">{c.contacto || '—'}</td>
                      <td className="px-3 py-2 text-[12px] text-slate-500">{c.alertaEnviadaAt ? (c.alertaResultado || 'Enviada') : '—'}</td>
                      <td className="whitespace-nowrap py-2 pl-3 pr-4 text-[12px] text-slate-500">{fechaHora(c.updatedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </div>
      {abierto && (
        <PanelLateral abierto titulo="Conversación del chat" subtitulo={`${abierto.mensajes} mensajes · ${fechaHora(abierto.createdAt)}`} onCerrar={() => setAbierto(null)} cargando={!mensajes}>
          <div className="space-y-2">
            {(mensajes || []).map((m, i) => (
              <div key={i} className={`flex ${m.rol === 'bot' ? 'justify-start' : 'justify-end'}`}>
                <div className={`max-w-[85%] rounded-xl px-3 py-2 text-[13px] ${m.rol === 'bot' ? (m.sinRespuesta ? 'bg-amber-50 text-amber-900' : 'bg-slate-100 text-slate-800') : 'bg-slate-900 text-white'}`}>
                  <p className="whitespace-pre-wrap">{m.texto}</p>
                  <p className={`mt-0.5 text-xs ${m.rol === 'bot' ? 'text-slate-400' : 'text-white/60'}`}>{fechaHora(m.createdAt)}{m.intencion ? ` · ${m.intencion}` : ''}</p>
                </div>
              </div>
            ))}
          </div>
        </PanelLateral>
      )}
    </div>
  );
}
