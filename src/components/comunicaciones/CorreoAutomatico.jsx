// Correo → Automático: lo que Octopus hace solo, qué resultado da y lo que
// espera aprobación. Todo parte apagado.
import React, { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import CuerpoCorreo from '@/components/comunicaciones/CuerpoCorreo';
import { autoCorreoApi } from '@/services/correosService';

const sesion = () => { try { return JSON.parse(localStorage.getItem('user') || '{}').sessionId; } catch { return null; } };
const pedir = async (ruta, metodo, body) => {
  const d = await (await autoCorreoApi(sesion(), ruta, metodo, body)).json();
  if (!d.success) throw new Error(d.message);
  return d;
};
const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
const fecha = (v) => new Date(v).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' });
const falla = (e) => toast({ variant: 'destructive', title: 'No se pudo completar', description: e.message });

const Regla = ({ r, personas, guardar }) => {
  const [valor, setValor] = useState(r.valor);
  const [elegidas, setElegidas] = useState(r.elegidas);
  const cambiar = () => {
    if (!r.activa && r.cliente && !window.confirm(`«${r.nombre}» le escribirá sola a tus clientes desde ahora.\n\n¿Activar?`)) return;
    if (!r.activa && r.clave === 'flow_aprobar' && !window.confirm('Octopus marcará facturas como pagadas sin que nadie las revise, solo cuando el pago de Flow calza justo.\n\n¿Activar?')) return;
    guardar(r, { activa: !r.activa, valor: Number(valor), elegidas });
  };
  return (
    <div className="flex items-start gap-3 px-4 py-3 border-b border-[#f5f0e8]">
      <div className="flex-1 min-w-0">
        <p className="text-[13px] font-semibold text-slate-900">{r.nombre}</p>
        <p className="text-xs text-slate-500">{r.que}</p>
        {r.numero && (
          <label className="mt-1.5 inline-flex items-center gap-2 text-xs text-slate-600">Cantidad
            <input type="number" min={r.numero.min} max={r.numero.max} value={valor} onChange={(e) => setValor(e.target.value)}
              onBlur={() => r.activa && Number(valor) !== r.valor && guardar(r, { activa: true, valor: Number(valor) })}
              className="w-20 h-8 border border-[#efe8dd] rounded-md px-2" />
          </label>
        )}
        {r.personas && (
          <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
            {personas.map((p) => (
              <label key={p.id} className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                <input type="checkbox" className="accent-emerald-600" checked={elegidas.includes(p.id)} disabled={r.activa}
                  onChange={() => setElegidas((l) => (l.includes(p.id) ? l.filter((x) => x !== p.id) : [...l, p.id]))} /> {p.nombre}
              </label>
            ))}
          </div>
        )}
      </div>
      <button role="switch" aria-checked={r.activa} aria-label={r.nombre} onClick={cambiar}
        className={`shrink-0 mt-0.5 w-11 h-6 rounded-full transition-colors ${r.activa ? 'bg-emerald-600' : 'bg-slate-300'}`}>
        <span className={`block w-5 h-5 bg-white rounded-full transition-transform ${r.activa ? 'translate-x-[1.375rem]' : 'translate-x-0.5'}`} />
      </button>
    </div>
  );
};

const Lista = ({ titulo, vacio, filas, celda }) => (
  <section className="border-b border-[#f5f0e8] px-4 py-3">
    <h3 className="text-[13px] font-semibold text-slate-900 mb-1">{titulo}</h3>
    {!filas.length ? <p className="text-xs text-slate-400">{vacio}</p>
      : <ul className="text-xs text-slate-600 space-y-1">{filas.map((f, i) => <li key={i} className="flex justify-between gap-3">{celda(f)}</li>)}</ul>}
  </section>
);

const CorreoAutomatico = () => {
  const [ver, setVer] = useState('reglas');
  const [d, setD] = useState(null);
  const cargar = useCallback(async () => {
    setD(null);
    try { setD({ de: ver, ...(await pedir(ver)) }); } catch (e) { falla(e); setD({ de: ver, error: e.message }); }
  }, [ver]);
  useEffect(() => { cargar(); }, [cargar]);
  const hacer = async (fn, titulo) => { try { await fn(); toast({ title: titulo }); cargar(); } catch (e) { falla(e); } };
  const guardar = (r, body) => hacer(() => pedir(`reglas/${r.clave}`, 'PUT', body), body.activa ? 'Activada' : 'Apagada');

  return (
    <div className="h-full min-h-0 flex flex-col bg-white border border-[#efe8dd] rounded-2xl overflow-hidden">
      <div className="shrink-0 flex overflow-x-auto border-b border-[#efe8dd] px-2">
        {[['reglas', 'Automatizaciones'], ['informe', 'Resultados'], ['aprobaciones', 'Por aprobar'], ['versiones', 'Plantillas anteriores']].map(([id, t]) => (
          <button key={id} onClick={() => setVer(id)} className={`shrink-0 px-3 py-3 text-xs font-semibold border-b-2 -mb-px ${ver === id ? 'border-emerald-600 text-emerald-700' : 'border-transparent text-slate-500'}`}>{t}</button>
        ))}
      </div>
      <div className="flex-1 overflow-y-auto">
        {!d || d.de !== ver ? <div className="py-16 flex justify-center text-slate-400"><Loader2 className="animate-spin" /></div>
          : d.error ? <p className="p-6 text-sm text-red-600">{d.error}</p>
            : ver === 'reglas' ? [...new Set(d.reglas.map((r) => r.grupo))].map((g) => (
              <section key={g}><h2 className="px-4 pt-4 pb-1 text-xs font-bold text-emerald-700">{g}</h2>
                {d.reglas.filter((r) => r.grupo === g).map((r) => <Regla key={r.clave} r={r} personas={d.personas} guardar={guardar} />)}</section>
            ))
              : ver === 'informe' ? (
                <>
                  <div className="px-4 py-4 border-b border-[#f5f0e8]">
                    <p className="text-2xl font-bold text-slate-900">{pesos(d.recuperado.monto)}</p>
                    <p className="text-xs text-slate-500">{d.recuperado.facturas} facturas pagadas hasta 7 días después de un recordatorio, en los últimos 60 días.</p>
                  </div>
                  <Lista titulo="Próximos envíos" vacio="No hay correos programados." filas={d.proximos} celda={(f) => <><span className="truncate">{f.asunto} ({f.total})</span><span className="shrink-0">{fecha(f.cuando)}</span></>} />
                  {d.diasCobranza.length > 0 && <p className="px-4 py-2 text-xs text-slate-500 border-b border-[#f5f0e8]">Recordatorios de pago: días {d.diasCobranza.join(', ')} a las 10:00.</p>}
                  <Lista titulo="Contrataron tras una oferta por correo" vacio="Todavía ninguno." filas={d.ventas} celda={(f) => <><span className="truncate">{f.cliente}</span><span className="shrink-0">{f.plan}</span></>} />
                  <Lista titulo="Más interesados" vacio="Aparecen cuando aprietan «Me interesa», o al activar las métricas de Resend." filas={d.interes} celda={(f) => <><span className="truncate">{f.cliente}</span><span className="shrink-0">{f.puntos} puntos</span></>} />
                  <Lista titulo="Dejaron de abrir los correos" vacio="Nadie por ahora. Necesita las métricas de Resend." filas={d.dormidos} celda={(f) => <><span className="truncate">{f.cliente}</span><span className="shrink-0">{f.correos} sin abrir</span></>} />
                  <Lista titulo="Direcciones por revisar" vacio="Todas se ven bien." filas={d.dudosos} celda={(f) => <><span className="truncate">{f.cliente}: {f.correo}</span><span className="shrink-0">{f.detalle}</span></>} />
                </>
              ) : ver === 'aprobaciones' ? (!d.aprobaciones.length ? <p className="p-8 text-center text-sm text-slate-400">No hay correos esperando aprobación.</p>
                : d.aprobaciones.map((a) => (
                  <article key={a.id} className="p-4 border-b border-[#f5f0e8]">
                    <p className="text-sm font-semibold text-slate-900">{a.asunto}</p>
                    <p className="text-xs text-slate-500 mb-2">{a.motivo}. Lo pide {a.pide || 'alguien'}.</p>
                    <div className="max-h-56 overflow-y-auto border border-[#efe8dd] rounded-lg p-3"><CuerpoCorreo texto={a.cuerpo} className="text-xs text-slate-700" /></div>
                    {a.mia ? <p className="text-xs text-amber-700 mt-2">Lo tiene que aprobar otra persona.</p> : (
                      <div className="flex gap-2 mt-3">
                        <button onClick={() => hacer(() => pedir(`aprobaciones/${a.id}`, 'POST', { aprobar: true }), 'Aprobado')} className="h-9 px-4 rounded-lg bg-emerald-600 text-white text-xs font-semibold">Aprobar</button>
                        <button onClick={() => hacer(() => pedir(`aprobaciones/${a.id}`, 'POST', { aprobar: false }), 'Rechazado')} className="h-9 px-4 rounded-lg border border-red-200 text-red-600 text-xs font-semibold">Rechazar</button>
                      </div>
                    )}
                  </article>
                )))
                : !d.versiones.length ? <p className="p-8 text-center text-sm text-slate-400">Al editar una plantilla, la versión anterior queda aquí.</p>
                  : d.versiones.map((v) => (
                    <div key={v.id} className="flex items-center gap-3 px-4 py-3 border-b border-[#f5f0e8]">
                      <span className="flex-1 min-w-0"><span className="block text-[13px] font-semibold text-slate-900">{v.nombre}</span><span className="block text-xs text-slate-500 truncate">{v.asunto} · {fecha(v.createdAt)}</span></span>
                      <button onClick={() => window.confirm('La plantilla vuelve a esta versión. La actual queda guardada.') && hacer(() => pedir(`versiones/${v.id}/restaurar`, 'POST'), 'Plantilla restaurada')} className="shrink-0 text-xs font-semibold text-emerald-700">Restaurar</button>
                    </div>
                  ))}
      </div>
    </div>
  );
};
export default CorreoAutomatico;
