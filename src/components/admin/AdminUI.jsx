// PIEZAS COMUNES DE ADMINISTRACIÓN · 19-10-2026
// Mismo lenguaje que Bancos y la bandeja de pagos: denso, alineado, sin
// mayúsculas-negrita-itálica. Antes cada pantalla tenía sus tarjetas gigantes,
// modales negros y textos como «búnker» o «purgar expediente».
import { useEffect } from 'react';
import { ArrowLeft, X, Loader2 } from 'lucide-react';
import { Link } from 'react-router-dom';

export const inputCls = 'w-full h-8 rounded-md border border-[#e5ddd0] bg-white px-2.5 text-[13px] text-slate-800 outline-none placeholder:text-slate-400 focus:border-slate-400 disabled:bg-slate-50 disabled:text-slate-400';

const btn = 'inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-md text-xs font-medium transition-colors disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap';
export const BTN = {
  primario: `${btn} bg-emerald-600 text-white hover:bg-emerald-700`,
  guardar: `${btn} bg-emerald-600 text-white hover:bg-emerald-700`,
  secundario: `${btn} border border-[#e5ddd0] bg-white text-slate-700 hover:bg-slate-50`,
  peligro: `${btn} text-rose-700 hover:bg-rose-50`,
  peligroLleno: `${btn} bg-rose-600 text-white hover:bg-rose-700`,
};

export function Encabezado({ titulo, subtitulo, volver, acciones }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#efe8dd] bg-white px-4 py-3">
      <div className="flex min-w-0 items-center gap-3">
        {volver && (
          <Link to={volver} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[#e5ddd0] text-slate-500 hover:bg-slate-50 hover:text-slate-800" aria-label="Volver">
            <ArrowLeft size={15} />
          </Link>
        )}
        <div className="min-w-0">
          <h1 className="text-[20px] md:text-[22px] font-semibold tracking-[-0.01em] text-slate-900">{titulo}</h1>
          {subtitulo && <p className="text-xs text-slate-500">{subtitulo}</p>}
        </div>
      </div>
      {acciones && <div className="flex flex-wrap items-center gap-2">{acciones}</div>}
    </div>
  );
}

/** Panel que entra por la derecha (en celular ocupa toda la pantalla). */
export function PanelLateral({ abierto, titulo, subtitulo, onCerrar, children, pie, cargando }) {
  useEffect(() => {
    if (!abierto) return undefined;
    const esc = (e) => { if (e.key === 'Escape') onCerrar(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [abierto, onCerrar]);
  if (!abierto) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30" onClick={onCerrar}>
      <aside role="dialog" aria-label={titulo} onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-[560px] flex-col border-l border-[#efe8dd] bg-white shadow-xl">
        <header className="flex items-start justify-between gap-3 border-b border-[#efe8dd] px-4 py-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-slate-900">{titulo}</p>
            {subtitulo && <p className="truncate text-xs text-slate-500">{subtitulo}</p>}
          </div>
          <button onClick={onCerrar} className="text-slate-400 hover:text-slate-700" aria-label="Cerrar"><X size={16} /></button>
        </header>
        <div className="relative flex-1 overflow-y-auto px-4 py-3">
          {cargando ? <div className="flex justify-center py-16 text-slate-400"><Loader2 className="animate-spin" /></div> : children}
        </div>
        {pie && !cargando && <footer className="flex flex-wrap items-center gap-2 border-t border-[#efe8dd] px-4 py-3">{pie}</footer>}
      </aside>
    </div>
  );
}

export function Seccion({ titulo, ayuda, children, derecha }) {
  return (
    <section className="border-b border-slate-100 py-3 first:pt-0 last:border-0">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <p className="text-xs font-semibold text-slate-700">{titulo}</p>
        {derecha}
      </div>
      {ayuda && <p className="-mt-1 mb-2 text-xs text-slate-400">{ayuda}</p>}
      {children}
    </section>
  );
}

/** Etiqueta arriba, control, y el error o la ayuda abajo. */
export function Campo({ etiqueta, obligatorio, error, ayuda, children, className = '' }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-xs text-slate-500">{etiqueta}{obligatorio && <span className="text-rose-600"> *</span>}</span>
      {children}
      {error ? <span className="mt-0.5 block text-xs text-rose-600">{error}</span>
        : ayuda ? <span className="mt-0.5 block text-xs text-slate-400">{ayuda}</span> : null}
    </label>
  );
}

/** Interruptor con su texto: el estado se lee sin adivinar. */
export function Interruptor({ checked, onChange, etiqueta, ayuda, disabled }) {
  return (
    <label className={`flex items-start gap-2.5 ${disabled ? 'opacity-50' : 'cursor-pointer'}`}>
      <button type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-4 w-7 shrink-0 rounded-full transition-colors ${checked ? 'bg-emerald-600' : 'bg-slate-300'}`}>
        <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all ${checked ? 'left-3.5' : 'left-0.5'}`} />
      </button>
      <span className="min-w-0">
        <span className="block text-[13px] text-slate-800">{etiqueta}</span>
        {ayuda && <span className="block text-xs text-slate-400">{ayuda}</span>}
      </span>
    </label>
  );
}

export const Estado = ({ activo, si = 'Activo', no = 'Inactivo' }) => (
  <span className={`inline-flex items-center gap-1.5 text-xs ${activo ? 'text-slate-700' : 'text-slate-400'}`}>
    <span className={`h-1.5 w-1.5 rounded-full ${activo ? 'bg-emerald-500' : 'bg-slate-300'}`} />{activo ? si : no}
  </span>
);

export const Chip = ({ children, tono = 'slate' }) => {
  const t = {
    slate: 'bg-slate-100 text-slate-600 ring-slate-200',
    amber: 'bg-amber-50 text-amber-800 ring-amber-200',
    emerald: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
    sky: 'bg-sky-50 text-sky-700 ring-sky-200',
    violet: 'bg-sky-50 text-sky-700 ring-sky-200',
  }[tono];
  return <span className={`inline-flex items-center rounded px-1.5 py-px text-xs ring-1 ring-inset ${t}`}>{children}</span>;
};

/**
 * Eliminar en dos pasos, dentro del pie del panel: primero avisa qué se pierde
 * y ofrece la alternativa (desactivar). Reemplaza el modal negro de «escribe
 * ELIMINAR».
 */
export function ConfirmarEliminar({ confirmando, setConfirmando, onEliminar, ocupado, texto }) {
  if (!confirmando) {
    return <button type="button" disabled={ocupado} onClick={() => setConfirmando(true)} className={BTN.peligro}>Eliminar</button>;
  }
  return (
    <div className="flex w-full flex-wrap items-center gap-2 rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-900">
      <span className="flex-1 min-w-[12rem]">{texto}</span>
      <button type="button" onClick={() => setConfirmando(false)} className={BTN.secundario}>Cancelar</button>
      <button type="button" disabled={ocupado} onClick={onEliminar} className={BTN.peligroLleno}>
        {ocupado ? <Loader2 size={13} className="animate-spin" /> : null} Eliminar definitivamente
      </button>
    </div>
  );
}
