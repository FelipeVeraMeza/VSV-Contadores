// RESULTADOS DE PROSPECTOS · 08-12-2026 (#74–#79)
// Una serie por gráfico (verde de la marca, validado contra el fondo blanco),
// barras de ≤ 24 px con el número al final, detalle al pasar el mouse y una
// vista de tabla para cada uno. Sin leyendas: cada gráfico dice en su título
// qué mide.
import React, { useEffect, useState } from 'react';
import { Loader2, Table2, BarChart3 } from 'lucide-react';
import { metricasProspectosApi } from '@/services/prospectosService';
import { pesos } from './piezas';

const VERDE = '#199b4d';
const nombreMes = (k) => {
  const [a, m] = String(k).split('-').map(Number);
  return new Date(a, m - 1, 1).toLocaleDateString('es-CL', { month: 'short', year: '2-digit' }).replace('.', '');
};

function Cifra({ titulo, valor, nota }) {
  return (
    <div className="bg-white rounded-xl border border-[#efe8dd] px-4 py-3">
      <p className="text-[12px] text-slate-500">{titulo}</p>
      <p className="text-[22px] font-semibold text-slate-900 tabular-nums leading-tight mt-0.5">{valor}</p>
      {nota && <p className="text-xs text-slate-500 mt-0.5">{nota}</p>}
    </div>
  );
}

