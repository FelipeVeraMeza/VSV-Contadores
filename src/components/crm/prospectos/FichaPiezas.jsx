// =============================================================================
// LA FICHA DEL PROSPECTO, POR DENTRO · 08-12-2026 (#45–#69)
// -----------------------------------------------------------------------------
// Piezas que usa PersonaDetailDrawer en modo «panel» (desde Prospectos):
//   · CabeceraProspecto: nombre, etapa en pasos, temperatura, valor y los
//     botones grandes (WhatsApp, Llamar, Correo, Registrar, Cotizar, Ganar,
//     Perder), con anterior/siguiente y atajos de teclado.
//   · ProximoPaso: lo pendiente y agendar con fechas rápidas (#50, #62).
//   · ConversacionWhatsapp: el chat dentro de la ficha, solo para el dueño (#48).
//   · LineaDeTiempo: notas, intentos, acciones, cambios de etapa y reuniones
//     en UNA lista ordenada, legible (#47, #65), con @menciones (#66).
//   · VentaProspecto: valor, calificación y plan sugerido (#54, #55, #58).
// =============================================================================
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X, ChevronLeft, ChevronRight, MessageCircle, Phone, Mail, ClipboardCheck, FileText, Trophy, XCircle,
  AlertTriangle, Loader2, Pencil, Trash2, Check, CalendarClock, RotateCcw, Video, Bot, Search, Building2,
} from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import {
  ETAPAS_ABIERTAS, etapaDe, temperatura, pareceApodo, formatearTelefono, leerIntento, RESULTADOS, CANALES,
  TIPOS_CLIENTE, URGENCIAS, planSugerido, leerMotivo,
} from '@/lib/embudoProspectos';
import { conversacionWhatsappApi, guardarExtraApi, tramosPlanesApi, revivirProspectosApi } from '@/services/prospectosService';
import { crearAccionApi } from '@/services/personaService';
import { mensajeReactivacion } from '@/lib/plantillasProspecto';
import { numeroParaWhatsapp } from '@/lib/whatsapp';
import { Avatar, EtapaChip, TempChip, BTN, BTN_VERDE, BTN_CHICO, INPUT, PROXIMOS, pesos, hace, Opciones } from './piezas';

const yo = () => { try { return JSON.parse(localStorage.getItem('user') || '{}'); } catch { return {}; } };

