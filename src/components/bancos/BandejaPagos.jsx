// PAGOS POR APROBAR · 06-10-2026 · rediseño 07-10-2026
//
// Cada pago (Flow o abono de la cartola de la oficina) con la factura que el
// sistema propone. NADA se marca pagado sin un visto bueno (decisión de
// Felipe): se aprueba uno a uno o en bloque los seguros, y se elige a mano
// solo lo dudoso.
//
// POR QUÉ SE REORDENÓ (07-10): era una tabla de 38 filas mezcladas, con la
// confianza («Media», «Baja») como único orden y un párrafo de motivo por fila.
// Felipe: «no se entiende nada, está desordenado». Ahora se agrupa por LO QUE
// HAY QUE HACER —aprobar, elegir la factura, revisar sin factura, ligar las ya
// pagadas a mano—, cada fila se lee «quién pagó → qué factura», el motivo
// queda en avisos cortos (el texto entero, al pasar el mouse) y las facturas
// posibles se eligen ahí mismo, sin abrir una ventana.
//
// Backend: src/services/flow/pagosFlow.js · plan: docs/plan-pagos-flow-conciliacion.md
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Loader2, RefreshCw, CheckCheck, Link2, AlertTriangle, CreditCard, Landmark, X, Search,
  Undo2, ArrowRight, Check, HelpCircle, Inbox, ChevronDown, Info,
} from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { toast } from '@/components/ui/use-toast';
import {
  bandejaPagosApi, sincronizarFlowApi, aprobarPagoApi, aprobarEnBloqueApi, ligarYaPagadaApi,
  descartarPagoApi, marcarDepositoFlowApi, archivarAnterioresApi, deshacerPagoApi,
} from '@/services/conciliacionService';
import { hoyChile, sumarDias } from '@/lib/hoyChile';
import { grupoDe, avisosDe, resumenSinFactura, candidatasPorEmpresa } from '@/lib/bandejaPagos';

const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
const dia = (f) => (f ? f.split('-').reverse().join('-') : '—');
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const ANIO = hoyChile().slice(0, 4);
/** '2026-10-06' → '06 oct' (con el año si no es el actual). */
const diaCorto = (f) => {
  if (!f) return '—';
  const [a, m, d] = f.split('-');
  return `${d} ${MESES[Number(m) - 1]}${a !== ANIO ? ` ${a}` : ''}`;
};
/** '2026-09' → 'sep 2026'. */
const mesCorto = (p) => (p && /^\d{4}-\d{2}/.test(p) ? `${MESES[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}` : p || '');

const GRUPOS = [
  { id: 'aprobar', columna: 'Factura propuesta', titulo: 'Para aprobar', ayuda: 'La factura propuesta calza con el pago. Revísala y aprueba.', punto: 'bg-emerald-500', tono: 'text-emerald-700' },
  { id: 'elegir', columna: 'Toca la factura correcta', titulo: 'Elige la factura', ayuda: 'El pago calza con más de una factura: toca la correcta y aprueba.', punto: 'bg-amber-500', tono: 'text-amber-700' },
  { id: 'sinFactura', columna: 'A quién se atribuye y por qué no calza', titulo: 'Sin factura que calce', ayuda: 'Pago adelantado, de otro servicio o de alguien que no es cliente: búscala a mano o descártalo.', punto: 'bg-slate-400', tono: 'text-slate-600' },
  { id: 'ligar', columna: 'Factura ya pagada', titulo: 'Ya pagadas a mano', ayuda: 'Estas facturas ya figuran pagadas. Ligar solo deja el pago asociado; no cambia nada.', punto: 'bg-sky-500', tono: 'text-sky-700' },
];

const TONO_AVISO = {
  amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  slate: 'bg-slate-100 text-slate-600 ring-slate-200',
  emerald: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
};

// Las mismas columnas en el encabezado y en las filas: si no, no se alinean.
const COLUMNAS = 'md:grid-cols-[minmax(0,15rem)_6.5rem_minmax(0,1fr)_14rem]';

const LS_VISTA = 'bancos.bandeja.vista';
const leerLS = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
const guardarLS = (k, v) => { try { localStorage.setItem(k, v); } catch { /* sin almacenamiento */ } };

async function leer(res) {
  const d = await res.json().catch(() => ({}));
  if (!res.ok || d?.success === false) throw new Error(d?.message || `Error ${res.status}`);
  return d;
}

