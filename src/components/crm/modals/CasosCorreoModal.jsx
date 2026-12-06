// Casos de correo: eliges uno y quedan marcados los clientes que calzan, con su
// texto puesto. NO envía: deja todo listo en Correo Masivo para revisarlo.
import React, { useEffect, useMemo, useState } from 'react';
import { X, Search, Loader2 } from 'lucide-react';
import { segmentosCorreoApi } from '@/services/correosService';
import { CASOS, destinatariosDe, grupoLibre } from '@/lib/casosCorreo';

const sesion = () => { try { return JSON.parse(localStorage.getItem('user') || '{}').sessionId; } catch { return null; } };
const sel = 'grow basis-full sm:basis-0 min-w-0 h-9 border border-[#efe8dd] rounded-lg px-2 text-xs bg-white text-slate-800';

const CasosCorreoModal = ({ onUsar, onClose }) => {
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [plan, setPlan] = useState('');
  const [sinServicio, setSinServicio] = useState('');

  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const d = await (await segmentosCorreoApi(sesion())).json();
        if (!d.success) throw new Error(d.message);
        if (vivo) setDatos(d);
      } catch (e) { if (vivo) setError(e.message || 'No se pudieron cargar los casos.'); }
    })();
    const tecla = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', tecla);
    return () => { vivo = false; window.removeEventListener('keydown', tecla); };
  }, [onClose]);

  const casos = useMemo(() => (datos ? CASOS.map((c) => {
    const d = destinatariosDe(c, datos);
    return { ...c, ...d, total: (d.ids || d.filas).length };
  }) : []), [datos]);
  const visibles = casos.filter((c) => `${c.nombre} ${c.aQuien} ${c.grupo}`.toLowerCase().includes(q.trim().toLowerCase()));
  const grupos = [...new Set(visibles.map((c) => c.grupo))];
  const planes = [...new Set((datos?.fichas || []).flatMap((f) => f.planes))].sort();
  const libre = datos && (plan || sinServicio) ? grupoLibre({ plan, sinServicio }, datos) : null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-3" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Casos de correo" onClick={(e) => e.stopPropagation()}
        className="bg-white w-full max-w-3xl h-[88vh] rounded-2xl border border-[#efe8dd] shadow-2xl flex flex-col overflow-hidden">
        <div className="shrink-0 px-4 py-3 border-b border-[#efe8dd] flex items-center gap-3">
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold text-slate-900">¿A quién le quieres escribir?</p>
            <p className="text-xs text-slate-500">Elige un caso y revisa el correo antes de enviarlo.</p>
          </div>
          <button onClick={onClose} aria-label="Cerrar" className="text-slate-400 hover:text-slate-700"><X size={18} /></button>
        </div>
        {error ? <p className="p-6 text-sm text-red-600">{error}</p>
          : !datos ? <div className="flex-1 flex items-center justify-center text-slate-400"><Loader2 className="animate-spin" /></div> : (
            <>
              <div className="shrink-0 p-3 border-b border-[#efe8dd] bg-[#faf7f2] space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <select aria-label="Con el plan" value={plan} onChange={(e) => setPlan(e.target.value)} className={sel}>
                    <option value="">Con cualquier plan</option>
                    {planes.map((p) => <option key={p} value={p}>Con el plan {p}</option>)}
                  </select>
                  <select aria-label="Sin el servicio" value={sinServicio} onChange={(e) => setSinServicio(e.target.value)} className={sel}>
                    <option value="">Tengan o no un servicio</option>
                    {datos.catalogo.map((s) => <option key={s} value={s}>Que no tienen {s}</option>)}
                  </select>
                  <button disabled={!libre?.ids.length} onClick={() => onUsar({ ids: libre.ids })}
                    className="h-9 px-3 rounded-lg bg-emerald-600 text-white text-xs font-semibold disabled:opacity-40">
                    Elegir {libre ? libre.ids.length : ''} clientes
                  </button>
                </div>
                <div className="relative">
                  <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar un caso" aria-label="Buscar un caso"
                    className="w-full h-9 border border-[#efe8dd] rounded-lg pl-8 pr-2 text-xs bg-white text-slate-800" />
                </div>
              </div>
              <div className="flex-1 overflow-y-auto">
                {!visibles.length && <p className="p-8 text-center text-sm text-slate-400">Ningún caso calza con eso.</p>}
                {grupos.map((g) => (
                  <section key={g}>
                    <h3 className="sticky top-0 bg-white px-4 py-2 text-xs font-bold text-emerald-700 border-b border-[#f5f0e8]">{g}</h3>
                    {visibles.filter((c) => c.grupo === g).map((c) => (
                      <button key={c.id} disabled={!c.total} onClick={() => onUsar(c)}
                        className="w-full text-left px-4 py-2.5 border-b border-[#f5f0e8] flex items-center gap-3 hover:bg-emerald-50 disabled:opacity-45 disabled:hover:bg-white">
                        <span className="flex-1 min-w-0">
                          <span className="block text-[13px] font-semibold text-slate-900">{c.nombre}</span>
                          <span className="block text-xs text-slate-500">
                            {c.aQuien}{c.frenados > 0 && ` · ${c.frenados} fuera por deuda o correo reciente`}
                          </span>
                        </span>
                        <span className="text-sm font-bold text-slate-700 tabular-nums">{c.total}</span>
                      </button>
                    ))}
                  </section>
                ))}
              </div>
            </>
          )}
      </div>
    </div>
  );
};
export default CasosCorreoModal;
