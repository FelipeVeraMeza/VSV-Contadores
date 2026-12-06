// CAJA · 05-12-2026
// Cuánta plata hay, cuánta va a haber y qué pagos vienen. Backend: services/bancos/caja.js
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Plus, Settings, Trash2 } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { toast } from '@/components/ui/use-toast';
import { CATEGORIAS } from '@/lib/egresos';
import { sumarDias } from '@/lib/hoyChile';
import { cajaApi, configurarApi, guardarCompromisoApi, quitarCompromisoApi } from '@/services/tesoreriaService';
import { BTN, BTN_VERDE, CAMPO, Cargando, Dato, Falla, FaltaMigracion, Panel, Vacio, clp, diaCorto, dma } from './piezas';

const VERDE = '#199b4d';
const corto = (n) => `${n < 0 ? '-' : ''}$${Math.abs(n) >= 1e6 ? `${(Math.abs(n) / 1e6).toLocaleString('es-CL', { maximumFractionDigits: 1 })} M` : n ? `${Math.round(Math.abs(n) / 1000)} mil` : 0}`;

const Globo = ({ active, payload, label }) => (active && payload?.length ? (
  <div className="rounded-md border border-[#efe8dd] bg-white px-2.5 py-1.5 text-xs shadow-sm">
    <p className="text-slate-500">{diaCorto(label)}{payload[0].dataKey === 'proyectado' && payload.length === 1 ? ' · proyectado' : ''}</p>
    <p className="font-semibold tabular-nums text-slate-900">{clp(payload[0].value)}</p>
  </div>
) : null);

function Simulador({ proyeccion }) {
  const [monto, setMonto] = useState('');
  const [fecha, setFecha] = useState(proyeccion.serie[0].fecha);
  const m = Number(String(monto).replace(/\D/g, '')) || 0;
  const desde = proyeccion.serie.filter((d) => d.fecha >= fecha);
  const peor = desde.reduce((a, b) => (b.saldo < a.saldo ? b : a), desde[0] || proyeccion.serie.at(-1));
  return (
    <Panel titulo="¿Puedo pagar esto?" ayuda="Escribe el pago y mira cómo quedaría la caja.">
      <div className="space-y-2 p-4">
        <div className="grid grid-cols-2 gap-2">
          <label className="text-[11px] text-slate-500">Monto<input inputMode="numeric" value={m ? m.toLocaleString('es-CL') : ''} onChange={(e) => setMonto(e.target.value)} placeholder="500.000" className={CAMPO} /></label>
          <label className="text-[11px] text-slate-500">Día<input type="date" value={fecha} min={proyeccion.serie[0].fecha} max={proyeccion.serie.at(-1).fecha} onChange={(e) => setFecha(e.target.value || proyeccion.serie[0].fecha)} className={CAMPO} /></label>
        </div>
        {m > 0 && (
          <p className={`rounded-md px-3 py-2 text-xs ${peor.saldo - m < 0 ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-800'}`}>
            {peor.saldo - m < 0 ? 'No alcanza: ' : 'Alcanza: '}el día más bajo sería el {diaCorto(peor.fecha)} con <b className="tabular-nums">{clp(peor.saldo - m)}</b>.
          </p>
        )}
      </div>
    </Panel>
  );
}

