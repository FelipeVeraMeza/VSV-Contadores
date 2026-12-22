import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Upload, X, AlertTriangle } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { conciliarCobranzaApi, getCobrosApi } from '@/services/cobrosService';
import { cruzarPlanilla } from '@/lib/planillaCobranza';

// ============================================================================
// PLANILLA DE DEUDORES DEL MES
// ----------------------------------------------------------------------------
// La planilla lista a los que DEBEN; el resto del mes ya pagó. Primero se cruza
// y se muestra; recién con el «sí» se marca. Marcar pagado a quien no pagó lo
// saca de la cobranza y nadie vuelve a cobrarle.
//
// 21-12-2026: el mes va SIEMPRE explícito. Antes la pantalla cruzaba el mes
// elegido y el servidor marcaba «el último con pendientes»: mirando octubre
// podía marcar noviembre.
// ============================================================================
const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
const nombreMes = (p) => new Date(`${p}-02T12:00:00`).toLocaleDateString('es-CL', { month: 'long', year: 'numeric' });

const PlanillaCobranza = ({ sessionId, periodo, onSeleccionar, onAplicado }) => {
  const input = useRef(null);
  const [leyendo, setLeyendo] = useState(false);
  const [vista, setVista] = useState(null);
  const [aplicando, setAplicando] = useState(false);

  const leer = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setLeyendo(true);
    try {
      const XLSX = await import('xlsx');
      const libro = XLSX.read(await f.arrayBuffer());
      const filas = XLSX.utils.sheet_to_json(libro.Sheets[libro.SheetNames[0]], { defval: null });
      const d = await (await getCobrosApi(sessionId, { periodo })).json();
      if (!d?.success) throw new Error(d?.message || 'No se pudieron leer los cobros del mes.');
      const cruce = cruzarPlanilla(filas, d.cobros || []);
      // Las cifras las da el servidor, que es quien va a marcar. Si ningún RUT
      // calza con el mes, es otro archivo u otro mes: no se ofrece marcar nada.
      let simulacion = null;
      if (cruce.deben.length) {
        simulacion = await (await conciliarCobranzaApi(sessionId, cruce.ruts, { simular: true, periodo })).json();
        if (!simulacion.success) throw new Error(simulacion.message);
      }
      setVista({ archivo: f.name, periodo, simulacion, ...cruce });
    } catch (err) {
      toast({ variant: 'destructive', title: 'No se pudo leer la planilla', description: err.message });
    } finally { setLeyendo(false); }
  };

  const aplicar = async () => {
    setAplicando(true);
    try {
      const r = await (await conciliarCobranzaApi(sessionId, vista.ruts, { simular: false, periodo: vista.periodo })).json();
      if (!r.success) throw new Error(r.message);
      toast({ title: `${r.marcados} cobros marcados como pagados`, description: r.message });
      setVista(null);
      onAplicado?.();
    } catch (err) {
      toast({ variant: 'destructive', title: 'No se marcó nada', description: err.message });
    } finally { setAplicando(false); }
  };

  const sim = vista?.simulacion;
  return (
    <>
      <button onClick={() => input.current?.click()} disabled={leyendo}
        title="Sube la planilla de los que deben: muestra quién sigue debiendo y quién se daría por pagado"
        className="flex items-center gap-1.5 bg-white hover:bg-slate-50 border border-[#efe8dd] text-slate-600 px-3 py-1.5 rounded-lg text-xs disabled:opacity-60">
        {leyendo ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />} Planilla de deudores
      </button>
      <input ref={input} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={leer} data-testid="planilla-deudores" />

      {vista && createPortal(
        <div className="ventana fixed inset-0 z-[140] bg-slate-900/45 flex items-center justify-center p-4" onClick={() => !aplicando && setVista(null)}>
          <div role="dialog" aria-label="Planilla de deudores" className="w-full max-w-lg max-h-[88dvh] flex flex-col bg-white rounded-xl border border-slate-200 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-[14px] font-semibold text-slate-900">Planilla de deudores · {nombreMes(vista.periodo)}</h3>
                <p className="text-[12px] text-slate-500 truncate">{vista.archivo} · {vista.totalPlanilla} RUT</p>
              </div>
              <button onClick={() => setVista(null)} disabled={aplicando} aria-label="Cerrar" className="text-slate-400 hover:text-slate-700"><X size={16} /></button>
            </div>
            <div className="px-5 py-4 space-y-3 text-[12.5px] text-slate-700 overflow-y-auto">
              {vista.deben.length > 0
                ? <p><b>{vista.deben.length}</b> facturas del mes son de clientes de la planilla.</p>
                : <p className="text-red-700">Ningún RUT de la planilla tiene una factura en este mes. No se puede marcar nada: revisa que sea el archivo y el mes correctos.</p>}
              {sim && (
                <p>Siguen debiendo <b>{sim.seguirianDebiendo}</b> ({clp(sim.deudaQueQueda)} neto).
                  Se darían por pagados <b className="text-emerald-700">{sim.seMarcarianPagados}</b> cobros ({clp(sim.montoQueSeDaPorPagado)} neto).</p>
              )}
              {vista.sinCobro.length > 0 && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-amber-900">
                  <p className="flex items-center gap-1.5 font-medium"><AlertTriangle size={13} /> {vista.sinCobro.length} de la planilla no tienen factura este mes</p>
                  <ul className="mt-1 max-h-28 overflow-y-auto text-xs">
                    {vista.sinCobro.map((x) => <li key={x.rut}>{x.rut}{x.nombre ? ` · ${x.nombre}` : ''}</li>)}
                  </ul>
                </div>
              )}
              {sim?.seMarcarianPagados > 0 && <p className="text-xs text-slate-500">Un cobro marcado pagado deja de aparecer en la cobranza. No se le avisa al cliente.</p>}
            </div>
            <div className="px-5 py-3 border-t border-slate-200 flex justify-end gap-2 flex-wrap">
              <button onClick={() => setVista(null)} disabled={aplicando} className="text-[12.5px] text-slate-600 px-3 py-1.5">Cancelar</button>
              {vista.deben.length > 0 && (
                <button onClick={() => { onSeleccionar?.(vista.deben); setVista(null); }} disabled={aplicando}
                  className="text-[12.5px] font-medium border border-slate-300 text-slate-700 hover:bg-slate-50 px-3 py-1.5 rounded-md">Seleccionar a los que deben</button>
              )}
              {sim?.seMarcarianPagados > 0 && (
                <button onClick={aplicar} disabled={aplicando}
                  className="text-[12.5px] font-medium bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-1.5 rounded-md disabled:opacity-50 inline-flex items-center gap-1.5">
                  {aplicando && <Loader2 size={12} className="animate-spin" />} Marcar {sim.seMarcarianPagados} como pagados
                </button>
              )}
            </div>
          </div>
        </div>, document.body)}
    </>
  );
};

export default PlanillaCobranza;
