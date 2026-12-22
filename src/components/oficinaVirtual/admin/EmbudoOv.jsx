// OFICINA VIRTUAL · EMBUDO · 20-10-2026 / 20-11-2026
// Visitas con origen → clic en contratar → iniciadas → pagadas → aceptadas →
// firmadas → entregadas, por campaña, por ubicación del anuncio en Meta y por
// semana (RF-14).
//
// 20-11-2026, con la campaña de Meta en vivo: el paso «Clic en contratar»
// (antes no se veía nada entre la visita y la solicitud), atajos de período,
// las últimas visitas y solicitudes, y SIN el tráfico del equipo: las pruebas
// se marcan solas (navegador con sesión en Octopus, Administrador de eventos)
// o a mano con «No contar».
import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { toast } from '@/components/ui/use-toast';
import { ovAdmin } from '@/services/ovApi';
import { inputCls } from '@/components/admin/AdminUI';
import { hoyChile, sumarDias } from '@/lib/hoyChile';
import { Vacio, EstadoOv, fechaHora } from './comunesOv';

const ETAPAS = [
  ['visitas', 'Visitas'], ['contratar', 'Clic en contratar'], ['iniciadas', 'Iniciadas'], ['pagadas', 'Pagadas'],
  ['aceptadas', 'Aceptadas'], ['firmadas', 'Firmadas'], ['entregadas', 'Entregadas'],
];
const AYUDA = {
  visitas: 'Abrieron la página (una vez por sesión del navegador).',
  contratar: 'Apretaron «Contratar» y llegaron al paso de elegir plan. Se mide desde el 20-11-2026.',
  iniciadas: 'Escribieron su correo y fueron a pagar a Flow.',
};

const ATAJOS = [
  ['Hoy', () => ({ desde: hoyChile(), hasta: hoyChile() })],
  ['7 días', () => ({ desde: sumarDias(hoyChile(), -6), hasta: '' })],
  ['30 días', () => ({ desde: sumarDias(hoyChile(), -29), hasta: '' })],
  ['Todo', () => ({ desde: '', hasta: '' })],
];

const pct = (a, b) => (b ? `${Math.round((a / b) * 1000) / 10}%` : '—');

