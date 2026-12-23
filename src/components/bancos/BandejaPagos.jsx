// PAGOS POR APROBAR · 06-10-2026 · rediseños 07-10 y 19-10-2026
//
// Cada pago (Flow o abono de la cartola de la oficina) con la factura que el
// sistema propone. NADA se marca pagado sin un visto bueno (decisión de
// Felipe): se aprueba uno a uno o en bloque los seguros, y se elige a mano
// solo lo dudoso.
//
// 19-10-2026 · Felipe: «está muy desordenado, necesito entender qué va a qué:
// qué período, qué factura, qué correo, qué persona». Cada fila se lee ahora
// de izquierda a derecha como un recorrido —quién pagó → qué decía el pago →
// a qué empresa, factura y mes de servicio se aplica → cuánto— y al tocarla se
// abre el detalle: el pago, quién es, cómo se supo y las facturas posibles con
// su mes, emisión, vencimiento y saldo, para elegir con todo a la vista.
// Solo los pagos seguros llevan «Aprobar» en verde; lo dudoso dice «Revisar».
//
// Backend: src/services/flow/pagosFlow.js · plan: docs/plan-pagos-flow-conciliacion.md
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Loader2, RefreshCw, CheckCheck, Link2, AlertTriangle, CreditCard, Landmark, X, Search,
  Undo2, Check, HelpCircle, Inbox, ChevronDown, ChevronRight, MessageCircle, Zap, ShieldAlert,
} from 'lucide-react';
import PagosPorLink, { usePagosPorLink } from './PagosPorLink';
import RevisionConciliacion, { useRevision } from './RevisionConciliacion';
import { useAuth } from '@/hooks/useAuth';
import { toast } from '@/components/ui/use-toast';
import {
  bandejaPagosApi, sincronizarFlowApi, aprobarPagoApi, aprobarContratosApi, aprobarEnBloqueApi, ligarYaPagadaApi,
  descartarPagoApi, marcarDepositoFlowApi, archivarAnterioresApi, deshacerPagoApi,
} from '@/services/conciliacionService';
import { ligarDepositosApi } from '@/services/tesoreriaService';
import { hoyChile, sumarDias } from '@/lib/hoyChile';
import {
  grupoDe, avisosDelPago, resumenSinFactura, nombrePropio, accionDe, pistaDe, conceptoDe, facturasDe,
  debeDe, cuadre, mesesDe, textoAutomatico, alternarFactura, pagadorDeGlosa, vaEnBloque,
} from '@/lib/bandejaPagos';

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
  { id: 'aprobar', titulo: 'Sugeridos', ayuda: 'El sistema encontró la factura. Revisa y aprueba.', punto: 'bg-emerald-500' },
  { id: 'elegir', titulo: 'Elegir factura', ayuda: 'El pago calza con más de una factura: abre el pago y elige la correcta.', punto: 'bg-amber-500' },
  { id: 'sinFactura', titulo: 'Sin coincidencia', ayuda: 'Pago adelantado, de otro servicio o de alguien que no es cliente: búscala a mano o descártalo.', punto: 'bg-slate-400' },
  { id: 'ligar', titulo: 'Ya pagados a mano', ayuda: 'Estas facturas ya figuran pagadas. Vincular solo deja el pago asociado; no cambia nada.', punto: 'bg-sky-500' },
];

const TONO_AVISO = {
  amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  slate: 'bg-slate-100 text-slate-600 ring-slate-200',
  emerald: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
};

// Las mismas columnas en el encabezado y en las filas: si no, no se alinean.
// 30-11-2026: cinco columnas (fecha · quién pagó · factura · monto · acción). «Qué decía el pago» pasó al detalle.
const COLUMNAS = 'lg:grid-cols-[4rem_minmax(0,1fr)_minmax(0,1.2fr)_6.5rem_7.5rem]';
const COLUMNAS_FACTURA = 'sm:grid-cols-[1rem_minmax(0,1fr)_4.5rem_5.5rem_4.5rem_4.5rem_5.5rem_5.5rem]';

// Qué se va a aprobar, con nombre y factura: el número solo no dice cuáles son.
const textoConfirmarBloque = (lista) => {
  const lineas = lista.slice(0, 12).map((it) => `• ${clp(it.monto)} · ${quienPago(it).nombre} → ${it.propuesta.aplicaciones.map((a) => `factura ${a.cobro?.folio || 's/f'} de ${a.cobro?.empresa || '—'}`).join(' y ')}`);
  if (lista.length > 12) lineas.push(`• y ${lista.length - 12} más`);
  return `Estas facturas quedan pagadas:\n\n${lineas.join('\n')}\n\n¿Seguir?`;
};

const LS_VISTA = 'bancos.bandeja.vista';
const leerLS = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
const guardarLS = (k, v) => { try { localStorage.setItem(k, v); } catch { /* sin almacenamiento */ } };

async function leer(res) {
  const d = await res.json().catch(() => ({}));
  if (!res.ok || d?.success === false) throw new Error(d?.message || `Error ${res.status}`);
  return d;
}

const btn = 'inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-md text-xs font-medium transition-colors disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap';
const BTN = {
  primario: `${btn} bg-emerald-600 text-white hover:bg-emerald-700`,
  revisar: `${btn} border border-emerald-600 bg-white text-emerald-700 hover:bg-emerald-50`,
  ligar: `${btn} bg-sky-600 text-white hover:bg-sky-700`,
  vincular: `${btn} border border-sky-600 bg-white text-sky-700 hover:bg-sky-50`,
  secundario: `${btn} border border-[#e5ddd0] bg-white text-slate-700 hover:bg-slate-50`,
  fantasma: `${btn} px-2 text-slate-500 hover:text-slate-800 hover:bg-slate-100`,
};
// min-w-0 + w-full: en el celular un <select> mide lo que su opción más larga
// y empujaba la página 116 px de lado (medido con Puppeteer a 390 px).
const select = 'h-8 w-full min-w-0 sm:w-auto rounded-md border border-[#efe8dd] bg-white px-2 text-xs text-slate-700 outline-none focus:border-slate-400';

const medioDe = (it) => (it.origen === 'flow' ? `Flow${it.medio ? ` · ${it.medio}` : ''}` : 'Transferencia');
// 'Webpay Mall' → 'Webpay', 'Khipu F' → 'Khipu': el nombre entero queda en el detalle.
const medioCorto = (it) => (it.origen === 'flow' ? String(it.medio || 'Flow').split(' ')[0] : 'Banco');

