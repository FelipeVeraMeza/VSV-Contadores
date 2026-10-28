import React from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { CheckCircle2, AlertTriangle, ChevronRight } from 'lucide-react';
import {
  useReporte, Cargando, ErrorReporte, Panel, Kpi, formatCLP, formatFecha, formatMes, mostrarRut, COLOR_VENTAS, COLOR_COMPRAS,
} from './comunes';

const compacto = (v) => {
  const n = Math.abs(v);
  if (n >= 1e9) return `${(v / 1e9).toFixed(1)} MM`;
  if (n >= 1e6) return `${(v / 1e6).toFixed(1)} M`;
  if (n >= 1e3) return `${Math.round(v / 1e3)} mil`;
  return String(Math.round(v));
};

const TooltipMes = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-white border border-[#efe8dd] rounded-lg shadow-lg px-3 py-2 text-xs">
      <p className="font-black uppercase tracking-widest text-[10px] text-slate-500 mb-1 capitalize">{formatMes(label)}</p>
      {payload.map((p) => (
        <p key={p.dataKey} className="flex items-center gap-2 tabular-nums text-slate-800">
          <span className="h-2 w-2 rounded-sm" style={{ background: p.color }} />{p.name}: <b>{formatCLP(p.value)}</b>
        </p>
      ))}
    </div>
  );
};

const TONO_TRAMO = ['#fbd9b4', '#f5b57a', '#eb8c45', '#cc5f22', '#8f3a10'];

const Antiguedad = ({ titulo, tramos, def, onIr }) => {
  const total = Object.values(tramos).reduce((s, v) => s + Math.max(0, v), 0);
  return (
    <Panel titulo={titulo} acciones={<button type="button" onClick={onIr} className="text-[10px] font-black uppercase tracking-widest text-emerald-700 flex items-center gap-0.5">Ver auxiliar <ChevronRight className="h-3 w-3" /></button>}>
      <div className="p-4 space-y-2">
        {def.map((d, i) => {
          const v = tramos[d.id] || 0;
          return (
            <div key={d.id} className="grid grid-cols-[96px_1fr_auto] items-center gap-2 text-xs" title={`${d.label}: ${formatCLP(v)}`}>
              <span className="text-slate-500">{d.label}</span>
              <div className="h-3 bg-slate-100 rounded overflow-hidden">
                <div className="h-full rounded" style={{ width: total ? `${(Math.max(0, v) / total) * 100}%` : 0, background: TONO_TRAMO[i] }} />
              </div>
              <span className="tabular-nums font-bold text-slate-900 w-28 text-right">{formatCLP(v)}</span>
            </div>
          );
        })}
      </div>
    </Panel>
  );
};

const Ranking = ({ titulo, filas, campo = 'total', extra, onIr }) => (
  <Panel titulo={titulo} acciones={onIr && <button type="button" onClick={onIr} className="text-[10px] font-black uppercase tracking-widest text-emerald-700 flex items-center gap-0.5">Ver <ChevronRight className="h-3 w-3" /></button>}>
    <ol className="divide-y divide-[#f3eee6]">
      {filas.length === 0 && <li className="px-4 py-6 text-center text-xs text-slate-400">Sin datos en el período.</li>}
      {filas.map((f, i) => (
        <li key={f.rut || i} className="px-4 py-2 flex items-center gap-3 text-xs">
          <span className="text-slate-400 font-black w-4">{i + 1}</span>
          <div className="min-w-0 flex-1">
            <p className="font-bold text-slate-900 truncate">{f.nombre || 'Sin nombre'}</p>
            <p className="text-[10px] font-mono text-slate-400">{mostrarRut(f.rut)}{extra ? ` · ${extra(f)}` : ''}</p>
          </div>
          <span className="tabular-nums font-black text-slate-900">{formatCLP(f[campo])}</span>
        </li>
      ))}
    </ol>
  </Panel>
);