/** Barras horizontales de una serie, con el valor al final y detalle al pasar. */
function Barras({ filas, formato = (v) => v, detalle }) {
  const [sobre, setSobre] = useState(null);
  const max = Math.max(1, ...filas.map((f) => f.valor));
  if (!filas.length) return <p className="text-[12px] text-slate-400 py-4">Sin datos todavía.</p>;
  return (
    <div className="space-y-1.5">
      {filas.map((f, i) => (
        <div key={f.etiqueta} className="grid grid-cols-[minmax(90px,140px),1fr] items-center gap-2 relative"
          onMouseEnter={() => setSobre(i)} onMouseLeave={() => setSobre(null)}>
          <span className="text-[12px] text-slate-700 truncate" title={f.etiqueta}>{f.etiqueta}</span>
          <span className="flex items-center gap-2 h-6">
            <span className="h-4 rounded-r-[4px]" style={{ width: `${Math.max(2, (f.valor / max) * 85)}%`, background: VERDE, opacity: sobre === null || sobre === i ? 1 : 0.55 }} />
            <span className="text-[12px] text-slate-700 tabular-nums">{formato(f.valor)}</span>
          </span>
          {sobre === i && detalle && (
            <span role="tooltip" className="absolute left-[150px] -top-7 z-10 bg-slate-900 text-white text-xs rounded-md px-2 py-1 whitespace-nowrap shadow">
              {detalle(f)}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

function Tarjeta({ titulo, subtitulo, children, tabla }) {
  const [verTabla, setVerTabla] = useState(false);
  return (
    <section className="bg-white rounded-xl border border-[#efe8dd] p-4">
      <header className="flex items-start gap-2 mb-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-[13px] font-semibold text-slate-900">{titulo}</h3>
          {subtitulo && <p className="text-[12px] text-slate-500">{subtitulo}</p>}
        </div>
        {tabla && (
          <button onClick={() => setVerTabla((v) => !v)} className="inline-flex items-center gap-1 text-[12px] text-slate-600 hover:text-slate-900"
            aria-pressed={verTabla} title={verTabla ? 'Ver gráfico' : 'Ver tabla'}>
            {verTabla ? <BarChart3 size={13} /> : <Table2 size={13} />} {verTabla ? 'Gráfico' : 'Tabla'}
          </button>
        )}
      </header>
      {verTabla ? tabla : children}
    </section>
  );
}

const Tabla = ({ columnas, filas }) => (
  <table className="fija-primera w-full text-[12px]">
    <thead><tr className="text-left text-slate-500 border-b border-[#efe8dd]">{columnas.map((c) => <th key={c} className="py-1 pr-3 font-medium">{c}</th>)}</tr></thead>
    <tbody>{filas.map((f, i) => <tr key={i} className="border-b border-slate-100 last:border-0">{f.map((v, j) => <td key={j} className={`py-1 pr-3 ${j ? 'tabular-nums' : ''}`}>{v}</td>)}</tr>)}</tbody>
  </table>
);

export default function ResultadosProspectos({ sessionId }) {
  const [m, setM] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { metricasProspectosApi(sessionId).then(setM).catch((e) => setError(e.message)); }, [sessionId]);
  if (error) return <p className="text-[13px] text-rose-700">No se pudieron calcular los resultados: {error}</p>;
  if (!m) return <div className="flex justify-center py-12"><Loader2 className="animate-spin text-slate-400" /></div>;

  const meses = m.porMes || [];
  const tot = meses.reduce((a, x) => ({ nuevos: a.nuevos + x.nuevos, ganados: a.ganados + x.ganados, contactados: a.contactados + x.contactados }), { nuevos: 0, ganados: 0, contactados: 0 });
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)} %` : '—');

  return (
    <div className="flex-1 min-h-0 overflow-y-auto space-y-3 pb-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Cifra titulo="Conversión (12 meses)" valor={pct(tot.ganados, tot.nuevos)} nota={`${tot.ganados} ganados de ${tot.nuevos} que entraron`} />
        <Cifra titulo="Contactados" valor={pct(tot.contactados, tot.nuevos)} nota="de los que entraron, alguien les habló" />
        <Cifra titulo="Días hasta cerrar" valor={m.cierres ? `${m.diasCierre} días` : '—'} nota={m.cierres ? `promedio de ${m.cierres} cierre${m.cierres === 1 ? '' : 's'}` : 'aún no hay cierres desde Prospectos'} />
        <Cifra titulo="Primera respuesta (WhatsApp)" valor={m.primeraRespuestaMin === null ? '—' : m.primeraRespuestaMin < 60 ? `${m.primeraRespuestaMin} min` : `${Math.round(m.primeraRespuestaMin / 60)} h`}
          nota={m.primeraRespuestaN ? `mediana de ${m.primeraRespuestaN} conversaciones (6 meses)` : 'sin datos'} />
      </div>

      <Tarjeta titulo="Embudo por mes de entrada" subtitulo="De los que entraron cada mes: cuántos se contactaron, recibieron propuesta y se ganaron"
        tabla={<Tabla columnas={['Mes', 'Entraron', 'Contactados', 'Propuesta', 'Ganados', 'Perdidos']}
          filas={meses.map((x) => [nombreMes(x.mes), x.nuevos, x.contactados, x.propuesta, x.ganados, x.perdidos])} />}>
        <div className="overflow-x-auto">
          <table className="fija-primera w-full text-[12px]">
            <thead><tr className="text-left text-slate-500 border-b border-[#efe8dd]">
              <th className="py-1 pr-3 font-medium">Mes</th><th className="py-1 pr-3 font-medium w-[40%]">Entraron</th>
              <th className="py-1 pr-3 font-medium">Contactados</th><th className="py-1 pr-3 font-medium">Propuesta</th><th className="py-1 pr-3 font-medium">Ganados</th>
            </tr></thead>
            <tbody>
              {meses.map((x) => {
                const max = Math.max(1, ...meses.map((y) => y.nuevos));
                return (
                  <tr key={x.mes} className="border-b border-slate-100 last:border-0">
                    <td className="py-1.5 pr-3 text-slate-700">{nombreMes(x.mes)}</td>
                    <td className="py-1.5 pr-3">
                      <span className="flex items-center gap-2" title={`${x.nuevos} entraron · ${x.perdidos} perdidos`}>
                        <span className="h-3.5 rounded-r-[4px]" style={{ width: `${(x.nuevos / max) * 80}%`, minWidth: 2, background: VERDE }} />
                        <span className="tabular-nums text-slate-700">{x.nuevos}</span>
                      </span>
                    </td>
                    <td className="py-1.5 pr-3 tabular-nums text-slate-700">{x.contactados} <span className="text-slate-400">({pct(x.contactados, x.nuevos)})</span></td>
                    <td className="py-1.5 pr-3 tabular-nums text-slate-700">{x.propuesta}</td>
                    <td className="py-1.5 pr-3 tabular-nums text-slate-900 font-medium">{x.ganados}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Tarjeta>

      <div className="grid lg:grid-cols-2 gap-3">
        <Tarjeta titulo="Por qué se pierden" subtitulo="Último motivo de cada perdido"
          tabla={<Tabla columnas={['Motivo', 'Perdidos']} filas={(m.motivos || []).map((x) => [x.motivo, x.n])} />}>
          <Barras filas={(m.motivos || []).map((x) => ({ etiqueta: x.motivo, valor: x.n }))} detalle={(f) => `${f.valor} perdido${f.valor === 1 ? '' : 's'} · ${f.etiqueta}`} />
        </Tarjeta>
        <Tarjeta titulo="De dónde vienen" subtitulo="Prospectos por origen"
          tabla={<Tabla columnas={['Origen', 'Total', 'Ganados', 'Conversión']} filas={(m.porOrigen || []).map((x) => [x.origen, x.total, x.ganados, pct(x.ganados, x.total)])} />}>
          <Barras filas={(m.porOrigen || []).map((x) => ({ etiqueta: x.origen, valor: x.total, ganados: x.ganados }))}
            detalle={(f) => `${f.valor} prospectos · ${f.ganados} ganados (${pct(f.ganados, f.valor)})`} />
        </Tarjeta>
        <Tarjeta titulo="Por ejecutivo" subtitulo="Cartera abierta y ganados"
          tabla={<Tabla columnas={['Ejecutivo', 'Total', 'Abiertos', 'Ganados']} filas={(m.porEjecutivo || []).map((x) => [x.ejecutivo, x.total, x.abiertos, x.ganados])} />}>
          <Barras filas={(m.porEjecutivo || []).map((x) => ({ etiqueta: x.ejecutivo, valor: x.abiertos, ganados: x.ganados, total: x.total }))}
            detalle={(f) => `${f.valor} abiertos · ${f.ganados} ganados de ${f.total}`} />
        </Tarjeta>
        <Tarjeta titulo="Lo que facturan los que se ganaron" subtitulo="Neto mensual de Cobranza de sus empresas"
          tabla={<Tabla columnas={['Mes', 'Neto']} filas={(m.ingreso || []).map((x) => [nombreMes(x.mes), pesos(x.neto)])} />}>
          <Barras filas={(m.ingreso || []).map((x) => ({ etiqueta: nombreMes(x.mes), valor: x.neto }))} formato={pesos} detalle={(f) => `${f.etiqueta}: ${pesos(f.valor)} neto`} />
        </Tarjeta>
      </div>
    </div>
  );
}
