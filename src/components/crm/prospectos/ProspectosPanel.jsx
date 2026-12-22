// =============================================================================
// PROSPECTOS · el tablero de venta · 08-12-2026
// -----------------------------------------------------------------------------
// Reemplaza a PersonasPanel en la pestaña Prospectos (docs/prospectos-
// requerimientos.md). Lo que cambia para quien vende:
//   · Pestañas de EMBUDO (Nuevo → Negociando, Ganados, Perdidos) en vez de los
//     estados técnicos; Activo e Inactivo eran clientes (#22).
//   · Arriba, lo que importa hoy: para hoy, respondieron, atrasados, propuestas (#23).
//   · «Para revivir» y el modo «uno tras otro» (#1, #4).
//   · La lista agrupada por cuándo contactar, filas compactas, teléfono con
//     formato, qué necesita de verdad, última interacción y temperatura.
//   · Lote coherente: etapa, reasignar, reprogramar, perder con motivo (#42).
//   · En el celular, tarjetas (#43). Kanban (#39). Resultados (#75–#79).
// =============================================================================
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import {
  Search, Loader2, RefreshCw, Users, PlayCircle, CalendarClock, List, Kanban, BarChart3, Trash2,
  UserPlus, X, RotateCcw, AlertTriangle, CheckCircle2, Flame, MessageCircle, Sparkles, Building2,
} from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { tableroProspectosApi, editarLoteApi, revivirProspectosApi, repartirAtrasadosApi } from '@/services/prospectosService';
import { actualizarPersonaApi, eliminarPersonaApi, getCatalogosApi } from '@/services/personaService';
import {
  ETAPAS_ABIERTAS, grupoContacto, GRUPOS_CONTACTO, necesidadVisible, pareceApodo, temperatura, resumen,
  paraRevivir, leerMotivo, proponerPerdida, leerIntento, RESULTADOS, TEMPERATURAS,
} from '@/lib/embudoProspectos';
import { mensajeReactivacion } from '@/lib/plantillasProspecto';
import { numeroParaWhatsapp } from '@/lib/whatsapp';
import PersonaDetailDrawer from '../modals/PersonaDetailDrawer';
import ConvertirClienteModal from '../modals/ConvertirClienteModal';
import ProspectosWhatsapp from '../views/ProspectosWhatsapp';
import RegistrarContacto from './RegistrarContacto';
import PerderModal from './PerderModal';
import SesionContacto from './SesionContacto';
import VistaKanban from './VistaKanban';
import ResultadosProspectos from './ResultadosProspectos';
import CrearRapido from './CrearRapido';
import PapeleraModal from './PapeleraModal';
import { Avatar, EtapaChip, TempChip, Contacto, BTN, BTN_VERDE, BTN_CHICO, pesos, fechaCorta, hace, INPUT, SELECT } from './piezas';

const usuario = () => { try { return JSON.parse(localStorage.getItem('user') || '{}'); } catch { return {}; } };
const pref = (k, d) => { try { return localStorage.getItem(`prospectos.${k}`) || d; } catch { return d; } };
const guardarPref = (k, v) => { try { localStorage.setItem(`prospectos.${k}`, v); } catch { /* */ } };

