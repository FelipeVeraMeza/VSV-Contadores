// =====================================================================
// LA BARRA DE «EMITIENDO LA FACTURA» · 11-12-2026
// ---------------------------------------------------------------------
// Va montada una sola vez en App.jsx, al lado de los avisos, así que se ve en
// cualquier página mientras el robot trabaja: se puede seguir usando Octopus.
// El estado lo lleva src/lib/emisionEnSegundoPlano.js.
// =====================================================================
import { useEffect, useState, useSyncExternalStore } from "react";
import { CheckCircle2, AlertCircle, Loader2, X, Ban } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/use-toast";
import BotonDescargarFolio from "./modals/dte/BotonDescargarFolio.jsx";
import { textoDecision } from "@/lib/planDeFactura";
import {
  suscribirEmision, leerEmision, cancelarEmision, cerrarAvisoEmision,
} from "@/lib/emisionEnSegundoPlano";

const useSegundos = (desde, activo) => {
  const [ahora, setAhora] = useState(Date.now());
  useEffect(() => {
    if (!activo) return;
    const t = setInterval(() => setAhora(Date.now()), 1000);
    return () => clearInterval(t);
  }, [activo]);
  return desde ? Math.max(0, Math.round((ahora - desde) / 1000)) : 0;
};

export default function BarraEmisionEnCurso() {
  const e = useSyncExternalStore(suscribirEmision, leerEmision);
  const emitiendo = e?.fase === 'emitiendo';
  const segundos = useSegundos(e?.iniciado, emitiendo);
  if (!e) return null;

  const av = e.avance || {};
  const total = av.total || 12;
  const numero = av.numero || 1;
  const yaEnviada = av.enviado === true;
  const cancelando = e.cancelando || av.cancelando;

  const cancelar = async () => {
    try {
      await cancelarEmision();
    } catch (err) {
      toast({ variant: "destructive", title: "No se pudo cancelar", description: err.message, duration: 10000 });
    }
  };

  const marco = {
    emitiendo: 'border-blue-200',
    lista: 'border-emerald-300',
    error: 'border-red-300',
    cancelada: 'border-slate-300',
  }[e.fase] || 'border-slate-200';

  return (
    <div className={`fixed bottom-4 right-4 z-[60] w-[380px] max-w-[calc(100vw-2rem)] rounded-2xl border-2 ${marco} bg-white shadow-2xl p-4 text-slate-700`}
         role="status" aria-live="polite">
      {emitiendo ? (
        <>
          <div className="flex items-start gap-3">
            <Loader2 className="h-5 w-5 mt-0.5 animate-spin text-blue-500 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-black uppercase tracking-widest text-slate-500">Emitiendo factura</p>
              <p className="text-sm font-bold truncate" title={e.etiqueta}>{e.etiqueta || 'Factura'}</p>
            </div>
            <span className="text-[11px] font-mono text-slate-400 tabular-nums">{segundos}s</span>
          </div>

          <div className="mt-3">
            <div className="flex justify-between text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1">
              <span>Paso {numero} de {total}</span>
            </div>
            <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
              <div className="h-full bg-blue-500 rounded-full transition-all duration-500"
                   style={{ width: `${Math.round((numero / total) * 100)}%` }} />
            </div>
            <p className="text-xs font-semibold mt-2 min-h-[1.2em]">{av.paso || 'Preparando…'}</p>
          </div>

          {av.fallosPrevios?.length > 0 && (
            <details className="mt-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] text-amber-800">
              <summary className="cursor-pointer font-bold">
                Reintentando solo · intento {av.intento} de {av.intentos}
              </summary>
              {av.fallosPrevios.map((f, i) => <p key={i} className="mt-1 leading-snug">{f}</p>)}
            </details>
          )}

          <div className="mt-3 flex items-center justify-between gap-2">
            <p className="text-[10px] text-slate-400 leading-snug">
              Puedes seguir usando Octopus. No recargues ni cierres la pestaña.
            </p>
            {yaEnviada ? (
              <span className="text-[10px] text-slate-500 text-right leading-snug max-w-[150px]">
                Ya se envió al SII: no se puede cancelar.
              </span>
            ) : (
              <Button size="sm" variant="outline" onClick={cancelar} disabled={cancelando}
                      className="shrink-0 border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700">
                {cancelando ? <><Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />Cancelando…</> : <><Ban className="h-3.5 w-3.5 mr-1" />Cancelar</>}
              </Button>
            )}
          </div>
          {cancelando && !yaEnviada && (
            <p className="mt-2 text-[10px] text-slate-500">El robot se detiene al terminar el paso en que va, antes de firmar.</p>
          )}
        </>
      ) : (
        <div className="flex items-start gap-3">
          {e.fase === 'lista' && <CheckCircle2 className="h-5 w-5 mt-0.5 text-emerald-500 shrink-0" />}
          {e.fase === 'error' && <AlertCircle className="h-5 w-5 mt-0.5 text-red-500 shrink-0" />}
          {e.fase === 'cancelada' && <Ban className="h-5 w-5 mt-0.5 text-slate-400 shrink-0" />}
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-black uppercase tracking-widest text-slate-500">
              {e.fase === 'lista' ? 'Factura emitida' : e.fase === 'cancelada' ? 'Emisión cancelada' : 'No se pudo emitir la factura'}
            </p>
            <p className="text-sm font-bold truncate" title={e.etiqueta}>{e.etiqueta}</p>

            {e.fase === 'lista' && (
              <>
                <p className="font-mono text-emerald-600 font-bold mt-1">Folio N° {e.resultado?.folio}</p>
                {e.resultado?.plan?.plan && ['asignar', 'adicional', 'cambiar'].includes(e.resultado.plan.accion) && (
                  <p className="mt-1 text-xs text-emerald-700">{textoDecision(e.resultado.plan.accion, { planNuevo: e.resultado.plan.plan, planActual: 'su plan' })}</p>
                )}
                {e.resultado?.plan?.aviso && <p className="mt-1 text-xs text-amber-700">{e.resultado.plan.aviso}</p>}
                {/* 11-12-2026: con el abono de la cartola queda además conciliada. Un aviso
                    (pagada sin conciliar, pago parcial) se muestra en ámbar aunque esté pagada. */}
                {e.resultado?.pago && (e.resultado.pago.aviso
                  ? <p className="mt-1 text-xs text-amber-700">{e.resultado.pago.aviso}</p>
                  : e.resultado.pago.pagada && e.resultado.pago.conciliada
                    ? <p className="mt-1 text-xs text-emerald-700">Quedó pagada y conciliada con el abono de la cartola.</p>
                    : e.resultado.pago.pagada
                      ? <p className="mt-1 text-xs text-emerald-700">Quedó marcada como pagada en el Cobro del Mes.</p>
                      : <p className="mt-1 text-xs text-amber-700">No quedó marcada como pagada: márcala en Cobro del Mes.</p>)}
                <div className="mt-3"><BotonDescargarFolio folio={e.resultado?.folio} tipo={33} /></div>
              </>
            )}
            {(e.fase === 'error' || e.fase === 'cancelada') && (
              <p className="mt-1 text-xs leading-snug text-slate-600 max-h-40 overflow-y-auto">{e.error}</p>
            )}
          </div>
          <button onClick={cerrarAvisoEmision} className="text-slate-400 hover:text-slate-600 shrink-0" aria-label="Cerrar">
            <X size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
