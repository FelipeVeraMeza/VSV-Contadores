// Las piezas del inicio: tarjeta, título, montos y fechas. El color solo donde
// dice algo: rojo atrasado, ámbar por vencer, verde lo que entra.
import React, { createContext, useContext } from 'react';

export const BORDE = 'border-[#e8e0d2]';
export const REGLA = 'border-[#f0eae0]';
export const ENLACE = 'text-[12.5px] font-medium text-[#147f3f] hover:underline underline-offset-2 shrink-0';
export const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

const PESOS = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', minimumFractionDigits: 0, maximumFractionDigits: 0 });
export const clp = (v) => PESOS.format(Number(v) || 0);
export const compacto = (n) => {
  const v = Math.abs(n);
  if (v >= 1_000_000) return `$${(n / 1_000_000).toLocaleString('es-CL', { maximumFractionDigits: 1 })}M`;
  if (v >= 1_000) return `$${Math.round(n / 1_000).toLocaleString('es-CL')}k`;
  return `$${n}`;
};

// «Ocultar montos»: para compartir pantalla o trabajar con alguien al lado.
export const MontosOcultos = createContext(false);
export const Monto = ({ valor, corto = false }) => (useContext(MontosOcultos)
  ? <span aria-label="Monto oculto">$ ••••</span> : <>{corto ? compacto(valor) : clp(valor)}</>);
/** Un texto del servidor que puede traer montos («$667.000 ya entraron…»). */
export const TextoConMontos = ({ children }) => (useContext(MontosOcultos) ? String(children || '').replace(/\$[\d.]+/g, '$ ••••') : children);

/** Cuánto hace. Sin fecha válida no se inventa una: queda vacío. */
export const haceCuanto = (fecha) => {
  const t = new Date(fecha).getTime();
  if (!fecha || Number.isNaN(t)) return '';
  const min = Math.round((Date.now() - t) / 60000);
  if (min < 1) return 'recién';
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? 'ayer' : `hace ${d} días`;
};

export const Tarjeta = ({ titulo, accion, accionAbajo = false, children, className = '', ...resto }) => (
  <section aria-label={typeof titulo === 'string' ? titulo : undefined} className={`min-w-0 rounded-xl border bg-white ${BORDE} flex flex-col ${className}`} {...resto}>
    {/* `accionAbajo`: en el teléfono la acción va en su propia línea y el título se lee entero. */}
    <header className={`flex min-h-[46px] items-center justify-between gap-x-3 border-b px-4 sm:px-5 ${accionAbajo ? 'flex-wrap py-1.5 sm:flex-nowrap sm:py-0' : ''} ${REGLA}`}>
      <h2 className={`${accionAbajo ? 'w-full py-1 sm:w-auto sm:py-0' : ''} truncate text-[14px] font-semibold text-slate-900`}>{titulo}</h2>
      {accion}
    </header>
    <div className="flex-1">{children}</div>
  </section>
);

export const Vacio = ({ children }) => <p className="px-5 py-7 text-center text-[13px] text-slate-500">{children}</p>;

/** Una parte que no se pudo leer: se dice y se puede reintentar, nunca un cero. */
export const NoSeLeyo = ({ que, onReintentar }) => (
  <div className="px-5 py-7 text-center text-[13px] text-slate-600" role="alert">
    No se pudo leer {que}. <button type="button" onClick={onReintentar} className="font-medium text-[#147f3f] underline underline-offset-2">Intentar de nuevo</button>
  </div>
);

export const Lineas = ({ n = 3 }) => (
  <div className="animate-pulse space-y-3 px-5 py-4" aria-busy="true" aria-label="Cargando">
    {Array.from({ length: n }, (_, i) => <div key={i} className="h-8 rounded-md bg-[#f4efe6]" />)}
  </div>
);
