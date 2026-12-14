import React from 'react';
import { Check, AlertTriangle } from 'lucide-react';
import { textoPagoDoble } from '@/lib/pagoDeCobro';

// LA FILA DE UN PAGO CANDIDATO · 11-12-2026
// Sacada de RegistrarPagoCobro.jsx (Cobro del Mes) para usarla también en
// Facturación › Factura Única › «El cliente ya pagó», donde se elige el abono
// de la cartola antes de emitir (dte/AbonoDeLaCartola.jsx). Mismo aspecto en
// los dos lados. `c.enUso` solo lo trae la lista de antes de emitir: el abono
// lo tiene otra factura que se está emitiendo en este momento.
export const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
export const fechaCorta = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('-') : '');

const FilaPago = ({ c, elegido, onElegir }) => (
  <button type="button" onClick={() => onElegir(c)}
    className={`w-full text-left px-3 py-2 border-b border-slate-100 last:border-0 flex items-start gap-2.5 hover:bg-slate-50 ${elegido ? 'bg-emerald-50/70' : ''}`}>
    <span className={`mt-0.5 h-3.5 w-3.5 rounded-full border shrink-0 flex items-center justify-center ${elegido ? 'border-emerald-600 bg-emerald-600' : 'border-slate-300'}`}>
      {elegido && <Check size={9} className="text-white" />}
    </span>
    <span className="min-w-0 flex-1">
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-[12px] text-slate-800 truncate">
          {c.pagadorNombre || c.pagador || c.detalle || 'Sin datos de quién pagó'}
        </span>
        <span className="text-[12px] font-medium text-slate-900 tabular-nums shrink-0">{clp(c.monto)}</span>
      </span>
      <span className="block text-[11px] text-slate-500 truncate">
        {fechaCorta(c.fecha)}
        {c.orden ? ` · orden ${c.orden}` : ''}
        {c.pagadorNombre && c.pagador ? ` · ${c.pagador}` : ''}
        {c.empresasPagador?.length ? ` · ${c.empresasPagador.slice(0, 2).join(', ')}` : ''}
      </span>
      {c.razones?.length > 0 && (
        <span className={`block text-[11px] truncate ${c.propuesto || c.puntos >= 90 ? 'text-emerald-700' : 'text-slate-400'}`}>
          {c.razones.join(' · ')}
        </span>
      )}
      {c.posibleDoble && (
        <span className="block text-[11px] text-amber-700 whitespace-normal" title={textoPagoDoble(c.posibleDoble)}>
          <AlertTriangle size={10} className="inline -mt-0.5 mr-1" />{textoPagoDoble(c.posibleDoble)}
        </span>
      )}
      {c.otraFactura && (
        <span className="block text-[11px] text-amber-700 truncate">
          El sistema lo asocia a la factura {c.otraFactura.folio || 's/folio'} de {c.otraFactura.empresa}
        </span>
      )}
      {c.enUso && (
        <span className="block text-[11px] text-amber-700 truncate">
          <AlertTriangle size={10} className="inline -mt-0.5 mr-1" />Se está usando en una factura que se está emitiendo ahora.
        </span>
      )}
    </span>
  </button>
);

export default FilaPago;
