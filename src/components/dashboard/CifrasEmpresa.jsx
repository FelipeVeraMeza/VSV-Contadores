// LAS CIFRAS DE UNA EMPRESA · el mes, los últimos 12 meses, a quién se le compra
// y qué se hizo. Son de la empresa elegida arriba (o de la oficina, si no hay).
import React, { useContext, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight, Download, Loader2 } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { toast } from '@/components/ui/use-toast';
import { descargarResumenPdf } from '@/services/dashboardService';
import { BORDE, Lineas, MESES, Monto, MontosOcultos, NoSeLeyo, REGLA, Tarjeta, Vacio, clp, compacto, haceCuanto } from './piezas';

const VERDE = '#199b4d';
const GRIS = '#64748b';
const etiquetaMes = (k) => { const [a, m] = String(k).split('-').map(Number); return `${MESES[m - 1]}${m === 1 ? ` ${String(a).slice(2)}` : ''}`; };
const variacion = (actual, anterior) => (anterior ? ((actual - anterior) / Math.abs(anterior)) * 100 : null);

const Delta = ({ valor, invertido = false }) => {
  if (valor == null || !Number.isFinite(valor)) return null;
  const sube = valor >= 0;
  const Icono = sube ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`inline-flex items-center gap-0.5 font-medium tabular-nums ${(invertido ? !sube : sube) ? 'text-emerald-700' : 'text-red-700'}`}>
      <Icono className="h-3.5 w-3.5" aria-hidden /><span className="sr-only">{sube ? 'Subió' : 'Bajó'} </span>{Math.abs(valor).toLocaleString('es-CL', { maximumFractionDigits: 0 })} %
    </span>
  );
};

const Cifra = ({ titulo, valor, delta, invertido, pie, negativo }) => (
  <div className={`min-w-0 border-b border-r px-4 py-4 sm:px-5 ${REGLA}`}>
    <p className="text-[12.5px] text-slate-600">{titulo}</p>
    <p className={`mt-1.5 truncate text-[19px] font-semibold leading-tight tabular-nums tracking-[-0.01em] sm:text-[23px] ${negativo ? 'text-red-700' : 'text-slate-900'}`}>{valor}</p>
    <p className="mt-1 flex min-h-[18px] flex-wrap items-center gap-x-1.5 text-[12px] text-slate-600"><Delta valor={delta} invertido={invertido} />{pie}</p>
  </div>
);

const Globo = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className={`rounded-lg border bg-white px-3 py-2 text-[12px] shadow-md ${BORDE}`}>
      <p className="mb-1 font-medium text-slate-900">{label}</p>
      {[['Ingresos', p.ingresos], ['Gastos', p.gastos], ['Resultado', p.resultado]].map(([n, v]) => (
        <p key={n} className="flex justify-between gap-4"><span className="text-slate-600">{n}</span><span className="font-medium tabular-nums text-slate-900">{clp(v)}</span></p>
      ))}
    </div>
  );
};

const NOMBRES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const mesMas = (k, n) => { const [a, m] = k.split('-').map(Number); return new Date(Date.UTC(a, m - 1 + n, 1)).toISOString().slice(0, 7); };
const enPalabras = (k) => `${NOMBRES[Number(k.slice(5)) - 1]} ${k.slice(0, 4)}`;

/** Elegir el mes (hasta 24 atrás) y bajar su resumen. */
const ElegirMes = ({ mes, actual, onMes, cambiando, onPdf, bajando }) => {
  const flecha = 'flex h-9 w-8 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 disabled:opacity-30';
  return (
    <span className="-ml-2 flex shrink-0 items-center sm:ml-0">
      <button type="button" className={flecha} onClick={() => onMes(mesMas(mes, -1))} disabled={mes <= mesMas(actual, -23)} aria-label="Mes anterior"><ChevronLeft className="h-4 w-4" /></button>
      <select value={mes} onChange={(e) => onMes(e.target.value)} aria-label="Mes de las cifras" aria-busy={cambiando} className={`h-9 rounded-lg border-0 bg-transparent px-1 text-[13px] text-slate-800 ${cambiando ? 'opacity-50' : ''}`}>
        {Array.from({ length: 24 }, (_, i) => mesMas(actual, -i)).map((k) => <option key={k} value={k}>{enPalabras(k)}</option>)}
      </select>
      <button type="button" className={flecha} onClick={() => onMes(mesMas(mes, 1))} disabled={mes >= actual} aria-label="Mes siguiente"><ChevronRight className="h-4 w-4" /></button>
      <button type="button" onClick={onPdf} disabled={bajando} aria-label="Descargar el resumen en PDF" className="ml-1 inline-flex h-9 items-center gap-1.5 rounded-lg px-2 text-[13px] text-slate-700 hover:bg-slate-100 disabled:opacity-50">{bajando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Download className="h-4 w-4" aria-hidden />}PDF</button>
    </span>
  );
};

