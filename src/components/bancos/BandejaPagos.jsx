// PAGOS POR APROBAR · 06-10-2026
//
// Cada pago (Flow o abono de la cartola de la oficina) con la factura que el
// sistema propone, por qué, y con qué confianza. NADA se marca pagado sin un
// visto bueno (decisión de Felipe): se aprueba uno a uno o en bloque los
// seguros, y se elige a mano solo lo dudoso.
// Backend: src/services/flow/pagosFlow.js · plan: docs/plan-pagos-flow-conciliacion.md
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, RefreshCw, CheckCheck, Link2, AlertTriangle, CreditCard, Landmark, X, Search, Undo2 } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { toast } from '@/components/ui/use-toast';
import {
  bandejaPagosApi, sincronizarFlowApi, aprobarPagoApi, aprobarEnBloqueApi, ligarYaPagadaApi,
  descartarPagoApi, marcarDepositoFlowApi, archivarAnterioresApi, deshacerPagoApi,
} from '@/services/conciliacionService';
import { hoyChile, sumarDias } from '@/lib/hoyChile';

const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
const dia = (f) => (f ? f.split('-').reverse().join('-') : '—');

const NIVELES = {
  exacta: { texto: 'Exacta', clase: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  alta: { texto: 'Alta', clase: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  media: { texto: 'Media', clase: 'bg-amber-50 text-amber-800 border-amber-200' },
  baja: { texto: 'Baja', clase: 'bg-orange-50 text-orange-800 border-orange-200' },
  registrado: { texto: 'Ya registrado', clase: 'bg-sky-50 text-sky-800 border-sky-200' },
  ninguna: { texto: 'Sin propuesta', clase: 'bg-slate-100 text-slate-600 border-slate-200' },
};
const FILTROS = [
  { id: 'todos', texto: 'Todos' },
  { id: 'seguros', texto: 'Exacta y alta', test: (c) => c === 'exacta' || c === 'alta' },
  { id: 'media', texto: 'Media', test: (c) => c === 'media' },
  { id: 'baja', texto: 'Baja', test: (c) => c === 'baja' },
  { id: 'registrado', texto: 'Ya registrados', test: (c) => c === 'registrado' },
  { id: 'ninguna', texto: 'Sin propuesta', test: (c) => !c },
];

async function leer(res) {
  const d = await res.json().catch(() => ({}));
  if (!res.ok || d?.success === false) throw new Error(d?.message || `Error ${res.status}`);
  return d;
}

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
          <div>
            <p className="text-sm font-semibold text-slate-900">Elegir factura(s) para {clp(item.monto)}</p>
            <p className="text-xs text-slate-500">{item.origen === 'flow' ? `Flow · ${item.pagador || 'sin correo'}` : `Banco · ${item.detalle}`} · {dia(item.fecha)}</p>
          </div>
          <button onClick={onCerrar} className="text-slate-400 hover:text-slate-700" aria-label="Cerrar"><X size={16} /></button>
        </div>
        <div className="px-4 py-2 border-b border-[#efe8dd] relative">
          <Search size={14} className="absolute left-6 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por empresa, folio, mes o monto"
            className="w-full h-8 pl-8 pr-2 text-xs rounded-md border border-[#efe8dd] bg-slate-50 outline-none focus:border-blue-400" />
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
                  <span className="text-slate-500">Factura {c.folio} · {c.periodo}{candidatasIds.has(c.id) ? ' · sugerida' : ''}</span>
                </span>
                <span className="tabular-nums text-slate-700">saldo {clp(c.saldo)}</span>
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
            className="px-3 py-1.5 rounded-md bg-emerald-600 text-white text-xs font-medium disabled:opacity-40 hover:bg-emerald-700">
            Aprobar con estas facturas
          </button>
        </div>
      </div>
    </div>
  );
}

