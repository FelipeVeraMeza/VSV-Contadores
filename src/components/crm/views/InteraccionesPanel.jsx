// =====================================================================
// INTERACCIONES · todo lo que pasó con clientes y prospectos · 19-10-2026
// ---------------------------------------------------------------------
// Era una maqueta (Fase 0): clientes inventados, nada se guardaba y un aviso
// «en construcción». Ahora es el historial REAL, de lo más nuevo a lo más
// viejo y agrupado por día: WhatsApp (por conversación y día), correos
// masivos, facturas enviadas, reuniones, notas, tickets, llamadas y cambios
// de etapa de prospectos. Servidor: src/controllers/interacciones.controllers.js.
//
// Tocar un nombre filtra el historial a esa empresa o persona; «Ver ficha»
// la abre. «Registrar» guarda llamadas y notas donde ya se leían: en la
// ficha del cliente o del prospecto.
// =====================================================================
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence } from 'framer-motion';
import {
  Search, X, Loader2, MessageCircle, Mail, FileText, Calendar, Phone, StickyNote, Ticket, Milestone,
  ArrowRightLeft, Plus, Check, Building2, User, ExternalLink, AlertTriangle, ListChecks,
} from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { interaccionesApi, destinosInteraccionApi, registrarInteraccionApi } from '@/services/crmService';
import { hoyChile } from '@/lib/hoyChile';
import { FILTROS, agruparPorDia, horaDe, juntarPaginas, resumenItem } from '@/lib/interacciones';
import { BTN, inputCls } from '@/components/admin/AdminUI';
import PersonaDetailDrawer from '../modals/PersonaDetailDrawer';

const getSessionId = () => { try { return JSON.parse(localStorage.getItem('user') || '{}').sessionId; } catch { return null; } };

async function leer(res) {
  const d = await res.json().catch(() => ({}));
  if (!res.ok || d?.success === false) throw new Error(d?.message || `Error ${res.status}`);
  return d;
}

const ICONO = {
  whatsapp: MessageCircle, campana: Mail, correo: Mail, facturas: FileText, reunion: Calendar,
  llamada: Phone, nota: StickyNote, ticket: Ticket, etapa: Milestone, cambio: ArrowRightLeft, accion: ListChecks,
};
const TONO = {
  emerald: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  sky: 'bg-sky-50 text-sky-700 ring-sky-200',
  violet: 'bg-violet-50 text-violet-700 ring-violet-200',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  rose: 'bg-rose-50 text-rose-700 ring-rose-200',
  slate: 'bg-slate-100 text-slate-600 ring-slate-200',
};