const CifrasEmpresa = ({ datos: dashboardData, cargando, error, onReintentar, nombre, empresaId, sessionId, hoy, mes, cambiando, onMes, onUsar }) => {
  const oculto = useContext(MontosOcultos);
  const [ver, setVer] = useState('proveedores');
  const [bajando, setBajando] = useState(false);
  const bajar = async () => {
    setBajando(true); onUsar('pdf');
    try { await descargarResumenPdf(sessionId, empresaId, mes); } catch (e) { toast({ variant: 'destructive', title: 'No se descargó el PDF', description: e.message }); }
    setBajando(false);
  };
  const enCurso = mes === hoy.slice(0, 7);
  const elegir = <ElegirMes mes={mes} actual={hoy.slice(0, 7)} onMes={onMes} cambiando={cambiando} onPdf={bajar} bajando={bajando} />;
  if (cargando) return <Tarjeta titulo={`Cifras de ${nombre}`} accion={elegir} accionAbajo><Lineas n={5} /></Tarjeta>;
  // Un cero que en realidad es un error se lee como «no se vendió nada».
  if (error || !dashboardData) return <Tarjeta titulo="No se pudieron leer las cifras" accion={elegir} accionAbajo><NoSeLeyo que={`el mes de ${nombre}`} onReintentar={onReintentar} /></Tarjeta>;

  const serie = (dashboardData?.serie || []).map((m) => ({ ...m, etiqueta: etiquetaMes(m.mes) }));
  const proveedores = dashboardData?.proveedores || [];
  const actividad = dashboardData?.actividad || [];
  // Contra los MISMOS días del mes anterior: contra el mes completo se veía una
  // caída que no existía. Sin ese dato no se compara.
  const md = dashboardData?.mismosDias || null;
  const ingresos = Number(dashboardData.ingresosMes) || 0;
  const gastos = Number(dashboardData.gastosMes) || 0;
  const resultado = ingresos - gastos;
  const dte = Number(dashboardData.dteEmitidos) || 0;
  const total = (k) => serie.reduce((s, m) => s + m[k], 0);
  const hayHistoria = serie.some((m) => m.ingresos || m.gastos);
  const mayor = Math.max(1, ...proveedores.map((p) => p.monto));
  const pestana = (id, texto) => (
    <button type="button" role="tab" aria-selected={ver === id} onClick={() => setVer(id)} className={`h-[46px] border-b-2 text-[14px] ${ver === id ? 'border-[#199b4d] font-semibold text-slate-900' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>{texto}</button>
  );

  return (
    <div className="space-y-3">
      <Tarjeta titulo={`Cifras de ${nombre}`} className="overflow-hidden" accion={elegir} accionAbajo>
        <div className={`-mb-px -mr-px grid grid-cols-2 xl:grid-cols-4 ${cambiando ? 'opacity-50' : ''}`} data-testid="dashboard-cifras">
          <Cifra titulo="Ventas" valor={<Monto valor={ingresos} />} delta={md && variacion(ingresos, md.ingresos)} pie="neto" />
          <Cifra titulo="Compras" valor={<Monto valor={gastos} />} delta={md && variacion(gastos, md.gastos)} invertido pie="neto" />
          <Cifra titulo="Resultado" valor={<Monto valor={resultado} />} negativo={resultado < 0} pie={ingresos ? `Margen ${Math.round((resultado / ingresos) * 100)} %` : 'Sin ventas en el mes'} />
          <Cifra titulo="Documentos emitidos" valor={dte.toLocaleString('es-CL')} pie="en el mes" />
        </div>
        {md && <p className={`border-t px-4 py-2 text-[12px] text-slate-600 sm:px-5 ${REGLA}`}>Comparado con {enCurso ? 'los mismos días del mes pasado' : `${enPalabras(mesMas(mes, -1)).toLowerCase()} completo`}.</p>}
      </Tarjeta>

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
        <Tarjeta titulo="Últimos 12 meses" className="xl:col-span-2" accion={hayHistoria && <span className="shrink-0 text-[12.5px] text-slate-600">Resultado <b className="font-semibold tabular-nums text-slate-900"><Monto valor={total('ingresos') - total('gastos')} corto /></b></span>}>
          {hayHistoria ? (
            <div className="px-4 py-4 sm:px-5">
              <div className="mb-2 flex flex-wrap gap-x-5 gap-y-1 text-[12.5px] text-slate-700">
                {[['Ventas', VERDE, 'ingresos'], ['Compras', GRIS, 'gastos']].map(([t, c, k]) => <span key={k} className="flex items-center gap-1.5"><span className="h-0.5 w-4" style={{ background: c }} aria-hidden />{t} <b className="font-semibold tabular-nums"><Monto valor={total(k)} corto /></b></span>)}
              </div>
              <div className="h-56" role="img" aria-label="Ventas y compras de los últimos 12 meses">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={serie} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke="#f0eae0" />
                    <XAxis dataKey="etiqueta" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis tickFormatter={oculto ? () => '' : compacto} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} width={oculto ? 8 : 52} />
                    {!oculto && <Tooltip content={<Globo />} cursor={{ stroke: '#cbd5e1' }} />}
                    <Area type="monotone" dataKey="gastos" stroke={GRIS} strokeWidth={2} fill="none" isAnimationActive={false} />
                    <Area type="monotone" dataKey="ingresos" stroke={VERDE} strokeWidth={2} fill={VERDE} fillOpacity={0.08} isAnimationActive={false} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          ) : <Vacio>Todavía no hay ventas ni compras en los últimos 12 meses.</Vacio>}
        </Tarjeta>

        <section aria-label="Proveedores y movimientos" className={`flex min-w-0 flex-col rounded-xl border bg-white ${BORDE}`}>
          <div role="tablist" className={`flex gap-5 border-b px-4 sm:px-5 ${REGLA}`}>{pestana('proveedores', 'Proveedores')}{pestana('actividad', 'Últimos movimientos')}</div>
          {ver === 'proveedores' ? (proveedores.length ? (
            <ul className="space-y-3.5 px-4 py-4 sm:px-5" data-testid="dashboard-proveedores">
              {proveedores.map((p) => (
                <li key={p.nombre}>
                  <div className="flex items-baseline justify-between gap-2 text-[13px]"><span className="truncate text-slate-800">{p.nombre}</span><span className="shrink-0 font-medium tabular-nums text-slate-900"><Monto valor={p.monto} corto /></span></div>
                  <div className="mt-1.5 h-1.5 rounded-full bg-[#f4efe6]" aria-hidden><div className="h-full rounded-full bg-slate-400" style={{ width: `${(p.monto / mayor) * 100}%` }} /></div>
                </li>
              ))}
            </ul>
          ) : <Vacio>Sin compras registradas en el mes.</Vacio>) : actividad.length ? (
            <ul data-testid="dashboard-actividad">
              {actividad.map((a, i) => (
                <li key={i} className={`border-b px-4 py-2.5 last:border-0 sm:px-5 ${REGLA}`}>
                  <p className="line-clamp-2 text-[13px] leading-snug text-slate-900">{a.descripcion || a.accion}</p>
                  <p className="mt-0.5 text-[12px] text-slate-600">{[a.usuarioNombre || 'Automático', haceCuanto(a.createdAt)].filter(Boolean).join(' · ')}</p>
                </li>
              ))}
            </ul>
          ) : <Vacio>Sin movimientos registrados todavía.</Vacio>}
        </section>
      </div>
    </div>
  );
};

export default CifrasEmpresa;
