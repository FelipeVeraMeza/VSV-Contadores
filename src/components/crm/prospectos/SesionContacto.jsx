// =============================================================================
// MODO «UNO TRAS OTRO» · 08-12-2026 (#4, #5, #6, #7, #68)
// -----------------------------------------------------------------------------
// Para trabajar los 81 sin volver a la lista: se ve UN prospecto con lo que se
// sabe de él y el mensaje ya escrito; se abre WhatsApp (o se llama), se marca
// qué pasó con un botón y aparece el siguiente.
//
// El mensaje lo manda la persona desde su WhatsApp (wa.me), no el sistema: el
// tope de 25 al día es para no mandar en ráfaga desde un número personal.
// Teclas: 1-5 resultado · S saltar · Esc salir.
// =============================================================================
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, MessageCircle, Phone, SkipForward, Loader2, ChevronLeft, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { registrarIntentoApi, cupoWhatsappApi } from '@/services/prospectosService';
import { formatearTelefono, necesidadVisible, pareceApodo, temperatura, TOPE_REACTIVACION_DIA, leerIntento, RESULTADOS } from '@/lib/embudoProspectos';
import { mensajeReactivacion } from '@/lib/plantillasProspecto';
import { numeroParaWhatsapp } from '@/lib/whatsapp';
import { Avatar, EtapaChip, TempChip, Opciones, BTN, BTN_VERDE, INPUT, PROXIMOS, hace } from './piezas';

const ATAJOS = [
  ['respondio', 'Respondió', '1'], ['no_contesta', 'No contesta', '2'], ['enviado', 'Solo envié el mensaje', '3'],
  ['agendado', 'Agendó reunión', '4'], ['no_interesa', 'No le interesa', '5'],
];
const PROX = { respondio: 'manana', no_contesta: '3d', enviado: '3d', agendado: '3d' };

const primerNombreUsuario = () => {
  try {
    const n = String(JSON.parse(localStorage.getItem('user') || '{}').nombre || '').trim().split(/\s+/)[0] || '';
    return n ? n.charAt(0).toUpperCase() + n.slice(1).toLowerCase() : 'el equipo';
  } catch { return 'el equipo'; }
};

