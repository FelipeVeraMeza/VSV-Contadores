import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { utils, writeFile } from 'xlsx';
import { Loader2, FileWarning, CheckCircle2, AlertTriangle, Download, Search, ArrowUpDown } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { leerReporte } from '@/services/reporteriaService';
import { formatRut } from '@/lib/rut';

// Piezas compartidas de la Reportería: formato, carga, tabla, cuadre y Excel.

export const formatCLP = (v) => new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(Math.round(Number(v) || 0));
export const formatNum = (v, dec = 0) => new Intl.NumberFormat('es-CL', { minimumFractionDigits: 0, maximumFractionDigits: dec }).format(Number(v) || 0);
export const formatFecha = (f) => (f ? String(f).slice(0, 10).split('-').reverse().join('-') : '—');
export const formatMes = (m) => {
  if (!m) return '—';
  const [a, mm] = m.split('-');
  return `${['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'][Number(mm) - 1]} ${a.slice(2)}`;
};
// El RUT normalizado viene sin guion ('780684127'); se le devuelve antes del DV.
export const mostrarRut = (r) => {
  if (!r) return '—';
  const s = String(r);
  return formatRut(s.includes('-') ? s : `${s.slice(0, -1)}-${s.slice(-1)}`);
};

// Colores de serie validados (dataviz validate_palette, fondo blanco): pasan
// separación para daltonismo. Ventas = verde de la marca; compras = violeta.
export const COLOR_VENTAS = '#199b4d';
export const COLOR_COMPRAS = '#6250d6';

/** useQuery sobre un endpoint de /reporteria con el rango global. */
export const useReporte = (ruta, empresaId, rango, extra = {}) => {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['reporteria', ruta, empresaId, rango?.desde, rango?.hasta, JSON.stringify(extra)],
    queryFn: () => leerReporte(user.sessionId, ruta, empresaId, rango, extra),
    enabled: !!user?.sessionId && !!empresaId,
    staleTime: 30_000,
    retry: false,
  });
};

export const Cargando = ({ texto = 'Armando el reporte…' }) => (
  <div className="h-64 flex flex-col items-center justify-center text-slate-400">
    <Loader2 className="h-10 w-10 animate-spin mb-4 text-emerald-600 opacity-50" />
    <p className="text-[10px] font-black uppercase tracking-[0.3em]">{texto}</p>
  </div>
);

export const ErrorReporte = ({ error }) => (
  <div className="p-6 rounded-xl border border-red-200 bg-red-50 text-red-700 text-sm flex gap-3 items-start">
    <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
    <div><b>No se pudo cargar el reporte.</b><br />{error?.message}</div>
  </div>
);

export const Vacio = ({ titulo = 'Sin datos', texto }) => (
  <div className="py-14 flex flex-col items-center justify-center text-center text-slate-400 bg-slate-50 rounded-xl border border-[#efe8dd]">
    <FileWarning className="h-10 w-10 mb-3 opacity-30" />
    <h4 className="text-xs font-black uppercase text-slate-600">{titulo}</h4>
    {texto && <p className="text-xs mt-2 max-w-md leading-relaxed">{texto}</p>}
  </div>
);

export const Kpi = ({ label, valor, sub, tono = 'slate' }) => {
  const tonos = { slate: 'text-slate-900', verde: 'text-emerald-700', rojo: 'text-red-600', ambar: 'text-amber-700', violeta: 'text-violet-700' };
  return (
    <div className="bg-white rounded-xl border border-[#efe8dd] p-4 shadow-sm min-w-0">
      <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 truncate">{label}</p>
      <p className={`text-xl font-black mt-1 tabular-nums truncate ${tonos[tono] || tonos.slate}`}>{valor}</p>
      {sub && <p className="text-[11px] text-slate-500 mt-1 truncate">{sub}</p>}
    </div>
  );
};

export const Panel = ({ titulo, subtitulo, acciones, children, className = '' }) => (
  <section className={`bg-white rounded-xl border border-[#efe8dd] shadow-sm overflow-hidden ${className}`}>
    {(titulo || acciones) && (
      <header className="px-4 py-3 border-b border-[#efe8dd] bg-slate-50 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-slate-900 font-black uppercase tracking-widest text-xs">{titulo}</h3>
          {subtitulo && <p className="text-[11px] text-slate-500 mt-0.5">{subtitulo}</p>}
        </div>
        {acciones && <div className="flex flex-wrap items-center gap-2">{acciones}</div>}
      </header>
    )}
    {children}
  </section>
);

