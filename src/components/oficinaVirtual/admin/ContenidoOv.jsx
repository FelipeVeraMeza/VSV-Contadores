// OFICINA VIRTUAL · TEXTOS DE LA LANDING Y DEL CHATBOT · 20-10-2026
// Cambiar un texto acá cambia la landing sin desplegar (RF-03). El precio NO
// se edita: lo pone el sistema. «Restablecer» vuelve al texto por defecto.
import React, { useEffect, useState } from 'react';
import { Loader2, Plus, Trash2, ExternalLink } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { toast } from '@/components/ui/use-toast';
import { ovAdmin } from '@/services/ovApi';
import { BTN, inputCls, Campo, Seccion, Interruptor } from '@/components/admin/AdminUI';
import { rutaApp } from '@/lib/rutaApp';

const area = `${inputCls} h-auto py-1.5 leading-snug`;
const ETIQUETA_CHAT = {
  saludo: 'Saludo', precio: '¿Cuánto cuesta?', direccion: '¿Dónde queda?', bodega: '¿Sirve como bodega?', sala: '¿Incluye secretaria o sala?',
  patente: '¿Sirve para la patente?', firma: '¿Cómo se firma?', correo: 'No me llegó el correo', devolucion: 'Devolución',
  correspondencia: 'Correspondencia', contratar: '¿Cómo contrato?', claves: 'Si piden claves', sinRespuesta: 'Cuando no sabe', contactoRecibido: 'Cuando deja su contacto',
};

function Bloque({ titulo, ayuda, clave, valor, guardar, restablecer, ocupado, children }) {
  return (
    <Seccion titulo={titulo} ayuda={ayuda} derecha={
      <span className="flex gap-1.5">
        <button className={BTN.secundario} disabled={!!ocupado} onClick={() => restablecer(clave)}>Restablecer</button>
        <button className={BTN.guardar} disabled={!!ocupado} onClick={() => guardar({ [clave]: valor })}>{ocupado === clave ? <Loader2 size={13} className="animate-spin" /> : null} Guardar</button>
      </span>}>
      {children}
    </Seccion>
  );
}