export default function Caja() {
  const { user } = useAuth();
  const sid = user?.sessionId;
  const qc = useQueryClient();
  const [nuevo, setNuevo] = useState(null);
  const [ajustes, setAjustes] = useState(null);
  const { data: c, isLoading, error } = useQuery({ queryKey: ['tesoreria-caja'], queryFn: () => cajaApi(sid), enabled: !!sid });
  const puntos = useMemo(() => {
    if (!c) return [];
    // Un punto por día, también los sin movimientos: si no, el eje junta meses.
    const real = [];
    for (let i = 30; i > 0; i--) {
      const fecha = sumarDias(c.hoy, -i);
      const d = c.serie.filter((x) => x.fecha <= fecha).at(-1);
      if (d) real.push({ fecha, real: d.cierre });
    }
    return [...real, { fecha: c.hoy, real: c.saldo, proyectado: c.saldo }, ...c.proyeccion.serie.slice(1).map((d) => ({ fecha: d.fecha, proyectado: d.saldo }))];
  }, [c]);
  if (isLoading) return <Cargando />;
  if (error) return <Falla>{error.message}</Falla>;

  const hacer = async (fn, texto) => {
    try { await fn(); toast({ title: texto }); setNuevo(null); setAjustes(null); qc.invalidateQueries({ queryKey: ['tesoreria-caja'] }); } catch (e) { toast({ variant: 'destructive', title: 'No se pudo guardar', description: e.message }); }
  };
  const p = c.proyeccion;
  const impuestos = [...c.iva.f29.map((f) => ({ nombre: f.estimado ? `IVA de ${f.periodo} (estimado)` : `F29 de ${f.periodo}`, monto: f.monto, vence: f.vence })), { nombre: 'IVA de este mes, hasta hoy', monto: c.iva.monto, vence: c.iva.vence }];
  const apartar = impuestos.reduce((s, i) => s + i.monto, 0);
  return (
    <div className="space-y-3">
      {!c.listo && <FaltaMigracion />}
      <Panel>
        <div className="grid grid-cols-2 divide-[#efe8dd] lg:grid-cols-4 lg:divide-x">
          <Dato titulo="Saldo en el banco" valor={c.saldo === null ? 'Sin cartola' : clp(c.saldo)} alerta={c.bajo} nota={c.bajo ? `Bajo el mínimo de ${clp(c.config.saldoMinimo)}` : `Al ${dma(c.al > c.hoy ? c.hoy : c.al)}`} />
          <Dato titulo="En 30 días" valor={clp(p.final)} nota={`Entran ${clp(p.entra)} · salen ${clp(p.sale)}`} />
          <Dato titulo="Día más bajo" valor={clp(p.minimo.saldo)} alerta={p.minimo.saldo < 0} nota={diaCorto(p.minimo.fecha)} />
          <Dato titulo="Vencido por cobrar" valor={clp(p.porRecuperar)} nota="No se cuenta en la proyección" />
        </div>
      </Panel>

      <Panel titulo="Saldo del banco" ayuda={`Línea continua: lo real. Punteada: lo que viene. ${c.diasBajos ? `En los últimos 30 días, ${c.diasBajos} tocaron menos de ${clp(c.config.saldoMinimo)}.` : ''}`}
        accion={<button className={BTN} disabled={!c.listo} onClick={() => setAjustes(ajustes ? null : { ...c.config })}><Settings size={13} /> Ajustes</button>}>
        {ajustes && (
          <div className="flex flex-wrap items-end gap-4 border-b border-[#efe8dd] bg-slate-50 px-4 py-3 text-xs text-slate-700">
            <label className="w-36 text-[11px] text-slate-500">Avisar si baja de<input inputMode="numeric" className={CAMPO} value={Number(ajustes.saldoMinimo).toLocaleString('es-CL')} onChange={(e) => setAjustes({ ...ajustes, saldoMinimo: Number(e.target.value.replace(/\D/g, '')) || 0 })} /></label>
            <label className="flex h-8 items-center gap-2"><input type="checkbox" checked={ajustes.avisos} onChange={(e) => setAjustes({ ...ajustes, avisos: e.target.checked })} /> Avisos de saldo y resumen diario</label>
            <label className="flex h-8 items-center gap-2" title="Crea el asiento al aprobar un pago o clasificar un gasto. Antes de encenderlo, el contador debe validar las cuentas."><input type="checkbox" checked={ajustes.asientoAutomatico} onChange={(e) => setAjustes({ ...ajustes, asientoAutomatico: e.target.checked })} /> Asiento contable automático</label>
            <button className={BTN_VERDE} onClick={() => hacer(() => configurarApi(sid, ajustes), 'Ajustes guardados')}>Guardar</button>
          </div>
        )}
        <div className="h-64 px-2 py-3">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={puntos} margin={{ top: 8, right: 16, left: 4, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="#efe8dd" />
              <XAxis dataKey="fecha" tickFormatter={diaCorto} tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} minTickGap={48} />
              <YAxis tickFormatter={corto} tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} width={64} />
              <Tooltip content={<Globo />} cursor={{ stroke: '#94a3b8', strokeWidth: 1 }} />
              <ReferenceLine x={c.hoy} stroke="#94a3b8" label={{ value: 'Hoy', position: 'insideTopRight', fontSize: 11, fill: '#64748b' }} />
              <Line dataKey="real" stroke={VERDE} strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
              <Line dataKey="proyectado" stroke={VERDE} strokeWidth={2} strokeDasharray="5 4" dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </Panel>

      <div className="grid gap-3 lg:grid-cols-3">
        <Panel titulo="Pagos fijos del mes" ayuda="Sueldos, cotizaciones, arriendo…" accion={<button className={BTN} disabled={!c.listo} onClick={() => setNuevo({ nombre: '', monto: '', dia: 5, categoria: 'otro' })}><Plus size={13} /> Agregar</button>}>
          {nuevo && (
            <div className="grid grid-cols-2 gap-2 border-b border-[#efe8dd] bg-slate-50 p-3">
              <input autoFocus className={`${CAMPO} col-span-2`} placeholder="Nombre (Arriendo oficina)" value={nuevo.nombre} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })} />
              <input className={CAMPO} inputMode="numeric" placeholder="Monto" value={nuevo.monto ? Number(nuevo.monto).toLocaleString('es-CL') : ''} onChange={(e) => setNuevo({ ...nuevo, monto: e.target.value.replace(/\D/g, '') })} />
              <select className={CAMPO} value={nuevo.dia} onChange={(e) => setNuevo({ ...nuevo, dia: Number(e.target.value) })} aria-label="Día del mes">{Array.from({ length: 31 }, (_, i) => <option key={i} value={i + 1}>Día {i + 1}</option>)}</select>
              <select className={CAMPO} value={nuevo.categoria} onChange={(e) => setNuevo({ ...nuevo, categoria: e.target.value })} aria-label="Categoría">{CATEGORIAS.map((k) => <option key={k.id} value={k.id}>{k.nombre}</option>)}</select>
              <button className={BTN_VERDE} onClick={() => hacer(() => guardarCompromisoApi(sid, nuevo), 'Pago fijo guardado')}>Guardar</button>
            </div>
          )}
          {!c.compromisos.length && !nuevo && <Vacio>Agrégalos para que la proyección los descuente.</Vacio>}
          <ul className="divide-y divide-slate-100">
            {c.compromisos.map((x) => (
              <li key={x.id} className="flex items-center gap-2 px-4 py-2 text-xs">
                <button className="min-w-0 flex-1 truncate text-left text-slate-800 hover:underline" onClick={() => setNuevo(x)}>{x.nombre}</button>
                <span className="text-slate-500">día {x.dia}</span><span className="tabular-nums text-slate-900">{clp(x.monto)}</span>
                <button title="Quitar" aria-label={`Quitar ${x.nombre}`} className="text-slate-400 hover:text-rose-600" onClick={() => hacer(() => quitarCompromisoApi(sid, x.id), 'Pago fijo quitado')}><Trash2 size={13} /></button>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel titulo="Aparta para impuestos" ayuda="Este dinero no es de la oficina.">
          <p className="px-4 pt-3 text-lg font-semibold tabular-nums text-slate-900">{clp(apartar)}</p>
          <ul className="divide-y divide-slate-100 pb-2">
            {impuestos.map((i) => <li key={i.nombre} className="flex justify-between gap-2 px-4 py-2 text-xs"><span className="text-slate-700">{i.nombre}<span className="block text-[11px] text-slate-500">vence el {diaCorto(i.vence)}</span></span><span className="tabular-nums">{clp(i.monto)}</span></li>)}
          </ul>
        </Panel>
        <Simulador proyeccion={p} />
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel titulo="Lo que viene" ayuda="Próximos 30 días, según cómo paga cada cliente.">
          {!p.eventos.length && <Vacio>Nada programado.</Vacio>}
          <ul className="max-h-72 divide-y divide-slate-100 overflow-auto">
            {p.eventos.map((e, i) => (
              <li key={i} className="flex gap-3 px-4 py-1.5 text-xs"><span className="w-14 shrink-0 text-slate-500">{diaCorto(e.fecha)}</span><span className="min-w-0 flex-1 truncate text-slate-800">{e.nombre}</span><span className={`tabular-nums ${e.monto < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>{e.monto > 0 ? '+' : ''}{clp(e.monto)}</span></li>
            ))}
          </ul>
        </Panel>
        <Panel titulo="Flow" ayuda="Lo que cobra por cada pago con tarjeta.">
          {c.flow.tarde.map((t) => <p key={t.fecha} className="border-b border-amber-100 bg-amber-50 px-4 py-2 text-xs text-amber-800">Flow debía depositar {clp(t.monto)} el {diaCorto(t.fecha)} ({t.pagos} pagos) y no aparece en el banco.</p>)}
          {!c.flow.meses.length && <Vacio>Sin pagos de Flow todavía.</Vacio>}
          {c.flow.meses.length > 0 && <table className="w-full text-xs">
            <thead><tr className="text-left text-[11px] text-slate-500"><th className="px-4 py-2 font-medium">Mes</th><th className="text-right font-medium">Pagos</th><th className="text-right font-medium">Cobrado</th><th className="px-4 text-right font-medium">Comisión</th></tr></thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">{c.flow.meses.map((m) => <tr key={m.mes}><td className="px-4 py-1.5">{m.mes.split('-').reverse().join('-')}</td><td className="text-right">{m.pagos}</td><td className="text-right">{clp(m.monto)}</td><td className="px-4 text-right">{clp(m.comision)}</td></tr>)}</tbody>
          </table>}
        </Panel>
      </div>
    </div>
  );
}
