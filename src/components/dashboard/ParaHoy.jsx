// PARA HOY · lo que pide que alguien haga algo, lo urgente primero, con el
// enlace a donde se resuelve. Lo que está en cero no aparece. «Mañana» lo
// esconde solo por hoy y solo para uno.
import React, { useState } from 'react';
import { CheckCircle2, ChevronRight, Clock } from 'lucide-react';
import { sinPospuestos } from '@/lib/atajos';
import { ENLACE, Lineas, NoSeLeyo, REGLA, Tarjeta, TextoConMontos } from './piezas';

const ParaHoy = ({ pendientes, cargando, onReintentar, pospuestos, onPosponer, hoy, onIr, className }) => {
  const [verOcultos, setVerOcultos] = useState(false);
  const { ver, ocultos } = sinPospuestos(pendientes, pospuestos, hoy);
  const lista = verOcultos ? [...ver, ...ocultos] : ver;
  const claves = ocultos.map((p) => p.clave);
  return (
    <Tarjeta titulo={ver.length ? `Para hoy · ${ver.length}` : 'Para hoy'} className={className} data-testid="dashboard-hoy"
      accion={ocultos.length > 0 && <button type="button" onClick={() => setVerOcultos((v) => !v)} className={ENLACE}>{verOcultos ? 'Esconder' : `${ocultos.length} para mañana`}</button>}>
      {cargando ? <Lineas n={4} /> : !pendientes ? <NoSeLeyo que="lo pendiente" onReintentar={onReintentar} /> : !lista.length ? (
        <p className="flex items-center justify-center gap-2 px-5 py-8 text-[14px] text-slate-700"><CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden /> No hay nada urgente.</p>
      ) : (
        <ul>
          {lista.map((p) => {
            const oculto = claves.includes(p.clave);
            return (
              <li key={p.clave} className={`flex items-center border-b last:border-0 ${REGLA} ${oculto ? 'opacity-60' : ''}`}>
                <button type="button" onClick={() => onIr(p.ruta)} className="flex min-h-[56px] min-w-0 flex-1 items-center gap-3 py-2.5 pl-4 pr-2 text-left hover:bg-[#faf8f4] focus-visible:bg-[#faf8f4] focus-visible:outline-none sm:pl-5">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${p.urgente ? 'bg-red-600' : 'bg-amber-500'}`} role="img" aria-label={p.urgente ? 'Urgente' : 'Pendiente'} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-medium text-slate-900">{p.texto}</span>
                    <span className="block text-[12.5px] text-slate-600"><TextoConMontos>{p.detalle}</TextoConMontos></span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
                </button>
                <button type="button" onClick={() => onPosponer(oculto ? claves.filter((c) => c !== p.clave) : [...claves, p.clave])} title={oculto ? 'Volver a ponerlo en hoy' : 'Dejarlo para mañana'}
                  aria-label={`${oculto ? 'Volver a poner en hoy' : 'Dejar para mañana'}: ${p.texto}`} className="mr-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"><Clock className="h-4 w-4" /></button>
              </li>
            );
          })}
        </ul>
      )}
    </Tarjeta>
  );
};

export default ParaHoy;