// ---------------------------------------------------------------------------
// CABECERA
// ---------------------------------------------------------------------------
export function CabeceraProspecto({
  data, resumen, posicion, onAnterior, onSiguiente, onClose, onEditar, editando, onEliminar,
  onRegistrar, onPerder, onConvertir, onEtapa, onConvocar, convocando, onCotizar, onRevivido, sessionId,
}) {
  const nombre = [data.nombre, data.segundoNombre, data.apellidos].filter(Boolean).join(' ') || '(sin nombre)';
  const etapa = etapaDe(data);
  const tel = data.telefonos?.[0]?.telefono || '';
  const wa = numeroParaWhatsapp(tel);
  const correo = data.correos?.[0]?.correo || '';
  const temp = temperatura({ ultimaRespuestaAt: resumen?.ultimaRespuestaAt, etapa, creadoAt: data.createdAt },
    new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' }));
  const noContactar = data.consentimiento === false;
  const persona = { ...data, nombreCompleto: nombre, servicios: (data.serviciosInteres || []).map((s) => s.nombre), id: data.id };
  const abierta = ETAPAS_ABIERTAS.includes(etapa);

  const whatsapp = () => {
    if (!wa || noContactar) return;
    const primero = String(yo().nombre || '').split(/\s+/)[0] || 'el equipo';
    window.open(`https://wa.me/${wa}?text=${encodeURIComponent(mensajeReactivacion(persona, primero))}`, '_blank', 'noopener,noreferrer');
    onRegistrar?.(persona, 'whatsapp');
  };

  // Atajos (#67): ← → anterior/siguiente · W WhatsApp · R registrar · Esc cerrar.
  useEffect(() => {
    const k = (e) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target?.tagName) || e.target?.isContentEditable) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'ArrowLeft' && onAnterior) { e.preventDefault(); onAnterior(); }
      else if (e.key === 'ArrowRight' && onSiguiente) { e.preventDefault(); onSiguiente(); }
      else if (e.key === 'Escape') onClose?.();
      else if (e.key.toLowerCase() === 'w' && wa && !noContactar) whatsapp();
      else if (e.key.toLowerCase() === 'r' && abierta) onRegistrar?.(persona, 'llamada');
      else if (e.key.toLowerCase() === 'n') document.getElementById('ficha-nota')?.focus();
    };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  });

  const revivir = async () => {
    try { await revivirProspectosApi(sessionId, [data.id]); toast({ title: 'Revivido', description: 'Quedó para contactar hoy.' }); onRevivido?.(); }
    catch (e) { toast({ variant: 'destructive', title: 'No se revivió', description: e.message }); }
  };

  return (
    <div className="shrink-0 border-b border-[#efe8dd] bg-white">
      {/* Navegación (#68) */}
      <div className="flex items-center gap-1 px-4 pt-3">
        <button onClick={onAnterior} disabled={!onAnterior} className={BTN_CHICO} aria-label="Anterior" title="Anterior (←)"><ChevronLeft size={14} /></button>
        <button onClick={onSiguiente} disabled={!onSiguiente} className={BTN_CHICO} aria-label="Siguiente" title="Siguiente (→)"><ChevronRight size={14} /></button>
        {posicion && <span className="text-[11px] text-slate-500 ml-1">{posicion}</span>}
        <span className="flex-1" />
        <span className="hidden sm:inline text-[11px] text-slate-400 mr-2">Atajos: ← → · W WhatsApp · R registrar · N nota</span>
        <button onClick={onEditar} className={`${BTN_CHICO} ${editando ? 'border-[#199b4d] text-[#147a3d]' : ''}`} title="Editar datos"><Pencil size={12} /> Datos</button>
        <button onClick={onEliminar} className={BTN_CHICO} title="Enviar a la papelera"><Trash2 size={12} /></button>
        <button onClick={onClose} className={BTN_CHICO} aria-label="Cerrar" title="Cerrar (Esc)"><X size={14} /></button>
      </div>

      <div className="px-4 pt-2 pb-3">
        <div className="flex items-start gap-3">
          <Avatar nombre={nombre} clave={data.id} tam={44} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-[18px] font-semibold text-slate-900 truncate">{nombre}</h2>
              <EtapaChip etapa={etapa} /><TempChip t={temp} />
              {data.valorEstimado ? <span className="text-[12px] text-slate-700 tabular-nums">{pesos(data.valorEstimado)}/mes</span> : null}
            </div>
            <p className="text-[12px] text-slate-500 mt-0.5 flex flex-wrap gap-x-2">
              {tel && <span className="tabular-nums">{formatearTelefono(tel)}</span>}
              {correo && <span>{correo}</span>}
              {data.rubro && <span>{data.rubro}</span>}
              {data.ejecutivoNombre && <span>Ejecutivo: {data.ejecutivoNombre}</span>}
              <span>Entró {hace(data.createdAt)} por {data.origen || '—'}{data.campana ? ` · ${data.campana}` : ''}</span>
            </p>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {pareceApodo(nombre) && <span className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-1.5 py-0.5">Falta el nombre real: pídeselo</span>}
              {resumen?.respondioSinAtender && <span className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-md px-1.5 py-0.5">Escribió {hace(resumen.ultimaRespuestaAt)} y nadie le contestó</span>}
              {resumen?.esCliente && <span className="text-[11px] text-sky-800 bg-sky-50 border border-sky-200 rounded-md px-1.5 py-0.5 inline-flex items-center gap-1"><Building2 size={11} /> Su número ya es de un cliente</span>}
              {data.referidoPor && <span className="text-[11px] text-slate-700 bg-slate-50 border border-slate-200 rounded-md px-1.5 py-0.5">Referido por {data.referidoPor}</span>}
            </div>
          </div>
        </div>

        {/* NO CONTACTAR (#69) */}
        {noContactar && (
          <p className="mt-2 text-[12px] text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5 flex items-center gap-1.5">
            <AlertTriangle size={13} /> Pidió no ser contactado: WhatsApp, correo y plantillas están bloqueados.
          </p>
        )}

        {/* Etapa en pasos (#46) */}
        {etapa === 'Perdido' ? (
          <div className="mt-3 flex items-center gap-2 flex-wrap">
            <span className="text-[12px] text-slate-600">Perdido{resumen?.motivoPerdida ? `: ${leerMotivo(resumen.motivoPerdida).motivo}` : ''}</span>
            <button className={BTN} onClick={revivir}><RotateCcw size={13} /> Revivir</button>
          </div>
        ) : etapa !== 'Ganado' && (
          <ol className="mt-3 flex items-center gap-1 flex-wrap" aria-label="Etapa">
            {ETAPAS_ABIERTAS.map((e, i) => {
              const actual = ETAPAS_ABIERTAS.indexOf(etapa);
              return (
                <li key={e}>
                  <button onClick={() => e !== etapa && onEtapa?.(e)} aria-current={e === etapa ? 'step' : undefined}
                    className={`h-7 px-2.5 rounded-full text-[12px] font-medium border transition-colors ${e === etapa ? 'bg-slate-900 text-white border-slate-900'
                      : i < actual ? 'bg-emerald-50 text-[#147a3d] border-emerald-200' : 'bg-white text-slate-600 border-[#e5ddd0] hover:bg-slate-50'}`}>
                    {i + 1}. {e}
                  </button>
                </li>
              );
            })}
          </ol>
        )}

        {/* Acciones (#46) */}
        <div className="mt-3 flex flex-wrap gap-1.5">
          <button onClick={whatsapp} disabled={!wa || noContactar} className={BTN_VERDE}><MessageCircle size={14} /> WhatsApp</button>
          {tel && <a href={noContactar ? undefined : `tel:+${tel.replace(/\D/g, '')}`} onClick={() => !noContactar && onRegistrar?.(persona, 'llamada')}
            className={`${BTN} ${noContactar ? 'opacity-40 pointer-events-none' : ''}`}><Phone size={14} /> Llamar</a>}
          {correo && <a href={noContactar ? undefined : `mailto:${correo}`} className={`${BTN} ${noContactar ? 'opacity-40 pointer-events-none' : ''}`}><Mail size={14} /> Correo</a>}
          {abierta && <button onClick={() => onRegistrar?.(persona, 'llamada')} className={BTN}><ClipboardCheck size={14} /> Registrar contacto</button>}
          {abierta && <button onClick={onCotizar} className={BTN}><FileText size={14} /> Cotizar</button>}
          <button onClick={onConvocar} disabled={convocando} className={BTN}>{convocando ? <Loader2 size={14} className="animate-spin" /> : <Video size={14} />} Reunión</button>
          {abierta && <button onClick={() => onConvertir?.(persona)} className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-[12px] font-medium border border-emerald-300 bg-emerald-50 text-[#147a3d] hover:bg-emerald-100"><Trophy size={14} /> Ganado</button>}
          {abierta && <button onClick={() => onPerder?.(persona)} className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-[12px] font-medium border border-rose-200 text-rose-700 hover:bg-rose-50"><XCircle size={14} /> Perdido</button>}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// PRÓXIMO PASO (#50, #62)
// ---------------------------------------------------------------------------
export function ProximoPaso({ personaId, acciones, onCambio, onCompletar, onBorrar }) {
  const [cuando, setCuando] = useState('manana');
  const [titulo, setTitulo] = useState('');
  const [guardando, setGuardando] = useState(false);
  const pendientes = (acciones || []).filter((a) => a.estado !== 'completada');
  const agendar = async () => {
    setGuardando(true);
    try {
      const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
      const { fechaRapida } = await import('@/lib/embudoProspectos');
      const dia = fechaRapida(cuando, hoy);
      const r = await crearAccionApi(yo().sessionId, personaId, { tipo: 'seguimiento', titulo: titulo.trim() || 'Contactar', fechaHora: `${dia}T10:00` });
      const d = await r.json();
      if (!d.success) throw new Error(d.message);
      setTitulo('');
      toast({ title: 'Próximo paso agendado', description: dia.split('-').reverse().join('-') });
      onCambio?.();
    } catch (e) { toast({ variant: 'destructive', title: 'No se agendó', description: e.message }); }
    setGuardando(false);
  };
  return (
    <section className="bg-white border border-[#efe8dd] rounded-xl p-3">
      <h3 className="text-[13px] font-semibold text-slate-900 mb-2 flex items-center gap-1.5"><CalendarClock size={14} /> Próximo paso</h3>
      {pendientes.length === 0 ? (
        <p className="text-[12px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 mb-2">Sin próximo paso: agenda cuándo volver a contactarlo.</p>
      ) : (
        <ul className="mb-2 space-y-1">
          {pendientes.map((a) => (
            <li key={a.id} className="flex items-center gap-2 bg-slate-50 border border-[#efe8dd] rounded-lg px-2 py-1.5 group">
              <button onClick={() => onCompletar?.(a)} title="Marcar hecho" aria-label="Marcar hecho" className="text-slate-400 hover:text-[#199b4d]"><Check size={15} /></button>
              <span className="text-[13px] text-slate-800 flex-1 truncate">{a.titulo || a.tipo}</span>
              {a.fechaHora && <span className={`text-[12px] tabular-nums ${new Date(a.fechaHora) < new Date() ? 'text-rose-700' : 'text-slate-500'}`}>
                {new Date(a.fechaHora).toLocaleString('es-CL', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>}
              <button onClick={() => onBorrar?.(a)} aria-label="Borrar" className="text-slate-300 hover:text-rose-600 opacity-0 group-hover:opacity-100"><Trash2 size={12} /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Opciones chico opciones={PROXIMOS} valor={cuando} onCambio={setCuando} />
        <input value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder="Qué hacer: «Enviar cotización»" className={`${INPUT} flex-1 min-w-[160px] h-7 py-0 text-[12px]`}
          onKeyDown={(e) => e.key === 'Enter' && agendar()} />
        <button onClick={agendar} disabled={guardando} className={BTN_CHICO}>{guardando ? <Loader2 size={12} className="animate-spin" /> : null} Agendar</button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// CONVERSACIÓN DE WHATSAPP (#48, #49)
// ---------------------------------------------------------------------------
export function ConversacionWhatsapp({ personaId, sessionId }) {
  const [d, setD] = useState(null);
  const [abierto, setAbierto] = useState(true);
  const fondo = useRef(null);
  useEffect(() => {
    let vivo = true;
    conversacionWhatsappApi(sessionId, personaId).then((x) => vivo && setD(x)).catch(() => vivo && setD({ mensajes: [], ajenas: [], error: true }));
    return () => { vivo = false; };
  }, [personaId, sessionId]);
  useEffect(() => { if (abierto && fondo.current) fondo.current.scrollTop = fondo.current.scrollHeight; }, [d, abierto]);
  if (!d) return <section className="bg-white border border-[#efe8dd] rounded-xl p-3 text-[12px] text-slate-400 flex items-center gap-2"><Loader2 size={13} className="animate-spin" /> Buscando la conversación de WhatsApp…</section>;
  if (!d.mensajes?.length && !d.ajenas?.length) return null;
  return (
    <section className="bg-white border border-[#efe8dd] rounded-xl">
      <button onClick={() => setAbierto((v) => !v)} className="w-full px-3 py-2 flex items-center gap-1.5 text-left">
        <MessageCircle size={14} className="text-[#199b4d]" />
        <span className="text-[13px] font-semibold text-slate-900">Conversación de WhatsApp</span>
        <span className="text-[12px] text-slate-500">{d.mensajes.length ? `${d.mensajes.length} mensajes` : ''}</span>
        <span className="ml-auto text-[12px] text-slate-500">{abierto ? 'Ocultar' : 'Ver'}</span>
      </button>
      {abierto && (
        <div className="border-t border-[#efe8dd]">
          {d.mensajes.length > 0 ? (
            <div ref={fondo} className="max-h-72 overflow-y-auto px-3 py-2 space-y-1.5 bg-[#f6f3ee]">
              {d.mensajes.map((m) => (
                <div key={m.id} className={`flex ${m.direccion === 'out' ? 'justify-end' : 'justify-start'}`}>
                  <div className={`max-w-[80%] rounded-lg px-2.5 py-1.5 text-[13px] leading-snug shadow-sm ${m.direccion === 'out' ? 'bg-[#dcf5e3] text-slate-900' : 'bg-white text-slate-900'}`}>
                    <p className="whitespace-pre-wrap break-words">{m.cuerpo || <span className="italic text-slate-500">[{m.tipo || 'adjunto'}]</span>}</p>
                    <p className="text-[10px] text-slate-500 mt-0.5 text-right">{m.es_ia && <Bot size={10} className="inline -mt-0.5 mr-0.5" />}{new Date(m.at).toLocaleString('es-CL', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</p>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
          {d.ajenas?.length > 0 && (
            <p className="px-3 py-2 text-[12px] text-slate-500">
              También conversó con {d.ajenas.map((a) => `«${a.sesion}» (de ${a.dueno || 'otra persona'})`).join(', ')}. Esos chats solo los ve su dueño.
            </p>
          )}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// LÍNEA DE TIEMPO (#47, #65, #66)
// ---------------------------------------------------------------------------
const ESTADO_TXT = { prospecto: 'prospecto', activo: 'cliente', inactivo: 'inactivo', perdido: 'perdido' };
export function LineaDeTiempo({ data, acciones, onNota, onEditarNota, onBorrarNota, guardandoNota }) {
  const [texto, setTexto] = useState('');
  const [buscar, setBuscar] = useState('');
  const [editando, setEditando] = useState(null);
  const [borrador, setBorrador] = useState('');
  const items = useMemo(() => {
    const out = [];
    for (const n of data.notas || []) out.push({ k: `n${n.id}`, at: n.at, tipo: 'nota', nota: n, titulo: n.texto, quien: n.autor, ia: n.esIa });
    for (const a of acciones || []) {
      if (a.estado !== 'completada') continue;
      const it = leerIntento(a.titulo);
      out.push({ k: `a${a.id}`, at: a.completedAt || a.fechaHora, tipo: it ? 'intento' : 'accion',
        titulo: it ? `${CANALES[it.canal] || 'Contacto'}: ${RESULTADOS[it.resultado] || ''}` : `Hecho: ${a.titulo || a.tipo}`, quien: a.creadoPor, detalle: a.nota });
    }
    for (const h of data.historialEstado || []) {
      out.push({ k: `h${h.at}${h.nuevo}`, at: h.at, tipo: 'estado', quien: h.autor,
        titulo: `${h.autor || 'Alguien'} lo pasó de ${ESTADO_TXT[h.anterior] || 'nuevo'} a ${ESTADO_TXT[h.nuevo] || h.nuevo}`, detalle: h.motivo && !/^cambio manual$/i.test(h.motivo) ? h.motivo : null });
    }
    for (const r of data.reuniones || []) out.push({ k: `r${r.id}`, at: r.iniciaAt, tipo: 'reunion', titulo: `Reunión: ${r.titulo}`, detalle: r.notas });
    out.push({ k: 'alta', at: data.createdAt, tipo: 'alta', titulo: `Entró como prospecto por ${data.origen || '—'}` });
    const t = buscar.trim().toLowerCase();
    return out.filter((x) => x.at && (!t || `${x.titulo} ${x.detalle || ''}`.toLowerCase().includes(t)))
      .sort((a, b) => new Date(b.at) - new Date(a.at));
  }, [data, acciones, buscar]);

  const enviar = async () => {
    const t = texto.trim();
    if (!t) return;
    const ok = await onNota?.(t);
    if (ok !== false) setTexto('');
  };
  const ICONO = { nota: Pencil, intento: Phone, accion: Check, estado: RotateCcw, reunion: Video, alta: CalendarClock };

  return (
    <section className="bg-white border border-[#efe8dd] rounded-xl p-3">
      <div className="flex items-center gap-2 mb-2">
        <h3 className="text-[13px] font-semibold text-slate-900">Historial</h3>
        <span className="text-[12px] text-slate-500">{items.length}</span>
        <div className="relative ml-auto w-44">
          <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar…" className={`${INPUT} h-7 py-0 pl-6 text-[12px]`} aria-label="Buscar en el historial" />
        </div>
      </div>
      <div className="flex gap-2 mb-3">
        <textarea id="ficha-nota" rows={2} value={texto} onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) enviar(); }}
          placeholder="Escribe una nota. Usa @Nombre para avisarle a un compañero. (Ctrl+Enter guarda)" className={`${INPUT} resize-none`} />
        <button onClick={enviar} disabled={!texto.trim() || guardandoNota} className={`${BTN_VERDE} self-stretch h-auto`}>{guardandoNota ? <Loader2 size={13} className="animate-spin" /> : 'Anotar'}</button>
      </div>
      <ol className="relative border-l border-[#efe8dd] ml-2 space-y-3 max-h-[420px] overflow-y-auto pr-1">
        {items.map((x) => {
          const I = ICONO[x.tipo] || Pencil;
          return (
            <li key={x.k} className="ml-4 group">
              <span className="absolute -left-[9px] mt-0.5 h-[18px] w-[18px] rounded-full bg-white border border-[#efe8dd] flex items-center justify-center text-slate-500"><I size={10} /></span>
              <p className="text-[11px] text-slate-500">
                {new Date(x.at).toLocaleString('es-CL', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                {x.quien && x.tipo !== 'estado' ? ` · ${x.quien}` : ''}{x.ia && <span className="ml-1 text-violet-700 font-medium">IA</span>}
                {x.tipo === 'nota' && editando !== x.nota.id && (
                  <span className="ml-2 opacity-0 group-hover:opacity-100">
                    <button onClick={() => { setEditando(x.nota.id); setBorrador(x.nota.texto); }} className="text-slate-400 hover:text-slate-700 mr-1" aria-label="Editar nota"><Pencil size={11} /></button>
                    <button onClick={() => window.confirm('¿Borrar esta nota?') && onBorrarNota?.(x.nota.id)} className="text-slate-400 hover:text-rose-600" aria-label="Borrar nota"><Trash2 size={11} /></button>
                  </span>
                )}
              </p>
              {x.tipo === 'nota' && editando === x.nota.id ? (
                <div className="mt-1 flex gap-1.5">
                  <textarea rows={2} value={borrador} onChange={(e) => setBorrador(e.target.value)} className={`${INPUT} resize-none`} />
                  <div className="flex flex-col gap-1">
                    <button className={BTN_CHICO} onClick={async () => { await onEditarNota?.(x.nota.id, borrador); setEditando(null); }}>Guardar</button>
                    <button className={BTN_CHICO} onClick={() => setEditando(null)}>Cancelar</button>
                  </div>
                </div>
              ) : (
                <p className={`text-[13px] ${x.tipo === 'nota' ? 'text-slate-800 whitespace-pre-wrap' : 'text-slate-700'}`}>{x.titulo}</p>
              )}
              {x.detalle && <p className="text-[12px] text-slate-500 whitespace-pre-wrap">{x.detalle}</p>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

// ---------------------------------------------------------------------------
// VENTA: valor, calificación y plan sugerido (#18, #19, #54, #55, #58)
// ---------------------------------------------------------------------------
export function VentaProspecto({ data, sessionId, onCambio }) {
  const cal = data.calificacion || {};
  const [f, setF] = useState({
    valorEstimado: data.valorEstimado ?? '', referidoPor: data.referidoPor || '', campana: data.campana || '',
    tipo: cal.tipo || '', ventas: cal.ventas ?? '', trabajadores: cal.trabajadores ?? '', urgencia: cal.urgencia || '',
  });
  const [tramos, setTramos] = useState([]);
  const [guardando, setGuardando] = useState(false);
  useEffect(() => { tramosPlanesApi(sessionId).then((d) => setTramos(d.tramos || [])).catch(() => {}); }, [sessionId]);
  const sugerido = planSugerido({ tipo: f.tipo, ventas: Number(String(f.ventas).replace(/\D/g, '')) || 0, trabajadores: Number(f.trabajadores) || 0 }, tramos);
  const sinMigracion = data.camposNuevos === false;

  const guardar = async (cambios = {}) => {
    setGuardando(true);
    try {
      const v = { ...f, ...cambios };
      await guardarExtraApi(sessionId, data.id, {
        valorEstimado: String(v.valorEstimado).replace(/\D/g, '') || null, referidoPor: v.referidoPor, campana: v.campana,
        calificacion: v.tipo ? { tipo: v.tipo, ventas: Number(String(v.ventas).replace(/\D/g, '')) || 0, trabajadores: Number(v.trabajadores) || 0, urgencia: v.urgencia || '' } : null,
      });
      toast({ title: 'Guardado' });
      onCambio?.();
    } catch (e) { toast({ variant: 'destructive', title: 'No se guardó', description: e.message }); }
    setGuardando(false);
  };
  const campo = (k) => ({ value: f[k], onChange: (e) => setF((x) => ({ ...x, [k]: e.target.value })) });

  return (
    <section className="bg-white border border-[#efe8dd] rounded-xl p-3">
      <h3 className="text-[13px] font-semibold text-slate-900 mb-2">Venta</h3>
      {sinMigracion && (
        <p className="text-[12px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 mb-2">
          Para guardar estos datos falta aplicar la migración <code>2026-12-08_prospectos.sql</code>. El plan sugerido igual se calcula.
        </p>
      )}
      <div className="grid sm:grid-cols-2 gap-2">
        <label className="block"><span className="text-[12px] text-slate-600">Qué es</span>
          <select {...campo('tipo')} className={`${INPUT} mt-1`}>
            <option value="">— Elegir —</option>{Object.entries(TIPOS_CLIENTE).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select></label>
        <label className="block"><span className="text-[12px] text-slate-600">Ventas al mes (aprox.)</span>
          <input {...campo('ventas')} inputMode="numeric" placeholder="$ 3.000.000" className={`${INPUT} mt-1`} /></label>
        <label className="block"><span className="text-[12px] text-slate-600">Trabajadores</span>
          <input {...campo('trabajadores')} inputMode="numeric" placeholder="0" className={`${INPUT} mt-1`} /></label>
        <label className="block"><span className="text-[12px] text-slate-600">Urgencia</span>
          <select {...campo('urgencia')} className={`${INPUT} mt-1`}>
            <option value="">—</option>{Object.entries(URGENCIAS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select></label>
        <label className="block"><span className="text-[12px] text-slate-600">Valor mensual estimado (neto)</span>
          <input {...campo('valorEstimado')} inputMode="numeric" placeholder={sugerido?.neto ? String(sugerido.neto) : '$'} className={`${INPUT} mt-1`} /></label>
        <label className="block"><span className="text-[12px] text-slate-600">Referido por</span>
          <input {...campo('referidoPor')} placeholder="Nombre de quien lo recomendó" className={`${INPUT} mt-1`} /></label>
        <label className="block sm:col-span-2"><span className="text-[12px] text-slate-600">Campaña</span>
          <input {...campo('campana')} placeholder="Ej: Meta · renta 2027" className={`${INPUT} mt-1`} /></label>
      </div>
      {sugerido && (
        <div className="mt-2 text-[12px] bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-2">
          <p className="text-slate-900"><b>Plan sugerido:</b> {sugerido.plan}{sugerido.tramo ? ` tramo ${sugerido.tramo}` : ''}{sugerido.neto ? ` · ${pesos(sugerido.neto)} neto/mes` : ''} {sugerido.extra || ''}</p>
          <p className="text-slate-600">{sugerido.motivo}</p>
          {sugerido.neto && !f.valorEstimado && (
            <button className={`${BTN_CHICO} mt-1`} onClick={() => { setF((x) => ({ ...x, valorEstimado: String(sugerido.neto) })); }}>Usar como valor estimado</button>
          )}
        </div>
      )}
      <div className="mt-2 flex justify-end">
        <button onClick={() => guardar()} disabled={guardando || sinMigracion} className={BTN_VERDE}>{guardando && <Loader2 size={13} className="animate-spin" />} Guardar venta</button>
      </div>
    </section>
  );
}
