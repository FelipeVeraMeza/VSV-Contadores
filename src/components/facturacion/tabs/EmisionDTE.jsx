import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowDownUp, ChevronRight, FileText, Receipt } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { getResumenCobrosApi } from '@/services/cobrosService';
import { mesChile } from '@/lib/hoyChile';
import FacturacionMensual from '@/components/facturacion/cobranza/FacturacionMensual';

// EMITIR DTE · 22-12-2026
// Eran cinco tarjetas sueltas en medio de la hoja, dos de ellas apagadas. Ahora
// son dos preguntas en orden: ¿es la facturación del mes? ¿o un documento suelto?
const DOCUMENTOS = [
  { id: 'factura', codigo: '33', nombre: 'Factura electrónica', para: 'Venta o servicio con IVA', icon: FileText },
  { id: 'exenta', codigo: '34', nombre: 'Factura exenta', para: 'Venta o servicio sin IVA', icon: Receipt },
  { id: 'nota_credito_debito', codigo: '61 y 56', nombre: 'Nota de crédito o débito', para: 'Anula o corrige una factura ya emitida', icon: ArrowDownUp },
];

const EmisionDTE = ({ onEmitir }) => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const esAdmin = user?.rol === 'Administrador';
  const [resumen, setResumen] = useState(null);
  const [fallo, setFallo] = useState(false);
  const periodo = mesChile();

  useEffect(() => {
    // La cobranza es solo del administrador: a los demás no se les ofrece.
    if (!esAdmin || !user?.sessionId) return undefined;
    let cancelado = false;
    getResumenCobrosApi(user.sessionId).then((r) => r.json())
      .then((d) => { if (!cancelado) { if (d?.success) setResumen(d); else setFallo(true); } })
      .catch(() => { if (!cancelado) setFallo(true); });
    return () => { cancelado = true; };
  }, [esAdmin, user?.sessionId]);

  return (
    <div className="flex flex-col gap-5 p-1 md:p-2">
      {esAdmin && !fallo && (
        <div>
          <h2 className="mb-2 text-[15px] font-semibold text-slate-900">Todos los clientes del mes</h2>
          <FacturacionMensual resumen={resumen} periodo={periodo}
            onIr={() => navigate(`/facturacion?sub=cobranza${resumen?.porEmitir > 0 || resumen?.sinCrear > 0 ? '&filtro=POR_EMITIR' : ''}`)} />
        </div>
      )}

      <div>
        <h2 className="mb-2 text-[15px] font-semibold text-slate-900">{esAdmin ? 'Un solo documento' : 'Elige el documento'}</h2>
        <ul className="grid grid-cols-1 gap-2.5 md:grid-cols-3 md:gap-3">
          {DOCUMENTOS.map(({ id, codigo, nombre, para, icon: Icon }) => (
            <li key={id}>
              <button type="button" onClick={() => onEmitir(id)}
                className="group flex h-full w-full items-center gap-3 rounded-xl border border-[#e5ddd0] bg-white p-3.5 text-left transition-colors hover:border-emerald-300 hover:bg-emerald-50/50">
                <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700"><Icon className="h-5 w-5" aria-hidden="true" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold leading-snug text-slate-900">{nombre}</span>
                  <span className="mt-0.5 block text-[13px] leading-snug text-slate-500">{para}</span>
                </span>
                <span className="hidden flex-shrink-0 text-xs text-slate-400 xl:block" title="Código del documento en el SII">SII {codigo}</span>
                <ChevronRight className="h-4 w-4 flex-shrink-0 text-slate-400 group-hover:text-emerald-700" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-[13px] text-slate-500">La guía de despacho y la boleta electrónica todavía no se pueden emitir desde aquí.</p>
      </div>
    </div>
  );
};

export default EmisionDTE;
