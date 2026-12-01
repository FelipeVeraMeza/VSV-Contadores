// ============================================================================
// «INICIAR UN PROCESO» DESDE LA FICHA DEL PROSPECTO · 01-12-2026
// ----------------------------------------------------------------------------
// Tarea «VENTA · Proceso de creación de empresas». Las plantillas de tareas ya
// existían («FORMALIZA TU PYME - CON OFICINA VIRTUAL», 18 pasos, usada 13
// veces) pero se usaban desde Tareas, y casi nunca se ligaba el prospecto: las
// madres de «CREACIONES DE EMPRESA» quedaban sin cliente y su ficha no mostraba
// en qué paso iba su empresa.
//
// Desde aquí se usa la MISMA plantilla (una sola fuente: si el equipo la edita,
// esto la sigue), ya ligada a esta persona, en el proyecto que corresponde. El
// servidor (usarPlantilla) suma a la descripción la ficha que armó la IA de
// WhatsApp.
// ============================================================================
import { useEffect, useState } from 'react';
import { Building, Loader2 } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { conExito } from '@/services/apiClient';
import { listarPlantillasApi, usarPlantillaApi, listarProyectosApi } from '@/services/crmService';

const PROYECTO_CREACIONES = 'CREACIONES DE EMPRESA';

export default function ProcesoCreacionEmpresa({ personaId, sessionId, yaTiene, onCreado }) {
  const [abierto, setAbierto] = useState(false);
  const [plantillas, setPlantillas] = useState(null);
  const [proyectos, setProyectos] = useState([]);
  const [plantillaId, setPlantillaId] = useState('');
  const [proyectoId, setProyectoId] = useState('');
  const [titulo, setTitulo] = useState('');
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    if (!abierto || plantillas) return;
    Promise.all([
      listarPlantillasApi(sessionId).then((r) => r.json()).catch(() => ({})),
      listarProyectosApi(sessionId).then((r) => r.json()).catch(() => ({})),
    ]).then(([dp, dpr]) => {
      // El servidor ya las ordena por uso: la primera es la que más se usa.
      const lista = (dp?.plantillas || []).filter((p) => (p.pasos || []).length > 0);
      const proys = dpr?.proyectos || dpr?.data || [];
      setPlantillas(lista); setProyectos(proys);
      const pref = lista.find((p) => /formaliza|crea/i.test(p.nombre)) || lista[0];
      if (pref) elegir(pref.id, lista, proys);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierto]);

  const elegir = (id, lista = plantillas || [], proys = proyectos) => {
    setPlantillaId(id);
    const p = lista.find((x) => x.id === id);
    // El proyecto de la plantilla manda; si no tiene, «CREACIONES DE EMPRESA»
    // cuando la plantilla es de crear empresas (así quedaron JLT, Logística Siete…).
    const creaciones = proys.find((x) => String(x.nombre || '').trim().toUpperCase() === PROYECTO_CREACIONES);
    setProyectoId(p?.proyectoId || (/formaliza|crea/i.test(p?.nombre || '') ? creaciones?.id : '') || '');
  };

  const crear = async () => {
    if (!titulo.trim()) return toast({ variant: 'destructive', title: 'Falta el nombre', description: 'Escribe el nombre de la empresa (o del trabajo).' });
    setOcupado(true);
    try {
      await conExito(usarPlantillaApi(sessionId, plantillaId, { titulo: titulo.trim(), personaId, ...(proyectoId ? { proyectoId } : {}) }));
      const p = (plantillas || []).find((x) => x.id === plantillaId);
      toast({ title: 'Proceso creado', description: `${p?.pasos?.length || ''} pasos ligados a esta ficha. Lo ves en «Tickets».` });
      setAbierto(false); setTitulo('');
      onCreado?.();
    } catch (e) {
      toast({ variant: 'destructive', title: 'No se pudo crear', description: e.message });
    } finally { setOcupado(false); }
  };

  if (yaTiene) return null;
  const elegida = (plantillas || []).find((x) => x.id === plantillaId);
  const inp = 'mt-0.5 w-full rounded-lg border border-[#efe8dd] bg-white px-2 py-1.5 text-[12px] outline-none focus:border-emerald-500';

  return (
    <div className="bg-white border border-[#efe8dd] rounded-2xl p-4" data-testid="proceso-creacion-empresa">
      {!abierto ? (
        <button type="button" onClick={() => setAbierto(true)} className="flex w-full items-center justify-between gap-2 text-left">
          <span>
            <span className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-slate-500"><Building size={14} /> Iniciar un proceso</span>
            <span className="mt-1 block text-[11px] text-slate-500">¿Contrató crear su empresa u otro trámite? Arma todos los pasos de la plantilla, ligados a esta ficha.</span>
          </span>
          <span className="shrink-0 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white">Iniciar</span>
        </button>
      ) : plantillas === null ? (
        <Loader2 size={14} className="animate-spin text-slate-300" />
      ) : plantillas.length === 0 ? (
        <p className="text-[11px] text-slate-500">No hay plantillas con pasos. Créalas en Tareas → Plantillas.</p>
      ) : (
        <div className="space-y-2">
          <label className="block text-[11px] text-slate-600">Plantilla
            <select value={plantillaId} onChange={(e) => elegir(e.target.value)} className={inp}>
              {plantillas.map((p) => <option key={p.id} value={p.id}>{p.nombre} · {p.pasos.length} pasos</option>)}
            </select>
          </label>
          <label className="block text-[11px] text-slate-600">Nombre (así se llamará la tarea)
            <input value={titulo} onChange={(e) => setTitulo(e.target.value.slice(0, 200))} placeholder="Ej: SERVICIOS PÉREZ SPA" className={inp} autoFocus />
          </label>
          <label className="block text-[11px] text-slate-600">Proyecto
            <select value={proyectoId} onChange={(e) => setProyectoId(e.target.value)} className={inp}>
              <option value="">Sin proyecto</option>
              {proyectos.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
            </select>
          </label>
          {elegida && <p className="text-[10px] text-slate-400">Primeros pasos: {elegida.pasos.slice(0, 3).map((x) => x.titulo).join(' → ')}…</p>}
          <div className="flex justify-end gap-1.5">
            <button type="button" onClick={() => setAbierto(false)} className="rounded-lg border border-[#efe8dd] px-2.5 py-1.5 text-[11px] text-slate-600">Cancelar</button>
            <button type="button" disabled={ocupado || !plantillaId} onClick={crear} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-bold text-white disabled:opacity-40">
              {ocupado ? <Loader2 size={12} className="animate-spin" /> : `Crear ${elegida?.pasos?.length || ''} pasos`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
