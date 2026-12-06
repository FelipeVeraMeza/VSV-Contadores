// Las piezas que comparten Caja, Egresos y Clientes · 05-12-2026
import { Loader2, AlertTriangle } from 'lucide-react';

export const clp = (n) => `${Number(n) < 0 ? '-' : ''}$${Math.abs(Math.round(Number(n) || 0)).toLocaleString('es-CL')}`;
export const dma = (f) => (f ? String(f).slice(0, 10).split('-').reverse().join('-') : '—');
export const diaCorto = (f) => (f ? new Date(`${f}T12:00:00Z`).toLocaleDateString('es-CL', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '—');
export const BTN = 'inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-md text-xs font-medium border border-[#e5ddd0] bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap';
export const BTN_VERDE = 'inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-md text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40 whitespace-nowrap';
export const CAMPO = 'h-8 w-full min-w-0 rounded-md border border-[#efe8dd] bg-white px-2 text-xs text-slate-700 outline-none focus:border-slate-400';

export const Panel = ({ titulo, ayuda, accion, children, className = '' }) => (
  <section className={`min-w-0 rounded-xl border border-[#efe8dd] bg-white ${className}`}>
    {titulo && (
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#efe8dd] px-4 py-2.5">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900">{titulo}</h2>
          {ayuda && <p className="text-[11px] text-slate-500">{ayuda}</p>}
        </div>
        {accion}
      </header>
    )}
    {children}
  </section>
);
export const Dato = ({ titulo, valor, nota, alerta }) => (
  <div className="min-w-0 px-4 py-3">
    <p className="text-[11px] text-slate-500">{titulo}</p>
    <p className={`text-lg font-semibold tabular-nums ${alerta ? 'text-rose-700' : 'text-slate-900'}`}>{alerta && <AlertTriangle size={14} className="mr-1 inline -mt-0.5" />}{valor}</p>
    {nota && <p className="text-[11px] text-slate-500">{nota}</p>}
  </div>
);
export const Vacio = ({ children }) => <p className="px-4 py-6 text-center text-xs text-slate-400">{children}</p>;
export const Cargando = () => <div className="flex items-center justify-center py-16 text-slate-400"><Loader2 className="animate-spin" /></div>;
export const Falla = ({ children }) => <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">{children}</div>;
export const FaltaMigracion = () => (
  <Falla>Falta preparar la base de datos para guardar cambios en esta pantalla. Mientras tanto puedes mirar, pero no guardar.</Falla>
);