/**
 * El cuadre del auxiliar contra su cuenta de control. Si no cuadra se dice por
 * qué suele pasar, para que la diferencia sea un dato accionable y no un susto.
 */
export const CuadreMayor = ({ cuadre, explicacion }) => {
  if (!cuadre) return null;
  const ok = cuadre.cuadra;
  return (
    <div className={`rounded-xl border p-3 flex flex-col sm:flex-row sm:items-center gap-3 text-xs ${ok ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50'}`}>
      <div className={`flex items-center gap-2 font-black uppercase tracking-widest text-[10px] ${ok ? 'text-emerald-700' : 'text-amber-800'}`}>
        {ok ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
        {ok ? 'Cuadra con el Mayor' : 'No cuadra con el Mayor'}
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-slate-700 tabular-nums">
        <span>Cuenta: <b>{cuadre.cuenta}</b></span>
        <span>Mayor: <b>{formatCLP(cuadre.saldoMayor)}</b></span>
        <span>Auxiliar: <b>{formatCLP(cuadre.saldoAuxiliar)}</b></span>
        {!ok && <span>Diferencia: <b className="text-amber-800">{formatCLP(cuadre.diferencia)}</b></span>}
      </div>
      {!ok && (
        <p className="text-slate-600 sm:ml-auto sm:max-w-sm leading-snug">
          {explicacion || 'Hay movimientos del auxiliar que no están contabilizados (o asientos sin su documento). Centraliza el período y vuelve a revisar.'}
        </p>
      )}
    </div>
  );
};

/** Descarga un .xlsx. hojas: [{ nombre, filas: [{ Columna: valor }] }] */
export const exportarExcel = (archivo, hojas) => {
  const wb = utils.book_new();
  const usados = new Set();
  for (const h of hojas) {
    const ws = utils.json_to_sheet(h.filas.length ? h.filas : [{ '': 'Sin datos' }]);
    // Excel no acepta \ / ? * [ ] : en el nombre, ni más de 31 caracteres, ni repetidos.
    const base = h.nombre.replace(/[\\/?*[\]:]/g, '-').slice(0, 28) || 'Hoja';
    let nombre = base;
    for (let i = 2; usados.has(nombre.toLowerCase()); i++) nombre = `${base} ${i}`;
    usados.add(nombre.toLowerCase());
    utils.book_append_sheet(wb, ws, nombre);
  }
  writeFile(wb, `${archivo}.xlsx`);
};

export const BotonExcel = ({ onClick, disabled }) => (
  <button type="button" onClick={onClick} disabled={disabled}
    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest border border-[#efe8dd] bg-white text-slate-600 hover:text-emerald-700 hover:border-emerald-300 disabled:opacity-40">
    <Download className="h-3.5 w-3.5" /> Excel
  </button>
);

export const BotonPrimario = ({ children, ...p }) => (
  <button type="button" {...p}
    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest bg-gradient-to-r from-emerald-600 to-green-600 text-white shadow-sm hover:opacity-90 disabled:opacity-40">
    {children}
  </button>
);

export const Buscador = ({ valor, onChange, placeholder = 'Buscar RUT, nombre o folio…' }) => (
  <div className="relative">
    <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
    <input value={valor} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
      className="pl-8 pr-3 py-1.5 rounded-lg border border-[#efe8dd] bg-white text-xs w-56 max-w-full focus:outline-none focus:ring-2 focus:ring-emerald-500" />
  </div>
);

const normalizarBusqueda = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[.\-\s]/g, '');

/** Filtra filas por texto sobre las claves indicadas. */
export const useFiltro = (filas, claves) => {
  const [q, setQ] = useState('');
  const filtradas = useMemo(() => {
    const n = normalizarBusqueda(q);
    if (!n) return filas || [];
    return (filas || []).filter((f) => claves.some((k) => normalizarBusqueda(f[k]).includes(n)));
  }, [filas, q, claves]);
  return [filtradas, q, setQ];
};

/**
 * Tabla con orden por columna y fila de totales.
 * columnas: [{ key, label, align?, fmt?(v, fila), total?: true | fn(filas), className? }]
 */
export const Tabla = ({ columnas, filas, totalLabel = 'Totales', vacio = 'Sin registros en el período.', onFila, filaClase, minWidth = 760, maxAlto }) => {
  const [orden, setOrden] = useState(null);
  const ordenadas = useMemo(() => {
    if (!orden) return filas;
    const { key, dir } = orden;
    return [...filas].sort((a, b) => {
      const x = a[key], y = b[key];
      const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''), 'es');
      return dir === 'asc' ? r : -r;
    });
  }, [filas, orden]);
  const hayTotales = columnas.some((c) => c.total);
  const alinear = (c) => (c.align === 'right' ? 'text-right' : c.align === 'center' ? 'text-center' : 'text-left');
  return (
    <div className={`overflow-x-auto ${maxAlto ? 'overflow-y-auto' : ''}`} style={maxAlto ? { maxHeight: maxAlto } : undefined}>
      <table className="w-full text-xs" style={{ minWidth }}>
        <thead className="bg-slate-50 border-b border-[#efe8dd] text-[10px] uppercase tracking-widest font-black text-slate-500 sticky top-0 z-10">
          <tr>
            {columnas.map((c) => (
              <th key={c.key} className={`px-3 py-3 ${alinear(c)} whitespace-nowrap`}>
                <button type="button" className="inline-flex items-center gap-1 hover:text-slate-900 uppercase"
                  onClick={() => setOrden((o) => ({ key: c.key, dir: o?.key === c.key && o.dir === 'desc' ? 'asc' : 'desc' }))}>
                  {c.label}{orden?.key === c.key && <ArrowUpDown className="h-3 w-3" />}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[#f3eee6]">
          {ordenadas.length === 0 && (
            <tr><td colSpan={columnas.length} className="px-3 py-10 text-center text-slate-400">{vacio}</td></tr>
          )}
          {ordenadas.map((f, i) => (
            <tr key={f.id || f.rut || f.mes || f.periodo || i}
              onClick={onFila ? () => onFila(f) : undefined}
              className={`${onFila ? 'cursor-pointer' : ''} hover:bg-slate-50 ${filaClase ? filaClase(f) : ''}`}>
              {columnas.map((c) => (
                <td key={c.key} className={`px-3 py-2 ${alinear(c)} ${c.align === 'right' ? 'tabular-nums whitespace-nowrap' : ''} ${c.className || ''}`}>
                  {c.fmt ? c.fmt(f[c.key], f) : (f[c.key] ?? '—')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {hayTotales && ordenadas.length > 0 && (
          <tfoot className="bg-slate-50 border-t-2 border-[#efe8dd] font-black text-slate-900">
            <tr>
              {columnas.map((c, i) => {
                let v = '';
                if (i === 0) v = totalLabel;
                else if (typeof c.total === 'function') v = c.total(ordenadas);
                else if (c.total) {
                  const s = ordenadas.reduce((acc, f) => acc + (Number(f[c.key]) || 0), 0);
                  v = c.fmt ? c.fmt(s, {}) : s;
                }
                return <td key={c.key} className={`px-3 py-2.5 ${alinear(c)} tabular-nums whitespace-nowrap`}>{v}</td>;
              })}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
};

/** Campo de formulario sencillo para los diálogos de registro. */
export const Campo = ({ label, children, ayuda }) => (
  <label className="block">
    <span className="text-[10px] font-black uppercase tracking-widest text-slate-500">{label}</span>
    <div className="mt-1">{children}</div>
    {ayuda && <span className="text-[11px] text-slate-400">{ayuda}</span>}
  </label>
);

export const claseInput = 'w-full px-3 py-2 rounded-lg border border-[#e5ddd0] bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500';

/** Pestañas internas (vista por RUT / por documento, etc.). */
export const Pestanas = ({ opciones, valor, onChange }) => (
  <div className="flex flex-wrap gap-1 bg-slate-100 p-1 rounded-lg">
    {opciones.map((o) => (
      <button key={o.id} type="button" onClick={() => onChange(o.id)}
        className={`px-3 py-1.5 rounded-md text-[10px] font-black uppercase tracking-widest transition-colors ${valor === o.id ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-500 hover:text-slate-900'}`}>
        {o.label}{o.n !== undefined && <span className="ml-1.5 text-slate-400">{o.n}</span>}
      </button>
    ))}
  </div>
);