// Dashboard de la Reportería: la foto del período y de los saldos al corte, con
// el estado de cuadre de cada auxiliar. Cada bloque lleva a su libro.
const DashboardContable = ({ empresaId, rango, onIr }) => {
  const { data, isLoading, error } = useReporte('dashboard', empresaId, rango);
  if (isLoading) return <Cargando texto="Leyendo todos los libros…" />;
  if (error) return <ErrorReporte error={error} />;
  const k = data.kpis;
  const sinCuadrar = data.cuadres.filter((c) => !c.cuadra).length;
  const RUTA_CUADRE = { Clientes: 'clientes', Proveedores: 'proveedores', Honorarios: 'honorarios', Remuneraciones: 'remuneraciones', 'Activo fijo': 'activo-fijo', Depreciación: 'activo-fijo', Inventario: 'inventario', Retiros: 'retiros' };

  return (
    <div className="space-y-4">
      <p className="text-xs text-slate-500">
        {data.empresa} · resultados del <b>{formatFecha(data.desde)}</b> al <b>{formatFecha(data.hasta)}</b> · saldos al <b>{formatFecha(data.hasta)}</b>
      </p>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label="Ventas netas" valor={formatCLP(k.ventasNetas)} sub={`${k.documentosVenta} documentos · NC restadas`} tono="verde" />
        <Kpi label="Compras netas" valor={formatCLP(k.comprasNetas)} sub={`${k.documentosCompra} documentos`} tono="violeta" />
        <Kpi label="Ventas − compras" valor={formatCLP(k.margenBruto)} sub="aproximación al margen bruto" tono={k.margenBruto >= 0 ? 'slate' : 'rojo'} />
        <Kpi label="IVA débito − crédito" valor={formatCLP(k.ivaDebito - k.ivaCredito)} sub={`débito ${formatCLP(k.ivaDebito)} · crédito ${formatCLP(k.ivaCredito)}`} />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button type="button" className="text-left" onClick={() => onIr('clientes')}><Kpi label="Cuentas por cobrar" valor={formatCLP(k.porCobrar)} sub={`${k.clientesConDeuda} clientes · ${formatCLP(k.porCobrarMas90)} a +90 días`} tono={k.porCobrarMas90 > 0 ? 'ambar' : 'slate'} /></button>
        <button type="button" className="text-left" onClick={() => onIr('proveedores')}><Kpi label="Cuentas por pagar" valor={formatCLP(k.porPagar)} sub={`${k.proveedoresConDeuda} proveedores · ${formatCLP(k.porPagarMas90)} a +90 días`} /></button>
        <button type="button" className="text-left" onClick={() => onIr('honorarios')}><Kpi label="Honorarios del período" valor={formatCLP(k.honorariosBruto)} sub={`retención ${formatCLP(k.retencionHonorarios)} · por pagar ${formatCLP(k.honorariosPorPagar)}`} /></button>
        <button type="button" className="text-left" onClick={() => onIr('remuneraciones')}><Kpi label="Costo remuneraciones" valor={formatCLP(k.remuneracionesCosto)} sub={`líquido ${formatCLP(k.remuneracionesLiquido)}`} /></button>
        <button type="button" className="text-left" onClick={() => onIr('activo-fijo')}><Kpi label="Activo fijo neto" valor={formatCLP(k.activoFijoNeto)} sub={`depreciación del ejercicio ${formatCLP(k.depreciacionEjercicio)}`} /></button>
        <button type="button" className="text-left" onClick={() => onIr('inventario')}><Kpi label="Existencias" valor={formatCLP(k.inventarioValor)} sub="costo promedio ponderado" /></button>
        <button type="button" className="text-left" onClick={() => onIr('retiros')}><Kpi label="Retiros de socios" valor={formatCLP(k.retirosPeriodo)} sub="en el período" /></button>
        <Kpi label="Auxiliares sin cuadrar" valor={`${sinCuadrar} de ${data.cuadres.length}`} sub="contra su cuenta del Mayor" tono={sinCuadrar ? 'ambar' : 'verde'} />
      </div>

      <Panel titulo="Ventas y compras netas por mes" subtitulo="Neto afecto + exento, notas de crédito restadas">
        <div className="p-3 h-72">
          {data.porMes.length === 0 ? (
            <p className="h-full flex items-center justify-center text-xs text-slate-400">Sin documentos en el período.</p>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.porMes} barGap={2} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="#efe8dd" />
                <XAxis dataKey="mes" tickFormatter={formatMes} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={compacto} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} width={56} />
                <Tooltip content={<TooltipMes />} cursor={{ fill: 'rgba(15,23,42,0.04)' }} />
                <Legend iconType="square" wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="ventas" name="Ventas" fill={COLOR_VENTAS} radius={[4, 4, 0, 0]} maxBarSize={28} />
                <Bar dataKey="compras" name="Compras" fill={COLOR_COMPRAS} radius={[4, 4, 0, 0]} maxBarSize={28} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </Panel>

      <div className="grid lg:grid-cols-2 gap-4">
        <Antiguedad titulo="Antigüedad · por cobrar" tramos={data.tramosCobrar} def={data.tramosDef} onIr={() => onIr('clientes')} />
        <Antiguedad titulo="Antigüedad · por pagar" tramos={data.tramosPagar} def={data.tramosDef} onIr={() => onIr('proveedores')} />
      </div>

      <div className="grid lg:grid-cols-3 gap-4">
        <Ranking titulo="Mayores deudores" filas={data.topDeudores} campo="saldo" extra={(f) => `${f.maxDias} días`} onIr={() => onIr('clientes')} />
        <Ranking titulo="Top clientes del período" filas={data.topClientes} onIr={() => onIr('ventas')} />
        <Ranking titulo="Top proveedores del período" filas={data.topProveedores} onIr={() => onIr('compras')} />
      </div>

      <Panel titulo="Cuadre de los auxiliares con el Mayor" subtitulo="Cada libro auxiliar contra su cuenta de control, a la fecha de corte">
        <div className="overflow-x-auto">
          <table className="w-full text-xs min-w-[720px]">
            <thead className="bg-slate-50 text-[10px] uppercase tracking-widest font-black text-slate-500">
              <tr><th className="px-3 py-2 text-left">Auxiliar</th><th className="px-3 py-2 text-left">Cuenta</th><th className="px-3 py-2 text-right">Auxiliar</th><th className="px-3 py-2 text-right">Mayor</th><th className="px-3 py-2 text-right">Diferencia</th><th className="px-3 py-2 text-center">Estado</th></tr>
            </thead>
            <tbody className="divide-y divide-[#f3eee6]">
              {data.cuadres.map((c) => (
                <tr key={c.libro} className="hover:bg-slate-50 cursor-pointer" onClick={() => onIr(RUTA_CUADRE[c.libro])}>
                  <td className="px-3 py-2 font-bold text-slate-900">{c.libro}</td>
                  <td className="px-3 py-2 text-slate-500">{c.cuenta}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatCLP(c.saldoAuxiliar)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatCLP(c.saldoMayor)}</td>
                  <td className="px-3 py-2 text-right tabular-nums font-bold">{c.cuadra ? '—' : formatCLP(c.diferencia)}</td>
                  <td className="px-3 py-2 text-center">
                    {c.cuadra
                      ? <span className="inline-flex items-center gap-1 text-emerald-700 font-bold"><CheckCircle2 className="h-3.5 w-3.5" /> Cuadra</span>
                      : <span className="inline-flex items-center gap-1 text-amber-700 font-bold"><AlertTriangle className="h-3.5 w-3.5" /> Revisar</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
};

export default DashboardContable;
