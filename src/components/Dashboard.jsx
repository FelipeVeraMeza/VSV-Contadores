// ─────────────────────────────────────────────────────────────────────────────
// EL INICIO · hecho de nuevo el 21-12-2026
// Responde, en este orden: ¿a dónde voy? (buscador y atajos), ¿qué tengo que
// hacer hoy? (la oficina y yo), ¿cómo está la plata? y ¿cómo va la empresa?
// Dos lecturas separadas: la oficina (/dashboard/hoy) y los libros de la empresa
// elegida (/dashboard). Si una falla, la otra se ve igual.
// Todo número sale del servidor; lo que no llegó se dice, nunca se inventa.
// Las piezas viven en components/dashboard/. Requerimientos:
// docs/dashboard-100-requerimientos.md
// ─────────────────────────────────────────────────────────────────────────────
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, EyeOff, RefreshCw } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { toast } from '@/components/ui/use-toast';
import { anotarUsoApi, getDashboardApi, getOficinaHoyApi } from '@/services/dashboardService';
import { usePreferenciasInicio } from '@/hooks/usePreferenciasInicio';
import ResumenCliente from '@/components/dashboard/ResumenCliente';
import BuscadorInicio from '@/components/dashboard/BuscadorInicio';
import Atajos from '@/components/dashboard/Atajos';
import ParaHoy from '@/components/dashboard/ParaHoy';
import MiDia from '@/components/dashboard/MiDia';
import CifrasEmpresa from '@/components/dashboard/CifrasEmpresa';
import { Atrasos, Fechas, Plata, PlataSinLeer } from '@/components/dashboard/Plata';
import { MontosOcultos, haceCuanto } from '@/components/dashboard/piezas';

const CADA_5_MIN = 5 * 60_000;
const hoyChile = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
const enChile = (opciones) => { const t = new Date().toLocaleString('es-CL', { timeZone: 'America/Santiago', ...opciones }); return t.charAt(0).toUpperCase() + t.slice(1); };

