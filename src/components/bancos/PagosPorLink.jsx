// PAGOS POR LINK DE FLOW, APROBADOS SOLOS · 21-12-2026
//
// Felipe: «la conciliación de Flow automática, pero solo y siempre y cuando el
// cliente pague por el link». Este panel de «Pagos por aprobar» muestra lo que
// se aprobó solo (con «Deshacer»), deja revisar ahora y, a un administrador,
// apagar o prender la aprobación automática.
// Backend: src/services/flow/pagoPorEnlace.js · reglas: src/lib/pagoPorEnlace.js
import { useCallback, useState } from 'react';
import { Loader2, Undo2, Zap, RefreshCw } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { toast } from '@/components/ui/use-toast';
import { automaticosApi, aplicarAutomaticosApi, deshacerPagoApi } from '@/services/conciliacionService';
import { configurarApi } from '@/services/tesoreriaService';

const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
const dia = (f) => (f ? String(f).slice(0, 10).split('-').reverse().join('-') : '—');
const btn = 'inline-flex items-center justify-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-medium border border-[#e5ddd0] bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap';

async function leer(res) {
  const d = await res.json().catch(() => ({}));
  if (!res.ok || d?.success === false) throw new Error(d?.message || `Error ${res.status}`);
  return d;
}

/** El resumen corto para la fila de «Orden de la cuenta». */
export function usePagosPorLink() {
  const { user } = useAuth();
  const sid = user?.sessionId;
  const [datos, setDatos] = useState(null);
  const cargar = useCallback(async () => {
    if (!sid) return;
    try { setDatos(await leer(await automaticosApi(sid))); } catch { setDatos(null); }
  }, [sid]);
  // La bandeja lo carga junto con su propia lista (y lo recarga después de cada acción).
  return { datos, cargar };
}

export default function PagosPorLink({ datos, onCambio }) {
  const { user } = useAuth();
  const sid = user?.sessionId;
  const admin = user?.rol === 'Administrador';
  const [ocupado, setOcupado] = useState(null);
  if (!datos) return <div className="px-4 py-3 text-xs text-slate-400">Cargando los pagos por link…</div>;

  const hacer = async (clave, fn, exito) => {
    setOcupado(clave);
    try {
      const r = await fn();
      if (exito) toast({ title: exito(r) });
      await onCambio?.();
    } catch (e) {
      toast({ variant: 'destructive', title: 'No se pudo', description: e.message });
    } finally { setOcupado(null); }
  };
  const cambiar = () => {
    const prender = !datos.activo;
    if (!prender && !window.confirm('Los pagos por link volverán a esperar tu visto bueno en «Pagos por aprobar». ¿Apagar?')) return;
    hacer('switch', () => configurarApi(sid, { flowAutoEnlace: prender }), () => (prender ? 'Los pagos por link se aprueban solos' : 'Los pagos por link esperan el visto bueno'));
  };

  return (
    <div className="border-t border-[#efe8dd] bg-emerald-50/30">
      <div className="flex flex-wrap items-start gap-2 px-4 pt-2.5">
        <p className="min-w-0 flex-1 text-xs leading-relaxed text-slate-600">
          {datos.activo
            ? <>Cuando el cliente paga <strong>por el link de su factura</strong> y el monto es su saldo, la factura queda pagada sola. Todo lo demás (botón de la web, transferencias, tarjeta inscrita) sigue esperando tu visto bueno. Si el monto no calza o la factura cambió, el pago queda abajo con el motivo.</>
            : <>La aprobación automática está <strong>apagada</strong>: los pagos por link esperan tu visto bueno como los demás.</>}
        </p>
        <div className="flex shrink-0 gap-1.5">
          {datos.activo && (
            <button className={btn} disabled={!!ocupado} title="Revisa ahora los pagos por link que llegaron, sin esperar la próxima pasada (cada 30 minutos)."
              onClick={() => hacer('ya', async () => leer(await aplicarAutomaticosApi(sid)), (r) => (r.aprobados.length + r.ligados.length
                ? `${r.aprobados.length + r.ligados.length} pago(s) por link aprobados`
                : `Nada nuevo${r.quedan.length ? `: ${r.quedan.length} no calzan y quedan para revisar` : ''}`))}>
              {ocupado === 'ya' ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Revisar ahora
            </button>
          )}
          {admin && (
            <button role="switch" aria-checked={datos.activo} disabled={!!ocupado} onClick={cambiar}
              className={`${btn} ${datos.activo ? 'border-emerald-600 text-emerald-700' : ''}`}>
              {ocupado === 'switch' ? <Loader2 size={12} className="animate-spin" /> : <Zap size={12} />} {datos.activo ? 'Prendido' : 'Apagado'}
            </button>
          )}
        </div>
      </div>
      <p className="px-4 pt-2 text-xs font-medium text-slate-500">
        Aprobados solos en 30 días: {datos.lista.length} · {clp(datos.monto)}{datos.hoy ? ` · ${datos.hoy} hoy` : ''}
      </p>
      {datos.lista.length === 0 && <p className="px-4 pb-3 pt-1 text-xs text-slate-400">Todavía ninguno.</p>}
      <div className="max-h-72 overflow-auto pb-1">
        {datos.lista.map((x) => (
          <div key={x.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-emerald-100/70 px-4 py-1.5 text-xs last:border-0">
            <span className="w-20 tabular-nums text-slate-500" title={`Aprobado el ${x.aprobado}`}>{dia(x.fechaPago)}</span>
            <span className="w-20 font-semibold tabular-nums text-slate-900">{clp(x.monto)}</span>
            <span className="min-w-0 flex-1 truncate text-slate-700">
              Factura {x.folios} · {x.cliente || '—'}{x.ligado ? <span className="text-slate-400"> · ya figuraba pagada</span> : null}
            </span>
            {x.vigente
              ? <button className={btn} disabled={!!ocupado}
                  onClick={() => { if (window.confirm(`Se deshace el pago de ${clp(x.monto)}: ${x.ligado ? 'se suelta de la factura' : `la factura ${x.folios} vuelve a pendiente`} y el pago vuelve a «Pagos por aprobar», donde espera tu visto bueno (ya no se aprueba solo). ¿Seguir?`)) hacer(`un-${x.id}`, async () => leer(await deshacerPagoApi(sid, 'flow', x.id)), () => 'Deshecho'); }}>
                  {ocupado === `un-${x.id}` ? <Loader2 size={12} className="animate-spin" /> : <Undo2 size={12} />} Deshacer
                </button>
              : <span className="text-xs text-slate-400">deshecho</span>}
          </div>
        ))}
      </div>
    </div>
  );
}