function Tabla({ titulo, nota, filas, clave, nombre }) {
  if (!filas?.length) return null;
  return (
    <div className="overflow-hidden rounded-xl border border-[#efe8dd] bg-white">
      <div className="border-b border-[#efe8dd] px-4 py-2.5">
        <p className="text-[13px] font-semibold text-slate-800">{titulo}</p>
        {nota && <p className="mt-0.5 text-[12px] text-slate-500">{nota}</p>}
      </div>
      <div className="overflow-x-auto">
        <table className="fija-primera w-full min-w-[760px] border-collapse text-left">
          <thead className="bg-slate-50">
            <tr className="text-[12px] text-slate-500">
              <th className="py-2 pl-4 pr-2 font-medium">{nombre}</th>
              {ETAPAS.map(([k, t]) => <th key={k} className="px-3 py-2 text-right font-medium" title={AYUDA[k]}>{t}</th>)}
              <th className="py-2 pl-3 pr-4 text-right font-medium">Visita → pago</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((f) => (
              <tr key={f[clave]} className="border-t border-[#f5f0e8] text-[13px]">
                <td className="py-2 pl-4 pr-2 text-slate-800">{f[clave]}</td>
                {ETAPAS.map(([k]) => <td key={k} className={`px-3 py-2 text-right tabular-nums ${f[k] ? 'text-slate-900' : 'text-slate-300'}`}>{f[k] || 0}</td>)}
                <td className="py-2 pl-3 pr-4 text-right tabular-nums text-slate-600">{f.conversion === null || f.conversion === undefined ? '—' : `${f.conversion}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function UltimasVisitas({ visitas }) {
  if (!visitas?.length) return null;
  return (
    <div className="overflow-hidden rounded-xl border border-[#efe8dd] bg-white">
      <div className="border-b border-[#efe8dd] px-4 py-2.5">
        <p className="text-[13px] font-semibold text-slate-800">Últimas visitas</p>
        <p className="mt-0.5 text-[12px] text-slate-500">Las {visitas.length} más recientes del período, sin las del equipo. El «Clic en contratar» se mide desde el 20-11-2026.</p>
      </div>
      <ul className="max-h-[360px] divide-y divide-[#f5f0e8] overflow-y-auto">
        {visitas.map((v, i) => (
          <li key={i} className="grid grid-cols-[110px_1fr_auto] items-center gap-3 px-4 py-1.5 text-[13px]">
            <span className="tabular-nums text-slate-500">{fechaHora(v.hora)}</span>
            <span className="min-w-0 truncate text-slate-800">{v.canal}{v.ubicacion ? <span className="text-slate-500"> · {v.ubicacion}</span> : null}</span>
            <span className={`whitespace-nowrap text-[12px] ${v.contratar ? 'font-medium text-[#15803f]' : 'text-slate-400'}`}>
              {v.contratar ? 'Apretó «Contratar»' : 'Solo miró'}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Solicitudes({ solicitudes, onMarcar, marcando }) {
  if (!solicitudes?.length) return null;
  return (
    <div className="overflow-hidden rounded-xl border border-[#efe8dd] bg-white">
      <div className="border-b border-[#efe8dd] px-4 py-2.5">
        <p className="text-[13px] font-semibold text-slate-800">Solicitudes del período</p>
        <p className="mt-0.5 text-[12px] text-slate-500">Si una fue una prueba del equipo, márcala con «No contar» y sale del embudo.</p>
      </div>
      <div className="overflow-x-auto">
        <table className="fija-primera w-full min-w-[640px] border-collapse text-left">
          <tbody>
            {solicitudes.map((s) => (
              <tr key={s.id} className={`border-t border-[#f5f0e8] text-[13px] first:border-t-0 ${s.interna ? 'text-slate-400' : ''}`}>
                <td className="py-2 pl-4 pr-2 tabular-nums text-slate-500">{fechaHora(s.hora)}</td>
                <td className="px-2 py-2 font-medium">{s.codigo}</td>
                <td className="max-w-[220px] truncate px-2 py-2">{s.correo}</td>
                <td className="px-2 py-2">{s.canal}</td>
                <td className="px-2 py-2"><EstadoOv estado={s.estado} /></td>
                <td className="py-2 pl-2 pr-4 text-right">
                  {s.interna && <span className="mr-2 text-[12px]">Del equipo</span>}
                  <button type="button" disabled={marcando === s.id} onClick={() => onMarcar(s, !s.interna)}
                    className="rounded-md border border-slate-200 px-2 py-0.5 text-[12px] text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                    {marcando === s.id ? '…' : s.interna ? 'Contar' : 'No contar'}
                  </button>
                </td>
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
  const [cargando, setCargando] = useState(false);
  const [marcando, setMarcando] = useState(null);
  const [rango, setRango] = useState({ desde: '', hasta: '' });
  const cargar = useCallback(async () => {
    setCargando(true);
    try { setR(await ovAdmin.embudo(sid, rango)); }
    catch (e) { toast({ variant: 'destructive', title: 'No se pudo cargar el embudo', description: e.message }); }
    finally { setCargando(false); }
  }, [sid, rango]);
  useEffect(() => { cargar(); }, [cargar]);

  const marcar = async (s, interna) => {
    setMarcando(s.id);
    try {
      await ovAdmin.marcarInterna(sid, s.id, interna);
      toast({ title: interna ? `${s.codigo} ya no cuenta en el embudo` : `${s.codigo} vuelve a contar` });
      await cargar();
    } catch (e) { toast({ variant: 'destructive', title: 'No se pudo cambiar', description: e.message }); }
    finally { setMarcando(null); }
  };

  if (!r) return <div className="flex justify-center py-16"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div>;
  const t = r.total;
  const max = Math.max(1, ...ETAPAS.map(([k]) => t[k] || 0));
  const ex = r.excluidas || { visitas: 0, solicitudes: 0 };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#efe8dd] bg-white px-3 py-2 text-[12px] text-slate-600">
        <div className="flex overflow-hidden rounded-lg border border-slate-200">
          {ATAJOS.map(([nombre, f]) => {
            const v = f(); const activo = v.desde === rango.desde && v.hasta === rango.hasta;
            return (
              <button key={nombre} type="button" onClick={() => setRango(v)}
                className={`px-2.5 py-1 ${activo ? 'bg-[#15803f] text-white' : 'bg-white text-slate-700 hover:bg-slate-50'}`}>{nombre}</button>
            );
          })}
        </div>
        <span className="ml-1">Período</span>
        <div className="min-w-0 flex-1 md:flex-none md:w-40"><input type="date" value={rango.desde} onChange={(e) => setRango((x) => ({ ...x, desde: e.target.value }))} className={inputCls} aria-label="Desde" /></div>
        <span>al</span>
        <div className="min-w-0 flex-1 md:flex-none md:w-40"><input type="date" value={rango.hasta} onChange={(e) => setRango((x) => ({ ...x, hasta: e.target.value }))} className={inputCls} aria-label="Hasta" /></div>
        <button type="button" onClick={cargar} className="rounded-md p-1 text-slate-500 hover:bg-slate-100" title="Actualizar" aria-label="Actualizar">
          <RefreshCw size={14} className={cargando ? 'animate-spin' : ''} />
        </button>
        <span className="ml-auto">Visita → pago: <strong className="font-semibold text-slate-900">{t.conversion === null ? '—' : `${t.conversion}%`}</strong></span>
      </div>

      <div className="rounded-xl border border-[#efe8dd] bg-white p-4">
        <ul className="space-y-2">
          {ETAPAS.map(([k, nombre], i) => (
            <li key={k} className="grid grid-cols-[120px_1fr_48px_56px] items-center gap-3 text-[13px]" title={AYUDA[k]}>
              <span className="text-slate-600">{nombre}</span>
              <span className="h-5 overflow-hidden rounded bg-slate-100"><span className="block h-full rounded bg-[#1fa34a]/80" style={{ width: `${((t[k] || 0) / max) * 100}%` }} /></span>
              <span className="text-right tabular-nums text-slate-900">{t[k] || 0}</span>
              <span className="text-right text-[12px] tabular-nums text-slate-400">{i === 0 ? '' : pct(t[k] || 0, t[ETAPAS[i - 1][0]] || 0)}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-[12px] text-slate-500">
          El porcentaje de la derecha es cuántos pasaron desde la etapa anterior.
          {(ex.visitas > 0 || ex.solicitudes > 0) && ` No se cuentan ${ex.visitas} visita${ex.visitas === 1 ? '' : 's'} y ${ex.solicitudes} solicitud${ex.solicitudes === 1 ? '' : 'es'} del equipo.`}
        </p>
      </div>

      {!r.porCanal.length ? <Vacio>Sin visitas ni solicitudes en el período.</Vacio> : (
        <>
          <Tabla titulo="Por campaña" filas={r.porCanal} clave="canal" nombre="Campaña" />
          <Tabla titulo="Meta: dónde vieron el anuncio" filas={r.porUbicacion} clave="ubicacion" nombre="Ubicación"
            nota="Audience Network son apps y juegos de terceros: suele traer clics por error. Si no convierte, se puede sacar en el Administrador de anuncios." />
          <UltimasVisitas visitas={r.ultimasVisitas} />
          <Solicitudes solicitudes={r.solicitudes} onMarcar={marcar} marcando={marcando} />
          <Tabla titulo="Por semana" filas={r.porSemana} clave="semana" nombre="Semana del" />
        </>
      )}
    </div>
  );
}