export default function ContenidoOv() {
  const { user } = useAuth();
  const sid = user?.sessionId;
  const [c, setC] = useState(null);
  const [ocupado, setOcupado] = useState('');
  useEffect(() => { ovAdmin.contenido(sid).then((r) => setC(r.contenido)).catch((e) => toast({ variant: 'destructive', title: 'No se pudieron cargar los textos', description: e.message })); }, [sid]);
  const set = (k, v) => setC((x) => ({ ...x, [k]: v }));
  const guardar = async (cambios) => {
    const clave = Object.keys(cambios)[0];
    setOcupado(clave);
    try { const r = await ovAdmin.guardarContenido(sid, cambios); setC(r.contenido); toast({ title: 'Guardado: la landing ya muestra el cambio' }); }
    catch (e) { toast({ variant: 'destructive', title: 'No se pudo guardar', description: e.message }); }
    finally { setOcupado(''); }
  };
  const restablecer = async (clave) => {
    setOcupado(clave);
    try { const r = await ovAdmin.restablecer(sid, clave); setC(r.contenido); toast({ title: 'Texto restablecido' }); }
    catch (e) { toast({ variant: 'destructive', title: 'No se pudo restablecer', description: e.message }); }
    finally { setOcupado(''); }
  };
  if (!c) return <div className="flex justify-center py-16"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div>;
  const p = { guardar, restablecer, ocupado };
  const lista = (k, i, campo, v) => set(k, c[k].map((x, j) => (j === i ? (campo ? { ...x, [campo]: v } : v) : x)));

  return (
    <div className="grid gap-3 xl:grid-cols-2">
      <div className="rounded-xl border border-[#efe8dd] bg-white px-4 py-3">
        <div className="mb-2 flex items-center justify-between">
          <p className="text-[13px] font-semibold text-slate-800">Landing</p>
          <a href={rutaApp('/oficina-virtual')} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[12px] text-slate-500 hover:text-slate-800">Ver la landing <ExternalLink size={11} /></a>
        </div>
        <p className="mb-2 text-[11px] text-slate-400">Los precios (anual $45.000, 3 años $105.000 y 5 años $120.000, + IVA) los pone el sistema y no se editan aquí.</p>
        {['encabezado', 'subtitulo'].map((k) => (
          <Bloque key={k} titulo={k === 'encabezado' ? 'Encabezado' : 'Subtítulo'} clave={k} valor={c[k]} {...p}>
            <textarea rows={k === 'subtitulo' ? 3 : 1} className={area} value={c[k]} onChange={(e) => set(k, e.target.value)} />
          </Bloque>
        ))}
        <Bloque titulo="Dirección" clave="direccion" valor={c.direccion} {...p}><input className={inputCls} value={c.direccion} onChange={(e) => set('direccion', e.target.value)} /></Bloque>
        <Bloque titulo="Metro cercano" ayuda="Vacío no se muestra." clave="metro" valor={c.metro} {...p}><input className={inputCls} value={c.metro} onChange={(e) => set('metro', e.target.value)} /></Bloque>
        <Bloque titulo="Oficina del SII que corresponde" ayuda="Vacío no se muestra." clave="oficinaSii" valor={c.oficinaSii} {...p}><input className={inputCls} value={c.oficinaSii} onChange={(e) => set('oficinaSii', e.target.value)} /></Bloque>
        <Bloque titulo="Qué incluye" clave="prestaciones" valor={c.prestaciones} {...p}>
          <div className="space-y-2">
            {c.prestaciones.map((x, i) => (
              <div key={i} className="grid gap-1.5 rounded-md border border-slate-100 p-2">
                <div className="flex gap-1.5"><input className={inputCls} value={x.titulo} onChange={(e) => lista('prestaciones', i, 'titulo', e.target.value)} placeholder="Título" />
                  <button className={BTN.peligro} aria-label="Quitar" onClick={() => set('prestaciones', c.prestaciones.filter((_, j) => j !== i))}><Trash2 size={13} /></button></div>
                <textarea rows={2} className={area} value={x.texto} onChange={(e) => lista('prestaciones', i, 'texto', e.target.value)} placeholder="Texto" />
              </div>
            ))}
            <button className={BTN.secundario} onClick={() => set('prestaciones', [...c.prestaciones, { titulo: '', texto: '' }])}><Plus size={13} /> Agregar</button>
          </div>
        </Bloque>
        <Bloque titulo="Lo que no incluye" ayuda="Una por línea." clave="exclusiones" valor={c.exclusiones} {...p}>
          <textarea rows={5} className={area} value={c.exclusiones.join('\n')} onChange={(e) => set('exclusiones', e.target.value.split('\n'))} />
        </Bloque>
        <Bloque titulo="Comparación con el mercado" ayuda="Sin nombrar a la competencia." clave="comparacion" valor={c.comparacion} {...p}>
          <div className="space-y-2">
            <Interruptor checked={c.comparacion.activo} onChange={(v) => set('comparacion', { ...c.comparacion, activo: v })} etiqueta="Mostrar en la landing" />
            <input className={inputCls} value={c.comparacion.texto} onChange={(e) => set('comparacion', { ...c.comparacion, texto: e.target.value })} />
          </div>
        </Bloque>
        <Bloque titulo="Preguntas frecuentes" clave="preguntas" valor={c.preguntas} {...p}>
          <div className="space-y-2">
            {c.preguntas.map((x, i) => (
              <div key={i} className="grid gap-1.5 rounded-md border border-slate-100 p-2">
                <div className="flex gap-1.5"><input className={inputCls} value={x.p} onChange={(e) => lista('preguntas', i, 'p', e.target.value)} placeholder="Pregunta" />
                  <button className={BTN.peligro} aria-label="Quitar" onClick={() => set('preguntas', c.preguntas.filter((_, j) => j !== i))}><Trash2 size={13} /></button></div>
                <textarea rows={2} className={area} value={x.r} onChange={(e) => lista('preguntas', i, 'r', e.target.value)} placeholder="Respuesta" />
              </div>
            ))}
            <button className={BTN.secundario} onClick={() => set('preguntas', [...c.preguntas, { p: '', r: '' }])}><Plus size={13} /> Agregar pregunta</button>
          </div>
        </Bloque>
        <Bloque titulo="Soporte" clave="soporteCorreo" valor={c.soporteCorreo} {...p}>
          <Campo etiqueta="Correo de soporte"><input className={inputCls} value={c.soporteCorreo} onChange={(e) => set('soporteCorreo', e.target.value)} /></Campo>
        </Bloque>
        <Bloque titulo="WhatsApp de soporte (se muestra al pie)" clave="soporteWhatsapp" valor={c.soporteWhatsapp} {...p}>
          <input className={inputCls} value={c.soporteWhatsapp} onChange={(e) => set('soporteWhatsapp', e.target.value)} />
        </Bloque>
      </div>

      <div className="rounded-xl border border-[#efe8dd] bg-white px-4 py-3">
        <p className="mb-1 text-[13px] font-semibold text-slate-800">Respuestas del chatbot</p>
        <p className="mb-2 text-[11px] text-slate-400">Las preguntas mínimas se responden con estos textos, sin IA. Lo demás lo responde la IA con los textos de la landing; si no sabe, usa «Cuando no sabe» y avisa por WhatsApp.</p>
        <Bloque titulo="Textos del chat" clave="chat" valor={c.chat} {...p}>
          <div className="space-y-2.5">
            {Object.keys(ETIQUETA_CHAT).map((k) => (
              <Campo key={k} etiqueta={ETIQUETA_CHAT[k]}>
                <textarea rows={2} className={area} value={c.chat[k] || ''} onChange={(e) => set('chat', { ...c.chat, [k]: e.target.value })} />
              </Campo>
            ))}
          </div>
        </Bloque>
      </div>
    </div>
  );
}
