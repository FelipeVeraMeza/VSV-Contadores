import React, { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { getControlCobranza, getPlanCobranza, guardarPlanCobranza, resolverCaso } from '@/services/cobranzaPlanService';
import { getSugerenciasPagoApi } from '@/services/cobrosService';
import { aprobarEnBloqueApi } from '@/services/conciliacionService';

// CONTROL DE COBRANZA · 21-12-2026
// Cómo va el mes contra la meta, qué hay que revisar y las reglas de cobro. Todo
// lo que sale solo está acá, a la vista, y nace apagado.
const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
const CANAL = { correo: 'Correo', whatsapp: 'WhatsApp', llamada: 'Llamada' };
const fecha = (d) => String(d || '').slice(0, 10).split('-').reverse().slice(0, 2).join('-');

const Bloque = ({ titulo, ayuda, children }) => (
  <section className="bg-white border border-[#efe8dd] rounded-lg p-4">
    <h3 className="text-[13.5px] font-semibold text-slate-900">{titulo}</h3>
    {ayuda && <p className="text-[12px] text-slate-500 mt-0.5">{ayuda}</p>}
    <div className="mt-3">{children}</div>
  </section>
);
const Lista = ({ filas, vacio }) => (filas.length ? <ul className="divide-y divide-slate-100 text-[12.5px]">{filas}</ul> : <p className="text-[12.5px] text-slate-500">{vacio}</p>);

const CobranzaControl = ({ sessionId, soloCobranza, onFicha }) => {
  const [c, setC] = useState(null);
  const [cfg, setCfg] = useState(null);
  const [plan, setPlan] = useState(null);
  const [sug, setSug] = useState([]);   // ids de los pagos que calzan
  const [error, setError] = useState(null);
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(async () => {
    setError(null);
    try {
      const [a, b] = await Promise.all([getControlCobranza(sessionId), getPlanCobranza(sessionId)]);
      setC(a); setCfg(b); setPlan(b.plan);
    } catch (e) { setError(e.message); }
    // Los pagos que calzan se miran aparte: si fallan, el resto se ve igual.
    getSugerenciasPagoApi(sessionId).then((r) => r.json()).then((d) => { if (d?.success) setSug([...new Set(Object.values(d.porCobro || {}).flat().filter((x) => x.enBloque).map((x) => x.id))]); }).catch(() => {});
  }, [sessionId]);
  useEffect(() => { cargar(); }, [cargar]);

  const guardar = async () => {
    const enciende = (plan.secuencia.activa && !cfg.plan.secuencia.activa);
    if (enciende && !window.confirm(`Al encenderlo, de lunes a viernes a las 9:30 sale solo el recordatorio por correo a quien cumpla ${plan.secuencia.dias.join(', ')} días respecto de su vencimiento. ¿Encender?`)) return;
    setGuardando(true);
    try { const r = await guardarPlanCobranza(sessionId, plan); setPlan(r.plan); setCfg((x) => ({ ...x, plan: r.plan })); toast({ title: 'Reglas guardadas' }); } catch (e) { toast({ variant: 'destructive', title: 'No se guardó', description: e.message }); }
    setGuardando(false);
  };
  const aprobarExactos = async () => {
    if (!window.confirm(`Se aprueban los ${sug.length} pagos que calzan con su factura y esas facturas quedan pagadas. ¿Continuar?`)) return;
    try {
      const d = await (await aprobarEnBloqueApi(sessionId, 'aprobables', sug)).json();
      if (!d?.success) throw new Error(d?.message || 'Intenta de nuevo.');
      toast({ title: `${d.aprobados ?? 0} pagos aprobados`, description: d.saltados?.length ? `${d.saltados.length} quedaron para revisar a mano en Bancos.` : undefined });
      cargar();
    } catch (e) { toast({ variant: 'destructive', title: 'No se aprobaron', description: e.message }); }
  };

  if (error) return <p className="text-[13px] text-red-700 p-6">{error} <button onClick={cargar} className="underline">Reintentar</button></p>;
  if (!c || !plan) return <div className="flex justify-center py-16"><Loader2 className="animate-spin text-slate-400" /></div>;

  const pct = c.meta.pct ?? 0;
  const poner = (x) => setPlan((p) => ({ ...p, ...x }));
  const cliente = (x) => <button onClick={() => onFicha(x.empresaId)} className="text-slate-800 hover:underline underline-offset-2 text-left truncate">{x.razonSocial}</button>;
  const campo = 'border border-slate-300 rounded-md px-2 py-1 text-[13px] tabular-nums';
  return (
    <div className="h-full overflow-y-auto pb-6 grid grid-cols-1 gap-3 lg:grid-cols-2 content-start" data-testid="cobranza-control">
      <Bloque titulo="Meta del mes" ayuda="De lo que vence este mes, con IVA.">
        <p className="text-[24px] font-semibold tabular-nums text-slate-900">{c.meta.pct === null ? 'Sin facturas que venzan' : `${pct} %`} <span className="text-[13px] font-normal text-slate-500">{clp(c.meta.cobrado)} de {clp(c.meta.porCobrar)}</span></p>
        <div className="relative mt-2 h-2 rounded-full bg-slate-100"><div className={`h-2 rounded-full ${pct >= c.meta.objetivo ? 'bg-emerald-600' : 'bg-amber-500'}`} style={{ width: `${Math.min(100, pct)}%` }} /><span className="absolute -top-1 h-4 w-0.5 bg-slate-700" style={{ left: `${c.meta.objetivo}%` }} title={`Meta: ${c.meta.objetivo} %`} /></div>
        <p className="mt-2 text-[12.5px] text-slate-600">{c.meta.faltaParaMeta > 0 ? `Faltan ${clp(c.meta.faltaParaMeta)} para la meta de ${c.meta.objetivo} %.` : `Meta de ${c.meta.objetivo} % cumplida.`}</p>
        {sug.length > 0 && !soloCobranza && <button onClick={aprobarExactos} className="mt-3 text-[12.5px] font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-md px-3 py-1.5">Aprobar {sug.length} {sug.length === 1 ? 'pago que calza' : 'pagos que calzan'}</button>}
      </Bloque>

      <Bloque titulo="Qué aviso funciona" ayuda="De los avisos de los últimos 4 meses, cuántos se pagaron dentro de 7 días. Es una pista: algunos habrían pagado igual.">
        <Lista vacio="Todavía no hay avisos suficientes para medir." filas={c.canales.map((x) => <li key={x.tipo} className="py-1.5 flex justify-between"><span>{CANAL[x.tipo] || x.tipo} <span className="text-slate-500">· {x.avisos} avisos</span></span><b className="tabular-nums">{x.pct} %</b></li>)} />
      </Bloque>

      <Bloque titulo="Empiezan a atrasarse" ayuda="Pagaban a tiempo y sus dos últimas facturas no.">
        <Lista vacio="Ninguno por ahora." filas={c.alertas.map((x) => <li key={x.empresaId} className="py-1.5 flex justify-between gap-3">{cliente(x)}<span className="text-slate-500 whitespace-nowrap">{x.aTiempo} a tiempo antes</span></li>)} />
      </Bloque>

      <Bloque titulo="Posibles facturas duplicadas" ayuda="Mismo cliente y monto, a 3 días o menos. Si sobra una, corresponde una nota de crédito.">
        <Lista vacio="No hay." filas={c.duplicadas.map((x) => <li key={x.folios.join()} className="py-1.5 flex justify-between gap-3">{cliente(x)}<span className="text-slate-600 whitespace-nowrap tabular-nums">{x.folios.join(' y ')} · {clp(x.monto)} · {fecha(x.fechas[0])}</span></li>)} />
      </Bloque>

      <Bloque titulo="Deben y no tienen teléfono" ayuda="Sin teléfono no hay WhatsApp ni llamada. Ábrelos y agrégalo.">
        <Lista vacio="Todos tienen teléfono." filas={c.sinTelefono.map((x) => <li key={x.empresaId} className="py-1.5">{cliente(x)}</li>)} />
      </Bloque>

      <Bloque titulo="Ofrecer pago automático con tarjeta" ayuda="Se atrasaron 3 veces o más en el último año y no tienen la tarjeta inscrita.">
        <Lista vacio="Ninguno por ahora." filas={c.tarjeta.map((x) => <li key={x.empresaId} className="py-1.5 flex justify-between gap-3">{cliente(x)}<span className="text-slate-500 whitespace-nowrap">{x.n} atrasos</span></li>)} />
      </Bloque>

      <Bloque titulo="Casos abiertos" ayuda="Disputas, acuerdos, suspensiones, incobrables y clientes que no quieren WhatsApp.">
        <Lista vacio="No hay casos abiertos." filas={c.casos.map((x) => (
          <li key={x.id} className="py-1.5 flex justify-between gap-3">
            <span className="min-w-0 truncate">{cliente(x)}<span className="text-slate-500"> · {x.nombre}{x.folio ? ` ${x.folio}` : ''}{x.estado === 'pedido' ? ' (por aprobar)' : ''}</span></span>
            <button className="text-slate-600 underline underline-offset-2 whitespace-nowrap" onClick={async () => { try { await resolverCaso(sessionId, x.id, 'cerrar'); cargar(); } catch (e) { toast({ variant: 'destructive', title: 'No se cerró', description: e.message }); } }}>Cerrar</button>
          </li>))} />
      </Bloque>

      {!soloCobranza && (
        <Bloque titulo="Reglas de cobro" ayuda={cfg.hayPlan ? 'Lo que está encendido se aplica de lunes a viernes, nunca en feriado.' : 'Falta aplicar la migración en la base: por ahora rige el tope de siempre y no se puede guardar.'}>
          <div className="space-y-3 text-[13px] text-slate-700">
            <p className="flex flex-wrap items-center gap-1.5">Máximo <input type="number" min={1} max={7} value={plan.maxSemana} onChange={(e) => poner({ maxSemana: e.target.value })} aria-label="Avisos por semana" className={`${campo} w-14`} /> avisos por semana, con <input type="number" min={0} max={168} value={plan.horasEntre} onChange={(e) => poner({ horasEntre: e.target.value })} aria-label="Horas entre avisos" className={`${campo} w-16`} /> horas entre uno y otro.</p>
            <p className="flex items-center gap-1.5">Meta de cobro <input type="number" min={1} max={100} value={plan.metaPct} onChange={(e) => poner({ metaPct: e.target.value })} aria-label="Meta" className={`${campo} w-16`} /> %</p>
            <label className="flex items-start gap-2"><input type="checkbox" className="accent-[#199b4d] mt-1" checked={plan.secuencia.activa} onChange={(e) => poner({ secuencia: { ...plan.secuencia, activa: e.target.checked } })} />
              <span>Correo automático según el vencimiento<span className="block text-[12px] text-slate-500">Días (negativo = antes de vencer):</span></span></label>
            <input defaultValue={plan.secuencia.dias.join(', ')} key={cfg.plan.secuencia.dias.join()} aria-label="Días de la secuencia" onBlur={(e) => poner({ secuencia: { ...plan.secuencia, dias: e.target.value.split(/[,\s]+/).filter(Boolean).map(Number) } })} className={`${campo} w-full max-w-xs ml-6`} />
            <label className="flex items-center gap-2"><input type="checkbox" className="accent-[#199b4d]" checked={plan.llamada.activa} onChange={(e) => poner({ llamada: { ...plan.llamada, activa: e.target.checked } })} /> Crear tarea para llamar a los <input type="number" min={1} max={90} value={plan.llamada.dias} onChange={(e) => poner({ llamada: { ...plan.llamada, dias: e.target.value } })} aria-label="Días para llamar" className={`${campo} w-14`} /> días de atraso</label>
            <label className="flex items-center gap-2"><input type="checkbox" className="accent-[#199b4d]" checked={plan.reporteSemanal} onChange={(e) => poner({ reporteSemanal: e.target.checked })} /> Resumen de los lunes a los administradores</label>
            <details><summary className="cursor-pointer text-slate-800">Mensajes de WhatsApp</summary>
              <p className="text-[12px] text-slate-500 mt-1">Campos: {cfg.campos.join(' ')}. Vacío = el de siempre.</p>
              {cfg.plantillas.map((p) => (
                <div key={p.id} className="mt-2"><label htmlFor={`pl-${p.id}`} className="text-[12px] font-medium text-slate-600">{p.nombre}</label>
                  <textarea id={`pl-${p.id}`} rows={5} maxLength={1500} value={plan.plantillas[p.id] ?? ''} placeholder={p.texto} onChange={(e) => poner({ plantillas: { ...plan.plantillas, [p.id]: e.target.value } })} className="w-full border border-slate-300 rounded-md px-2.5 py-2 text-[12.5px]" /></div>
              ))}
            </details>
            <button onClick={guardar} disabled={guardando || !cfg.hayPlan} className="text-[12.5px] font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-md px-3.5 py-1.5 disabled:opacity-40 inline-flex items-center gap-1.5">{guardando && <Loader2 size={12} className="animate-spin" />} Guardar reglas</button>
          </div>
        </Bloque>
      )}
    </div>
  );
};

export default CobranzaControl;
