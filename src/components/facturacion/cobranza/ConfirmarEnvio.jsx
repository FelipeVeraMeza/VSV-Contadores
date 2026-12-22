import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X, AlertTriangle } from 'lucide-react';

// ANTES DE MANDAR CORREOS A CLIENTES · 21-12-2026
// Reemplaza el cuadro del navegador, que con 40 nombres se cortaba y no dejaba
// ver a quién le llegaba. Dice qué correo es, a quiénes, quién queda fuera y qué
// conviene mirar antes. Se cierra con Esc y el foco parte en «Cancelar».
const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;

const TEXTO = {
  recordatorio: { titulo: 'Recordar pago', que: 'Les llega el recordatorio de pago, sin la factura adjunta.', boton: 'Enviar recordatorio', color: 'bg-amber-600 hover:bg-amber-700' },
  suspension: { titulo: 'Aviso de suspensión', que: null, boton: 'Enviar aviso', color: 'bg-red-600 hover:bg-red-700' },
  factura: { titulo: 'Enviar factura', que: 'Les llega la misma factura, con su PDF adjunto.', boton: 'Enviar factura', color: 'bg-emerald-600 hover:bg-emerald-700' },
};

const ConfirmarEnvio = ({ datos, onCerrar }) => {
  const cancelar = useRef(null);
  useEffect(() => {
    cancelar.current?.focus();
    const tecla = (e) => { if (e.key === 'Escape') onCerrar(); };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [onCerrar]);

  const t = TEXTO[datos.tipo];
  const dia = datos.fecha
    ? new Date(`${datos.fecha}T12:00:00`).toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' }) : '';
  const que = datos.tipo === 'suspension'
    ? `El correo les dice que si no pagan hoy, ${dia}, el servicio contable quedará suspendido.` : t.que;

  return createPortal(
    <div className="ventana fixed inset-0 z-[150] bg-slate-900/45 flex items-center justify-center p-4" onClick={onCerrar}>
      <div role="dialog" aria-modal="true" aria-label={t.titulo} data-testid="confirmar-envio"
        className="w-full max-w-lg max-h-[88dvh] bg-white rounded-xl border border-slate-200 shadow-2xl flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-start justify-between gap-3">
          <div>
            <h3 className="text-[14px] font-semibold text-slate-900">{t.titulo} · {datos.total ? `${datos.total} ${datos.total === 1 ? 'factura' : 'facturas'}` : 'nadie por ahora'}</h3>
            <p className="text-[12px] text-slate-500 mt-0.5">{que}{datos.deuda ? ` Suman ${clp(datos.deuda)} con IVA.` : ''}</p>
          </div>
          <button onClick={onCerrar} aria-label="Cerrar" className="text-slate-400 hover:text-slate-700"><X size={16} /></button>
        </div>

        <div className="px-5 py-4 space-y-3 overflow-y-auto min-h-0">
          {datos.avisos?.length > 0 && (
            <div className="flex items-start gap-2 text-[12px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              <AlertTriangle size={14} className="shrink-0 mt-0.5 text-amber-600" />
              <ul className="space-y-0.5">{datos.avisos.map((a) => <li key={a}>{a}</li>)}</ul>
            </div>
          )}
          <div className="border border-slate-200 rounded-lg max-h-60 overflow-y-auto divide-y divide-slate-100">
            {datos.destinatarios.map((d) => (
              <div key={`${d.folio}-${d.razonSocial}`} className="px-3 py-1.5 flex items-baseline gap-2 text-[12px]">
                <span className="text-slate-400 tabular-nums shrink-0">{d.folio}</span>
                <span className="text-slate-800 truncate">{d.razonSocial}</span>
                <span className="ml-auto text-xs text-slate-500 lowercase truncate max-w-[45%]" title={d.correo}>{d.correo}</span>
              </div>
            ))}
          </div>
          {datos.excluidos?.length > 0 && (
            <div className="text-[12px] text-slate-600">
              <p className="font-medium text-slate-700">Quedan fuera {datos.excluidos.length}
                {datos.alForzar && <button onClick={() => { onCerrar(); datos.alForzar(); }} className="ml-2 font-normal underline underline-offset-2">Enviar también a los frenados</button>}</p>
              <ul className="mt-1 max-h-28 overflow-y-auto space-y-0.5 text-xs text-slate-500">
                {datos.excluidos.map((e) => <li key={e.folio}>{e.razonSocial} ({e.folio}): {e.motivo}</li>)}
              </ul>
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-end gap-2">
          <button ref={cancelar} onClick={onCerrar} className="text-[12.5px] text-slate-600 hover:text-slate-900 px-3 py-1.5 rounded-md">Cancelar</button>
          <button onClick={() => { onCerrar(); datos.alConfirmar(); }} disabled={!datos.total}
            className={`text-[12.5px] font-medium text-white px-4 py-1.5 rounded-md disabled:opacity-40 ${t.color}`}>{t.boton}{datos.total > 1 ? ` a ${datos.total}` : ''}</button>
        </div>
      </div>
    </div>, document.body);
};

export default ConfirmarEnvio;