// ── Registrar una llamada o una nota ─────────────────────────────────────
function Registrar({ tipoInicial, destinoInicial, onCerrar, onGuardado }) {
  const [tipo, setTipo] = useState(tipoInicial || 'llamada');
  const [destino, setDestino] = useState(destinoInicial || null);   // { tipo: 'empresa'|'persona', id, nombre }
  const [q, setQ] = useState('');
  const [opciones, setOpciones] = useState({ empresas: [], personas: [] });
  const [buscando, setBuscando] = useState(false);
  const [texto, setTexto] = useState('');
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (destino || q.trim().length < 2) { setOpciones({ empresas: [], personas: [] }); return undefined; }
    const t = setTimeout(async () => {
      setBuscando(true);
      try { const d = await leer(await destinosInteraccionApi(getSessionId(), q.trim())); setOpciones({ empresas: d.empresas || [], personas: d.personas || [] }); }
      catch { setOpciones({ empresas: [], personas: [] }); }
      finally { setBuscando(false); }
    }, 250);
    return () => clearTimeout(t);
  }, [q, destino]);

  const guardar = async () => {
    if (!destino) return toast({ variant: 'destructive', title: 'Elige a quién corresponde' });
    if (!texto.trim()) return toast({ variant: 'destructive', title: tipo === 'llamada' ? 'Escribe de qué se habló' : 'La nota está vacía' });
    setGuardando(true);
    try {
      await leer(await registrarInteraccionApi(getSessionId(), {
        tipo, texto: texto.trim(), [destino.tipo === 'empresa' ? 'empresaId' : 'personaId']: destino.id,
      }));
      toast({ title: tipo === 'llamada' ? 'Llamada registrada' : 'Nota guardada', description: `${destino.nombre}. También queda en su ficha.` });
      onGuardado();
    } catch (e) {
      toast({ variant: 'destructive', title: 'No se pudo registrar', description: e.message });
    } finally { setGuardando(false); }
  };
  const nada = !buscando && q.trim().length >= 2 && !opciones.empresas.length && !opciones.personas.length;

  return (
    <section className="rounded-xl border border-emerald-200 bg-white p-3" onKeyDown={(e) => { if (e.key === 'Escape') onCerrar(); }}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-md border border-[#e5ddd0] bg-white p-0.5" role="group" aria-label="Qué registrar">
          {[['llamada', Phone, 'Llamada'], ['nota', StickyNote, 'Nota']].map(([id, Ic, t]) => (
            <button key={id} onClick={() => setTipo(id)} className={`inline-flex h-7 items-center gap-1.5 rounded px-2.5 text-xs ${tipo === id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'}`}>
              <Ic size={13} /> {t}
            </button>
          ))}
        </div>
        <div className="relative min-w-0 flex-1">
          {destino ? (
            <span className="flex h-8 items-center gap-2 rounded-md border border-[#e5ddd0] bg-slate-50 px-2.5 text-[13px] text-slate-800">
              {destino.tipo === 'empresa' ? <Building2 size={13} className="text-slate-400" /> : <User size={13} className="text-slate-400" />}
              <span className="truncate">{destino.nombre}</span>
              <button onClick={() => { setDestino(null); setQ(''); }} className="ml-auto text-slate-400 hover:text-slate-700" aria-label="Cambiar"><X size={13} /></button>
            </span>
          ) : (
            <>
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="¿Con quién? Cliente o prospecto" className={`${inputCls} pl-8`} />
              {(opciones.empresas.length > 0 || opciones.personas.length > 0 || buscando || nada) && (
                <div className="absolute left-0 right-0 top-9 z-20 max-h-64 overflow-y-auto rounded-md border border-[#e5ddd0] bg-white py-1 shadow-lg">
                  {buscando && <p className="px-3 py-2 text-xs text-slate-400">Buscando…</p>}
                  {nada && <p className="px-3 py-2 text-xs text-slate-400">Nadie con ese nombre.</p>}
                  {opciones.empresas.map((e) => (
                    <button key={e.id} onClick={() => setDestino({ tipo: 'empresa', id: e.id, nombre: e.nombre })} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] hover:bg-slate-50">
                      <Building2 size={13} className="shrink-0 text-slate-400" /><span className="truncate">{e.nombre}</span>
                      <span className="ml-auto shrink-0 text-[11px] text-slate-400">{e.activo ? 'cliente' : 'cliente inactivo'}</span>
                    </button>
                  ))}
                  {opciones.personas.map((p) => (
                    <button key={p.id} onClick={() => setDestino({ tipo: 'persona', id: p.id, nombre: p.nombre })} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] hover:bg-slate-50">
                      <User size={13} className="shrink-0 text-slate-400" /><span className="truncate">{p.nombre}</span>
                      <span className="ml-auto shrink-0 truncate text-[11px] text-slate-400">{p.empresa || 'prospecto'}</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
      <textarea value={texto} onChange={(e) => setTexto(e.target.value.slice(0, 5000))} rows={3}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) guardar(); }}
        placeholder={tipo === 'llamada' ? 'De qué se habló, qué quedó pendiente…' : 'Nota interna…'}
        className="mt-2 w-full resize-y rounded-md border border-[#e5ddd0] bg-white px-2.5 py-2 text-[13px] text-slate-800 outline-none placeholder:text-slate-400 focus:border-slate-400" />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="text-[11px] text-slate-400">Queda en la ficha {destino?.tipo === 'persona' ? 'del prospecto' : 'del cliente'} · Ctrl+Enter guarda</span>
        <span className="flex-1" />
        <button onClick={onCerrar} className={BTN.secundario}>Cancelar</button>
        <button disabled={guardando} onClick={guardar} className={BTN.guardar}>{guardando ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} {tipo === 'llamada' ? 'Registrar llamada' : 'Guardar nota'}</button>
      </div>
    </section>
  );
}

// ── Una interacción ─────────────────────────────────────────────────────
function Fila({ it, onFiltrar, onFicha }) {
  const r = resumenItem(it);
  const Icono = ICONO[it.tipo] || StickyNote;
  const [abierta, setAbierta] = useState(false);
  const largo = (r.cita || '').length > 180 || Boolean(r.extraTexto);
  return (
    <div className="grid grid-cols-[2.75rem_1.75rem_minmax(0,1fr)] gap-x-2 border-b border-slate-100 px-3 py-2.5 last:border-0 hover:bg-slate-50/60 sm:grid-cols-[3rem_2rem_minmax(0,1fr)_auto] sm:px-4">
      <span className="pt-0.5 text-[11px] tabular-nums text-slate-400">{horaDe(it.fecha)}</span>
      <span className={`flex h-7 w-7 items-center justify-center rounded-md ring-1 ring-inset ${TONO[r.tono]}`}><Icono size={14} /></span>
      <div className="min-w-0">
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
          {it.persona?.id || it.empresa?.id ? (
            <>
              {it.persona?.nombre && (
                <button onClick={() => it.persona.id && onFiltrar({ tipo: 'persona', id: it.persona.id, nombre: it.persona.nombre })}
                  className={`max-w-full truncate text-[13px] font-medium text-slate-900 ${it.persona.id ? 'hover:underline' : 'cursor-default'}`} title={it.persona.id ? 'Ver solo lo de esta persona' : ''}>{it.persona.nombre}</button>
              )}
              {it.persona?.nombre && it.empresa?.nombre && <span className="text-slate-300">·</span>}
              {it.empresa?.nombre && (
                <button onClick={() => onFiltrar({ tipo: 'empresa', id: it.empresa.id, nombre: it.empresa.nombre })}
                  className={`max-w-full truncate text-[13px] hover:underline ${it.persona?.nombre ? 'text-slate-500' : 'font-medium text-slate-900'}`} title="Ver solo lo de esta empresa">{it.empresa.nombre}</button>
              )}
            </>
          ) : <span className="truncate text-[13px] font-medium text-slate-900">{r.titulo}</span>}
          <span className={`rounded px-1.5 py-px text-[10px] ring-1 ring-inset ${TONO[r.tono]}`}>{r.etiqueta}</span>
          {r.alerta && <AlertTriangle size={12} className="text-rose-600" />}
        </div>
        {r.detalle && <p className={`text-xs ${r.alerta ? 'text-rose-700' : 'text-slate-500'}`}>{r.detalle}</p>}
        {r.cita && (
          <p className={`mt-0.5 whitespace-pre-line text-[13px] text-slate-700 ${abierta ? '' : 'line-clamp-2'}`}>
            {it.tipo === 'whatsapp' ? `«${r.cita}»` : r.cita}
          </p>
        )}
        {abierta && r.extraTexto && <p className="mt-1 whitespace-pre-line rounded-md bg-slate-50 px-2 py-1.5 text-xs text-slate-600">{r.extraTexto}</p>}
        {largo && <button onClick={() => setAbierta((v) => !v)} className="text-[11px] text-slate-400 hover:text-slate-700">{abierta ? 'Ver menos' : 'Ver más'}</button>}
        {/* En el celular, autor y acciones van abajo */}
        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-400 sm:hidden">
          {it.autor && <span>por {it.autor}</span>}
          <Acciones it={it} onFicha={onFicha} />
        </div>
      </div>
      <div className="hidden flex-col items-end gap-1 pl-2 text-right sm:flex">
        {it.autor && <span className="max-w-[10rem] truncate text-[11px] text-slate-400" title={it.autor}>{it.autor}</span>}
        <Acciones it={it} onFicha={onFicha} />
      </div>
    </div>
  );
}

const Acciones = ({ it, onFicha }) => {
  const navigate = useNavigate();
  const enlace = 'inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-900';
  if (it.tipo === 'whatsapp') return <button onClick={() => navigate('/comunicaciones?sub=whatsapp')} className={enlace}><ExternalLink size={11} /> Abrir chat</button>;
  if (it.persona?.id) return <button onClick={() => onFicha({ tipo: 'persona', id: it.persona.id })} className={enlace}><ExternalLink size={11} /> Ver ficha</button>;
  if (it.empresa?.id) return <button onClick={() => onFicha({ tipo: 'empresa', id: it.empresa.id })} className={enlace}><ExternalLink size={11} /> Ver ficha</button>;
  return null;
};

// ── El panel ────────────────────────────────────────────────────────────
export default function InteraccionesPanel() {
  const navigate = useNavigate();
  const [filtro, setFiltro] = useState('');
  const [q, setQ] = useState('');
  const [buscar, setBuscar] = useState('');
  const [quien, setQuien] = useState(null);          // { tipo, id, nombre }: el historial de uno solo
  const [items, setItems] = useState([]);
  const [siguiente, setSiguiente] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [masCargando, setMasCargando] = useState(false);
  const [error, setError] = useState(null);
  const [registrando, setRegistrando] = useState(null);   // 'llamada' | 'nota' | null
  const [personaAbierta, setPersonaAbierta] = useState(null);
  const pedido = useRef(0);

  useEffect(() => { const t = setTimeout(() => setBuscar(q.trim()), 350); return () => clearTimeout(t); }, [q]);

  const params = useMemo(() => ({
    tipo: filtro, q: buscar,
    empresaId: quien?.tipo === 'empresa' ? quien.id : '', personaId: quien?.tipo === 'persona' ? quien.id : '',
  }), [filtro, buscar, quien]);

  const cargar = useCallback(async () => {
    const n = ++pedido.current;   // si cambian los filtros a mitad, gana el último
    setCargando(true); setError(null);
    try {
      const d = await leer(await interaccionesApi(getSessionId(), params));
      if (n !== pedido.current) return;
      setItems(d.items || []); setSiguiente(d.siguiente || null);
    } catch (e) { if (n === pedido.current) setError(e.message); }
    finally { if (n === pedido.current) setCargando(false); }
  }, [params]);
  useEffect(() => { cargar(); }, [cargar]);

  const cargarMas = async () => {
    if (!siguiente) return;
    setMasCargando(true);
    try {
      const d = await leer(await interaccionesApi(getSessionId(), { ...params, antes: siguiente }));
      setItems((prev) => juntarPaginas(prev, d.items || [])); setSiguiente(d.siguiente || null);
    } catch (e) { toast({ variant: 'destructive', title: 'No se pudo cargar más', description: e.message }); }
    finally { setMasCargando(false); }
  };

  const abrirFicha = ({ tipo, id }) => {
    if (tipo === 'persona') setPersonaAbierta(id);
    else navigate(`/CRM?sub=list&empresa=${id}`);
  };
  const grupos = agruparPorDia(items, hoyChile());
  const filtrando = Boolean(filtro || buscar || quien);

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto p-px">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#efe8dd] bg-white px-4 py-3">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold text-slate-900">Interacciones</h1>
          <p className="text-xs text-slate-500">Todo lo que pasó con clientes y prospectos: WhatsApp, correos, facturas, reuniones, notas y llamadas.</p>
        </div>
        {!registrando && (
          <div className="flex gap-2">
            <button onClick={() => setRegistrando('llamada')} className={BTN.secundario}><Phone size={13} /> Registrar llamada</button>
            <button onClick={() => setRegistrando('nota')} className={BTN.primario}><Plus size={13} /> Nota</button>
          </div>
        )}
      </div>

      {registrando && (
        <Registrar tipoInicial={registrando}
          destinoInicial={quien ? { tipo: quien.tipo, id: quien.id, nombre: quien.nombre } : null}
          onCerrar={() => setRegistrando(null)}
          onGuardado={() => { setRegistrando(null); cargar(); }} />
      )}

      <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
        <div className="relative min-w-0 lg:w-72">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setQ(''); }}
            placeholder="Buscar nombre, empresa o texto" className={`${inputCls} pl-8`} />
          {q && <button onClick={() => setQ('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700" aria-label="Limpiar"><X size={13} /></button>}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {FILTROS.map((f) => (
            <button key={f.id || 'todo'} onClick={() => setFiltro(f.id)}
              className={`h-7 rounded-md px-2.5 text-xs ${filtro === f.id ? 'bg-slate-900 text-white' : 'border border-[#e5ddd0] bg-white text-slate-600 hover:bg-slate-50'}`}>{f.nombre}</button>
          ))}
        </div>
        {quien && (
          <span className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-md bg-emerald-50 px-2.5 text-xs text-emerald-800 ring-1 ring-inset ring-emerald-200">
            {quien.tipo === 'empresa' ? <Building2 size={12} /> : <User size={12} />}
            <span className="truncate">Solo {quien.nombre}</span>
            <button onClick={() => setQuien(null)} className="text-emerald-700 hover:text-emerald-950" aria-label="Quitar"><X size={12} /></button>
          </span>
        )}
      </div>

      <section className="rounded-xl border border-[#efe8dd] bg-white">
        {cargando && <div className="flex justify-center py-12 text-slate-400"><Loader2 className="animate-spin" /></div>}
        {!cargando && error && (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <AlertTriangle size={20} className="text-amber-500" />
            <p className="text-xs text-slate-500">{error}</p>
            <button onClick={cargar} className={BTN.secundario}>Reintentar</button>
          </div>
        )}
        {!cargando && !error && items.length === 0 && (
          <p className="px-4 py-12 text-center text-sm text-slate-500">{filtrando ? 'Nada coincide con los filtros.' : 'Todavía no hay interacciones registradas.'}</p>
        )}
        {!cargando && !error && grupos.map((g) => (
          <div key={g.dia}>
            <div className="sticky top-0 z-10 flex items-baseline gap-2 border-b border-slate-100 bg-[#faf8f5] px-4 py-1.5">
              <span className="text-xs font-medium text-slate-700">{g.etiqueta}</span>
              <span className="text-[11px] tabular-nums text-slate-400">{g.items.length}</span>
            </div>
            {g.items.map((it) => <Fila key={it.id} it={it} onFiltrar={setQuien} onFicha={abrirFicha} />)}
          </div>
        ))}
        {!cargando && siguiente && (
          <div className="border-t border-slate-100 p-2 text-center">
            <button disabled={masCargando} onClick={cargarMas} className={BTN.secundario}>{masCargando ? <Loader2 size={13} className="animate-spin" /> : null} Cargar más antiguas</button>
          </div>
        )}
      </section>

      <AnimatePresence>
        {personaAbierta && <PersonaDetailDrawer personaId={personaAbierta} onClose={() => setPersonaAbierta(null)} onChanged={cargar} />}
      </AnimatePresence>
    </div>
  );
}
