// OFICINA VIRTUAL · SOLICITUDES · 20-10-2026
// La lista de expedientes (RF-13): código, cliente, correo, campaña, estado,
// documento tributario, fecha y monto, con conteos por estado arriba y el
// detalle en un panel lateral. `?sol=<id>` abre una directo (la campana lleva ahí).
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Loader2, Search, RefreshCw } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { toast } from '@/components/ui/use-toast';
import { ovAdmin } from '@/services/ovApi';
import { ESTADOS, ETIQUETA_ESTADO } from '@/lib/ovSolicitud';
import { BTN, inputCls } from '@/components/admin/AdminUI';
import { EstadoOv, COLOR_ESTADO, textoDocumento, clp, fechaHora, Vacio } from './comunesOv';
import DetalleSolicitudOv from './DetalleSolicitudOv';

export default function SolicitudesOv() {
  const { user } = useAuth();
  const sid = user?.sessionId;
  const [params, setParams] = useSearchParams();
  const [filas, setFilas] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [f, setF] = useState({ estado: '', canal: '', q: '', desde: '', hasta: '', vencidas: false });
  const abierta = params.get('sol');

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const r = await ovAdmin.listar(sid, { estado: f.estado, canal: f.canal, q: f.q.trim(), desde: f.desde, hasta: f.hasta, vencidas: f.vencidas ? '1' : '' });
      setFilas(r.solicitudes || []);
    } catch (e) {
      toast({ variant: 'destructive', title: 'No se pudieron cargar las solicitudes', description: e.message });
    } finally { setCargando(false); }
  }, [sid, f]);
  useEffect(() => { const id = setTimeout(cargar, f.q ? 300 : 0); return () => clearTimeout(id); }, [cargar, f.q]);

  // Conteos por estado sobre lo listado sin el filtro de estado (los chips filtran).
  const [todas, setTodas] = useState([]);
  useEffect(() => { if (!f.estado) setTodas(filas); }, [filas, f.estado]);
  const conteos = useMemo(() => todas.reduce((a, s) => ({ ...a, [s.estado]: (a[s.estado] || 0) + 1 }), {}), [todas]);
  const canales = useMemo(() => [...new Set(todas.map((s) => s.canal))].sort(), [todas]);

  const abrir = (id) => { const p = new URLSearchParams(params); if (id) p.set('sol', id); else p.delete('sol'); setParams(p, { replace: true }); };

  // MODO PRUEBA (23-10-2026): aviso mientras esté encendido (cualquiera pasa
  // sin pagar) y el botón para borrar todo lo que dejaron las pruebas.
  const [prueba, setPrueba] = useState(null);
  const [borrando, setBorrando] = useState(false);
  const cargarPrueba = useCallback(async () => {
    try { setPrueba(await ovAdmin.prueba(sid)); } catch { setPrueba(null); }
  }, [sid]);
  useEffect(() => { cargarPrueba(); }, [cargarPrueba, filas]);
  const datosPrueba = prueba?.datos || {};
  const hayDatosPrueba = ['solicitudes', 'empresas', 'personas', 'cobros', 'tareas'].some((k) => datosPrueba[k] > 0);
  const borrarPrueba = async () => {
    const d = datosPrueba;
    if (!window.confirm(`Se borrarán ${d.solicitudes} solicitudes PRUEBA-…, ${d.empresas} empresas, ${d.personas} personas, ${d.cobros} cobros y ${d.tareas} tareas de prueba.\n\nNo se toca nada real. ¿Borrar?`)) return;
    setBorrando(true);
    try {
      const r = await ovAdmin.borrarPrueba(sid);
      toast({ title: 'Datos de prueba borrados', description: `${r.borrados.solicitudes} solicitudes, ${r.borrados.empresas} empresas, ${r.borrados.cobros} cobros, ${r.borrados.tareas} tareas.` });
      await cargar();
    } catch (e) {
      toast({ variant: 'destructive', title: 'No se borraron', description: e.message });
    } finally { setBorrando(false); cargarPrueba(); }
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {(prueba?.modoPrueba || hayDatosPrueba) && (
        <div className={`flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-[12px] ${prueba?.modoPrueba ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-[#efe8dd] bg-white text-slate-600'}`}>
          {prueba?.modoPrueba ? (
            <span className="min-w-0 flex-1">
              <strong className="font-semibold">Modo prueba encendido.</strong> Quien entre a la página de venta pasa sin pagar, no se emite nada en el SII y todo queda marcado «PRUEBA». Apágalo en Railway (OV_MODO_PRUEBA) antes de vender.
            </span>
          ) : (
            <span className="min-w-0 flex-1">Quedan datos de pruebas anteriores.</span>
          )}
          {hayDatosPrueba && (
            <button type="button" onClick={borrarPrueba} disabled={borrando}
              className="shrink-0 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[12px] text-slate-700 hover:border-red-300 hover:text-red-700 disabled:opacity-50"
              title={`${datosPrueba.solicitudes} solicitudes · ${datosPrueba.empresas} empresas · ${datosPrueba.personas} personas · ${datosPrueba.cobros} cobros · ${datosPrueba.tareas} tareas`}>
              {borrando ? 'Borrando…' : 'Borrar datos de prueba'}
            </button>
          )}
        </div>
      )}
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5 [&>button]:shrink-0 sm:flex-wrap sm:overflow-visible">
        <button type="button" onClick={() => setF((x) => ({ ...x, estado: '' }))}
          className={`rounded-md border px-2.5 py-1 text-[12px] ${!f.estado ? 'border-slate-400 bg-white text-slate-900' : 'border-[#efe8dd] bg-white text-slate-500 hover:text-slate-800'}`}>
          Todas <span className="tabular-nums text-slate-400">{todas.length}</span>
        </button>
        {ESTADOS.filter((e) => conteos[e]).map((e) => (
          <button key={e} type="button" onClick={() => setF((x) => ({ ...x, estado: x.estado === e ? '' : e }))}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[12px] ${f.estado === e ? 'border-slate-400 bg-white text-slate-900' : 'border-[#efe8dd] bg-white text-slate-600 hover:text-slate-900'}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${COLOR_ESTADO[e]}`} />{ETIQUETA_ESTADO[e]} <span className="tabular-nums text-slate-400">{conteos[e]}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#efe8dd] bg-white px-3 py-2">
        <div className="relative min-w-[200px] flex-1">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={f.q} onChange={(e) => setF((x) => ({ ...x, q: e.target.value }))} placeholder="Buscar por código, correo o cliente" className={`${inputCls} pl-8`} aria-label="Buscar" />
        </div>
        <div className="w-full sm:w-44">
          <select value={f.canal} onChange={(e) => setF((x) => ({ ...x, canal: e.target.value }))} className={inputCls} aria-label="Campaña">
            <option value="">Todas las campañas</option>
            {canales.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div className="flex w-full items-center gap-1.5 sm:w-auto">
          <div className="flex-1 min-w-0 sm:w-40"><input type="date" value={f.desde} onChange={(e) => setF((x) => ({ ...x, desde: e.target.value }))} className={inputCls} aria-label="Desde" /></div>
          <span className="text-[12px] text-slate-400">al</span>
          <div className="flex-1 min-w-0 sm:w-40"><input type="date" value={f.hasta} onChange={(e) => setF((x) => ({ ...x, hasta: e.target.value }))} className={inputCls} aria-label="Hasta" /></div>
        </div>
        <label className="flex items-center gap-1.5 text-[12px] text-slate-600">
          <input type="checkbox" checked={f.vencidas} onChange={(e) => setF((x) => ({ ...x, vencidas: e.target.checked }))} className="accent-slate-900" /> Ver vencidas
        </label>
        <button type="button" onClick={cargar} className={BTN.secundario} aria-label="Actualizar"><RefreshCw size={13} /> Actualizar</button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-[#efe8dd] bg-white">
        {cargando && !filas.length ? (
          <div className="flex justify-center py-16"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div>
        ) : !filas.length ? (
          <Vacio>{f.estado || f.q || f.canal || f.desde ? 'Ninguna solicitud con esos filtros.' : 'Todavía no hay solicitudes. Aparecen apenas alguien paga desde la landing.'}</Vacio>
        ) : (
          <>
          {/* En el celular, tarjetas: la tabla de 8 columnas no cabe en 390 px. */}
          <ul className="min-h-0 flex-1 divide-y divide-[#f5f0e8] overflow-auto md:hidden">
            {filas.map((s) => (
              <li key={s.id}>
                <button type="button" onClick={() => abrir(s.id)} className="w-full px-3 py-2.5 text-left hover:bg-slate-50/70">
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-medium tabular-nums text-slate-900">{s.codigo}</span>
                    <EstadoOv estado={s.estado} />
                  </span>
                  <span className="mt-0.5 block break-words leading-snug text-[13px] text-slate-700">{s.razonSocial || s.correo}</span>
                  <span className="mt-0.5 flex justify-between gap-2 text-xs text-slate-500">
                    <span className="truncate">{s.canal} · {fechaHora(s.createdAt)}</span>
                    <span className="tabular-nums">{s.plan && s.plan !== 'Anual' ? `${s.plan} · ` : ''}{clp(s.monto)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className="hidden min-h-0 flex-1 overflow-auto md:block">
            <table className="w-full min-w-[920px] border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-slate-50">
                <tr className="border-b border-[#efe8dd] text-[12px] text-slate-500">
                  <th className="py-2.5 pl-4 pr-2 font-medium">Código</th>
                  <th className="px-3 py-2.5 font-medium">Cliente</th>
                  <th className="px-3 py-2.5 font-medium">Correo</th>
                  <th className="px-3 py-2.5 font-medium">Campaña</th>
                  <th className="px-3 py-2.5 font-medium">Estado</th>
                  <th className="px-3 py-2.5 font-medium">Documento</th>
                  <th className="px-3 py-2.5 font-medium">Creada</th>
                  <th className="py-2.5 pl-3 pr-4 text-right font-medium">Monto</th>
                </tr>
              </thead>
              <tbody>
                {filas.map((s) => (
                  <tr key={s.id} onClick={() => abrir(s.id)} className={`cursor-pointer border-b border-[#f5f0e8] last:border-0 hover:bg-slate-50/70 ${abierta === s.id ? 'bg-slate-50' : ''}`}>
                    <td className="whitespace-nowrap py-2.5 pl-4 pr-2 text-[13px] font-medium tabular-nums text-slate-900">{s.codigo}</td>
                    <td className="max-w-[220px] px-3 py-2.5">
                      <span className="block break-words leading-snug text-[13px] text-slate-800" title={s.razonSocial || ''}>{s.razonSocial || <span className="text-slate-400">Sin datos aún</span>}</span>
                      {s.tipoCliente && <span className="block text-xs text-slate-500">{s.tipoCliente === 'persona' ? 'Persona natural' : 'Empresa'}{s.altaAt ? ' · en el CRM' : ''}</span>}
                    </td>
                    <td className="max-w-[200px] truncate px-3 py-2.5 text-[13px] text-slate-600" title={s.correo}>{s.correo}</td>
                    <td className="px-3 py-2.5 text-[13px] text-slate-600">{s.canal}</td>
                    <td className="px-3 py-2.5"><EstadoOv estado={s.estado} /></td>
                    <td className={`whitespace-nowrap px-3 py-2.5 text-[12px] ${s.docEstado === 'error' ? 'font-medium text-rose-700' : 'text-slate-600'}`}>{textoDocumento(s.docTipo, s.docEstado, s.docFolio)}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-[12px] text-slate-600">{fechaHora(s.createdAt)}</td>
                    <td className="whitespace-nowrap py-2.5 pl-3 pr-4 text-right text-[13px] tabular-nums text-slate-900">{clp(s.monto)}{s.plan && s.plan !== 'Anual' && <span className="block text-xs font-normal text-slate-500">{s.plan}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>
      {abierta && <DetalleSolicitudOv id={abierta} onCerrar={() => abrir(null)} onCambio={cargar} />}
    </div>
  );
}