const btn = 'inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-md text-xs font-medium transition-colors disabled:opacity-40 disabled:pointer-events-none';
const BTN = {
  primario: `${btn} bg-emerald-600 text-white hover:bg-emerald-700`,
  ligar: `${btn} bg-sky-600 text-white hover:bg-sky-700`,
  secundario: `${btn} border border-[#efe8dd] bg-white text-slate-700 hover:bg-slate-50`,
  fantasma: `${btn} px-2 whitespace-nowrap text-slate-500 hover:text-slate-800 hover:bg-slate-100`,
};

// ── Elegir factura(s) a mano ────────────────────────────────────────────────
function ElegirFactura({ item, pendientes, onCerrar, onAplicar }) {
  const [q, setQ] = useState('');
  const [elegidas, setElegidas] = useState(() => new Map(item.propuesta.aplicaciones.map((a) => [a.cobroId, a.monto])));
  const candidatasIds = new Set(item.propuesta.candidatas.map((c) => c.id));
  const lista = useMemo(() => {
    const t = q.trim().toLowerCase();
    return [...pendientes]
      .sort((a, b) => Number(candidatasIds.has(b.id)) - Number(candidatasIds.has(a.id)))
      .filter((c) => !t || `${c.empresa} ${c.folio} ${c.periodo} ${c.saldo}`.toLowerCase().includes(t))
      .slice(0, 60);
  }, [q, pendientes]); // eslint-disable-line react-hooks/exhaustive-deps
  const suma = [...elegidas.values()].reduce((s, m) => s + Number(m || 0), 0);
  const restante = Math.round(item.monto - suma);
  const alternar = (c) => setElegidas((prev) => {
    const n = new Map(prev);
    if (n.has(c.id)) n.delete(c.id);
    else n.set(c.id, Math.max(0, Math.min(Math.round(c.saldo), Math.round(item.monto - [...n.values()].reduce((s, m) => s + Number(m || 0), 0)))));
    return n;
  });
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" onClick={onCerrar}>
      <div className="bg-white rounded-xl border border-[#efe8dd] shadow-xl w-full max-w-2xl max-h-[85vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 px-4 py-3 border-b border-[#efe8dd]">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-900">¿Qué factura paga este {clp(item.monto)}?</p>
            <p className="text-xs text-slate-500 truncate">{item.origen === 'flow' ? `Flow · ${item.pagador || 'sin correo'}` : `Banco · ${item.detalle}`} · {diaCorto(item.fecha)}</p>
          </div>
          <button onClick={onCerrar} className="text-slate-400 hover:text-slate-700" aria-label="Cerrar"><X size={16} /></button>
        </div>
        <div className="px-4 py-2 border-b border-[#efe8dd] relative">
          <Search size={14} className="absolute left-6 top-1/2 -translate-y-1/2 text-slate-400" />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por empresa, folio, mes o monto"
            className="w-full h-8 pl-8 pr-2 text-xs rounded-md border border-[#efe8dd] bg-slate-50 outline-none focus:border-emerald-400" />
        </div>
        <div className="flex-1 overflow-auto">
          {lista.length === 0 && <p className="p-4 text-xs text-slate-500">No hay facturas pendientes que coincidan.</p>}
          {lista.map((c) => {
            const marcada = elegidas.has(c.id);
            return (
              <label key={c.id} className={`flex items-center gap-3 px-4 py-2 border-b border-slate-100 text-xs cursor-pointer ${marcada ? 'bg-emerald-50/60' : 'hover:bg-slate-50'}`}>
                <input type="checkbox" checked={marcada} onChange={() => alternar(c)} className="accent-emerald-600" />
                <span className="flex-1 min-w-0">
                  <span className="font-medium text-slate-900 truncate block">{c.empresa}</span>
                  <span className="text-slate-500">Factura {c.folio} · {mesCorto(c.periodo)}{candidatasIds.has(c.id) ? ' · sugerida' : ''}</span>
                </span>
                <span className="tabular-nums text-slate-700">debe {clp(c.saldo)}</span>
                {marcada && (
                  <input type="number" min="1" value={elegidas.get(c.id)} onClick={(e) => e.preventDefault()}
                    onChange={(e) => { const v = e.target.value; setElegidas((p) => new Map(p).set(c.id, v)); }}
                    className="w-24 h-7 px-2 rounded border border-emerald-300 text-right tabular-nums" aria-label="Monto a aplicar" />
                )}
              </label>
            );
          })}
        </div>
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-t border-[#efe8dd]">
          <span className={`text-xs ${restante < 0 ? 'text-red-600' : 'text-slate-600'}`}>
            Aplicado {clp(suma)} de {clp(item.monto)}{restante > 1 ? ` · sobran ${clp(restante)} (quedan como saldo a favor por revisar)` : ''}{restante < -1 ? ' · se aplica más que el pago' : ''}
          </span>
          <button disabled={!elegidas.size || restante < -1}
            onClick={() => onAplicar([...elegidas.entries()].map(([cobroId, monto]) => ({ cobroId, monto: Math.round(Number(monto)) })))}
            className={BTN.primario}>
            <Check size={13} /> Aprobar con estas facturas
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Descartar con motivo ────────────────────────────────────────────────────
const MOTIVOS_DESCARTE = ['Aporte de socio', 'Devolución', 'Pago de prueba', 'Pago de otro servicio', 'Pago duplicado'];
function Descartar({ item, onCerrar, onConfirmar }) {
  const [motivo, setMotivo] = useState('');
  const [nota, setNota] = useState('');
  const texto = [motivo, nota.trim()].filter(Boolean).join(' · ');
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" onClick={onCerrar}>
      <div className="bg-white rounded-xl border border-[#efe8dd] shadow-xl w-full max-w-md" onClick={(e) => e.stopPropagation()}>
        <div className="px-4 py-3 border-b border-[#efe8dd]">
          <p className="text-sm font-semibold text-slate-900">Descartar el pago de {clp(item.monto)}</p>
          <p className="text-xs text-slate-500 truncate">{item.pagador || item.detalle} · {diaCorto(item.fecha)}. No toca ninguna factura; queda anotado por qué.</p>
        </div>
        <div className="px-4 py-3 space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {MOTIVOS_DESCARTE.map((m) => (
              <button key={m} onClick={() => setMotivo(m === motivo ? '' : m)}
                className={`h-7 px-2.5 rounded-full text-xs ring-1 ${m === motivo ? 'bg-slate-900 text-white ring-slate-900' : 'bg-white text-slate-600 ring-[#efe8dd] hover:bg-slate-50'}`}>
                {m}
              </button>
            ))}
          </div>
          <textarea value={nota} onChange={(e) => setNota(e.target.value)} rows={2} placeholder="Detalle (opcional)"
            className="w-full px-2.5 py-2 text-xs rounded-md border border-[#efe8dd] bg-slate-50 outline-none focus:border-slate-400 resize-none" />
        </div>
        <div className="flex justify-end gap-2 px-4 py-3 border-t border-[#efe8dd]">
          <button onClick={onCerrar} className={BTN.secundario}>Cancelar</button>
          <button disabled={!texto} onClick={() => onConfirmar(texto)} className={`${btn} bg-rose-600 text-white hover:bg-rose-700`}>Descartar</button>
        </div>
      </div>
    </div>
  );
}

