// OFICINA VIRTUAL · EMBUDO · 20-10-2026
// Visitas con origen → iniciadas → pagadas → aceptadas → firmadas → entregadas,
// por campaña (Meta / Google / directo) y por semana (RF-14).
import React, { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { toast } from '@/components/ui/use-toast';
import { ovAdmin } from '@/services/ovApi';
import { inputCls } from '@/components/admin/AdminUI';
import { Vacio } from './comunesOv';

const ETAPAS = [['visitas', 'Visitas'], ['iniciadas', 'Iniciadas'], ['pagadas', 'Pagadas'], ['aceptadas', 'Aceptadas'], ['firmadas', 'Firmadas'], ['entregadas', 'Entregadas']];

function Tabla({ titulo, filas, clave, nombre }) {
  if (!filas.length) return null;
  return (
    <div className="overflow-hidden rounded-xl border border-[#efe8dd] bg-white">
      <p className="border-b border-[#efe8dd] px-4 py-2.5 text-[13px] font-semibold text-slate-800">{titulo}</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] border-collapse text-left">
          <thead className="bg-slate-50">
            <tr className="text-[12px] text-slate-500">
              <th className="py-2 pl-4 pr-2 font-medium">{nombre}</th>
              {ETAPAS.map(([k, t]) => <th key={k} className="px-3 py-2 text-right font-medium">{t}</th>)}
              <th className="py-2 pl-3 pr-4 text-right font-medium">Visita → pago</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((f) => (
              <tr key={f[clave]} className="border-t border-[#f5f0e8] text-[13px]">
                <td className="py-2 pl-4 pr-2 text-slate-800">{f[clave]}</td>
                {ETAPAS.map(([k]) => <td key={k} className={`px-3 py-2 text-right tabular-nums ${f[k] ? 'text-slate-900' : 'text-slate-300'}`}>{f[k]}</td>)}
                <td className="py-2 pl-3 pr-4 text-right tabular-nums text-slate-600">{f.conversion === null || f.conversion === undefined ? '—' : `${f.conversion}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function EmbudoOv() {
  const { user } = useAuth();
  const sid = user?.sessionId;
  const [r, setR] = useState(null);
  const [rango, setRango] = useState({ desde: '', hasta: '' });
  const cargar = useCallback(async () => {
    try { setR(await ovAdmin.embudo(sid, rango)); }
    catch (e) { toast({ variant: 'destructive', title: 'No se pudo cargar el embudo', description: e.message }); }
  }, [sid, rango]);
  useEffect(() => { cargar(); }, [cargar]);
  if (!r) return <div className="flex justify-center py-16"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div>;
  const t = r.total;
  const max = Math.max(1, ...ETAPAS.map(([k]) => t[k] || 0));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#efe8dd] bg-white px-3 py-2 text-[12px] text-slate-600">
        <span>Período</span>
        <div className="w-36"><input type="date" value={rango.desde} onChange={(e) => setRango((x) => ({ ...x, desde: e.target.value }))} className={inputCls} aria-label="Desde" /></div>
        <span>al</span>
        <div className="w-36"><input type="date" value={rango.hasta} onChange={(e) => setRango((x) => ({ ...x, hasta: e.target.value }))} className={inputCls} aria-label="Hasta" /></div>
        <span className="ml-auto">Visita → pago: <strong className="font-semibold text-slate-900">{t.conversion === null ? '—' : `${t.conversion}%`}</strong></span>
      </div>
      <div className="rounded-xl border border-[#efe8dd] bg-white p-4">
        <ul className="space-y-2">
          {ETAPAS.map(([k, nombre]) => (
            <li key={k} className="grid grid-cols-[90px_1fr_48px] items-center gap-3 text-[13px]">
              <span className="text-slate-600">{nombre}</span>
              <span className="h-5 overflow-hidden rounded bg-slate-100"><span className="block h-full rounded bg-[#1fa34a]/80" style={{ width: `${((t[k] || 0) / max) * 100}%` }} /></span>
              <span className="text-right tabular-nums text-slate-900">{t[k] || 0}</span>
            </li>
          ))}
        </ul>
      </div>
      {!r.porCanal.length ? <Vacio>Sin visitas ni solicitudes en el período.</Vacio> : (
        <>
          <Tabla titulo="Por campaña" filas={r.porCanal} clave="canal" nombre="Campaña" />
          <Tabla titulo="Por semana" filas={r.porSemana} clave="semana" nombre="Semana del" />
        </>
      )}
    </div>
  );
}
