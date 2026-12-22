import React, { useCallback, useEffect, useState } from 'react';
import { toast } from '@/components/ui/use-toast';
import { hoyChile, sumarDias } from '@/lib/hoyChile';
import { abrirCaso, abrirComprobante, asignarResponsableCobranza, crearAcuerdo, getFichaPlan, resolverCaso } from '@/services/cobranzaPlanService';
import { getUsersApi } from '@/services/userService';

// CASOS, ACUERDO, RESPONSABLE, COMPROBANTES E HISTORIAL dentro de la ficha de
// cobranza del cliente (21-12-2026). `abiertas`: sus facturas por pagar.
const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
const fecha = (d) => new Date(String(d).length === 10 ? `${d}T12:00:00` : d).toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: '2-digit' });
const boton = 'text-[12px] font-medium border border-slate-200 text-slate-700 bg-white hover:bg-slate-50 rounded-md px-2.5 py-1 disabled:opacity-50';

const FichaPlan = ({ empresaId, abiertas, vencida, sessionId, soloCobranza, onCambio }) => {
  const [d, setD] = useState(null);
  const [abrir, setAbrir] = useState(null);         // 'disputa' | 'suspension' | 'incobrable' | 'acuerdo'
  const [motivo, setMotivo] = useState('');
  const [cobroId, setCobroId] = useState('');
  const [cuotas, setCuotas] = useState(3);
  const [primera, setPrimera] = useState(sumarDias(hoyChile(), 7));
  const [guardando, setGuardando] = useState(false);
  const [equipo, setEquipo] = useState([]);

  const traer = useCallback(async () => { try { setD(await getFichaPlan(sessionId, empresaId)); } catch { /* la ficha se ve igual, sin esta parte */ } }, [sessionId, empresaId]);
  useEffect(() => { traer(); }, [traer]);
  useEffect(() => {
    if (soloCobranza) return;
    getUsersApi(sessionId, { limit: 50 }).then((r) => r.json()).then((x) => setEquipo((x?.users || x?.usuarios || x?.data || (Array.isArray(x) ? x : [])).filter((u) => u.activo !== false && u.rol !== 'Cliente'))).catch(() => {});
  }, [sessionId, soloCobranza]);

  const hacer = async (fn, listo) => {
    setGuardando(true);
    try { await fn(); toast({ title: listo }); setAbrir(null); setMotivo(''); await traer(); onCambio?.(); } catch (e) { toast({ variant: 'destructive', title: 'No se pudo', description: e.message }); }
    setGuardando(false);
  };
  const guardar = (e) => {
    e.preventDefault();
    if (abrir === 'acuerdo') return hacer(() => crearAcuerdo(sessionId, { empresaId, cuotas, primera, motivo }), 'Acuerdo creado');
    return hacer(() => abrirCaso(sessionId, { empresaId, tipo: abrir, motivo, cobroId: abrir === 'suspension' ? null : (cobroId || abiertas[0]?.id) }), abrir === 'disputa' ? 'Factura en disputa: no se le cobra' : 'Pedido: falta que otra persona lo apruebe');
  };
  if (!d) return null;

  const sinWa = d.casos.find((k) => k.tipo === 'sin_whatsapp');
  return (
    <>
      {d.hayPlan && (
        <div className="px-5 py-3 border-b border-slate-100 space-y-2" data-testid="ficha-plan">
          {d.casos.map((k) => (
            <div key={k.id} className="rounded-lg border border-slate-200 px-3 py-2 text-[12.5px]">
              <div className="flex items-start justify-between gap-3">
                <p className="text-slate-800"><b>{k.nombre}</b>{k.folio ? ` · factura ${k.folio}` : ''}{k.estado === 'pedido' ? ' · por aprobar' : ''}<span className="block text-[12px] text-slate-500">{k.motivo}{k.motivo ? ' · ' : ''}{k.pedidoPor || ''} {fecha(k.fecha)}</span></p>
                <button className="text-slate-600 underline underline-offset-2 shrink-0" disabled={guardando} onClick={() => hacer(() => resolverCaso(sessionId, k.id, 'cerrar'), 'Caso cerrado')}>Cerrar</button>
              </div>
              {k.acuerdo && (
                <ul className="mt-1.5 grid grid-cols-2 gap-x-4 text-[12px]">
                  {k.acuerdo.cuotas.map((c) => <li key={c.n} className="flex justify-between tabular-nums"><span>{fecha(c.fecha)} · {clp(c.monto)}</span><span className={c.estado === 'pagada' ? 'text-emerald-700' : c.estado === 'vencida' ? 'text-red-600' : 'text-slate-500'}>{c.estado === 'hoy' ? 'vence hoy' : c.estado}</span></li>)}
                </ul>
              )}
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-1.5">
            {abiertas.length > 0 && <button className={boton} onClick={() => setAbrir(abrir === 'disputa' ? null : 'disputa')}>Poner en disputa</button>}
            {vencida > 0 && !d.casos.some((k) => k.tipo === 'acuerdo') && <button className={boton} onClick={() => setAbrir(abrir === 'acuerdo' ? null : 'acuerdo')}>Acuerdo en cuotas</button>}
            {vencida > 0 && !d.casos.some((k) => k.tipo === 'suspension') && <button className={boton} onClick={() => setAbrir(abrir === 'suspension' ? null : 'suspension')}>Pedir suspensión</button>}
            {abiertas.length > 0 && <button className={boton} onClick={() => setAbrir(abrir === 'incobrable' ? null : 'incobrable')}>Dar por incobrable</button>}
            {!sinWa && <button className={boton} disabled={guardando} onClick={() => hacer(() => abrirCaso(sessionId, { empresaId, tipo: 'sin_whatsapp' }), 'No se le escribirá por WhatsApp')}>No escribir por WhatsApp</button>}
            {!soloCobranza && equipo.length > 0 && (
              <select defaultValue="" aria-label="Quién le cobra" disabled={guardando} onChange={(e) => e.target.value && hacer(() => asignarResponsableCobranza(sessionId, empresaId, e.target.value === '-' ? null : e.target.value), 'Responsable de cobranza guardado')} className="text-[12px] border border-slate-200 rounded-md px-2 py-1 text-slate-700">
                <option value="">Quién le cobra…</option><option value="-">El responsable de siempre</option>
                {equipo.map((u) => <option key={u.id} value={u.id}>{u.nombre}</option>)}
              </select>
            )}
          </div>
          {abrir && (
            <form onSubmit={guardar} className="flex flex-wrap items-end gap-2 bg-slate-50 rounded-lg p-3">
              {['disputa', 'incobrable'].includes(abrir) && (
                <select value={cobroId || abiertas[0]?.id || ''} onChange={(e) => setCobroId(e.target.value)} aria-label="Factura" className="text-[12.5px] border border-slate-300 rounded-md px-2 py-1.5">
                  {abiertas.map((c) => <option key={c.id} value={c.id}>Factura {c.folio} · {clp(c.falta)}</option>)}
                </select>
              )}
              {abrir === 'acuerdo' && <>
                <label className="text-[12px] text-slate-600">Cuotas<select value={cuotas} onChange={(e) => setCuotas(Number(e.target.value))} className="block border border-slate-300 rounded-md px-2 py-1.5 text-[12.5px]">{[2, 3, 4, 5, 6, 8, 10, 12].map((n) => <option key={n} value={n}>{n} de {clp(vencida / n)}</option>)}</select></label>
                <label className="text-[12px] text-slate-600">Primera cuota<input type="date" value={primera} min={hoyChile()} onChange={(e) => setPrimera(e.target.value)} className="block border border-slate-300 rounded-md px-2 py-1 text-[12.5px]" /></label>
              </>}
              <input value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={1000} aria-label="Motivo" placeholder={abrir === 'acuerdo' ? 'Detalle (opcional)' : 'Motivo'} className="flex-1 min-w-[180px] border border-slate-300 rounded-md px-2.5 py-1.5 text-[12.5px]" />
              <button type="submit" disabled={guardando || (abrir !== 'acuerdo' && motivo.trim().length < 5)} className="text-[12px] font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-md px-3 py-1.5 disabled:opacity-40">Guardar</button>
            </form>
          )}
        </div>
      )}
      {d.comprobantes.length > 0 && (
        <div className="px-5 py-3 border-b border-slate-100 text-[12.5px]">
          <p className="text-xs font-medium text-slate-500 mb-1">Comprobantes de pago</p>
          {d.comprobantes.map((c) => <button key={c.id} className="block text-slate-700 underline underline-offset-2" onClick={() => abrirComprobante(sessionId, c.id).catch((e) => toast({ variant: 'destructive', title: 'Comprobante', description: e.message }))}>Factura {c.folio}: {c.nombre}</button>)}
        </div>
      )}
      {d.historial.length > 0 && (
        <details className="px-5 py-3 border-b border-slate-100 text-[12.5px]">
          <summary className="cursor-pointer text-slate-700">Historial de cambios ({d.historial.length})</summary>
          <ul className="mt-2 space-y-1.5">{d.historial.map((h, i) => <li key={i} className="text-slate-700">{h.descripcion}<span className="block text-xs text-slate-500">{new Date(h.fecha).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' })} · {h.usuario || 'Sistema'}</span></li>)}</ul>
        </details>
      )}
    </>
  );
};

export default FichaPlan;
