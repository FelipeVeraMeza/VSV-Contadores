import React, { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { getFacturasSinCobro } from '@/services/apiDTE.js';

// FACTURAS EMITIDAS QUE NADIE ESTÁ COBRANDO: están en el SII y no tienen cobro,
// así que no vencen ni reciben recordatorio. No depende del mes elegido. Es una
// revisión contable pendiente: ámbar, en una línea y con el detalle a mano.
const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;

const FacturasFueraDeCiclo = ({ sessionId }) => {
  const [d, setD] = useState(null);
  useEffect(() => {
    if (!sessionId) return;
    getFacturasSinCobro(6).then((r) => r.json())
      .then((x) => { if (x?.ok) setD(x); }).catch(() => { /* el aviso no aparece */ });
  }, [sessionId]);
  if (!(d?.total > 0)) return null;
  return (
    <details className="group relative min-w-0">
      <summary title="Emitidas en el SII sin un cobro que las siga. Clic para ver cuáles." className="cursor-pointer list-none flex items-center gap-1.5 min-w-0 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs text-amber-900 hover:bg-amber-100">
        <AlertTriangle size={12} className="text-amber-600 shrink-0" />
        <span className="truncate">{d.total} fuera del ciclo de cobro · <span className="tabular-nums">{clp(d.monto)}</span></span>
      </summary>
      <div className="z-30 mt-1 rounded-xl border border-amber-200 bg-white px-3 py-2 shadow-lg md:absolute md:left-0 md:top-full md:w-[640px]">
      <p className="text-xs text-amber-800/80 mt-1.5">Emitidas en los últimos 6 meses sin cobro que las siga. Hay que revisar si se cobran aparte o se anulan con nota de crédito.</p>
      <div className="mt-1.5 max-h-40 overflow-y-auto">
        <table className="tarjetas w-full text-xs text-slate-600">
          <thead className="text-slate-500"><tr>
            <th className="text-left py-1 font-medium">Folio</th><th className="text-left font-medium">Emitida</th><th className="text-left font-medium">Empresa</th>
            <th className="text-right font-medium">Total c/IVA</th><th className="text-left pl-3 font-medium">Qué es</th>
          </tr></thead>
          <tbody>
            {(d.facturas || []).map((x) => (
              <tr key={`${x.tipoDte}-${x.folio}`} className="border-t border-amber-100">
                <td className="py-1 tabular-nums">{x.folio}</td>
                <td>{x.fechaEmision ? new Date(`${String(x.fechaEmision).slice(0, 10)}T12:00:00`).toLocaleDateString('es-CL') : '—'}</td>
                <td className="truncate max-w-[260px]">{x.razonSocial}</td>
                <td className="text-right tabular-nums">{clp(x.montoTotal)}</td>
                <td className="pl-3">{x.esExtra ? 'Otra factura del mismo mes' : 'Sin cobro ese mes'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </div>
    </details>
  );
};

export default FacturasFueraDeCiclo;
