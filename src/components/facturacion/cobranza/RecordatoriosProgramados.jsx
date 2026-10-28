import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, BellRing } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { getConfigRecordatoriosApi, guardarConfigRecordatoriosApi } from '@/services/cobrosService';
import { TOPE_AUTOMATICO } from '@/lib/cobranza';

// ============================================================================
// RECORDATORIOS PROGRAMADOS · 27-10-2026
// ----------------------------------------------------------------------------
// Los días del mes en que sale solo el recordatorio de pago a quien tiene
// facturas vencidas (utils/recordatoriosProgramados.js, a las 10:00). Nace
// APAGADO: manda correos de verdad, así que alguien tiene que encenderlo.
// ============================================================================
const RecordatoriosProgramados = ({ sessionId }) => {
  const [abierto, setAbierto] = useState(false);
  const [config, setConfig] = useState(null);
  const [dias, setDias] = useState('5, 10, 20');
  const [activo, setActivo] = useState(false);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (!abierto && config) return;
    (async () => {
      try {
        const r = await getConfigRecordatoriosApi(sessionId);
        const d = await r.json();
        if (d?.success) { setConfig(d.config); setDias(d.config.dias.join(', ')); setActivo(d.config.activo); }
      } catch { /* el botón queda sin estado */ }
    })();
  }, [abierto, sessionId]); // eslint-disable-line react-hooks/exhaustive-deps

  const guardar = async () => {
    if (activo && !config?.activo && !window.confirm(
      'Al activarlo, los días elegidos a las 10:00 se manda el recordatorio de pago por correo a TODOS los clientes con facturas vencidas '
      + `(máximo ${TOPE_AUTOMATICO} por día). ¿Activar?`)) return;
    setGuardando(true);
    try {
      const r = await guardarConfigRecordatoriosApi(sessionId, { activo, dias: dias.split(/[,\s]+/).filter(Boolean).map(Number) });
      const d = await r.json();
      if (!d?.success) throw new Error(d?.message);
      setConfig((c) => ({ ...c, ...d.config }));
      toast({ title: activo ? `Recordatorios activados: días ${d.config.dias.join(', ')}` : 'Recordatorios programados apagados' });
      setAbierto(false);
    } catch (e) { toast({ variant: 'destructive', title: 'No se guardó', description: e.message }); }
    setGuardando(false);
  };

  return (
    <>
      <button onClick={() => setAbierto(true)}
        title="Recordatorio de pago automático a los clientes con facturas vencidas"
        className={`flex items-center gap-1.5 border px-3 py-1.5 rounded-lg text-xs transition-colors ${
          config?.activo ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-white hover:bg-slate-50 border-[#efe8dd] text-slate-600'}`}>
        <BellRing size={13} /> {config?.activo ? `Auto: días ${config.dias.join(', ')}` : 'Recordatorios auto'}
      </button>
      {abierto && createPortal(
        <div className="fixed inset-0 z-[140] bg-black/40 flex items-center justify-center p-4" onClick={() => setAbierto(false)}>
          <div className="w-full max-w-md bg-white rounded-xl border border-slate-200 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-[13px] font-semibold text-slate-900">Recordatorios de pago programados</h3>
              <button onClick={() => setAbierto(false)} className="text-slate-400 hover:text-slate-700"><X size={16} /></button>
            </div>
            <div className="px-5 py-4 space-y-3 text-[12px] text-slate-600">
              <p>Los días elegidos, a las 10:00, sale el recordatorio de pago por correo a cada cliente con facturas <b>vencidas</b>
                (el mismo correo de Correo Masivo). Queda anotado en el seguimiento de cada cliente.</p>
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input type="checkbox" checked={activo} onChange={(e) => setActivo(e.target.checked)} />
                <span className="font-medium text-slate-800">Activado</span>
              </label>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Días del mes (1 al 28)</label>
                <input value={dias} onChange={(e) => setDias(e.target.value)} placeholder="5, 10, 20"
                  className="w-full border border-slate-300 rounded-md px-2.5 py-1.5 text-[13px]" />
              </div>
              <p className="text-[11px] text-slate-400">Máximo {TOPE_AUTOMATICO} correos por día, para no gastar el cupo diario de Resend que se usa para lo demás.</p>
              {config?.ultimoEnvio && (
                <p className="text-[11px] text-slate-500">Último envío: {config.ultimoEnvio} · {config.ultimoResultado}</p>
              )}
            </div>
            <div className="px-5 py-3 border-t border-slate-200 flex justify-end gap-2">
              <button onClick={() => setAbierto(false)} className="text-[12px] text-slate-500 px-3 py-1.5">Cancelar</button>
              <button onClick={guardar} disabled={guardando}
                className="text-[12px] font-medium bg-slate-900 text-white px-3.5 py-1.5 rounded-md disabled:opacity-50">
                {guardando ? 'Guardando…' : 'Guardar'}
              </button>
            </div>
          </div>
        </div>, document.body)}
    </>
  );
};

export default RecordatoriosProgramados;