const ORDENES = { contacto: 'Por fecha de contacto', respuesta: 'Última respuesta', recientes: 'Más nuevos', valor: 'Mayor valor' };
// «MATIAS IGNACIO OLIVOS» → «Matías»… sin inventar tildes: «Matias».
const nombreCorto = (n) => { const x = String(n || '').trim().split(/\s+/)[0] || ''; return x.charAt(0).toUpperCase() + x.slice(1).toLowerCase(); };
const aLocalDia = (v) => (v ? new Date(v).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' }) : '');

function Tarjeta({ titulo, valor, nota, tono = 'neutro', onClick, activo }) {
  const t = { alerta: 'text-rose-700', bien: 'text-[#147a3d]', aviso: 'text-amber-800', neutro: 'text-slate-900' }[tono];
  return (
    <button type="button" onClick={onClick} disabled={!onClick} aria-pressed={activo}
      className={`text-left bg-white rounded-xl border px-3 py-2 transition-colors ${activo ? 'border-[#199b4d] ring-2 ring-[#199b4d]/15' : 'border-[#efe8dd]'} ${onClick ? 'hover:border-slate-300' : 'cursor-default'}`}>
      <p className="text-[12px] text-slate-500">{titulo}</p>
      <p className={`text-[20px] font-semibold tabular-nums leading-tight ${t}`}>{valor}</p>
      {nota && <p className="text-xs text-slate-500 truncate">{nota}</p>}
    </button>
  );
}

/** Qué pasó por última vez: su mensaje, nuestro intento o una nota (#28). */
function UltimaInteraccion({ p }) {
  const items = [
    p.ultimaRespuestaAt && { at: p.ultimaRespuestaAt, t: 'Escribió', clase: p.respondioSinAtender ? 'text-rose-700 font-medium' : 'text-slate-700' },
    p.ultimoIntentoAt && { at: p.ultimoIntentoAt, t: RESULTADOS[leerIntento(p.ultimoIntento)?.resultado] || 'Contacto', clase: 'text-slate-700' },
    p.ultimaNotaAt && { at: p.ultimaNotaAt, t: 'Nota', clase: 'text-slate-700' },
  ].filter(Boolean).sort((a, b) => new Date(b.at) - new Date(a.at));
  const u = items[0];
  if (!u) return <span className="text-[12px] text-slate-400">Sin actividad</span>;
  return (
    <span className="block min-w-0">
      <span className={`block text-[12px] truncate ${u.clase}`}>{u.t}{p.respondioSinAtender && u.t === 'Escribió' ? ' · sin respuesta' : ''}</span>
      <span className="block text-xs text-slate-500">{hace(u.at)}</span>
    </span>
  );
}

function CuandoContactar({ p, hoy, onCambiar }) {
  const [editando, setEditando] = useState(false);
  const g = grupoContacto(p.proximoContacto, hoy);
  const tono = { atrasado: 'text-rose-700 bg-rose-50 border-rose-200', hoy: 'text-amber-800 bg-amber-50 border-amber-200', semana: 'text-[#147a3d] bg-emerald-50 border-emerald-200' }[g] || 'text-slate-600 bg-slate-50 border-slate-200';
  if (editando) {
    return <input type="date" autoFocus defaultValue={aLocalDia(p.proximoContacto)} className={`${INPUT} w-36 py-1`}
      onClick={(e) => e.stopPropagation()}
      onBlur={(e) => { setEditando(false); if (e.target.value && e.target.value !== aLocalDia(p.proximoContacto)) onCambiar(e.target.value); }}
      onKeyDown={(e) => { if (e.key === 'Escape') setEditando(false); if (e.key === 'Enter') e.currentTarget.blur(); }} />;
  }
  const dias = p.proximoContacto ? Math.round((new Date(aLocalDia(p.proximoContacto)) - new Date(hoy)) / 86400000) : null;
  return (
    <button type="button" onClick={(e) => { e.stopPropagation(); setEditando(true); }} title="Cambiar cuándo contactarlo"
      className="text-left">
      {p.proximoContacto ? (
        <>
          <span className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[12px] font-medium tabular-nums ${tono}`}>
            <CalendarClock size={12} /> {fechaCorta(p.proximoContacto)}
          </span>
          <span className="block text-xs text-slate-500 mt-0.5">{dias === 0 ? 'hoy' : dias < 0 ? `hace ${-dias} días` : dias === 1 ? 'mañana' : `en ${dias} días`}</span>
        </>
      ) : <span className="text-[12px] text-amber-700">Sin fecha</span>}
    </button>
  );
}

function QueNecesita({ p, onGuardar }) {
  const [editando, setEditando] = useState(false);
  const texto = necesidadVisible(p);
  if (editando) {
    return <input autoFocus defaultValue={texto} className={`${INPUT} py-1`} onClick={(e) => e.stopPropagation()}
      onBlur={(e) => { setEditando(false); const v = e.target.value.trim(); if (v !== texto) onGuardar(v); }}
      onKeyDown={(e) => { if (e.key === 'Escape') setEditando(false); if (e.key === 'Enter') e.currentTarget.blur(); }} />;
  }
  return (
    <button type="button" onClick={(e) => { e.stopPropagation(); setEditando(true); }} title="Escribir qué necesita" className="block w-full text-left min-w-0">
      {(p.servicios || []).length > 0 && (
        <span className="flex flex-wrap gap-1 mb-0.5">{p.servicios.slice(0, 2).map((s) => (
          <span key={s} className="text-xs rounded-md bg-slate-100 text-slate-700 px-1.5 py-0.5">{s}</span>))}
          {p.servicios.length > 2 && <span className="text-xs text-slate-500">+{p.servicios.length - 2}</span>}
        </span>
      )}
      {texto ? <span className="block text-[12px] text-slate-700 line-clamp-2">{texto}</span>
        : !(p.servicios || []).length && <span className="inline-block text-[12px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-1.5 py-0.5">Falta qué necesita</span>}
    </button>
  );
}

export default function ProspectosPanel({ reloadKey = 0 }) {
  const navigate = useNavigate();
  const yo = usuario();
  const sid = yo.sessionId;
  const esAdmin = yo.rol === 'Administrador';
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [pestana, setPestana] = useState('abiertos');
  const [vista, setVista] = useState(() => pref('vista', 'lista'));
  const [orden, setOrden] = useState(() => pref('orden', 'contacto'));
  const [buscar, setBuscar] = useState('');
  const [filtros, setFiltros] = useState({ servicio: '', origen: '', ejecutivo: '', temp: '', solo: '' });
  const [sel, setSel] = useState(new Set());
  const [abierto, setAbierto] = useState(null);
  const [registrar, setRegistrar] = useState(null);
  const [perder, setPerder] = useState(null);
  const [convertir, setConvertir] = useState(null);
  const [sesion, setSesion] = useState(null);
  const [crearRapido, setCrearRapido] = useState(false);
  const [papelera, setPapelera] = useState(false);
  const [ejecutivos, setEjecutivos] = useState([]);
  const [ocupado, setOcupado] = useState(false);
  const [verFiltros, setVerFiltros] = useState(false);   // solo en el celular

  const cargar = useCallback(async () => {
    setCargando(true);
    try { setDatos(await tableroProspectosApi(sid)); }
    catch (e) { toast({ variant: 'destructive', title: 'No se cargaron los prospectos', description: e.message }); }
    setCargando(false);
  }, [sid]);
  useEffect(() => { cargar(); }, [cargar, reloadKey]);
  // Un enlace directo a la ficha: /CRM?sub=prospectos&persona=ID (22-12-2026, el
  // buscador del inicio). El parámetro se quita para que recargar no la reabra.
  const [parametros, setParametros] = useSearchParams();
  const deEnlace = parametros.get('persona');
  useEffect(() => { if (deEnlace) { setAbierto(deEnlace); setParametros({ sub: 'prospectos' }, { replace: true }); } }, [deEnlace, setParametros]);
  useEffect(() => { getCatalogosApi(sid).then((r) => r.json()).then((d) => setEjecutivos(d.ejecutivos || [])).catch(() => {}); }, [sid]);
  useEffect(() => { guardarPref('vista', vista); }, [vista]);
  useEffect(() => { guardarPref('orden', orden); }, [orden]);
  useEffect(() => { setSel(new Set()); }, [pestana, filtros, buscar]);

  const hoy = datos?.hoy || new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
  const todas = useMemo(() => (datos?.personas || []).map((p) => ({
    ...p, temp: temperatura({ ultimaRespuestaAt: p.ultimaRespuestaAt, etapa: p.etapa, creadoAt: p.createdAt }, hoy),
    revivir: paraRevivir(p, hoy),
    proponerPerder: p.estado === 'prospecto' && proponerPerdida({ intentosSinRespuesta: p.intentos14d, primerIntentoAt: p.primerIntentoVentana, ultimaRespuestaAt: p.ultimaRespuestaAt }),
  })), [datos, hoy]);
  const r = useMemo(() => resumen(todas, hoy), [todas, hoy]);
  const variosEjecutivos = useMemo(() => new Set(todas.map((p) => p.ejecutivoId).filter(Boolean)).size > 1, [todas]);
  const opciones = useMemo(() => ({
    servicios: [...new Set(todas.flatMap((p) => p.servicios || []))].sort(),
    origenes: [...new Set(todas.map((p) => p.origen).filter(Boolean))].sort(),
  }), [todas]);

  const contar = (f) => todas.filter(f).length;
  const PESTANAS = [
    ['abiertos', 'Abiertos', contar((p) => ETAPAS_ABIERTAS.includes(p.etapa))],
    ...ETAPAS_ABIERTAS.map((e) => [e, e, contar((p) => p.etapa === e)]),
    ['Ganado', 'Ganados', contar((p) => p.etapa === 'Ganado')],
    ['Perdido', 'Perdidos', contar((p) => p.etapa === 'Perdido')],
    ['revivir', 'Para revivir', contar((p) => p.revivir)],
  ];

  const lista = useMemo(() => {
    const t = buscar.trim().toLowerCase();
    const dig = t.replace(/\D/g, '');
    const filtrada = todas.filter((p) => {
      if (pestana === 'abiertos' && !ETAPAS_ABIERTAS.includes(p.etapa)) return false;
      if (pestana === 'revivir' && !p.revivir) return false;
      if (!['abiertos', 'revivir'].includes(pestana) && p.etapa !== pestana) return false;
      if (filtros.servicio && !(p.servicios || []).includes(filtros.servicio)) return false;
      if (filtros.origen && p.origen !== filtros.origen) return false;
      if (filtros.ejecutivo && (filtros.ejecutivo === 'mios' ? p.ejecutivoId !== yo.id : p.ejecutivoId !== filtros.ejecutivo)) return false;
      if (filtros.temp && p.temp !== filtros.temp) return false;
      if (filtros.solo === 'respondieron' && !p.respondioSinAtender) return false;
      if (filtros.solo === 'hoy' && grupoContacto(p.proximoContacto, hoy) !== 'hoy') return false;
      if (filtros.solo === 'atrasados' && grupoContacto(p.proximoContacto, hoy) !== 'atrasado') return false;
      if (filtros.solo === 'propuestas' && !['Propuesta enviada', 'Negociando'].includes(p.etapa)) return false;
      if (filtros.solo === 'apodos' && !pareceApodo(p.nombreCompleto)) return false;
      if (filtros.solo === 'sinNecesidad' && (necesidadVisible(p) || (p.servicios || []).length)) return false;
      if (filtros.solo === 'proponerPerder' && !p.proponerPerder) return false;
      if (t && !(
        (p.nombreCompleto || '').toLowerCase().includes(t) || (p.rut || '').toLowerCase().includes(t)
        || (p.correos || []).some((c) => c.toLowerCase().includes(t)) || necesidadVisible(p).toLowerCase().includes(t)
        || (dig && (p.telefonos || []).some((x) => String(x).replace(/\D/g, '').includes(dig))))) return false;
      return true;
    });
    const fecha = (v) => (v ? new Date(v).getTime() : null);
    const porOrden = {
      contacto: (a, b) => (fecha(a.proximoContacto) ?? Infinity) - (fecha(b.proximoContacto) ?? Infinity),
      respuesta: (a, b) => (fecha(b.ultimaRespuestaAt) || 0) - (fecha(a.ultimaRespuestaAt) || 0),
      recientes: (a, b) => fecha(b.createdAt) - fecha(a.createdAt),
      valor: (a, b) => (Number(b.valorEstimado) || 0) - (Number(a.valorEstimado) || 0),
    };
    // Primero quien respondió y nadie le contestó: es lo más caliente.
    return filtrada.sort((a, b) => (pestana === 'revivir' ? b.prioridad - a.prioridad
      : (Number(b.respondioSinAtender) - Number(a.respondioSinAtender)) || porOrden[orden](a, b)));
  }, [todas, pestana, filtros, buscar, orden, hoy, yo.id]);

  // Agrupar por cuándo contactar (#32). Solo con ese orden y en etapas abiertas.
  const grupos = useMemo(() => {
    if (orden !== 'contacto' || ['Ganado', 'Perdido'].includes(pestana)) return [[null, null, lista]];
    const orden2 = ['hoy', 'atrasado', 'semana', 'despues', 'sin_fecha'];
    const porG = Object.fromEntries(orden2.map((k) => [k, []]));
    for (const p of lista) porG[grupoContacto(p.proximoContacto, hoy)].push(p);
    return GRUPOS_CONTACTO.filter(([k]) => porG[k].length).map(([k, t]) => [k, t, porG[k]]);
  }, [lista, orden, pestana, hoy]);

  // ---- acciones ---------------------------------------------------------------
  const guardarCampo = async (p, cambios) => {
    try {
      const r2 = await actualizarPersonaApi(sid, p.id, cambios);
      const d = await r2.json();
      if (!r2.ok || !d.success) throw new Error(d.message);
      cargar();
    } catch (e) { toast({ variant: 'destructive', title: 'No se guardó', description: e.message }); }
  };
  const whatsapp = (p) => {
    const wa = numeroParaWhatsapp((p.telefonos || [])[0]);
    if (!wa) return;
    if (!p.consentimiento) { toast({ variant: 'destructive', title: 'No contactar', description: 'Esta persona pidió no ser contactada.' }); return; }
    window.open(`https://wa.me/${wa}?text=${encodeURIComponent(mensajeReactivacion(p, String(yo.nombre || '').split(/\s+/)[0] || 'el equipo'))}`, '_blank', 'noopener,noreferrer');
    setRegistrar({ persona: p, canal: 'whatsapp' });
  };
  const lote = async (fn, okTexto) => {
    setOcupado(true);
    try { await fn([...sel]); toast({ title: okTexto }); setSel(new Set()); cargar(); }
    catch (e) { toast({ variant: 'destructive', title: 'No se aplicó', description: e.message }); }
    setOcupado(false);
  };
  const eliminarSel = () => lote(async (ids) => {
    for (const id of ids) {
      const r2 = await eliminarPersonaApi(sid, id);
      if (!r2.ok) throw new Error('No se pudo enviar a la papelera.');
    }
  }, `${sel.size} enviado(s) a la papelera`);
  const repartir = async () => {
    const n = todas.filter((p) => p.estado === 'prospecto' && grupoContacto(p.proximoContacto, hoy) === 'atrasado').length;
    const porDia = Number(window.prompt(`Hay ${n} atrasados. ¿Cuántos por día hábil quieres contactar?`, '8'));
    if (!porDia) return;
    setOcupado(true);
    try {
      const d = await repartirAtrasadosApi(sid, porDia);
      toast({ title: 'Atrasados repartidos', description: `${d.repartidos} entre el ${String(d.desde).split('-').reverse().join('-')} y el ${String(d.hasta).split('-').reverse().join('-')}, ${d.porDia} por día.` });
      cargar();
    } catch (e) { toast({ variant: 'destructive', title: 'No se repartieron', description: e.message }); }
    setOcupado(false);
  };
  const empezarSesion = (cola, titulo) => {
    const c = cola.filter((p) => p.etapa !== 'Ganado' && p.consentimiento);
    if (!c.length) { toast({ title: 'No hay a quién contactar', description: 'La lista visible está vacía o pidieron no ser contactados.' }); return; }
    setSesion({ cola: c, titulo });
  };

  const indice = abierto ? lista.findIndex((p) => p.id === abierto) : -1;
  const todasMarcadas = lista.length > 0 && lista.every((p) => sel.has(p.id));
  const alternar = (id) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const hayFiltros = Object.values(filtros).some(Boolean) || buscar.trim();
  const selEnPerdidos = [...sel].every((id) => todas.find((p) => p.id === id)?.etapa === 'Perdido');

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3 h-full">
      {/* LO DE HOY (#23) */}
      {/* En el celular, una fila que se desliza; en pantalla grande, la grilla. */}
      <div className="flex sm:grid sm:grid-cols-3 xl:grid-cols-6 gap-2 overflow-x-auto pb-1 sm:pb-0 [&>*]:min-w-[150px] sm:[&>*]:min-w-0">
        <Tarjeta titulo="Abiertos" valor={r.abiertos} nota={`${r.porEtapa.Nuevo.n} sin contactar`} onClick={() => { setPestana('abiertos'); setFiltros((f) => ({ ...f, solo: '' })); }} activo={pestana === 'abiertos' && !filtros.solo} />
        <Tarjeta titulo="Para hoy" valor={r.hoy} tono={r.hoy ? 'aviso' : 'neutro'} onClick={() => { setPestana('abiertos'); setFiltros((f) => ({ ...f, solo: 'hoy' })); }} activo={filtros.solo === 'hoy'} />
        <Tarjeta titulo="Respondieron y esperan" valor={r.respondieron} tono={r.respondieron ? 'alerta' : 'neutro'} nota="escribieron y nadie les contestó" onClick={() => { setPestana('abiertos'); setFiltros((f) => ({ ...f, solo: 'respondieron' })); }} activo={filtros.solo === 'respondieron'} />
        <Tarjeta titulo="Atrasados" valor={r.atrasados} tono={r.atrasados ? 'alerta' : 'bien'} nota={r.atrasados ? 'se pasó la fecha' : 'al día'} onClick={() => { setPestana('abiertos'); setFiltros((f) => ({ ...f, solo: 'atrasados' })); }} activo={filtros.solo === 'atrasados'} />
        <Tarjeta titulo="Propuestas" valor={r.propuestas} nota={r.montoPropuestas ? `${pesos(r.montoPropuestas)} en juego` : 'enviadas o negociando'} onClick={() => { setPestana('abiertos'); setFiltros((f) => ({ ...f, solo: 'propuestas' })); }} activo={filtros.solo === 'propuestas'} />
        <Tarjeta titulo="Ganados este mes" valor={r.ganadosMes} tono={r.ganadosMes ? 'bien' : 'neutro'} nota={r.conversionMes === null ? 'sin cierres este mes' : `${r.conversionMes} % de los cerrados`} onClick={() => setPestana('Ganado')} activo={pestana === 'Ganado'} />
      </div>

      {/* PESTAÑAS DEL EMBUDO (#22) + vista */}
      <div className="flex items-center gap-2 flex-wrap">
        <div className="flex items-center gap-1 overflow-x-auto max-w-full" role="tablist">
          {PESTANAS.map(([k, t, n]) => (
            <button key={k} role="tab" aria-selected={pestana === k} onClick={() => setPestana(k)}
              className={`h-8 px-2.5 rounded-lg text-[12px] font-medium whitespace-nowrap border transition-colors ${pestana === k
                ? (k === 'revivir' ? 'bg-amber-500 text-white border-amber-500' : 'bg-slate-900 text-white border-slate-900')
                : k === 'revivir' ? 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100' : 'bg-white text-slate-700 border-[#efe8dd] hover:bg-slate-50'}`}>
              {k === 'revivir' && <Sparkles size={12} className="inline -mt-0.5 mr-1" />}{t} <span className="tabular-nums opacity-70 ml-0.5">{n}</span>
            </button>
          ))}
        </div>
        <span className="flex-1" />
        <div className="inline-flex rounded-lg border border-[#efe8dd] bg-white p-0.5" role="group" aria-label="Vista">
          {[['lista', List, 'Lista'], ['kanban', Kanban, 'Kanban'], ['resultados', BarChart3, 'Resultados']].map(([k, I, t]) => (
            <button key={k} onClick={() => setVista(k)} aria-pressed={vista === k}
              className={`h-7 px-2.5 rounded-md text-[12px] inline-flex items-center gap-1 ${vista === k ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'}`}>
              <I size={13} /> <span className="hidden sm:inline">{t}</span>
            </button>
          ))}
        </div>
      </div>

      {vista === 'resultados' ? <ResultadosProspectos sessionId={sid} /> : (<>
        {/* BARRA */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
            <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar nombre, RUT, teléfono…" aria-label="Buscar"
              className={`${INPUT} pl-8 h-8 py-0`} />
          </div>
          <button className={`${BTN_CHICO} sm:hidden`} onClick={() => setVerFiltros((v) => !v)} aria-expanded={verFiltros}>
            Filtros{Object.values(filtros).filter(Boolean).length ? ` (${Object.values(filtros).filter(Boolean).length})` : ''}
          </button>
          <div className={`${verFiltros ? 'flex' : 'hidden'} sm:contents flex-wrap gap-2 w-full`}>
          <select value={filtros.solo} onChange={(e) => setFiltros((f) => ({ ...f, solo: e.target.value }))} className={SELECT} aria-label="Mostrar">
            <option value="">Todos</option><option value="respondieron">Respondieron y esperan</option><option value="hoy">Para hoy</option>
            <option value="atrasados">Atrasados</option><option value="propuestas">Con propuesta</option><option value="sinNecesidad">Falta qué necesita</option>
            <option value="apodos">Falta el nombre real</option><option value="proponerPerder">3 intentos sin respuesta</option>
          </select>
          {opciones.servicios.length > 0 && (
            <select value={filtros.servicio} onChange={(e) => setFiltros((f) => ({ ...f, servicio: e.target.value }))} className={SELECT} aria-label="Servicio">
              <option value="">Cualquier servicio</option>{opciones.servicios.map((s) => <option key={s}>{s}</option>)}
            </select>
          )}
          <select value={filtros.temp} onChange={(e) => setFiltros((f) => ({ ...f, temp: e.target.value }))} className={SELECT} aria-label="Temperatura">
            <option value="">Cualquier temperatura</option>{Object.entries(TEMPERATURAS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select>
          {opciones.origenes.length > 1 && (
            <select value={filtros.origen} onChange={(e) => setFiltros((f) => ({ ...f, origen: e.target.value }))} className={SELECT} aria-label="Origen">
              <option value="">Cualquier origen</option>{opciones.origenes.map((s) => <option key={s}>{s}</option>)}
            </select>
          )}
          {esAdmin && (variosEjecutivos || ejecutivos.length > 1) && (
            <select value={filtros.ejecutivo} onChange={(e) => setFiltros((f) => ({ ...f, ejecutivo: e.target.value }))} className={SELECT} aria-label="Ejecutivo">
              <option value="">Todo el equipo</option><option value="mios">Mi cartera</option>
              {ejecutivos.map((u) => <option key={u.id} value={u.id}>{u.nombre}</option>)}
            </select>
          )}
          <select value={orden} onChange={(e) => setOrden(e.target.value)} className={SELECT} aria-label="Ordenar">
            {Object.entries(ORDENES).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select>
          </div>
          {hayFiltros && (
            <button className={BTN_CHICO} onClick={() => { setFiltros({ servicio: '', origen: '', ejecutivo: '', temp: '', solo: '' }); setBuscar(''); }}>
              <X size={12} /> Limpiar
            </button>
          )}
          <span className="flex-1" />
          <ProspectosWhatsapp sessionId={sid} esAdmin={esAdmin} onCambio={cargar} />
          <button className={BTN} onClick={() => empezarSesion(lista, pestana === 'revivir' ? 'Revivir prospectos' : 'Uno tras otro')}
            title="Trabajar la lista visible de a uno: mensaje listo, resultado con un botón y pasa al siguiente">
            <PlayCircle size={14} className="text-emerald-600" /> Uno tras otro
          </button>
          {r.atrasados > 0 && (
            <button className={BTN} onClick={repartir} disabled={ocupado} title="Repartir los atrasados en los próximos días hábiles, los más prometedores primero">
              <CalendarClock size={14} /> Repartir atrasados
            </button>
          )}
          <button className={BTN_CHICO} onClick={() => setCrearRapido(true)} title="Crear un prospecto con nombre, teléfono y servicio"><UserPlus size={13} /> Rápido</button>
          <button className={BTN_CHICO} onClick={() => setPapelera(true)} title="Papelera"><Trash2 size={13} /></button>
          <button className={BTN_CHICO} onClick={cargar} title="Recargar" aria-label="Recargar"><RefreshCw size={13} className={cargando ? 'animate-spin' : ''} /></button>
        </div>

        {/* LOTE (#42) */}
        {sel.size > 0 && (
          <div className="flex items-center gap-2 flex-wrap bg-slate-900 text-white rounded-xl px-3 py-2">
            <span className="text-[12px] font-medium">{sel.size} seleccionado{sel.size === 1 ? '' : 's'}</span>
            {selEnPerdidos ? (
              <button className="h-7 px-2.5 rounded-md bg-amber-500 text-[12px] font-medium hover:bg-amber-400 inline-flex items-center gap-1" disabled={ocupado}
                onClick={() => lote((ids) => revivirProspectosApi(sid, ids), 'Revividos: quedaron para contactar hoy')}>
                <RotateCcw size={12} /> Revivir
              </button>
            ) : (<>
              <select disabled={ocupado} defaultValue="" onChange={(e) => { const v = e.target.value; e.target.value = ''; if (v) lote((ids) => editarLoteApi(sid, ids, { etapa: v }), `Etapa: ${v}`); }}
                className="h-7 rounded-md bg-white/10 border border-white/20 text-[12px] px-2" aria-label="Cambiar etapa">
                <option value="" className="text-slate-900">Cambiar etapa…</option>{ETAPAS_ABIERTAS.map((e) => <option key={e} className="text-slate-900">{e}</option>)}
              </select>
              <select disabled={ocupado} defaultValue="" onChange={(e) => { const v = e.target.value; e.target.value = ''; if (v) lote((ids) => editarLoteApi(sid, ids, { proximo: v }), 'Reprogramados'); }}
                className="h-7 rounded-md bg-white/10 border border-white/20 text-[12px] px-2" aria-label="Reprogramar">
                <option value="" className="text-slate-900">Reprogramar…</option>
                {[['hoy', 'Hoy'], ['manana', 'Mañana'], ['3d', 'En 3 días'], ['semana', 'Próxima semana']].map(([k, t]) => <option key={k} value={k} className="text-slate-900">{t}</option>)}
              </select>
              {esAdmin && ejecutivos.length > 0 && (
                <select disabled={ocupado} defaultValue="" onChange={(e) => { const v = e.target.value; e.target.value = ''; if (v) lote((ids) => editarLoteApi(sid, ids, { ejecutivoId: v }), 'Reasignados'); }}
                  className="h-7 rounded-md bg-white/10 border border-white/20 text-[12px] px-2" aria-label="Reasignar">
                  <option value="" className="text-slate-900">Reasignar a…</option>{ejecutivos.map((u) => <option key={u.id} value={u.id} className="text-slate-900">{u.nombre}</option>)}
                </select>
              )}
              <button className="h-7 px-2.5 rounded-md bg-white/10 hover:bg-white/20 text-[12px] inline-flex items-center gap-1" onClick={() => empezarSesion(lista.filter((p) => sel.has(p.id)), 'Uno tras otro · seleccionados')}>
                <PlayCircle size={12} /> Contactar de a uno
              </button>
              <button className="h-7 px-2.5 rounded-md bg-rose-500/90 hover:bg-rose-500 text-[12px] inline-flex items-center gap-1" onClick={() => setPerder({ ids: [...sel], nombre: '' })}>
                Perder…
              </button>
            </>)}
            <button className="h-7 px-2.5 rounded-md bg-white/10 hover:bg-white/20 text-[12px] inline-flex items-center gap-1" disabled={ocupado} onClick={eliminarSel}><Trash2 size={12} /> Papelera</button>
            <button className="ml-auto h-7 px-2 text-[12px] text-white/80 hover:text-white inline-flex items-center gap-1" onClick={() => setSel(new Set())}><X size={12} /> Quitar selección</button>
          </div>
        )}

        {pestana === 'revivir' && (
          <p className="text-[12px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            <b>Para revivir:</b> prospectos que nadie trabajó o que se atrasaron, y perdidos por no responder. Arriba quienes escribieron hace poco.
            Usa <b>Uno tras otro</b> para recorrerlos con el mensaje listo (tope: {datos?.tope || 25} WhatsApp por día).
          </p>
        )}

        {vista === 'kanban' && !['Ganado', 'Perdido', 'revivir'].includes(pestana) ? (
          <VistaKanban personas={lista} hoy={hoy}
            onAbrir={(p) => setAbierto(p.id)}
            onMover={(p, etapa) => editarLoteApi(sid, [p.id], { etapa }).then(() => { toast({ title: `${p.nombreCompleto || 'Prospecto'} → ${etapa}` }); cargar(); })
              .catch((e) => toast({ variant: 'destructive', title: 'No se movió', description: e.message }))}
            onGanar={(p) => setConvertir(p)} onPerder={(p) => setPerder({ ids: [p.id], nombre: p.nombreCompleto })} />
        ) : (
          <div className="flex-1 min-h-[360px] bg-white rounded-xl border border-[#efe8dd] overflow-hidden flex flex-col">
            {cargando && !datos ? (
              <div className="flex-1 flex items-center justify-center"><Loader2 className="animate-spin text-slate-400" /></div>
            ) : !lista.length ? (
              <div className="flex-1 flex flex-col items-center justify-center gap-2 p-8 text-center">
                <CheckCircle2 size={28} className="text-slate-300" />
                <p className="text-[13px] text-slate-600">{hayFiltros ? 'Nadie cumple con los filtros puestos.' : pestana === 'revivir' ? 'No hay nadie para revivir: la cartera está al día.' : 'No hay prospectos en esta etapa.'}</p>
                {hayFiltros ? <button className={BTN_CHICO} onClick={() => { setFiltros({ servicio: '', origen: '', ejecutivo: '', temp: '', solo: '' }); setBuscar(''); }}>Quitar filtros</button>
                  : <button className={BTN_VERDE} onClick={() => setCrearRapido(true)}><UserPlus size={14} /> Crear prospecto</button>}
              </div>
            ) : (
              <div className="flex-1 overflow-auto">
                {/* ESCRITORIO: tabla compacta */}
                <table className="hidden md:table w-full text-left border-collapse">
                  <thead className="sticky top-0 bg-white z-10 shadow-[0_1px_0_#efe8dd]">
                    <tr className="text-[12px] text-slate-500">
                      <th className="pl-3 pr-1 py-2 w-8"><input type="checkbox" checked={todasMarcadas} aria-label="Seleccionar todos"
                        onChange={() => setSel(todasMarcadas ? new Set() : new Set(lista.map((p) => p.id)))} className="accent-[#199b4d]" /></th>
                      <th className="px-2 py-2 font-medium">Prospecto</th>
                      <th className="px-2 py-2 font-medium">Contacto</th>
                      <th className="px-2 py-2 font-medium w-[26%]">Qué necesita</th>
                      <th className="px-2 py-2 font-medium">Última interacción</th>
                      <th className="px-2 py-2 font-medium">Contactar</th>
                      <th className="px-2 py-2 font-medium">Etapa</th>
                      <th className="px-2 py-2 w-28"></th>
                    </tr>
                  </thead>
                  {grupos.map(([k, titulo, filas]) => (
                    <tbody key={k || 'todos'}>
                      {titulo && (
                        <tr><td colSpan={8} className={`px-3 pt-3 pb-1 text-[12px] font-semibold ${k === 'atrasado' ? 'text-rose-700' : k === 'hoy' ? 'text-amber-800' : 'text-slate-600'}`}>
                          {titulo} <span className="font-normal text-slate-500">· {filas.length}</span></td></tr>
                      )}
                      {filas.map((p) => (
                        <tr key={p.id} onClick={() => setAbierto(p.id)}
                          className={`border-t border-[#f3eee6] cursor-pointer hover:bg-[#fbf8f3] ${abierto === p.id ? 'bg-emerald-50/50' : sel.has(p.id) ? 'bg-slate-50' : ''}`}>
                          <td className="pl-3 pr-1 py-2 align-top" onClick={(e) => e.stopPropagation()}>
                            <input type="checkbox" checked={sel.has(p.id)} onChange={() => alternar(p.id)} aria-label={`Seleccionar ${p.nombreCompleto}`} className="accent-[#199b4d] mt-1.5" />
                          </td>
                          <td className="px-2 py-2 align-top">
                            <div className="flex items-center gap-2 min-w-0">
                              <Avatar nombre={p.nombreCompleto} clave={p.id} />
                              <div className="min-w-0">
                                <p className="text-[13px] font-medium text-slate-900 truncate max-w-[200px]">{p.nombreCompleto || <span className="italic text-slate-500">(sin nombre)</span>}</p>
                                <p className="flex items-center gap-1 flex-wrap text-xs text-slate-500">
                                  {pareceApodo(p.nombreCompleto) && <span className="text-amber-800">falta nombre real</span>}
                                  {p.esCliente && <span className="inline-flex items-center gap-0.5 text-sky-800"><Building2 size={10} /> ya es cliente</span>}
                                  {variosEjecutivos && p.ejecutivoNombre && <span title={p.ejecutivoNombre}>{nombreCorto(p.ejecutivoNombre)}</span>}
                                  {p.proponerPerder && <span className="text-rose-700">3 intentos sin respuesta</span>}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="px-2 py-2 align-top"><Contacto persona={p} onWhatsapp={whatsapp} /></td>
                          <td className="px-2 py-2 align-top max-w-[300px]"><QueNecesita p={p} onGuardar={(v) => guardarCampo(p, { necesidad: v })} /></td>
                          <td className="px-2 py-2 align-top"><UltimaInteraccion p={p} /></td>
                          <td className="px-2 py-2 align-top" onClick={(e) => e.stopPropagation()}>
                            {p.etapa === 'Perdido' ? <span className="text-[12px] text-slate-500">{leerMotivo(p.motivoPerdida || '').motivo}</span>
                              : <CuandoContactar p={p} hoy={hoy} onCambiar={(d) => guardarCampo(p, { proximoContacto: d })} />}
                          </td>
                          <td className="px-2 py-2 align-top">
                            <div className="flex flex-col items-start gap-1"><EtapaChip etapa={p.etapa} /><TempChip t={p.temp} /></div>
                          </td>
                          <td className="px-2 py-2 align-top text-right" onClick={(e) => e.stopPropagation()}>
                            {p.etapa === 'Perdido' ? (
                              <button className={BTN_CHICO} onClick={() => revivirProspectosApi(sid, [p.id]).then(() => { toast({ title: 'Revivido', description: 'Quedó para contactar hoy.' }); cargar(); })}>
                                <RotateCcw size={12} /> Revivir
                              </button>
                            ) : p.etapa !== 'Ganado' && (
                              <button className={BTN_CHICO} onClick={() => setRegistrar({ persona: p, canal: 'llamada' })} title="Registrar qué pasó con este contacto">
                                Registrar
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  ))}
                </table>

                {/* CELULAR: tarjetas (#43) */}
                <div className="md:hidden divide-y divide-[#f3eee6]">
                  {grupos.map(([k, titulo, filas]) => (
                    <div key={k || 'todos'}>
                      {titulo && <p className={`px-3 pt-3 pb-1 text-[12px] font-semibold ${k === 'atrasado' ? 'text-rose-700' : 'text-slate-600'}`}>{titulo} · {filas.length}</p>}
                      {filas.map((p) => (
                        <div key={p.id} className="px-3 py-3 flex gap-3" onClick={() => setAbierto(p.id)}>
                          <input type="checkbox" checked={sel.has(p.id)} onClick={(e) => e.stopPropagation()} onChange={() => alternar(p.id)} aria-label="Seleccionar" className="accent-[#199b4d] mt-2" />
                          <Avatar nombre={p.nombreCompleto} clave={p.id} tam={36} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <p className="text-[14px] font-medium text-slate-900 truncate">{p.nombreCompleto || '(sin nombre)'}</p>
                              <EtapaChip etapa={p.etapa} /> <TempChip t={p.temp} conTexto={false} />
                            </div>
                            <p className="text-[13px] text-slate-600 line-clamp-2">{necesidadVisible(p) || (p.servicios || []).join(', ') || <span className="text-amber-700">Falta qué necesita</span>}</p>
                            <div className="mt-1 flex items-center gap-2 flex-wrap text-[12px] text-slate-500">
                              {p.respondioSinAtender && <span className="text-rose-700 font-medium inline-flex items-center gap-1"><Flame size={11} /> escribió {hace(p.ultimaRespuestaAt)}</span>}
                              {p.proximoContacto && <span>Contactar {fechaCorta(p.proximoContacto)}</span>}
                            </div>
                            <div className="mt-2 flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                              <Contacto persona={p} onWhatsapp={whatsapp} />
                              {p.etapa !== 'Ganado' && p.etapa !== 'Perdido' && (
                                <button className={BTN_CHICO} onClick={() => setRegistrar({ persona: p, canal: 'llamada' })}>Registrar</button>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="px-3 py-1.5 border-t border-[#efe8dd] text-xs text-slate-500 flex items-center gap-2">
              <Users size={12} /> Mostrando {lista.length} de {todas.length}
              {datos?.sugerencias?.total > 0 && esAdmin && datos.sugerencias.mias < datos.sugerencias.total && (
                <span className="ml-auto inline-flex items-center gap-1"><MessageCircle size={11} /> {datos.sugerencias.total - datos.sugerencias.mias} sugerencia(s) de WhatsApp esperan a otro del equipo</span>
              )}
              {datos && !(datos.camposNuevos || []).length && esAdmin && (
                <span className="ml-auto inline-flex items-center gap-1 text-amber-800" title="Valor estimado, referido, campaña y calificación se guardan al aplicar la migración 2026-12-08_prospectos.sql">
                  <AlertTriangle size={11} /> Falta una migración para guardar valor y calificación
                </span>
              )}
            </div>
          </div>
        )}
      </>)}

      {/* LA FICHA (#45): panel ancho sobre la lista, con anterior/siguiente (#68) */}
      <AnimatePresence>
        {abierto && (
          <div className="fixed inset-0 z-[150] bg-black/25 flex justify-end" onMouseDown={() => setAbierto(null)}>
            <div className="w-full max-w-4xl h-full" onMouseDown={(e) => e.stopPropagation()}>
              <PersonaDetailDrawer key={abierto} personaId={abierto} modo="panel"
                resumenLista={todas.find((p) => p.id === abierto)}
                onClose={() => setAbierto(null)} onChanged={cargar}
                onAnterior={indice > 0 ? () => setAbierto(lista[indice - 1].id) : null}
                onSiguiente={indice >= 0 && indice < lista.length - 1 ? () => setAbierto(lista[indice + 1].id) : null}
                posicion={indice >= 0 ? `${indice + 1} de ${lista.length}` : null}
                onRegistrar={(p, canal) => setRegistrar({ persona: p, canal })}
                onPerder={(p) => setPerder({ ids: [p.id], nombre: p.nombreCompleto })}
                onConvertir={(p) => setConvertir(p)} />
            </div>
          </div>
        )}
      </AnimatePresence>

      {registrar && (
        <RegistrarContacto persona={registrar.persona} canalInicial={registrar.canal} sessionId={sid}
          onCerrar={() => setRegistrar(null)} onListo={cargar}
          onProponerPerder={(motivo) => setPerder({ ids: [registrar.persona.id], nombre: registrar.persona.nombreCompleto, motivo })} />
      )}
      {perder && (
        <PerderModal ids={perder.ids} nombre={perder.nombre} motivoInicial={perder.motivo || null} sessionId={sid}
          onCerrar={() => setPerder(null)} onListo={() => { setSel(new Set()); cargar(); }} />
      )}
      <AnimatePresence>
        {convertir && (
          <ConvertirClienteModal persona={convertir} onClose={() => setConvertir(null)}
            onConverted={() => { setConvertir(null); setAbierto(null); cargar(); toast({ title: 'Ganado', description: 'Ya está en Clientes con su empresa.' }); navigate('/CRM?sub=list'); }} />
        )}
      </AnimatePresence>
      {sesion && (
        <SesionContacto cola={sesion.cola} titulo={sesion.titulo} sessionId={sid} hoy={hoy}
          onCerrar={() => { setSesion(null); cargar(); }} onCambio={() => {}}
          onPerder={(p, motivo) => setPerder({ ids: [p.id], nombre: p.nombreCompleto, motivo })}
          onAbrirFicha={(p) => setAbierto(p.id)} />
      )}
      {crearRapido && <CrearRapido sessionId={sid} onCerrar={() => setCrearRapido(false)} onCreado={cargar} />}
      {papelera && <PapeleraModal sessionId={sid} onCerrar={() => setPapelera(false)} onCambio={cargar} />}
    </div>
  );
}