// ── Una fila ────────────────────────────────────────────────────────────────
function Fila({ it, grupo, ocupado, elegida, onElegir, onAprobar, onLigar, onBuscar, onDescartar }) {
  const p = it.propuesta;
  // En «elegir» el motivo ya lo dice el grupo; los avisos que repiten eso
  // («Correo en 2 empresas», «No se sabe quién pagó») sobran en la fila.
  const avisos = avisosDe(p.motivo).filter((a) => grupo !== 'elegir' || a.tono === 'amber');
  const porEmpresa = candidatasPorEmpresa(p.candidatas);
  const sinFactura = resumenSinFactura(p.motivo);
  const esFlow = it.origen === 'flow';
  const candidata = p.candidatas.find((c) => c.id === elegida);
  // Las ya pagadas se muestran todas (son pocas y la ventana de «Otra factura»
  // solo lista las pendientes); de las pendientes, las 4 primeras empresas.
  const MAX_EMPRESAS = p.candidatas.every((c) => c.pagada) ? porEmpresa.length : 4;
  const ocupadoAqui = ocupado === `ap-${it.id}` || ocupado === `li-${it.id}`;

  let principal = null;
  if (grupo === 'ligar') {
    principal = <button disabled={!!ocupado} onClick={() => onLigar(p.aplicaciones[0].cobroId)} className={BTN.ligar}>{ocupadoAqui ? <Loader2 size={13} className="animate-spin" /> : <Link2 size={13} />} Ligar</button>;
  } else if (grupo === 'aprobar') {
    principal = <button disabled={!!ocupado} onClick={() => onAprobar(p.aplicaciones.map(({ cobroId, monto }) => ({ cobroId, monto })), esFlow && p.confianza === 'exacta' ? 'orden' : 'sugerida')} className={BTN.primario}>{ocupadoAqui ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Aprobar</button>;
  } else if (grupo === 'elegir') {
    principal = candidata?.pagada
      ? <button disabled={!!ocupado} onClick={() => onLigar(candidata.id)} className={BTN.ligar}>{ocupadoAqui ? <Loader2 size={13} className="animate-spin" /> : <Link2 size={13} />} Ligar</button>
      : <button disabled={!!ocupado || !candidata} title={candidata ? '' : 'Toca primero la factura correcta'}
          onClick={() => onAprobar([{ cobroId: candidata.id, monto: Math.min(Math.round(candidata.saldo), Math.round(it.monto)) }], 'manual')}
          className={BTN.primario}>{ocupadoAqui ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Aprobar</button>;
  } else {
    principal = <button disabled={!!ocupado} onClick={onBuscar} className={BTN.secundario}><Search size={13} /> Buscar factura</button>;
  }

  return (
    <div className={`grid grid-cols-[1fr_auto] ${COLUMNAS} gap-x-4 gap-y-2 px-4 py-3 border-b border-slate-100 last:border-0 hover:bg-slate-50/60`}>
      {/* Quién pagó */}
      <div className="min-w-0">
        <p className="text-[13px] font-medium text-slate-900 truncate" title={it.pagador || it.detalle}>{it.pagador || it.detalle || 'Sin datos del pagador'}</p>
        <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500">
          {esFlow ? <CreditCard size={11} className="text-violet-500 shrink-0" /> : <Landmark size={11} className="text-blue-500 shrink-0" />}
          <span className="truncate">{diaCorto(it.fecha)} · {esFlow ? `Flow${it.medio ? ` · ${it.medio}` : ''}` : 'Transferencia'}</span>
        </p>
        {it.ventaNueva && <p className="mt-0.5 text-[11px] text-violet-700">Venta nueva por WhatsApp</p>}
      </div>

      {/* Monto */}
      <p className="text-right md:text-right text-sm font-semibold tabular-nums text-slate-900 whitespace-nowrap">{clp(it.monto)}</p>

      {/* La factura */}
      <div className="col-span-2 md:col-span-1 min-w-0">
        {(grupo === 'aprobar' || grupo === 'ligar') && p.aplicaciones.map((a) => a.cobro && (
          <div key={a.cobroId} className="flex items-start gap-2 min-w-0 [&+&]:mt-1.5">
            <ArrowRight size={13} className="mt-0.5 shrink-0 text-slate-300" />
            <div className="min-w-0">
              <p className="text-[13px] text-slate-800 truncate" title={a.cobro.empresa}>{a.cobro.empresa}</p>
              <p className="text-[11px] text-slate-500 tabular-nums">
                Factura {a.cobro.folio || 's/folio'} · {mesCorto(a.cobro.periodo)}
                {/* El monto solo si no es el del pago: repetirlo era ruido. */}
                {Math.round(a.monto) !== Math.round(it.monto) ? ` · ${clp(a.monto)}` : ''}
                {grupo === 'ligar' && a.cobro.fechaPago ? ` · pagada el ${dia(a.cobro.fechaPago)}` : ''}
              </p>
            </div>
          </div>
        ))}

        {/* Las facturas posibles, juntas por empresa: el nombre una vez y sus
            facturas como opciones cortas. */}
        {grupo === 'elegir' && (
          <div className="space-y-1">
            {porEmpresa.slice(0, MAX_EMPRESAS).map((g) => (
              <div key={g.clave} className="grid grid-cols-1 sm:grid-cols-[minmax(0,13rem)_1fr] items-start gap-x-3 gap-y-1">
                <span className="text-[12px] leading-6 text-slate-700 truncate" title={g.empresa}>{g.empresa}</span>
                <span className="flex flex-wrap gap-1">
                  {g.facturas.map((c) => {
                    const sel = c.id === elegida;
                    return (
                      <button key={c.id} onClick={() => onElegir(sel ? null : c.id)}
                        title={`${g.empresa} · factura ${c.folio || 's/folio'} · ${mesCorto(c.periodo)}${c.pagada ? ' · ya pagada' : ` · debe ${clp(c.saldo)}`}`}
                        className={`inline-flex items-center gap-1.5 h-6 rounded-full pl-1.5 pr-2.5 text-[11px] tabular-nums ring-1 transition-colors ${sel ? 'bg-emerald-50 text-emerald-900 ring-emerald-500' : 'bg-white text-slate-700 ring-[#e5ddd0] hover:ring-slate-400'}`}>
                        <span className={`h-3 w-3 shrink-0 rounded-full border ${sel ? 'border-[3px] border-emerald-600 bg-white' : 'border-slate-300'}`} />
                        N° {c.folio || 's/f'} · {mesCorto(c.periodo)}
                        {c.pagada
                          ? <span className="text-sky-700">· pagada</span>
                          : Math.round(c.saldo) !== Math.round(it.monto) && <span className="text-slate-400">· {clp(c.saldo)}</span>}
                      </button>
                    );
                  })}
                </span>
              </div>
            ))}
            {porEmpresa.length > MAX_EMPRESAS && (
              <button onClick={onBuscar} className="text-[11px] text-slate-500 underline decoration-dotted hover:text-slate-800">
                y {porEmpresa.length - MAX_EMPRESAS} empresa(s) más con ese monto
              </button>
            )}
          </div>
        )}

        {grupo === 'sinFactura' && (
          <div className="min-w-0" title={p.motivo}>
            <p className="text-[13px] text-slate-800 truncate">{sinFactura.titulo}</p>
            <p className="text-[11px] text-slate-500 leading-snug">{sinFactura.detalle}</p>
          </div>
        )}

        {/* Avisos cortos; el motivo entero, al pasar el mouse por la «i» */}
        {avisos.length > 0 && grupo !== 'sinFactura' && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            {avisos.map((a) => (
              <span key={a.texto} className={`rounded px-1.5 py-px text-[10px] ring-1 ring-inset ${TONO_AVISO[a.tono]}`}>{a.texto}</span>
            ))}
            <span title={p.motivo} className="inline-flex text-slate-300 hover:text-slate-500 cursor-help"><Info size={12} /></span>
          </div>
        )}
      </div>

      {/* Acciones */}
      <div className="col-span-2 md:col-span-1 flex items-start justify-end gap-1">
        {principal}
        {grupo !== 'sinFactura' && (
          <button disabled={!!ocupado} onClick={onBuscar} className={BTN.fantasma} title="Elegir otra factura a mano">Otra factura</button>
        )}
        <button disabled={!!ocupado} onClick={onDescartar} className={`${BTN.fantasma} hover:text-rose-700 hover:bg-rose-50`} title="Descartar el pago" aria-label="Descartar">
          <X size={14} />
        </button>
      </div>
    </div>
  );
}

// ── La bandeja ──────────────────────────────────────────────────────────────
export default function BandejaPagos() {
  const { user } = useAuth();
  const sid = user?.sessionId;
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [vista, setVistaEstado] = useState(() => leerLS(LS_VISTA, 'todos'));
  const [q, setQ] = useState('');
  const [ocupado, setOcupado] = useState(null);
  const [eligiendo, setEligiendo] = useState(null);
  const [descartando, setDescartando] = useState(null);
  const [elegidas, setElegidas] = useState({});        // id del pago → id de la factura tocada
  const [verLigar, setVerLigar] = useState(false);     // «Ya pagadas a mano» va plegado en «Todos»
  const [ultimos, setUltimos] = useState([]);          // aprobados en esta sesión, para deshacer

  // La vista elegida queda: al volver a la pestaña se abre donde se dejó.
  const setVista = (v) => { setVistaEstado(v); guardarLS(LS_VISTA, v); };

  const cargar = useCallback(async () => {
    if (!sid) return;
    setCargando(true); setError(null);
    try { setDatos(await leer(await bandejaPagosApi(sid))); }
    catch (e) { setError(e.message); }
    finally { setCargando(false); }
  }, [sid]);
  useEffect(() => { cargar(); }, [cargar]);

  const accion = async (clave, fn, exito) => {
    setOcupado(clave);
    try {
      const r = await fn();
      if (exito) toast({ title: exito(r) });
      await cargar();
      return r;
    } catch (e) {
      toast({ variant: 'destructive', title: 'No se pudo', description: e.message });
      return null;
    } finally { setOcupado(null); }
  };

  const items = datos?.items || [];
  const porGrupo = useMemo(() => {
    const t = q.trim().toLowerCase().replace(/[$.]/g, '');
    const coincide = (it) => !t || [
      it.pagador, it.detalle, String(Math.round(it.monto)),
      ...it.propuesta.aplicaciones.map((a) => `${a.cobro?.empresa} ${a.cobro?.folio}`),
      ...it.propuesta.candidatas.map((c) => `${c.empresa} ${c.folio}`),
    ].join(' ').toLowerCase().includes(t);
    const g = Object.fromEntries(GRUPOS.map((x) => [x.id, []]));
    for (const it of [...items].sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)))) {
      if (coincide(it)) g[grupoDe(it)].push(it);
    }
    return g;
  }, [items, q]);
  const totalDe = (lista) => lista.reduce((s, it) => s + Number(it.monto || 0), 0);
  const conteo = Object.fromEntries(GRUPOS.map((x) => [x.id, items.filter((it) => grupoDe(it) === x.id)]));

  const r = datos?.resumen || {};
  const diasCartola = r.ultimaCartola ? Math.round((new Date(`${hoyChile()}T12:00:00`) - new Date(`${r.ultimaCartola}T12:00:00`)) / 864e5) : null;

  const aprobar = (it, aplicaciones, via) => accion(`ap-${it.id}`, async () => {
    const res = await leer(await aprobarPagoApi(sid, { origen: it.origen, id: it.id, aplicaciones, via, confianza: it.propuesta.confianza }));
    setUltimos((u) => [{ origen: it.origen, id: it.id, texto: `${clp(it.monto)} · ${it.pagador || it.detalle}` }, ...u].slice(0, 10));
    return res;
  }, (res) => (res.ventaNueva ? 'Pago verificado (venta nueva)' : `Aplicado a ${res.aplicado.map((a) => `factura ${a.folio}`).join(', ')}${res.sobra ? ` · sobran ${clp(res.sobra)}` : ''}`));

  const ligar = (it, cobroId) => accion(`li-${it.id}`, async () => leer(await ligarYaPagadaApi(sid, { origen: it.origen, id: it.id, cobroId })),
    (res) => `Ligado a la factura ${res.folio}`);

  if (cargando && !datos) return <div className="flex items-center justify-center py-16 text-slate-400"><Loader2 className="animate-spin" /></div>;
  if (error && !datos) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
        No se pudo cargar la bandeja: {error}. Hace falta el módulo Facturación para conciliar pagos.
      </div>
    );
  }

  const tarjetas = [
    { id: 'todos', titulo: 'Todos', n: items.length, monto: totalDe(items) },
    ...GRUPOS.map((g) => ({ id: g.id, titulo: g.titulo, n: conteo[g.id].length, monto: totalDe(conteo[g.id]), punto: g.punto })),
  ];
  const gruposVisibles = GRUPOS.filter((g) => (vista === 'todos' || vista === g.id) && porGrupo[g.id].length > 0);
  const nVisibles = gruposVisibles.reduce((s, g) => s + porGrupo[g.id].length, 0);

  return (
    <div className="flex flex-col gap-3">
      {/* Encabezado: qué hay y cuánto, y traer lo nuevo de Flow */}
      <div className="rounded-xl border border-[#efe8dd] bg-white p-3 sm:p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-slate-900">Pagos por aprobar</p>
            <p className="text-xs text-slate-500">{items.length} pagos por {clp(r.totalPorAprobar)} esperan tu visto bueno. Ninguna factura queda pagada sin él.</p>
          </div>
          <button disabled={!!ocupado} onClick={() => accion('sync', async () => leer(await sincronizarFlowApi(sid, sumarDias(hoyChile(), -30), hoyChile())), (x) => `Flow: ${x.leidos} pagos leídos, ${x.nuevos} nuevos`)}
            className={BTN.secundario}>
            {ocupado === 'sync' ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Traer pagos de Flow
          </button>
        </div>

        {/* Tarjetas = filtros */}
        <div className="mt-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
          {tarjetas.map((t) => {
            const activa = vista === t.id;
            return (
              <button key={t.id} onClick={() => setVista(t.id)}
                className={`text-left rounded-lg px-3 py-2 ring-1 transition-colors ${activa ? 'bg-slate-900 ring-slate-900 text-white' : 'bg-white ring-[#efe8dd] hover:ring-slate-300 text-slate-700'}`}>
                <span className="flex items-center gap-1.5 text-[11px] font-medium">
                  {t.punto && <span className={`h-1.5 w-1.5 rounded-full ${t.punto}`} />}
                  <span className="truncate">{t.titulo}</span>
                </span>
                <span className="mt-0.5 flex items-baseline justify-between gap-2">
                  <span className="text-lg font-semibold tabular-nums leading-tight">{t.n}</span>
                  <span className={`text-[11px] tabular-nums ${activa ? 'text-slate-300' : 'text-slate-400'}`}>{clp(t.monto)}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Avisos de la cartola */}
      {(diasCartola === null || diasCartola > 7 || r.abonosAnteriores > 0) && (
        <div className="flex gap-2.5 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2.5 text-xs text-amber-900">
          <AlertTriangle size={14} className="mt-px shrink-0" />
          <div className="space-y-0.5">
            {diasCartola === null
              ? <p>No hay cartola cargada de {r.empresaPropia || 'la oficina'}: las transferencias directas no aparecen.</p>
              : diasCartola > 7 && <p>La última cartola de la oficina es del <b>{dia(r.ultimaCartola)}</b> (hace {diasCartola} días): las transferencias posteriores no aparecen. Súbela en «Cuentas y movimientos».</p>}
            {r.abonosAnteriores > 0 && (
              <p>
                {r.abonosAnteriores} abonos anteriores al {dia(r.desde)} quedan sin revisar (meses ya cobrados con la planilla).{' '}
                <button disabled={!!ocupado} className="underline font-medium hover:text-amber-950"
                  onClick={() => { if (window.confirm(`Se archivan ${r.abonosAnteriores} abonos anteriores al ${dia(r.desde)} como históricos. No cambia ninguna factura. ¿Seguir?`)) accion('arc', async () => leer(await archivarAnterioresApi(sid, r.desde)), (x) => `${x.archivados} abonos archivados`); }}>
                  Archivarlos como históricos
                </button>
              </p>
            )}
          </div>
        </div>
      )}

      {/* Deshacer lo último */}
      {ultimos.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
          <span>Aprobados recién (toca para deshacer):</span>
          {ultimos.map((u) => (
            <button key={u.id} disabled={!!ocupado}
              onClick={() => accion(`un-${u.id}`, async () => { const x = await leer(await deshacerPagoApi(sid, u.origen, u.id)); setUltimos((l) => l.filter((y) => y.id !== u.id)); return x; }, () => 'Deshecho: la factura volvió a pendiente')}
              className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 ring-1 ring-slate-200 hover:bg-slate-50">
              <Undo2 size={11} /> {u.texto}
            </button>
          ))}
        </div>
      )}

      {/* Buscador */}
      <div className="relative">
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por correo, empresa, folio o monto"
          className="w-full h-9 pl-9 pr-8 text-xs rounded-lg border border-[#efe8dd] bg-white outline-none focus:border-slate-400" />
        {q && <button onClick={() => setQ('')} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700" aria-label="Limpiar"><X size={14} /></button>}
      </div>

      {/* Los grupos */}
      {nVisibles === 0 && (
        <div className="rounded-xl border border-[#efe8dd] bg-white py-12 text-center">
          <Inbox size={22} className="mx-auto text-slate-300" />
          <p className="mt-2 text-sm text-slate-600">{q ? 'Ningún pago coincide con la búsqueda.' : 'No hay pagos en esta vista.'}</p>
        </div>
      )}
      {gruposVisibles.map((g) => {
        const lista = porGrupo[g.id];
        const plegado = g.id === 'ligar' && vista === 'todos' && !verLigar && !q;
        return (
          <section key={g.id} className="rounded-xl border border-[#efe8dd] bg-white">
            <header className="sticky -top-3 sm:-top-5 lg:-top-8 z-10 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-t-xl border-b border-[#efe8dd] bg-white px-4 py-2.5 shadow-[0_1px_0_rgba(0,0,0,0.02)]">
              <span className={`h-2 w-2 rounded-full ${g.punto}`} />
              <span className="text-[13px] font-semibold text-slate-900">{g.titulo}</span>
              <span className="text-xs text-slate-500 tabular-nums">{lista.length} · {clp(totalDe(lista))}</span>
              <span className="hidden md:inline text-xs text-slate-400 truncate">{g.ayuda}</span>
              <span className="flex-1" />
              {g.id === 'aprobar' && r.enBloque > 0 && (
                <button disabled={!!ocupado}
                  onClick={() => { if (window.confirm(`Se aprueban ${r.enBloque} pago(s) de confianza exacta o alta: sus facturas quedan pagadas. ¿Seguir?`)) accion('blo', async () => leer(await aprobarEnBloqueApi(sid, 'aprobables')), (x) => `${x.aprobados} pago(s) aprobados por ${clp(x.monto)}${x.saltados.length ? ` · ${x.saltados.length} saltados` : ''}`); }}
                  className={BTN.primario}>
                  {ocupado === 'blo' ? <Loader2 size={13} className="animate-spin" /> : <CheckCheck size={13} />} Aprobar los {r.enBloque} seguros
                </button>
              )}
              {g.id === 'ligar' && (
                <>
                  <button disabled={!!ocupado || !r.registrados}
                    onClick={() => accion('reg', async () => leer(await aprobarEnBloqueApi(sid, 'registrados')), (x) => `${x.aprobados} pago(s) ligados a facturas ya pagadas${x.saltados.length ? ` · ${x.saltados.length} saltados` : ''}`)}
                    className={BTN.ligar}>
                    {ocupado === 'reg' ? <Loader2 size={13} className="animate-spin" /> : <Link2 size={13} />} Ligar los {r.registrados || 0}
                  </button>
                  {vista === 'todos' && !q && (
                    <button onClick={() => setVerLigar((v) => !v)} className={BTN.fantasma}>
                      {plegado ? 'Ver' : 'Ocultar'} <ChevronDown size={13} className={plegado ? '' : 'rotate-180'} />
                    </button>
                  )}
                </>
              )}
            </header>
            <p className="md:hidden px-4 pt-2 text-[11px] text-slate-400">{g.ayuda}</p>
            {!plegado && (
              <div className={`hidden md:grid ${COLUMNAS} gap-x-4 px-4 pt-2 pb-1 text-[11px] text-slate-400 border-b border-slate-100`}>
                <span>Quién pagó</span><span className="text-right">Monto</span><span>{g.columna}</span><span />
              </div>
            )}
            {!plegado && lista.map((it) => (
              <Fila key={`${it.origen}-${it.id}`} it={it} grupo={g.id} ocupado={ocupado}
                elegida={elegidas[it.id] || null}
                onElegir={(cid) => setElegidas((e) => ({ ...e, [it.id]: cid }))}
                onAprobar={(aplicaciones, via) => aprobar(it, aplicaciones, via)}
                onLigar={(cobroId) => ligar(it, cobroId)}
                onBuscar={() => setEligiendo(it)}
                onDescartar={() => setDescartando(it)} />
            ))}
            {plegado && (
              <button onClick={() => setVerLigar(true)} className="w-full px-4 py-2.5 text-left text-xs text-slate-500 hover:bg-slate-50 rounded-b-xl">
                {lista.length} pagos de facturas que ya se marcaron pagadas a mano. Ver la lista
              </button>
            )}
          </section>
        );
      })}

      {/* Depósitos de Flow en la cartola */}
      {datos?.depositos?.length > 0 && (
        <section className="rounded-xl border border-[#efe8dd] bg-white">
          <header className="flex items-center gap-2 border-b border-[#efe8dd] px-4 py-2.5">
            <HelpCircle size={13} className="text-slate-400" />
            <span className="text-[13px] font-semibold text-slate-900">Depósitos de Flow en el banco</span>
            <span className="text-xs text-slate-500">Flow junta varios pagos en un solo depósito: no son pagos nuevos.</span>
          </header>
          {datos.depositos.map((d) => (
            <div key={d.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-xs border-b border-slate-100 last:border-0">
              <span className="tabular-nums text-slate-500 w-16">{diaCorto(d.fecha)}</span>
              <span className="font-semibold tabular-nums text-slate-900">{clp(d.monto)}</span>
              <span className="flex-1 text-slate-600">= {d.pagoIds.length} pago(s) de Flow depositados el {dia(d.fechaDeposito)}</span>
              <button disabled={!!ocupado} onClick={() => accion(`dep-${d.id}`, async () => leer(await marcarDepositoFlowApi(sid, d.id, d.pagoIds)), () => 'Depósito explicado')}
                className={BTN.secundario}>Marcar explicado</button>
            </div>
          ))}
        </section>
      )}

      {eligiendo && (
        <ElegirFactura item={eligiendo} pendientes={datos?.pendientes || []} onCerrar={() => setEligiendo(null)}
          onAplicar={(aplicaciones) => { const it = eligiendo; setEligiendo(null); aprobar(it, aplicaciones, 'manual'); }} />
      )}
      {descartando && (
        <Descartar item={descartando} onCerrar={() => setDescartando(null)}
          onConfirmar={(nota) => { const it = descartando; setDescartando(null); accion(`de-${it.id}`, async () => leer(await descartarPagoApi(sid, it.origen, it.id, nota)), () => 'Descartado'); }} />
      )}
    </div>
  );
}