// ── Elegir factura(s) a mano entre TODAS las pendientes ─────────────────────
function ElegirFactura({ item, pendientes, onCerrar, onAplicar }) {
  const [q, setQ] = useState('');
  const [elegidas, setElegidas] = useState(() => new Map(item.propuesta.aplicaciones.filter((a) => !a.cobro?.pagada).map((a) => [a.cobroId, a.monto])));
  const candidatasIds = new Set(item.propuesta.candidatas.map((c) => c.id));
  const lista = useMemo(() => {
    const t = q.trim().toLowerCase().replace(/[$.]/g, '');
    return [...pendientes]
      .sort((a, b) => Number(candidatasIds.has(b.id)) - Number(candidatasIds.has(a.id)))
      .filter((c) => !t || `${c.empresa} ${c.folio} ${mesCorto(c.periodo)} ${Math.round(c.saldo)}`.toLowerCase().includes(t))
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
    <div className="ventana fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4" onClick={onCerrar}>
      <div className="bg-white rounded-xl border border-[#efe8dd] shadow-xl w-full max-w-2xl max-h-[85dvh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 px-4 py-3 border-b border-[#efe8dd]">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-900">¿Qué factura paga este {clp(item.monto)}?</p>
            <p className="text-xs text-slate-500 truncate">
              {item.pagadorNombre ? `${nombrePropio(item.pagadorNombre)} · ` : ''}{item.pagador || item.detalle || 'sin datos'} · {diaCorto(item.fecha)} · {medioDe(item)}
            </p>
          </div>
          <button onClick={onCerrar} className="text-slate-400 hover:text-slate-700" aria-label="Cerrar"><X size={16} /></button>
        </div>
        <div className="px-4 py-2 border-b border-[#efe8dd] relative">
          <Search size={14} className="absolute left-6 top-1/2 -translate-y-1/2 text-slate-400" />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por empresa, folio, mes o monto"
            className="w-full h-8 pl-8 pr-2 text-xs rounded-md border border-[#efe8dd] bg-slate-50 outline-none focus:border-emerald-400" />
        </div>
        <div className="hidden sm:grid grid-cols-[1rem_minmax(0,1fr)_4.5rem_5rem_5.5rem_6rem] gap-x-3 px-4 py-1.5 text-xs text-slate-400 border-b border-slate-100">
          <span /><span>Empresa</span><span>Factura</span><span>Servicio</span><span>Vence</span><span className="text-right">Debe</span>
        </div>
        <div className="flex-1 overflow-auto">
          {lista.length === 0 && <p className="p-4 text-xs text-slate-500">No hay facturas pendientes que coincidan.</p>}
          {lista.map((c) => {
            const marcada = elegidas.has(c.id);
            return (
              <label key={c.id} className={`grid grid-cols-[1rem_minmax(0,1fr)_auto] sm:grid-cols-[1rem_minmax(0,1fr)_4.5rem_5rem_5.5rem_6rem] items-center gap-x-3 px-4 py-2 border-b border-slate-100 text-xs cursor-pointer ${marcada ? 'bg-emerald-50/60' : 'hover:bg-slate-50'}`}>
                <input type="checkbox" checked={marcada} onChange={() => alternar(c)} className="accent-emerald-600" />
                <span className="min-w-0">
                  <span className="text-slate-900 truncate block">{c.empresa}</span>
                  <span className="sm:hidden text-slate-500">N° {c.folio || 's/f'} · servicio {mesCorto(c.periodo)}{c.vence ? ` · vence ${diaCorto(c.vence)}` : ''}</span>
                  {candidatasIds.has(c.id) && <span className="text-xs text-emerald-700">sugerida</span>}
                </span>
                <span className="hidden sm:block tabular-nums text-slate-700">N° {c.folio || 's/f'}</span>
                <span className="hidden sm:block text-slate-600">{mesCorto(c.periodo)}</span>
                <span className="hidden sm:block tabular-nums text-slate-600">{diaCorto(c.vence)}</span>
                <span className="flex items-center justify-end gap-2">
                  <span className="tabular-nums text-slate-700">{clp(c.saldo)}</span>
                </span>
                {marcada && (
                  <span className="col-span-full flex items-center justify-end gap-2 pt-1 text-xs text-slate-500">
                    Aplicar
                    <input type="number" min="1" value={elegidas.get(c.id)} onClick={(e) => e.preventDefault()}
                      onChange={(e) => { const v = e.target.value; setElegidas((p) => new Map(p).set(c.id, v)); }}
                      className="w-24 h-7 px-2 rounded border border-emerald-300 text-right tabular-nums text-xs text-slate-800" aria-label="Monto a aplicar" />
                  </span>
                )}
              </label>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-[#efe8dd]">
          <span className={`text-xs ${restante < -1 ? 'text-red-600' : 'text-slate-600'}`}>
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
    <div className="ventana fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4" onClick={onCerrar}>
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

// Un dato del detalle: etiqueta a la izquierda, valor a la derecha.
const Dato = ({ k, children }) => (
  <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-2 py-0.5">
    <dt className="text-slate-400">{k}</dt>
    <dd className="text-slate-700 min-w-0 break-words">{children}</dd>
  </div>
);

// ── El detalle de un pago: de dónde viene y a qué factura va ───────────────
function Detalle({ it, grupo, ocupado, elegidas, onElegir, onAprobar, onLigar, onBuscar, onDescartar }) {
  const p = it.propuesta;
  const esFlow = it.origen === 'flow';
  const concepto = conceptoDe(it);
  const pista = pistaDe(it);
  const facturas = facturasDe(it);
  const avisos = avisosDelPago(it);
  const elegidasF = facturas.filter((f) => elegidas.includes(f.id));
  const c = cuadre(it.monto, elegidasF);
  const todasPagadas = elegidasF.length > 0 && elegidasF.every((f) => f.pagada);
  const mezcla = elegidasF.some((f) => f.pagada) && !todasPagadas;
  const esLaPropuesta = elegidasF.length > 0 && elegidasF.every((f) => f.propuesta) && elegidasF.length === p.aplicaciones.length;
  const ocupadoAqui = ocupado === `ap-${it.id}` || ocupado === `li-${it.id}`;

  const aprobar = () => {
    if (esLaPropuesta) return onAprobar(p.aplicaciones.map(({ cobroId, monto }) => ({ cobroId, monto })), esFlow && p.confianza === 'exacta' ? 'orden' : 'sugerida');
    // Elegida a mano: a cada factura su saldo, de la más antigua, hasta agotar el pago.
    let queda = Math.round(it.monto);
    const aplicaciones = [];
    for (const f of [...elegidasF].sort((a, b) => String(a.periodo).localeCompare(String(b.periodo)))) {
      const m = Math.min(debeDe(f), queda);
      if (m > 0) aplicaciones.push({ cobroId: f.id, monto: m });
      queda -= m;
    }
    return onAprobar(aplicaciones, 'manual');
  };

  return (
    <div className="border-t border-slate-100 bg-slate-50/70 px-4 py-3 text-xs">
      <div className="grid gap-4 md:grid-cols-3">
        <section>
          <p className="mb-1 text-xs font-medium text-slate-500">1 · El pago</p>
          <dl>
            <Dato k="Monto"><span className="tabular-nums font-medium text-slate-900">{clp(it.monto)}</span></Dato>
            <Dato k="Fecha">{dia(it.fecha)}</Dato>
            <Dato k="Medio">{medioDe(it)}</Dato>
            <Dato k="Qué decía">{concepto.titulo}{concepto.detalle ? ` · ${concepto.detalle}` : ''}</Dato>
            {esFlow && it.orden && <Dato k="Orden Flow"><span className="font-mono text-xs text-slate-500 break-all">{it.orden}</span></Dato>}
            {esFlow && it.neto != null && <Dato k="Llega al banco"><span className="tabular-nums">{clp(it.neto)}</span>{it.comision ? <span className="text-slate-400"> · comisión {clp(it.comision)}</span> : null}{it.deposito ? <span className="text-slate-400"> · el {dia(it.deposito)}</span> : null}</Dato>}
          </dl>
        </section>
        <section>
          <p className="mb-1 text-xs font-medium text-slate-500">2 · Quién pagó</p>
          <dl>
            {esFlow ? (
              <>
                <Dato k="Persona">{it.pagadorNombre ? nombrePropio(it.pagadorNombre) : <span className="text-slate-400">No está en el CRM</span>}</Dato>
                <Dato k="Correo">{it.pagador || <span className="text-slate-400">Sin correo</span>}</Dato>
                <Dato k="Registrado en">
                  {it.empresasPagador?.length
                    ? it.empresasPagador.map((e) => <span key={e} className="block">{e}</span>)
                    : <span className="text-slate-400">Ninguna empresa</span>}
                </Dato>
              </>
            ) : (
              <Dato k="Glosa">{it.detalle || <span className="text-slate-400">El banco no dice quién transfirió</span>}</Dato>
            )}
            <Dato k="Cómo se supo">{pista.texto}</Dato>
            {it.pagadorBanco?.empresas?.length > 0 && <Dato k="Es cliente">{it.pagadorBanco.empresas.map((e) => <span key={e} className="block">{e}</span>)}</Dato>}
            {it.anteriores?.length > 0 && <Dato k="Pagó antes">{it.anteriores.map((h) => `${diaCorto(h.fecha)} ${clp(h.monto)}`).join(' · ')}</Dato>}
          </dl>
        </section>
        <section>
          <p className="mb-1 text-xs font-medium text-slate-500">3 · Por qué esta factura</p>
          <p className="leading-relaxed text-slate-700">{p.motivo || (it.ventaNueva ? 'Pago de una venta nueva cerrada por WhatsApp: no tiene factura todavía.' : 'Sin propuesta.')}</p>
          {/* Pago por link (21-12-2026): si se aprueba solo o por qué no. */}
          {it.automatico?.texto && (
            <p className={`mt-1.5 flex items-start gap-1 rounded px-2 py-1 text-xs ${it.automatico.accion === 'revisar' ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-800'}`}>
              <Zap size={11} className="mt-0.5 shrink-0" /> {it.automatico.texto}
            </p>
          )}
          {avisos.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {avisos.map((a) => <span key={a.texto} title={a.titulo} className={`rounded px-1.5 py-px text-xs ring-1 ring-inset ${TONO_AVISO[a.tono]}`}>{a.texto}</span>)}
            </div>
          )}
        </section>
      </div>

      {/* Las facturas posibles, con todo lo que hace falta para elegir. */}
      {facturas.length > 0 && (
        <div className="mt-3 rounded-lg border border-[#efe8dd] bg-white">
          <div className={`hidden sm:grid ${COLUMNAS_FACTURA} gap-x-3 px-3 py-1.5 text-xs text-slate-400 border-b border-slate-100`}>
            <span /><span>Empresa</span><span>Factura</span><span>Servicio</span><span>Emitida</span><span>Vence</span><span className="text-right">Debe</span><span>Estado</span>
          </div>
          {facturas.map((f) => {
            const sel = elegidas.includes(f.id);
            return (
              <button key={f.id} type="button" onClick={() => onElegir(f.id)}
                className={`grid w-full grid-cols-[1rem_minmax(0,1fr)_auto] ${COLUMNAS_FACTURA} items-center gap-x-3 px-3 py-1.5 text-left border-b border-slate-100 last:border-0 ${sel ? 'bg-emerald-50/70' : 'hover:bg-slate-50'}`}>
                <span className={`h-3.5 w-3.5 rounded-full border ${sel ? 'border-[4px] border-emerald-600 bg-white' : 'border-slate-300 bg-white'}`} />
                <span className="min-w-0">
                  <span className="block truncate text-slate-900">{f.empresa}</span>
                  <span className="sm:hidden block text-xs text-slate-500">N° {f.folio || 's/f'} · servicio {mesCorto(f.periodo)}{f.vence ? ` · vence ${diaCorto(f.vence)}` : ''}</span>
                  {f.propuesta && <span className="mr-2 text-xs text-emerald-700">propuesta</span>}
                  {concepto.folio && String(f.folio) === concepto.folio && <span className="text-xs text-sky-700">la del enlace que pagó</span>}
                </span>
                <span className="hidden sm:block tabular-nums text-slate-700">N° {f.folio || 's/f'}</span>
                <span className="hidden sm:block text-slate-700">{mesCorto(f.periodo)}</span>
                <span className="hidden sm:block tabular-nums text-slate-500">{diaCorto(f.emision)}</span>
                <span className="hidden sm:block tabular-nums text-slate-500">{f.pagada ? '—' : diaCorto(f.vence)}</span>
                <span className="text-right tabular-nums text-slate-900">{clp(debeDe(f))}</span>
                <span className={`hidden sm:block ${f.pagada ? 'text-sky-700' : f.vence && f.vence < hoyChile() ? 'text-rose-700' : 'text-slate-500'}`}>
                  {f.pagada ? `Pagada${f.fechaPago ? ` ${diaCorto(f.fechaPago)}` : ''}` : f.vence && f.vence < hoyChile() ? 'Vencida' : 'Por cobrar'}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* El cuadre y las acciones */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <p className="mr-auto text-slate-600">
          {it.ventaNueva && !elegidasF.length && 'Se marca como venta verificada.'}
          {!it.ventaNueva && !elegidasF.length && (facturas.length ? 'Elige una o varias facturas de la lista.' : 'Ninguna factura calza: búscala a mano o descarta el pago.')}
          {elegidasF.length > 0 && (
            <>
              Pago <b className="tabular-nums">{clp(it.monto)}</b> · {elegidasF.length === 1 ? `factura N° ${elegidasF[0].folio || 's/f'}` : `${elegidasF.length} facturas`} <b className="tabular-nums">{clp(c.debe)}</b>
              {c.tipo === 'exacto' && <span className="text-emerald-700"> · calza exacto</span>}
              {c.tipo === 'sobra' && <span className="text-amber-700"> · sobran {clp(c.dif)}</span>}
              {c.tipo === 'parcial' && !todasPagadas && <span className="text-amber-700"> · abono parcial, quedan {clp(c.dif)}</span>}
              {todasPagadas && <span className="text-sky-700"> · ya figura pagada: solo se vincula</span>}
              {mezcla && <span className="text-rose-700"> · no mezcles pagadas y pendientes</span>}
            </>
          )}
        </p>
        {todasPagadas ? (
          <button disabled={!!ocupado || elegidasF.length !== 1} onClick={() => onLigar(elegidasF[0].id)} className={BTN.ligar}
            title={elegidasF.length !== 1 ? 'Se vincula a una sola factura' : ''}>
            {ocupadoAqui ? <Loader2 size={13} className="animate-spin" /> : <Link2 size={13} />} Vincular pago
          </button>
        ) : (
          <button disabled={!!ocupado || mezcla || (!elegidasF.length && !it.ventaNueva)} onClick={aprobar} className={BTN.primario}>
            {ocupadoAqui ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} {it.ventaNueva && !elegidasF.length ? 'Verificar venta' : 'Aprobar y marcar pagada'}
          </button>
        )}
        <button disabled={!!ocupado} onClick={onBuscar} className={BTN.secundario}><Search size={13} /> Otra factura</button>
        <button disabled={!!ocupado} onClick={onDescartar} className={`${BTN.fantasma} hover:text-rose-700 hover:bg-rose-50`}>
          <X size={13} /> Descartar
        </button>
      </div>
      {grupo === 'aprobar' && !esLaPropuesta && elegidasF.length > 0 && (
        <p className="mt-1 text-xs text-amber-700">Cambiaste la factura propuesta: se aprueba con la que elegiste.</p>
      )}
    </div>
  );
}

// ── Quién pagó, en una línea legible ───────────────────────────────────────
// 30-11-2026 · Felipe: «está muy desordenado, no se entiende». En las
// transferencias el mismo texto salía tres veces («Transferencia» · «TRANSFER DE
// X» · «TRANSFER DE X · doc.»). Ahora: el NOMBRE sacado de la glosa del banco
// (la cartola oficial lo trae desde el 30-11) y debajo cómo pagó.
const quienPago = (it) => {
  if (it.origen === 'banco') {
    const g = pagadorDeGlosa(it.detalle);
    return {
      nombre: g.nombre || g.generico || 'Transferencia',
      sub: g.rut ? `RUT ${g.rut}` : 'transferencia a la cuenta',
      desconocido: !g.nombre,
    };
  }
  const nombre = it.pagadorNombre ? nombrePropio(it.pagadorNombre) : null;
  return {
    nombre: nombre || it.pagador || 'Sin correo',
    sub: nombre ? it.pagador : '',
    fueraCrm: !it.empresasPagador?.length && !nombre,
  };
};

// La etiqueta de origen (30-11-2026): «Flow · Webpay» en morado o «Banco ·
// BCI» en azul. Antes era un icono de 11 px y no se distinguía de dónde venía.
function OrigenPago({ it }) {
  const esFlow = it.origen === 'flow';
  return esFlow ? (
    <span className="shrink-0 inline-flex items-center gap-1 rounded px-1.5 py-px text-xs font-semibold bg-sky-100 text-sky-700"
      title={`Pago con Flow${it.medio ? ` (${it.medio})` : ''}: tarjeta, Webpay, Khipu o Mach. Flow lo deposita después en el banco, junto con otros.`}>
      <CreditCard size={10} /> Flow{it.medio ? ` · ${medioCorto(it)}` : ''}
    </span>
  ) : (
    <span className="shrink-0 inline-flex items-center gap-1 rounded px-1.5 py-px text-xs font-semibold bg-blue-100 text-blue-700"
      title="Transferencia directa a la cuenta BCI de la oficina (sale de la cartola).">
      <Landmark size={10} /> Banco · BCI
    </span>
  );
}

// ── Una fila: fecha · quién pagó · a qué factura va · cuánto · acción ──────
function Fila({ it, grupo, abierto, onAbrir, ocupado, ...acciones }) {
  const p = it.propuesta;
  const esFlow = it.origen === 'flow';
  const concepto = conceptoDe(it);
  const accion = accionDe(it);
  const facturas = facturasDe(it);
  const propuestas = facturas.filter((f) => f.propuesta);
  const avisos = avisosDelPago(it).filter((a) => a.tono === 'amber');
  const sinFactura = resumenSinFactura(p.motivo);
  const quien = quienPago(it);
  const ocupadoAqui = ocupado === `ap-${it.id}` || ocupado === `li-${it.id}`;
  const debePropuesta = propuestas.reduce((s, f) => s + debeDe(f), 0);
  const empresasCand = [...new Set(facturas.map((f) => f.empresa))];

  const aprobarDirecto = (e) => {
    e.stopPropagation();
    if (it.ventaNueva && !p.aplicaciones.length) return acciones.onAprobar([], 'sugerida');
    acciones.onAprobar(p.aplicaciones.map(({ cobroId, monto }) => ({ cobroId, monto })), esFlow && p.confianza === 'exacta' ? 'orden' : 'sugerida');
  };
  const vincularDirecto = (e) => { e.stopPropagation(); acciones.onLigar(p.aplicaciones[0].cobroId); };
  const abrir = (e) => { e.stopPropagation(); onAbrir(); };

  const principal = {
    aprobar: <button disabled={!!ocupado} onClick={aprobarDirecto} className={BTN.primario}>{ocupadoAqui ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} {it.ventaNueva && !p.aplicaciones.length ? 'Verificar' : 'Aprobar'}</button>,
    revisar: <button disabled={!!ocupado} onClick={abrir} className={BTN.revisar}>Revisar</button>,
    elegir: <button disabled={!!ocupado} onClick={abrir} className={BTN.secundario}>Elegir</button>,
    buscar: <button disabled={!!ocupado} onClick={(e) => { e.stopPropagation(); acciones.onBuscar(); }} className={BTN.secundario}><Search size={13} /> Buscar</button>,
    vincular: <button disabled={!!ocupado} onClick={vincularDirecto} className={BTN.vincular}>{ocupadoAqui ? <Loader2 size={13} className="animate-spin" /> : <Link2 size={13} />} Vincular</button>,
  }[accion];

  // Elegir con muchas candidatas = solo calzó el monto: se dice así, sin listar
  // ocho empresas que no tienen nada que ver.
  const soloMonto = grupo === 'elegir' && facturas.length > 3;

  return (
    <div className={`border-b border-slate-100 last:border-0 ${abierto ? 'bg-slate-50/60' : ''}`}>
      <div role="button" tabIndex={0} onClick={onAbrir} onKeyDown={(e) => { if (e.key === 'Enter') onAbrir(); }}
        className={`grid grid-cols-[minmax(0,1fr)_auto] ${COLUMNAS} items-center gap-x-4 gap-y-1 px-4 py-2.5 cursor-pointer hover:bg-slate-50`}>
        {/* Fecha */}
        <div className="hidden lg:block text-xs tabular-nums text-slate-500">{diaCorto(it.fecha)}</div>

        {/* Quién pagó */}
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[13px] font-medium text-slate-900">
            <ChevronRight size={13} className={`shrink-0 text-slate-300 transition-transform ${abierto ? 'rotate-90' : ''}`} />
            <span className={`truncate ${quien.desconocido ? 'text-slate-500 font-normal' : ''}`} title={it.detalle || it.pagador}>{quien.nombre}</span>
          </p>
          <p className="ml-[19px] mt-0.5 flex items-center gap-1.5 text-xs text-slate-500 min-w-0">
            {/* DE DÓNDE VIENE, a la vista (30-11-2026): morado = Flow, azul = banco. */}
            <OrigenPago it={it} />
            <span className="truncate">{quien.sub}</span>
            {quien.fueraCrm && <span className="shrink-0 rounded bg-slate-100 px-1 text-xs text-slate-500">no está en el CRM</span>}
          </p>
          {esFlow && concepto.folio && <p className="ml-[19px] text-xs text-emerald-700">{concepto.titulo}</p>}
          <p className="ml-[19px] lg:hidden text-xs text-slate-400">{diaCorto(it.fecha)}</p>
        </div>

        {/* Monto (en celular va arriba a la derecha) */}
        <div className="lg:hidden text-right self-start">
          <p className="text-sm font-semibold tabular-nums text-slate-900">{clp(it.monto)}</p>
        </div>

        {/* A qué factura va */}
        <div className="col-span-2 lg:col-span-1 min-w-0 ml-[19px] lg:ml-0">
          {(grupo === 'aprobar' || grupo === 'ligar') && propuestas.length > 0 && (
            <>
              <p className="truncate text-xs font-medium text-slate-800" title={propuestas[0].empresa}>{propuestas[0].empresa}</p>
              <p className="text-xs text-slate-500 tabular-nums">
                {propuestas.length === 1 ? `Factura ${propuestas[0].folio || 's/f'}` : `Facturas ${propuestas.map((f) => f.folio || 's/f').join(', ')}`}
                {' · servicio '}{[...new Set(propuestas.map((f) => mesCorto(f.periodo)))].join(', ')}
                {grupo === 'ligar'
                  ? (propuestas[0].fechaPago ? ` · pagada ${diaCorto(propuestas[0].fechaPago)}` : ' · ya pagada')
                  : propuestas.length === 1 && propuestas[0].vence ? ` · vence ${diaCorto(propuestas[0].vence)}` : ''}
              </p>
            </>
          )}
          {grupo === 'aprobar' && !propuestas.length && it.ventaNueva && <p className="text-xs text-sky-700">Venta nueva: aún sin factura</p>}
          {grupo === 'elegir' && !soloMonto && (
            <>
              <p className="truncate text-xs text-slate-800" title={empresasCand.join(' · ')}>{empresasCand.join(' · ')}</p>
              <p className="text-xs text-slate-500">{facturas.length === 1 ? '1 factura posible' : `${facturas.length} facturas posibles`}</p>
            </>
          )}
          {soloMonto && (
            <>
              <p className="text-xs text-slate-500">Solo coincide el monto</p>
              <p className="truncate text-xs text-slate-400" title={empresasCand.join(' · ')}>{facturas.length} facturas de {empresasCand.length} empresas por {clp(it.monto)}</p>
            </>
          )}
          {grupo === 'sinFactura' && (
            <>
              <p className="truncate text-xs text-slate-700" title={sinFactura.titulo}>{sinFactura.titulo}</p>
              <p className="truncate text-xs text-slate-400" title={sinFactura.detalle}>{sinFactura.detalle}</p>
            </>
          )}
          {avisos.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1">
              {avisos.map((a) => <span key={a.texto} title={a.titulo} className={`rounded px-1.5 py-px text-xs ring-1 ring-inset ${TONO_AVISO[a.tono]}`}>{a.texto}</span>)}
            </div>
          )}
        </div>

        {/* Monto */}
        <div className="hidden lg:block text-right">
          <p className="text-sm font-semibold tabular-nums text-slate-900">{clp(it.monto)}</p>
          {grupo === 'aprobar' && propuestas.length > 0 && Math.abs(debePropuesta - it.monto) > 1 && (
            <p className="text-xs tabular-nums text-amber-700">factura {clp(debePropuesta)}</p>
          )}
        </div>

        {/* Acción */}
        <div className="col-span-2 lg:col-span-1 flex items-center justify-end gap-1">
          {principal}
        </div>
      </div>
      {it.contratos && (
        // CONTRATOS DE TRABAJO (16-12-2026): la glosa es de una empresa con
        // contratos por pagar en RRHH y el monto calza peso a peso.
        <div className="mx-4 mb-2.5 ml-[35px] flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs">
          <div className="min-w-0 flex-1">
            <p className="font-medium text-sky-900">Contratos de trabajo · {it.contratos.razonSocial}</p>
            <p className="text-sky-800/80">
              {it.contratos.trabajadores.length} contrato(s): {it.contratos.trabajadores.join(', ')} · {clp(it.contratos.total)}
              {it.contratos.dudosa && <span className="ml-1 text-amber-700">· hay otro abono de esta empresa que también calza: revisa cuál es</span>}
            </p>
          </div>
          <button disabled={!!ocupado} onClick={(e) => { e.stopPropagation(); acciones.onAprobarContratos(); }} className={BTN.primario}>
            {ocupado === `co-${it.id}` ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Aprobar como contratos
          </button>
        </div>
      )}
      {abierto && <Detalle it={it} grupo={grupo} ocupado={ocupado} {...acciones} />}
    </div>
  );
}

// ── La bandeja ──────────────────────────────────────────────────────────────
// 30-11-2026 · ORDEN DE LA PÁGINA (como jefe de proyecto: una tarea a la vez)
//   1. Arriba, el total y las cuatro listas como PESTAÑAS, en el orden en que
//      se trabajan: Sugeridos → Elegir factura → Sin coincidencia → Ya pagados.
//      Antes «Todos» apilaba las cuatro (134 filas seguidas) y no se sabía por
//      dónde empezar. Buscar sí mira en todas.
//   2. Una línea de «Orden de la cuenta» con lo que no es aprobar pagos
//      (cartola, depósitos de Flow, enlaces por anular, abonos antiguos): cada
//      uno se abre al tocarlo, en vez de ocupar media página abajo.
//   3. La lista de la pestaña, con cinco columnas: fecha · quién pagó · a qué
//      factura va · monto · acción. Lo demás está en el detalle de cada pago.
const ORDEN_GRUPOS = GRUPOS.map((g) => g.id);

export default function BandejaPagos() {
  const { user } = useAuth();
  const sid = user?.sessionId;
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [vista, setVistaEstado] = useState(() => leerLS(LS_VISTA, ''));
  const [q, setQ] = useState('');
  const [medio, setMedio] = useState('');
  const [mes, setMes] = useState('');
  const [desdeDias, setDesdeDias] = useState('');
  const [ocupado, setOcupado] = useState(null);
  const [eligiendo, setEligiendo] = useState(null);
  const [descartando, setDescartando] = useState(null);
  const [abierto, setAbierto] = useState(null);         // id del pago con el detalle abierto
  const [elegidas, setElegidas] = useState({});        // id del pago → ids de las facturas elegidas
  const [ultimos, setUltimos] = useState([]);          // aprobados en esta sesión, para deshacer
  const [panel, setPanel] = useState(null);            // 'depositos' | 'enlaces' | 'link' | 'revision' | null
  const porLink = usePagosPorLink();                   // lo aprobado solo (21-12-2026)
  const revision = useRevision();                      // lo que no cuadra (21-12-2026)

  const setVista = (v) => { setVistaEstado(v); guardarLS(LS_VISTA, v); setAbierto(null); };

  const cargar = useCallback(async () => {
    if (!sid) return;
    setCargando(true); setError(null);
    try { setDatos(await leer(await bandejaPagosApi(sid))); }
    catch (e) { setError(e.message); }
    finally { setCargando(false); }
    porLink.cargar(); revision.cargar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  const items = useMemo(() => datos?.items || [], [datos]);
  const meses = useMemo(() => [...new Set(items.flatMap(mesesDe))].sort().reverse(), [items]);
  const porGrupo = useMemo(() => {
    const t = q.trim().toLowerCase().replace(/[$.]/g, '');
    const desde = desdeDias ? sumarDias(hoyChile(), -Number(desdeDias)) : '';
    const coincide = (it) => (!t || [
      it.pagador, it.pagadorNombre, it.detalle, pagadorDeGlosa(it.detalle).nombre, String(Math.round(it.monto)),
      ...(it.empresasPagador || []), ...facturasDe(it).map((f) => `${f.empresa} ${f.folio}`),
    ].join(' ').toLowerCase().replace(/\./g, '').includes(t))
      && (!medio || it.origen === medio)
      && (!mes || mesesDe(it).includes(mes))
      && (!desde || String(it.fecha) >= desde);
    const g = Object.fromEntries(GRUPOS.map((x) => [x.id, []]));
    for (const it of [...items].sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)))) {
      if (coincide(it)) g[grupoDe(it)].push(it);
    }
    return g;
  }, [items, q, medio, mes, desdeDias]);
  const totalDe = (lista) => lista.reduce((s, it) => s + Number(it.monto || 0), 0);
  // El origen (Flow / Banco) filtra DENTRO de la pestaña y sus números lo
  // siguen; no es una búsqueda que muestre las cuatro listas (30-11-2026).
  const conteo = Object.fromEntries(GRUPOS.map((x) => [x.id, items.filter((it) => grupoDe(it) === x.id && (!medio || it.origen === medio))]));
  const filtrando = Boolean(q || mes || desdeDias);

  // La pestaña: la guardada si sigue existiendo; si no, la primera con pagos.
  const vistaActiva = ORDEN_GRUPOS.includes(vista) ? vista : (ORDEN_GRUPOS.find((id) => conteo[id]?.length) || 'aprobar');

  const r = datos?.resumen || {};
  const automatico = textoAutomatico(datos?.automatico, hoyChile());
  const diasCartola = r.ultimaCartola ? Math.round((new Date(`${hoyChile()}T12:00:00`) - new Date(`${r.ultimaCartola}T12:00:00`)) / 864e5) : null;
  // Se descarga cada 3 horas (04-12-2026). 4 días cubren un fin de semana largo
  // sin movimientos; más que eso es que el robot no está entrando.
  const cartolaAtrasada = diasCartola === null || diasCartola > 4;

  const aprobar = (it, aplicaciones, via) => accion(`ap-${it.id}`, async () => {
    const res = await leer(await aprobarPagoApi(sid, { origen: it.origen, id: it.id, aplicaciones, via, confianza: it.propuesta.confianza }));
    setUltimos((u) => [{ origen: it.origen, id: it.id, texto: `${clp(it.monto)} · ${quienPago(it).nombre}` }, ...u].slice(0, 10));
    setAbierto(null);
    return res;
  }, (res) => (res.ventaNueva ? 'Pago verificado (venta nueva)' : `Aplicado a ${res.aplicado.map((a) => `factura ${a.folio}`).join(', ')}${res.sobra ? ` · sobran ${clp(res.sobra)}` : ''}`));

  const aprobarContratos = (it) => accion(`co-${it.id}`, async () => {
    const res = await leer(await aprobarContratosApi(sid, { id: it.id, ids: it.contratos.ids }));
    // No va a «Últimos»: su Deshacer es de facturas. Se deshace en RRHH → Contratos.
    setAbierto(null);
    return res;
  }, (res) => `Pagados ${res.pagadas} contrato(s) de trabajo de ${res.empresa}`);

  const ligar = (it, cobroId) => accion(`li-${it.id}`, async () => { const x = await leer(await ligarYaPagadaApi(sid, { origen: it.origen, id: it.id, cobroId })); setAbierto(null); return x; },
    (res) => `Vinculado a la factura ${res.folio}`);

  const abrir = (it) => {
    setAbierto((a) => (a === it.id ? null : it.id));
    setElegidas((e) => (e[it.id] ? e : { ...e, [it.id]: it.propuesta.aplicaciones.map((a) => a.cobroId) }));
  };
  const elegir = (it, cobroId) => setElegidas((e) => ({
    ...e, [it.id]: alternarFactura(e[it.id] || [], cobroId, facturasDe(it), it.monto),
  }));

  if (cargando && !datos) return <div className="flex items-center justify-center py-16 text-slate-400"><Loader2 className="animate-spin" /></div>;
  if (error && !datos) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
        No se pudo cargar la bandeja: {error}. Hace falta el módulo Facturación para conciliar pagos.
      </div>
    );
  }

  // Con búsqueda o filtros se muestran todas las listas; sin ellos, solo la pestaña.
  const gruposVisibles = GRUPOS.filter((g) => (filtrando || g.id === vistaActiva) && porGrupo[g.id].length > 0);
  const nVisibles = gruposVisibles.reduce((s, g) => s + porGrupo[g.id].length, 0);
  const nDepositos = datos?.depositos?.length || 0;
  const nEnlaces = datos?.enlacesPorAnular?.length || 0;
  const alternarPanel = (p) => setPanel((x) => (x === p ? null : p));

  const Chip = ({ tono = 'slate', activo, onClick, children, title }) => {
    const tonos = {
      slate: 'bg-white text-slate-600 ring-[#efe8dd] hover:ring-slate-300',
      amber: 'bg-amber-50 text-amber-800 ring-amber-200 hover:ring-amber-300',
      emerald: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
    };
    const Tag = onClick ? 'button' : 'span';
    return (
      <Tag onClick={onClick} title={title}
        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs ring-1 ring-inset ${tonos[tono]} ${activo ? 'ring-slate-500' : ''}`}>
        {children}
      </Tag>
    );
  };

  return (
    <div className="flex flex-col gap-3">
      {/* 1 · Total y pestañas */}
      <div className="rounded-xl border border-[#efe8dd] bg-white">
        <div className="flex flex-wrap items-start justify-between gap-2 px-4 pt-3">
          <div className="min-w-0">
            <p className="text-sm text-slate-900">
              <span className="font-semibold tabular-nums">{items.length} pagos</span>
              <span className="text-slate-500"> por </span>
              <span className="font-semibold tabular-nums">{clp(r.totalPorAprobar)}</span>
              <span className="text-slate-500"> esperan tu visto bueno</span>
            </p>
            <p className={`mt-0.5 flex items-center gap-1 text-xs ${automatico.tono === 'amber' ? 'text-amber-700' : 'text-slate-400'}`}>
              <RefreshCw size={10} className="shrink-0" /> {automatico.texto}
            </p>
          </div>
          <button disabled={!!ocupado} onClick={() => accion('sync', async () => leer(await sincronizarFlowApi(sid, sumarDias(hoyChile(), -30), hoyChile())), (x) => `Flow: ${x.leidos} pagos leídos, ${x.nuevos} nuevos${x.automaticos ? ` · ${x.automaticos} por link aprobados solos` : ''}`)}
            className={BTN.secundario}>
            {ocupado === 'sync' ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Traer pagos de Flow
          </button>
        </div>

        <nav className="mt-3 flex gap-1 overflow-x-auto border-b border-[#efe8dd] px-3" aria-label="Listas de pagos">
          {GRUPOS.map((g, i) => {
            const activa = !filtrando && vistaActiva === g.id;
            const n = conteo[g.id].length;
            return (
              <button key={g.id} onClick={() => { setVista(g.id); setQ(''); setMes(''); setDesdeDias(''); }}
                className={`relative shrink-0 px-3 pb-2.5 pt-1 text-left transition-colors ${activa ? 'text-slate-900' : 'text-slate-500 hover:text-slate-800'}`}>
                <span className="flex items-center gap-1.5 text-xs font-medium">
                  <span className="text-xs text-slate-400 tabular-nums">{i + 1}</span>
                  <span className={`h-1.5 w-1.5 rounded-full ${g.punto}`} />
                  {g.titulo}
                  <span className={`rounded-full px-1.5 text-xs tabular-nums ${activa ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'}`}>{n}</span>
                </span>
                <span className="block pl-[22px] text-xs tabular-nums text-slate-400">{clp(totalDe(conteo[g.id]))}</span>
                {activa && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-slate-900" />}
              </button>
            );
          })}
        </nav>

        {/* 2 · Orden de la cuenta: lo que no es aprobar pagos */}
        <div className="flex flex-wrap items-center gap-1.5 px-4 py-2.5">
          <span className="mr-1 text-xs text-slate-400">Orden de la cuenta:</span>
          <Chip tono={cartolaAtrasada ? 'amber' : 'emerald'}
            title="El robot trae los movimientos del BCI cada 3 horas, de 08:00 a 23:00. Para traerlos ya: «Cuentas y movimientos» → Actualizar.">
            <Landmark size={11} />
            {diasCartola === null ? 'Sin cartola de la oficina' : `Cartola al ${dia(r.ultimaCartola > hoyChile() ? hoyChile() : r.ultimaCartola)}`}
            {!cartolaAtrasada && <span className="text-emerald-600">· al día</span>}
          </Chip>
          {nDepositos > 0 && (
            <Chip activo={panel === 'depositos'} onClick={() => alternarPanel('depositos')}>
              <HelpCircle size={11} /> {nDepositos} depósitos de Flow por explicar <ChevronDown size={11} className={panel === 'depositos' ? 'rotate-180' : ''} />
            </Chip>
          )}
          {nEnlaces > 0 && (
            <Chip tono="amber" activo={panel === 'enlaces'} onClick={() => alternarPanel('enlaces')}>
              <AlertTriangle size={11} /> {nEnlaces} enlaces de Flow por anular <ChevronDown size={11} className={panel === 'enlaces' ? 'rotate-180' : ''} />
            </Chip>
          )}
          {porLink.datos && (
            <Chip tono={porLink.datos.activo ? 'emerald' : 'slate'} activo={panel === 'link'} onClick={() => alternarPanel('link')}
              title="Los pagos por el link de una factura, por su saldo, quedan pagados solos.">
              <Zap size={11} /> Pagos por link: {porLink.datos.activo ? `se aprueban solos${porLink.datos.hoy ? ` · ${porLink.datos.hoy} hoy` : ''}` : 'apagado'}
              <ChevronDown size={11} className={panel === 'link' ? 'rotate-180' : ''} />
            </Chip>
          )}
          {revision.datos && (
            <Chip tono={revision.datos.problemas ? 'amber' : 'slate'} activo={panel === 'revision'} onClick={() => alternarPanel('revision')}
              title="Lo que no cuadra entre facturas, pagos de Flow y banco.">
              <ShieldAlert size={11} /> Revisión{revision.datos.problemas ? `: ${revision.datos.problemas} por mirar` : ': todo cuadra'}
              <ChevronDown size={11} className={panel === 'revision' ? 'rotate-180' : ''} />
            </Chip>
          )}
          {r.abonosAnteriores > 0 && (
            <Chip onClick={() => { if (window.confirm(`Se archivan ${r.abonosAnteriores} abonos anteriores al ${dia(r.desde)} como históricos. No cambia ninguna factura. ¿Seguir?`)) accion('arc', async () => leer(await archivarAnterioresApi(sid, r.desde)), (x) => `${x.archivados} abonos archivados`); }}
              title="Abonos de la cartola anteriores a la ventana de conciliación. Archivarlos no cambia ninguna factura.">
              <Inbox size={11} /> {r.abonosAnteriores} abonos antiguos · archivar
            </Chip>
          )}
        </div>

        {panel === 'depositos' && nDepositos > 0 && (
          <div className="border-t border-[#efe8dd] bg-slate-50/50">
            <p className="px-4 pt-2 text-xs text-slate-500">Flow junta varios pagos en un solo depósito al banco: no son pagos nuevos, solo hay que marcarlos como explicados.
              <button disabled={!!ocupado} onClick={() => accion('deps', () => ligarDepositosApi(sid), (x) => `${x.depositos} depósito(s) explicados`)} className="ml-2 font-medium text-emerald-700 underline">Explicar todos</button>
            </p>
            {datos.depositos.map((d) => (
              <div key={d.id} className="flex flex-wrap items-center gap-3 px-4 py-2 text-xs border-b border-slate-100 last:border-0">
                <span className="tabular-nums text-slate-500 w-16">{diaCorto(d.fecha)}</span>
                <span className="font-semibold tabular-nums text-slate-900 w-20">{clp(d.monto)}</span>
                <span className="flex-1 text-slate-600">{d.pagoIds.length} pago(s) de Flow depositados el {dia(d.fechaDeposito)}</span>
                <button disabled={!!ocupado} onClick={() => accion(`dep-${d.id}`, async () => leer(await marcarDepositoFlowApi(sid, d.id, d.pagoIds)), () => 'Depósito explicado')}
                  className={BTN.secundario}>Marcar explicado</button>
              </div>
            ))}
          </div>
        )}
        {panel === 'link' && <PagosPorLink datos={porLink.datos} onCambio={cargar} />}
        {panel === 'revision' && <RevisionConciliacion datos={revision.datos} />}
        {/* Flow no anula órdenes por API: este enlace aún se puede pagar (04-11-2026) */}
        {panel === 'enlaces' && nEnlaces > 0 && (
          <div className="border-t border-amber-200 bg-amber-50/40">
            <p className="px-4 pt-2 text-xs text-amber-900">
              Sus facturas ya no se cobran, pero el cliente todavía puede pagar el enlace y pagaría dos veces. En Flow: «Tus ventas» → «Pendientes» → abre el cobro → «Anular». Después «Traer pagos de Flow» los saca de aquí.
            </p>
            {datos.enlacesPorAnular.map((e) => (
              <div key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-2 text-xs border-b border-amber-100 last:border-0">
                <span className="tabular-nums font-medium text-slate-900">Orden {e.ordenFlow || e.orden}</span>
                <span className="font-semibold tabular-nums text-slate-900">{clp(e.monto)}</span>
                <span className="flex-1 min-w-0 truncate text-slate-600">Factura {e.folio} · {e.empresa}</span>
                <span className={e.vence ? 'text-slate-500' : 'font-medium text-rose-700'}>{e.vence ? `Vence el ${dia(e.vence)}` : 'No vence'}</span>
              </div>
            ))}
          </div>
        )}
      </div>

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

      {/* Búsqueda y filtros (buscan en las cuatro listas) */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        {/* DE DÓNDE VIENE EL PAGO (30-11-2026): Flow o banco, con cuántos hay. */}
        <div className="inline-flex shrink-0 rounded-md border border-[#efe8dd] bg-white p-0.5" role="group" aria-label="Origen del pago">
          {[
            { id: '', texto: 'Todo', n: items.length, activo: 'bg-slate-900 text-white' },
            { id: 'flow', texto: 'Flow', n: items.filter((x) => x.origen === 'flow').length, icono: CreditCard, activo: 'bg-sky-600 text-white' },
            { id: 'banco', texto: 'Banco', n: items.filter((x) => x.origen === 'banco').length, icono: Landmark, activo: 'bg-blue-600 text-white' },
          ].map((o) => {
            const Icono = o.icono;
            const on = medio === o.id;
            return (
              <button key={o.id || 'todo'} onClick={() => setMedio(o.id)}
                className={`inline-flex items-center gap-1.5 h-7 px-3 rounded text-xs font-medium transition-colors ${on ? o.activo : 'text-slate-600 hover:bg-slate-50'}`}>
                {Icono && <Icono size={12} />} {o.texto}
                <span className={`rounded-full px-1.5 text-xs tabular-nums ${on ? 'bg-white/25' : 'bg-slate-100 text-slate-500'}`}>{o.n}</span>
              </button>
            );
          })}
        </div>
        <div className="relative flex-1 min-w-0">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar en todas las listas: persona, RUT, correo, empresa, folio o monto"
            className="w-full h-8 pl-9 pr-8 text-xs rounded-md border border-[#efe8dd] bg-white outline-none focus:border-slate-400" />
          {q && <button onClick={() => setQ('')} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700" aria-label="Limpiar"><X size={14} /></button>}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <select value={mes} onChange={(e) => setMes(e.target.value)} className={select} aria-label="Mes de servicio de la factura">
            <option value="">Mes de servicio</option>
            {meses.map((m) => <option key={m} value={m}>Servicio {mesCorto(m)}</option>)}
          </select>
          <select value={desdeDias} onChange={(e) => setDesdeDias(e.target.value)} className={select} aria-label="Fecha del pago">
            <option value="">Fecha</option>
            <option value="7">Últimos 7 días</option>
            <option value="30">Últimos 30 días</option>
          </select>
        </div>
        {filtrando && (
          <button onClick={() => { setQ(''); setMedio(''); setMes(''); setDesdeDias(''); }} className={BTN.fantasma}>Limpiar</button>
        )}
      </div>

      {/* 3 · La lista */}
      {nVisibles === 0 && (
        <div className="rounded-xl border border-[#efe8dd] bg-white py-12 text-center">
          <Inbox size={22} className="mx-auto text-slate-300" />
          <p className="mt-2 text-sm text-slate-600">{filtrando ? 'Ningún pago coincide con la búsqueda.' : 'Esta lista está vacía. ¡Bien!'}</p>
        </div>
      )}
      {gruposVisibles.map((g) => {
        const lista = porGrupo[g.id];
        // Los botones en bloque actúan SOLO sobre lo que se ve (22-12-2026): con el
        // filtro en Flow, «Aprobar los 3 seguros» aprobaba 3 transferencias ocultas.
        const seguros = g.id === 'aprobar' ? lista.filter(vaEnBloque) : [];
        const idsDe = (l) => l.map((it) => it.id);
        return (
          <section key={g.id} className="rounded-xl border border-[#efe8dd] bg-white">
            <header className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-t-xl border-b border-[#efe8dd] px-4 py-2.5">
              <span className={`h-2 w-2 rounded-full ${g.punto}`} />
              <div className="min-w-0">
                <p className="text-[13px] font-semibold text-slate-900">
                  {g.titulo} <span className="font-normal text-slate-500 tabular-nums">· {lista.length} · {clp(totalDe(lista))}</span>
                </p>
                <p className="text-xs text-slate-500">{g.ayuda}</p>
              </div>
              <span className="flex-1" />
              {seguros.length > 0 && (
                <button disabled={!!ocupado}
                  onClick={() => { if (window.confirm(textoConfirmarBloque(seguros))) accion('blo', async () => leer(await aprobarEnBloqueApi(sid, 'aprobables', idsDe(seguros))), (x) => `${x.aprobados} pago(s) aprobados por ${clp(x.monto)}${x.saltados.length ? ` · ${x.saltados.length} saltados` : ''}`); }}
                  className={BTN.primario}>
                  {ocupado === 'blo' ? <Loader2 size={13} className="animate-spin" /> : <CheckCheck size={13} />} {seguros.length === 1 ? 'Aprobar el seguro' : `Aprobar los ${seguros.length} seguros`}
                </button>
              )}
              {g.id === 'ligar' && (
                <button disabled={!!ocupado || !lista.length}
                  onClick={() => accion('reg', async () => leer(await aprobarEnBloqueApi(sid, 'registrados', idsDe(lista))), (x) => `${x.aprobados} pago(s) vinculados a facturas ya pagadas${x.saltados.length ? ` · ${x.saltados.length} saltados` : ''}`)}
                  className={BTN.vincular}>
                  {ocupado === 'reg' ? <Loader2 size={13} className="animate-spin" /> : <Link2 size={13} />} {lista.length === 1 ? 'Vincular el pago' : `Vincular los ${lista.length}`}
                </button>
              )}
            </header>
            <div className={`hidden lg:grid ${COLUMNAS} gap-x-4 px-4 pt-2 pb-1 text-xs text-slate-400 border-b border-slate-100`}>
              <span>Fecha</span><span className="pl-[19px]">Quién pagó</span>
              <span>{g.id === 'elegir' ? 'Facturas posibles' : g.id === 'sinFactura' ? 'Por qué no calza' : 'Factura'}</span>
              <span className="text-right">Monto</span><span />
            </div>
            {lista.map((it) => (
              <Fila key={`${it.origen}-${it.id}`} it={it} grupo={g.id} ocupado={ocupado}
                abierto={abierto === it.id}
                onAbrir={() => abrir(it)}
                elegidas={elegidas[it.id] || it.propuesta.aplicaciones.map((a) => a.cobroId)}
                onElegir={(cid) => elegir(it, cid)}
                onAprobar={(aplicaciones, via) => aprobar(it, aplicaciones, via)}
                onAprobarContratos={() => aprobarContratos(it)}
                onLigar={(cobroId) => ligar(it, cobroId)}
                onBuscar={() => setEligiendo(it)}
                onDescartar={() => setDescartando(it)} />
            ))}
          </section>
        );
      })}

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