const DashboardEquipo = () => {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user, selectedCompany, setSelectedCompany } = useAuth();
  const { pref, guardar, uso } = usePreferenciasInicio(user);
  const isAdmin = user?.rol === 'Administrador';
  const sid = user?.sessionId;
  const hoy = hoyChile();

  const leer = (pedir) => async () => { const r = await pedir(); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); };
  const oficina = useQuery({ queryKey: ['inicio-oficina', user?.id], queryFn: leer(() => getOficinaHoyApi(sid)), enabled: Boolean(sid), staleTime: 60_000, refetchInterval: CADA_5_MIN });
  const veTareas = user?.modulos?.puedeVerCrm !== false; // las tareas cuelgan del permiso del CRM
  const veFacturacion = user?.modulos?.puedeVerFacturacion !== false;
  const veLibros = veFacturacion || user?.modulos?.puedeVerContabilidad !== false;
  // Sin empresa elegida, el administrador ve las cifras de la oficina.
  const cualEmpresa = selectedCompany?.id?.length > 20 ? selectedCompany.id : isAdmin ? 'oficina' : null;
  const [mes, setMes] = useState(null); // null = el mes en curso
  const libros = useQuery({ queryKey: ['dashboard-data', cualEmpresa, mes], queryFn: leer(() => getDashboardApi(sid, cualEmpresa, mes)), placeholderData: (antes, q) => (q?.queryKey[1] === cualEmpresa ? antes : undefined), enabled: Boolean(cualEmpresa && sid && veLibros), staleTime: CADA_5_MIN });

  const leyendo = useIsFetching({ predicate: (q) => /^(inicio-|dashboard-data)/.test(String(q.queryKey[0])) }) > 0;
  const actualizar = () => qc.invalidateQueries({ predicate: (q) => /^(inicio-|dashboard-data)/.test(String(q.queryKey[0])) });
  // «Actualizado hace…» avanza solo.
  const [, tic] = useState(0);
  useEffect(() => { const t = setInterval(() => tic((n) => n + 1), 60_000); return () => clearInterval(t); }, []);

  const ir = useCallback((ruta) => {
    // Bancos recuerda su pestaña: el enlace dice cuál abrir después del #.
    const [camino, pestana] = ruta.split('#');
    if (pestana) { try { localStorage.setItem('bancos.pestana', pestana); } catch { /* nada */ } }
    navigate(camino);
  }, [navigate]);
  // Cuenta qué partes del inicio se usan (solo el nombre de la zona).
  const usar = useCallback((zona) => { if (sid) anotarUsoApi(sid, `inicio:${zona}`); }, [sid]);
  const irDesde = useMemo(() => Object.fromEntries(['buscador', 'atajos', 'para_hoy', 'mi_dia', 'plata', 'atrasos', 'fechas'].map((z) => [z, (ruta) => { usar(z); ir(ruta); }])), [usar, ir]);
  const elegirEmpresa = useCallback((e) => {
    setSelectedCompany({ id: e.id, razon_social: e.razonSocial, razonSocial: e.razonSocial, esPrincipal: e.esPrincipal === true });
    try { localStorage.removeItem('companyScope'); } catch { /* nada */ }
    toast({ title: `Ahora estás en ${e.razonSocial}`, description: 'Todo lo que hagas se guarda en esta empresa.' });
  }, [setSelectedCompany]);

  const d = oficina.data;
  const cobranza = d?.cobranza || null;
  const vencimientos = d?.vencimientos?.length ? d.vencimientos : null;
  const nombreEmpresa = selectedCompany?.razonSocial || selectedCompany?.razon_social || 'la oficina';
  const hora = Number(new Date().toLocaleString('en-US', { timeZone: 'America/Santiago', hour: 'numeric', hourCycle: 'h23' }));
  const boton = 'inline-flex h-10 items-center gap-2 rounded-lg px-3 text-[13px] text-slate-700 hover:bg-white';

  return (
    <MontosOcultos.Provider value={pref.ocultarMontos === true}>
      <div className="mx-auto max-w-[1360px] space-y-5 pb-8" data-testid="dashboard-equipo">
        <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
          <div className="min-w-0">
            <h1 className="text-[20px] md:text-[22px] font-semibold tracking-[-0.01em] text-slate-900">{hora < 12 ? 'Buenos días' : hora < 20 ? 'Buenas tardes' : 'Buenas noches'}, {user?.nombre?.split(' ')[0] || 'equipo'}</h1>
            <p className="text-[13.5px] text-slate-600">{enChile({ weekday: 'long', day: 'numeric', month: 'long' })}</p>
          </div>
          <div className="-ml-3 flex sm:ml-0">
            <button type="button" onClick={() => { usar('montos'); guardar({ ocultarMontos: !pref.ocultarMontos }); }} aria-pressed={pref.ocultarMontos === true} className={boton}>
              {pref.ocultarMontos ? <Eye className="h-4 w-4" aria-hidden /> : <EyeOff className="h-4 w-4" aria-hidden />}{pref.ocultarMontos ? 'Mostrar montos' : 'Ocultar montos'}
            </button>
            <button type="button" onClick={() => { usar('actualizar'); actualizar(); }} disabled={leyendo} className={boton} title="Leer todo de nuevo">
              <RefreshCw className={`h-4 w-4 ${leyendo ? 'animate-spin' : ''}`} aria-hidden /><span aria-live="polite">{leyendo ? 'Actualizando…' : oficina.dataUpdatedAt ? `Actualizado ${haceCuanto(oficina.dataUpdatedAt)}` : 'Actualizar'}</span>
            </button>
          </div>
        </header>

        <BuscadorInicio user={user} recientes={pref.recientes} onIr={irDesde.buscador} onElegirEmpresa={elegirEmpresa} />
        <Atajos user={user} guardados={pref.atajos ?? null} onGuardar={(atajos) => guardar({ atajos })} onIr={irDesde.atajos}
          uso={uso} descartados={pref.descartados} onDescartar={(id) => guardar({ descartados: [...(pref.descartados || []), id] })} />

        <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-12">
          {/* Mis tareas vencidas no se repiten aquí: están al lado, en «Mi día». */}
          <ParaHoy className={veTareas ? 'lg:col-span-7' : 'lg:col-span-12'} pendientes={d?.pendientes?.filter((p) => p.clave !== 'tareas') ?? null} cargando={oficina.isLoading} onReintentar={() => oficina.refetch()}
            pospuestos={pref.pospuestos} onPosponer={(claves) => guardar({ pospuestos: { dia: hoy, claves } })} hoy={hoy} onIr={irDesde.para_hoy} />
          {veTareas && <MiDia className="lg:col-span-5" user={user} hoy={hoy} onIr={irDesde.mi_dia} />}
        </div>

        {veFacturacion && !cobranza && <PlataSinLeer cargando={oficina.isLoading} onReintentar={() => oficina.refetch()} />}
        {cobranza && (<Plata cobranza={cobranza} meta={d.meta} banco={d.banco} onIr={irDesde.plata} />)}
        {(cobranza || vencimientos) && (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {cobranza && (<Atrasos deudores={cobranza.deudores} user={user} onIr={irDesde.atrasos} onUsar={usar} className={vencimientos ? '' : 'lg:col-span-2'} />)}
            {vencimientos && (<Fechas vencimientos={vencimientos} oficinas={d.oficinas} hoy={hoy} onIr={irDesde.fechas} className={cobranza ? '' : 'lg:col-span-2'} />)}
          </div>
        )}

        {cualEmpresa && veLibros && <CifrasEmpresa datos={libros.data} cargando={libros.isLoading} error={libros.isError} onReintentar={() => libros.refetch()} nombre={nombreEmpresa} empresaId={cualEmpresa} sessionId={sid}
          hoy={hoy} mes={mes || hoy.slice(0, 7)} cambiando={libros.isPlaceholderData} onMes={(m) => { usar('cifras'); setMes(m === hoy.slice(0, 7) ? null : m); }} onUsar={usar} />}
      </div>
    </MontosOcultos.Provider>
  );
};

// El cliente (28-10-2026) entra al mismo inicio, pero ve las compras y ventas
// del período de SU empresa en vez del panel de la oficina.
const Dashboard = () => {
  const { user } = useAuth();
  return user?.rol === 'Cliente' ? <ResumenCliente /> : <DashboardEquipo />;
};

export default Dashboard;