export default function SesionContacto({ cola, sessionId, hoy, titulo = 'Uno tras otro', onCerrar, onCambio, onPerder, onAbrirFicha }) {
  const [i, setI] = useState(0);
  const [hechos, setHechos] = useState({});      // id → resultado
  const [canal, setCanal] = useState('whatsapp');
  const [texto, setTexto] = useState('');
  const [proximo, setProximo] = useState('3d');
  const [nota, setNota] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [cupo, setCupo] = useState(null);
  const quien = useMemo(primerNombreUsuario, []);
  const p = cola[i] || null;

  useEffect(() => { cupoWhatsappApi(sessionId).then(setCupo).catch(() => {}); }, [sessionId]);
  useEffect(() => {
    if (!p) return;
    setTexto(mensajeReactivacion(p, quien));
    setNota(''); setProximo('3d'); setCanal('whatsapp');
  }, [p, quien]);

  const siguiente = useCallback(() => setI((x) => Math.min(cola.length, x + 1)), [cola.length]);
  const sinCupo = cupo && cupo.usados >= (cupo.tope || TOPE_REACTIVACION_DIA);
  const tel = p ? (p.telefonos || [])[0] : null;
  const wa = tel ? numeroParaWhatsapp(tel) : null;

  const abrirWhatsapp = () => {
    if (!wa || sinCupo) return;
    setCanal('whatsapp');
    window.open(`https://wa.me/${wa}?text=${encodeURIComponent(texto)}`, '_blank', 'noopener,noreferrer');
  };

  const marcar = useCallback(async (resultado) => {
    if (!p || guardando) return;
    if (canal === 'whatsapp' && sinCupo) {
      toast({ variant: 'destructive', title: 'Tope de hoy', description: `Ya van ${cupo.usados} WhatsApp hoy. Sigue mañana o registra llamadas.` });
      return;
    }
    setGuardando(true);
    try {
      const cierra = resultado === 'no_interesa';
      const d = await registrarIntentoApi(sessionId, p.id, {
        canal, resultado, proximo: cierra ? null : (PROX[resultado] && proximo === '3d' ? PROX[resultado] : proximo), nota,
      });
      if (d.cupo) setCupo((c) => ({ ...(c || {}), usados: d.cupo.usados, tope: d.cupo.tope }));
      setHechos((h) => ({ ...h, [p.id]: resultado }));
      onCambio?.();
      if (cierra) onPerder?.(p, d.proponerPerder || 'Solo consultaba');
      siguiente();
    } catch (e) {
      toast({ variant: 'destructive', title: e.datos?.tope ? 'Tope de hoy' : 'No se registró', description: e.message });
    }
    setGuardando(false);
  }, [p, guardando, canal, sinCupo, cupo, sessionId, proximo, nota, onCambio, onPerder, siguiente]);

  useEffect(() => {
    const k = (e) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target?.tagName)) return;
      if (e.key === 'Escape') onCerrar?.();
      const a = ATAJOS.find(([, , t]) => t === e.key);
      if (a) marcar(a[0]);
      if (e.key.toLowerCase() === 's') siguiente();
    };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [marcar, siguiente, onCerrar]);

  const hechosN = Object.keys(hechos).length;
  const ultimo = p?.ultimoIntento ? leerIntento(p.ultimoIntento) : null;

  return createPortal(
    <div className="fixed inset-0 z-[140] bg-[#f7f3ec] flex flex-col" role="dialog" aria-modal="true" aria-label={titulo}>
      {/* Barra */}
      <div className="flex items-center gap-3 px-4 py-2.5 bg-white border-b border-[#efe8dd]">
        <button onClick={onCerrar} className={BTN} aria-label="Salir"><X size={14} /> Salir</button>
        <div className="min-w-0">
          <p className="text-[14px] font-semibold text-slate-900">{titulo}</p>
          <p className="text-[12px] text-slate-500">{Math.min(i + 1, cola.length)} de {cola.length} · {hechosN} registrado{hechosN === 1 ? '' : 's'}</p>
        </div>
        <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden mx-2 hidden sm:block">
          <div className="h-full bg-[#199b4d] rounded-full transition-all" style={{ width: `${cola.length ? (i / cola.length) * 100 : 0}%` }} />
        </div>
        {cupo && (
          <span title="WhatsApp registrados hoy por ti. El tope evita que WhatsApp bloquee el número."
            className={`text-[12px] tabular-nums px-2 py-1 rounded-md border ${sinCupo ? 'bg-rose-50 border-rose-200 text-rose-700' : 'bg-white border-[#efe8dd] text-slate-600'}`}>
            WhatsApp hoy: {cupo.usados}/{cupo.tope}
          </span>
        )}
      </div>

      {!p ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-3 text-center px-6">
          <CheckCircle2 size={40} className="text-[#199b4d]" />
          <p className="text-[16px] font-semibold text-slate-900">Terminaste la lista</p>
          <p className="text-[13px] text-slate-500">{hechosN} contacto{hechosN === 1 ? '' : 's'} registrado{hechosN === 1 ? '' : 's'}. Cada uno quedó con su próximo paso.</p>
          <button onClick={onCerrar} className={BTN_VERDE}>Volver a Prospectos</button>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto">
          <div className="max-w-3xl mx-auto p-4 grid gap-3">
            {/* Quién es */}
            <div className="bg-white rounded-xl border border-[#efe8dd] p-4">
              <div className="flex items-start gap-3">
                <Avatar nombre={p.nombreCompleto} clave={p.id} tam={44} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <button onClick={() => onAbrirFicha?.(p)} className="text-[17px] font-semibold text-slate-900 hover:underline text-left">
                      {p.nombreCompleto || '(sin nombre)'}
                    </button>
                    <EtapaChip etapa={p.etapa} />
                    <TempChip t={temperatura({ ultimaRespuestaAt: p.ultimaRespuestaAt, etapa: p.etapa, creadoAt: p.createdAt }, hoy)} />
                    {pareceApodo(p.nombreCompleto) && <span className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-1.5 py-0.5">Falta el nombre real</span>}
                  </div>
                  <p className="text-[13px] text-slate-600 mt-0.5 tabular-nums">{tel ? formatearTelefono(tel) : 'Sin teléfono'}{p.correos?.[0] ? ` · ${p.correos[0]}` : ''}</p>
                  {!p.consentimiento && (
                    <p className="mt-1 text-[12px] text-rose-700 inline-flex items-center gap-1"><AlertTriangle size={12} /> Pidió no ser contactado</p>
                  )}
                </div>
              </div>
              <dl className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-[13px]">
                <div><dt className="text-[11px] text-slate-500">Qué necesita</dt>
                  <dd className="text-slate-800">{necesidadVisible(p) || (p.servicios || []).join(', ') || <span className="text-amber-700">Falta: no se sabe todavía</span>}</dd></div>
                <div><dt className="text-[11px] text-slate-500">Última vez que escribió</dt>
                  <dd className="text-slate-800">{p.ultimaRespuestaAt ? `${hace(p.ultimaRespuestaAt)}` : 'Nunca escribió por WhatsApp'}
                    {p.respondioSinAtender && <span className="ml-1 text-[11px] text-rose-700 font-medium">· nadie le contestó</span>}</dd></div>
                {p.ultimoTexto && (
                  <div className="sm:col-span-2"><dt className="text-[11px] text-slate-500">Su último mensaje</dt>
                    <dd className="text-slate-800 bg-slate-50 border border-[#efe8dd] rounded-lg px-2.5 py-1.5 mt-0.5 line-clamp-3">«{p.ultimoTexto}»</dd></div>
                )}
                {(p.ultimaNota || ultimo) && (
                  <div className="sm:col-span-2"><dt className="text-[11px] text-slate-500">Lo último que se hizo</dt>
                    <dd className="text-slate-700">{ultimo ? `${RESULTADOS[ultimo.resultado] || 'Contacto'} ${hace(p.ultimoIntentoAt)}` : ''}{ultimo && p.ultimaNota ? ' · ' : ''}{p.ultimaNota || ''}</dd></div>
                )}
              </dl>
            </div>

            {/* El mensaje */}
            <div className="bg-white rounded-xl border border-[#efe8dd] p-4">
              <p className="text-[12px] font-medium text-slate-600 mb-1.5">Mensaje (puedes editarlo)</p>
              <textarea rows={4} value={texto} onChange={(e) => setTexto(e.target.value)} className={`${INPUT} resize-none text-[14px] leading-relaxed`} />
              <div className="mt-2 flex flex-wrap gap-2">
                <button onClick={abrirWhatsapp} disabled={!wa || sinCupo || !p.consentimiento} className={BTN_VERDE}>
                  <MessageCircle size={14} /> Abrir WhatsApp con este mensaje
                </button>
                {tel && (
                  <a href={`tel:+${String(tel).replace(/\D/g, '')}`} onClick={() => setCanal('llamada')} className={BTN}>
                    <Phone size={14} /> Llamar
                  </a>
                )}
                {!wa && tel && <span className="text-[12px] text-slate-500 self-center">Este número no sirve para WhatsApp.</span>}
              </div>
            </div>

            {/* Qué pasó */}
            <div className="bg-white rounded-xl border border-[#efe8dd] p-4">
              <div className="flex items-center gap-2 mb-2">
                <p className="text-[12px] font-medium text-slate-600">Qué pasó por</p>
                <Opciones chico opciones={[['whatsapp', 'WhatsApp'], ['llamada', 'Llamada'], ['correo', 'Correo']]} valor={canal} onCambio={setCanal} />
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {ATAJOS.map(([k, t, tecla]) => (
                  <button key={k} onClick={() => marcar(k)} disabled={guardando}
                    className={`h-12 rounded-lg border text-[13px] font-medium px-2 leading-tight transition-colors disabled:opacity-50 ${k === 'no_interesa'
                      ? 'border-rose-200 text-rose-700 hover:bg-rose-50' : k === 'respondio' || k === 'agendado'
                        ? 'border-emerald-300 text-emerald-800 hover:bg-emerald-50' : 'border-[#e5ddd0] text-slate-700 hover:bg-slate-50'}`}>
                    {t} <span className="block text-[10px] text-slate-400 font-normal">tecla {tecla}</span>
                  </button>
                ))}
              </div>
              <div className="mt-3 grid gap-2 sm:grid-cols-[auto,1fr] items-center">
                <p className="text-[12px] font-medium text-slate-600">Volver a contactar</p>
                <Opciones chico opciones={PROXIMOS} valor={proximo} onCambio={setProximo} />
                <p className="text-[12px] font-medium text-slate-600">Nota</p>
                <input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Opcional: lo que dijo" className={INPUT} />
              </div>
              <div className="mt-3 flex items-center gap-2">
                <button onClick={() => setI((x) => Math.max(0, x - 1))} disabled={i === 0} className={BTN}><ChevronLeft size={14} /> Anterior</button>
                <button onClick={siguiente} className={BTN}><SkipForward size={14} /> Saltar (S)</button>
                {guardando && <Loader2 size={16} className="animate-spin text-slate-400" />}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body);
}
