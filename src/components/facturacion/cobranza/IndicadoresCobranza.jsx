import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { getIndicadoresCobranzaApi } from '@/services/cobrosService';

// ============================================================================
// INDICADORES DE COBRANZA · 27-10-2026
// ----------------------------------------------------------------------------
// Tres preguntas que el Resumen no contestaba:
//   · ¿Qué tan bien se cobra? Tasa de cobro (cobrado / emitido, con IVA) y
//     cuántos días tardan en pagar, mes a mes.
//   · ¿Qué debería entrar? Lo que vence esta semana y este mes, más lo que los
//     clientes prometieron pagar en esas fechas.
//   · ¿Quién se atrasa siempre? Los clientes con más facturas pagadas tarde o
//     vencidas sin pagar.
// Se calcula en el servidor (controllers/cobranza.controllers.js).
// ============================================================================
const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
const mesCorto = (p) => new Date(`${String(p).slice(0, 7)}-02`).toLocaleDateString('es-CL', { month: 'short', year: '2-digit' }).replace('.', '');

const Caja = ({ titulo, children, className = '' }) => (
  <section className={`bg-white border border-[#efe8dd] rounded-xl p-4 flex flex-col min-w-0 ${className}`}>
    <h3 className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-3">{titulo}</h3>
    {children}
  </section>
);

const IndicadoresCobranza = ({ sessionId }) => {
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!sessionId) return;
    getIndicadoresCobranzaApi(sessionId, 6).then(r => r.json())
      .then(x => (x?.success ? setD(x) : setError(x?.message || 'No se pudieron calcular.')))
      .catch(() => setError('No se pudieron calcular los indicadores.'));
  }, [sessionId]);

  if (error) return <p className="text-xs text-slate-400">{error}</p>;
  if (!d) return <div className="flex justify-center py-4"><Loader2 className="animate-spin text-slate-300" size={16} /></div>;

  const p = d.proyeccion;
  // Un mes recién empezado tiene pocas facturas y una tasa engañosa: se avisa.
  const serie = d.serie.filter(m => m.emitidos > 0);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
      <Caja titulo="Tasa de cobro por mes">
        {serie.length === 0 ? <p className="text-xs text-slate-400">Sin facturas emitidas.</p> : (
          <table className="w-full text-xs">
            <thead><tr className="text-[10px] text-slate-400 text-left">
              <th className="font-normal pb-1">Servicio</th><th className="font-normal pb-1 text-right">Cobrado</th>
              <th className="font-normal pb-1 text-right" title="De la emisión al pago, en las pagadas">Días a pagar</th>
            </tr></thead>
            <tbody>
              {serie.map(m => (
                <tr key={m.mes} className="border-t border-[#f5f0e8]" title={`Emitido ${clp(m.emitido)} · cobrado ${clp(m.cobrado)} · ${m.emitidos} facturas`}>
                  <td className="py-1 text-slate-700">{mesCorto(m.mes)}{m.emitidos < 20 ? <span className="text-slate-300"> · {m.emitidos} fact.</span> : ''}</td>
                  <td className={`py-1 text-right tabular-nums font-semibold ${m.tasa >= 90 ? 'text-emerald-700' : m.tasa >= 75 ? 'text-amber-700' : 'text-red-600'}`}>
                    {m.tasa === null ? '—' : `${m.tasa}%`}
                  </td>
                  <td className="py-1 text-right tabular-nums text-slate-600">{m.diasPromedioPago ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Caja>

      <Caja titulo="Lo que debería entrar">
        <div className="space-y-2 text-xs">
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Vence en los próximos 7 días</span>
            <span className="tabular-nums font-semibold text-slate-900">{clp(p.semana.porVencer)}</span>
          </div>
          {p.semana.prometido > 0 && (
            <div className="flex justify-between gap-2"><span className="text-slate-500">+ prometido esta semana</span><span className="tabular-nums text-violet-700">{clp(p.semana.prometido)}</span></div>
          )}
          <div className="flex justify-between gap-2 border-t border-[#f5f0e8] pt-2">
            <span className="text-slate-500">Vence de aquí a fin de mes</span>
            <span className="tabular-nums font-semibold text-slate-900">{clp(p.mes.porVencer)}</span>
          </div>
          {p.mes.prometido > 0 && (
            <div className="flex justify-between gap-2"><span className="text-slate-500">+ prometido este mes</span><span className="tabular-nums text-violet-700">{clp(p.mes.prometido)}</span></div>
          )}
          <div className="flex justify-between gap-2 border-t border-[#f5f0e8] pt-2">
            <span className="text-slate-500">Ya vencido, por recuperar</span>
            <span className="tabular-nums font-semibold text-red-600">{clp(p.vencido)}</span>
          </div>
          {p.promesasVencidas > 0 && (
            <p className="text-[11px] text-red-700">{p.promesasVencidas} promesa{p.promesasVencidas === 1 ? '' : 's'} de pago vencida{p.promesasVencidas === 1 ? '' : 's'} sin pago.</p>
          )}
        </div>
      </Caja>

      <Caja titulo="Los que más se atrasan">
        {d.ranking.length === 0 ? <p className="text-xs text-slate-400">Nadie se atrasa de forma repetida.</p> : (
          <ul className="divide-y divide-[#f5f0e8]">
            {d.ranking.slice(0, 8).map(r => (
              <li key={r.empresaId} className="flex items-center justify-between gap-2 py-1.5 text-xs">
                <button onClick={() => navigate(`/facturacion?sub=cobros&filtro=VENCIDOS&q=${encodeURIComponent(r.razonSocial)}`)}
                  className="truncate text-slate-800 text-left hover:underline">{r.razonSocial}</button>
                <span className="shrink-0 text-[11px] text-slate-500 tabular-nums">
                  {r.atrasos} atrasos{r.deuda > 0 ? <> · <span className="text-red-600 font-semibold">{clp(r.deuda)}</span></> : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-[10px] text-slate-400 mt-2">Facturas pagadas después del vencimiento o vencidas sin pagar, últimos {d.meses} meses.</p>
      </Caja>
    </div>
  );
};

export default IndicadoresCobranza;