export default function BandejaPagos() {
  const { user } = useAuth();
  const sid = user?.sessionId;
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [filtro, setFiltro] = useState('todos');
  const [ocupado, setOcupado] = useState(null);
  const [eligiendo, setEligiendo] = useState(null);
  const [ultimos, setUltimos] = useState([]); // aprobados en esta sesión, para deshacer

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
  const visibles = useMemo(() => {
    const f = FILTROS.find((x) => x.id === filtro);
    return f?.test ? items.filter((it) => f.test(it.propuesta.confianza)) : items;
  }, [items, filtro]);
  const cuenta = (id) => {
    const f = FILTROS.find((x) => x.id === id);
    return f?.test ? items.filter((it) => f.test(it.propuesta.confianza)).length : items.length;
  };

  const r = datos?.resumen || {};
  const diasCartola = r.ultimaCartola ? Math.round((new Date(`${hoyChile()}T12:00:00`) - new Date(`${r.ultimaCartola}T12:00:00`)) / 864e5) : null;

  const aprobar = (it, aplicaciones, via) => accion(`ap-${it.id}`, async () => {
    const res = await leer(await aprobarPagoApi(sid, {
      origen: it.origen, id: it.id, aplicaciones, via,
      confianza: it.propuesta.confianza,
    }));
    setUltimos((u) => [{ origen: it.origen, id: it.id, texto: `${clp(it.monto)} · ${it.pagador || it.detalle}` }, ...u].slice(0, 10));
    return res;
  }, (res) => (res.ventaNueva ? 'Pago verificado (venta nueva)' : `Aplicado a ${res.aplicado.map((a) => `factura ${a.folio}`).join(', ')}${res.sobra ? ` · sobran ${clp(res.sobra)}` : ''}`));

  const ligar = (it) => accion(`li-${it.id}`, async () => leer(await ligarYaPagadaApi(sid, {
    origen: it.origen, id: it.id, cobroId: it.propuesta.aplicaciones[0].cobroId,
  })), (res) => `Ligado a la factura ${res.folio}`);

  const descartar = (it) => {
    const nota = window.prompt('¿Por qué se descarta? (aporte de socio, devolución, pago de prueba…)');
    if (!nota?.trim()) return;
    accion(`de-${it.id}`, async () => leer(await descartarPagoApi(sid, it.origen, it.id, nota)), () => 'Descartado');
  };

  if (cargando && !datos) return <div className="flex items-center justify-center py-16 text-slate-400"><Loader2 className="animate-spin" /></div>;
  if (error && !datos) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
        No se pudo cargar la bandeja: {error}. Hace falta el módulo Facturación para conciliar pagos.
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {/* Resumen y acciones en bloque */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#efe8dd] bg-white px-3 py-2.5">
        <span className="text-sm font-semibold text-slate-900">Pagos por aprobar</span>
        <span className="text-xs text-slate-500">{items.length} · {clp(r.totalPorAprobar)}</span>
        <span className="flex-1" />
        <button disabled={!!ocupado} onClick={() => accion('sync', async () => leer(await sincronizarFlowApi(sid, sumarDias(hoyChile(), -30), hoyChile())), (x) => `Flow: ${x.leidos} pagos leídos, ${x.nuevos} nuevos`)}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-[#efe8dd] text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50">
          {ocupado === 'sync' ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Traer pagos de Flow (30 días)
        </button>
        <button disabled={!!ocupado || !r.registrados} onClick={() => accion('reg', async () => leer(await aprobarEnBloqueApi(sid, 'registrados')), (x) => `${x.aprobados} pago(s) ligados a facturas ya pagadas${x.saltados.length ? ` · ${x.saltados.length} saltados` : ''}`)}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-sky-200 bg-sky-50 text-xs text-sky-800 hover:bg-sky-100 disabled:opacity-40">
          {ocupado === 'reg' ? <Loader2 size={13} className="animate-spin" /> : <Link2 size={13} />} Ligar {r.registrados || 0} ya registrados
        </button>
        <button disabled={!!ocupado || !r.enBloque}
          onClick={() => { if (window.confirm(`Se aprueban ${r.enBloque} pago(s) de confianza exacta o alta: sus facturas quedan pagadas. ¿Seguir?`)) accion('blo', async () => leer(await aprobarEnBloqueApi(sid, 'aprobables')), (x) => `${x.aprobados} pago(s) aprobados por ${clp(x.monto)}${x.saltados.length ? ` · ${x.saltados.length} saltados` : ''}`); }}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-emerald-600 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-40">
          {ocupado === 'blo' ? <Loader2 size={13} className="animate-spin" /> : <CheckCheck size={13} />} Aprobar {r.enBloque || 0} seguros
        </button>
      </div>

      {/* Avisos de la cartola */}
      {(diasCartola === null || diasCartola > 7 || r.abonosAnteriores > 0) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <AlertTriangle size={14} className="shrink-0" />
          {diasCartola === null
            ? <span>No hay cartola cargada de {r.empresaPropia || 'la oficina'}: las transferencias directas no aparecen.</span>
            : diasCartola > 7 && <span>La última cartola de {r.empresaPropia} es del <b>{dia(r.ultimaCartola)}</b> (hace {diasCartola} días): sube la nueva en «Movimientos» para ver las transferencias.</span>}
          {r.abonosAnteriores > 0 && (
            <span>
              {r.abonosAnteriores} abono(s) anteriores al {dia(r.desde)} sin revisar (meses ya cobrados con la planilla).{' '}
              <button disabled={!!ocupado} className="underline font-medium"
                onClick={() => { if (window.confirm(`Se archivan ${r.abonosAnteriores} abonos anteriores al ${dia(r.desde)} como históricos. No cambia ninguna factura. ¿Seguir?`)) accion('arc', async () => leer(await archivarAnterioresApi(sid, r.desde)), (x) => `${x.archivados} abonos archivados`); }}>
                Archivarlos como históricos
              </button>
            </span>
          )}
        </div>
      )}

      {/* Deshacer lo último */}
      {ultimos.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
          <span>Aprobados recién:</span>
          {ultimos.map((u) => (
            <button key={u.id} disabled={!!ocupado}
              onClick={() => accion(`un-${u.id}`, async () => { const x = await leer(await deshacerPagoApi(sid, u.origen, u.id)); setUltimos((l) => l.filter((y) => y.id !== u.id)); return x; }, () => 'Deshecho: la factura volvió a pendiente')}
              className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 hover:bg-slate-50">
              <Undo2 size={11} /> {u.texto}
            </button>
          ))}
        </div>
      )}

      {/* Filtros */}
      <div className="flex flex-wrap gap-1.5">
        {FILTROS.map((f) => (
          <button key={f.id} onClick={() => setFiltro(f.id)}
            className={`h-7 px-2.5 rounded-md text-xs border ${filtro === f.id ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-[#efe8dd] hover:bg-slate-50'}`}>
            {f.texto} <span className="opacity-60">{cuenta(f.id)}</span>
          </button>
        ))}
      </div>

      {/* La lista */}
      <div className="rounded-xl border border-[#efe8dd] bg-white overflow-x-auto">
        {visibles.length === 0 ? (
          <p className="p-6 text-center text-sm text-slate-500">No hay pagos en este filtro.</p>
        ) : (
          <table className="w-full min-w-[860px] text-left text-xs">
            <thead className="bg-slate-50 text-[11px] text-slate-500">
              <tr>
                <th className="px-3 py-2 font-medium">Fecha</th>
                <th className="px-3 py-2 font-medium">Pago</th>
                <th className="px-3 py-2 font-medium text-right">Monto</th>
                <th className="px-3 py-2 font-medium">Factura propuesta y motivo</th>
                <th className="px-3 py-2 font-medium text-right">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibles.map((it) => {
                const p = it.propuesta;
                const nivel = NIVELES[p.confianza] || NIVELES.ninguna;
                const yaReg = p.confianza === 'registrado';
                const puedeAprobar = (p.aplicaciones.length > 0 && !yaReg) || it.ventaNueva;
                return (
                  <tr key={`${it.origen}-${it.id}`} className="align-top hover:bg-slate-50/60">
                    <td className="px-3 py-2 whitespace-nowrap tabular-nums text-slate-600">{dia(it.fecha)}</td>
                    <td className="px-3 py-2 max-w-[220px]">
                      <span className="inline-flex items-center gap-1 text-slate-900">
                        {it.origen === 'flow' ? <CreditCard size={12} className="text-violet-600" /> : <Landmark size={12} className="text-blue-600" />}
                        {it.origen === 'flow' ? `Flow · ${it.medio || ''}` : 'Banco'}
                      </span>
                      <span className="block truncate text-slate-500" title={it.pagador || it.detalle}>{it.pagador || it.detalle}</span>
                      {it.ventaNueva && <span className="text-[11px] text-violet-700">Venta nueva por WhatsApp</span>}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums font-medium text-slate-900 whitespace-nowrap">{clp(it.monto)}</td>
                    <td className="px-3 py-2">
                      <span className={`inline-block rounded border px-1.5 py-px text-[11px] ${nivel.clase}`}>{nivel.texto}</span>
                      {p.aplicaciones.map((a) => a.cobro && (
                        <span key={a.cobroId} className="ml-1.5 text-slate-800">
                          {a.cobro.empresa} · factura <b>{a.cobro.folio}</b> ({a.cobro.periodo}) · {clp(a.monto)}
                        </span>
                      ))}
                      <p className="mt-0.5 text-slate-500 leading-snug">{p.motivo}</p>
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      <div className="inline-flex gap-1">
                        {yaReg && (
                          <button disabled={!!ocupado} onClick={() => ligar(it)}
                            className="h-7 px-2 rounded-md border border-sky-200 bg-sky-50 text-sky-800 hover:bg-sky-100 disabled:opacity-40">Ligar</button>
                        )}
                        {puedeAprobar && (
                          <button disabled={!!ocupado} onClick={() => aprobar(it, p.aplicaciones.map(({ cobroId, monto }) => ({ cobroId, monto })), it.origen === 'flow' && p.confianza === 'exacta' ? 'orden' : 'sugerida')}
                            className="h-7 px-2 rounded-md bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40">
                            {ocupado === `ap-${it.id}` ? <Loader2 size={12} className="animate-spin" /> : 'Aprobar'}
                          </button>
                        )}
                        <button disabled={!!ocupado} onClick={() => setEligiendo(it)}
                          className="h-7 px-2 rounded-md border border-[#efe8dd] text-slate-700 hover:bg-slate-50 disabled:opacity-40">Elegir</button>
                        <button disabled={!!ocupado} onClick={() => descartar(it)}
                          className="h-7 px-2 rounded-md text-slate-500 hover:text-red-700 hover:bg-red-50 disabled:opacity-40">Descartar</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Depósitos de Flow en la cartola */}
      {datos?.depositos?.length > 0 && (
        <div className="rounded-xl border border-[#efe8dd] bg-white">
          <p className="px-3 py-2 text-xs font-semibold text-slate-800 border-b border-[#efe8dd]">Depósitos de Flow en el banco</p>
          {datos.depositos.map((d) => (
            <div key={d.id} className="flex items-center gap-3 px-3 py-2 text-xs border-b border-slate-100 last:border-0">
              <span className="tabular-nums text-slate-600">{dia(d.fecha)}</span>
              <span className="flex-1 text-slate-700">{clp(d.monto)} = {d.pagoIds.length} pago(s) de Flow depositados el {dia(d.fechaDeposito)}</span>
              <button disabled={!!ocupado} onClick={() => accion(`dep-${d.id}`, async () => leer(await marcarDepositoFlowApi(sid, d.id, d.pagoIds)), () => 'Depósito explicado')}
                className="h-7 px-2 rounded-md border border-[#efe8dd] hover:bg-slate-50 disabled:opacity-40">Marcar explicado</button>
            </div>
          ))}
        </div>
      )}

      {eligiendo && (
        <ElegirFactura item={eligiendo} pendientes={datos?.pendientes || []} onCerrar={() => setEligiendo(null)}
          onAplicar={(aplicaciones) => { const it = eligiendo; setEligiendo(null); aprobar(it, aplicaciones, 'manual'); }} />
      )}
    </div>
  );
}
