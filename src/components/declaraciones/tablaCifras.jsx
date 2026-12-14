// =====================================================================
// PIEZAS COMPARTIDAS DE LAS TABLAS DE CIFRAS · IVA (F29) Y PREVIRED
// 14-12-2026
// ---------------------------------------------------------------------
// Las dos listas muestran lo mismo de distinta fuente: un cliente por fila y
// sus montos en columnas. Antes cada una tenía su buscador, su orden y su
// forma de pintar un cero; acá vive una sola versión de:
//
//   · las columnas de cifras (qué se lee, cómo se escribe, su ayuda)
//   · mostrar u ocultar columnas, recordado por usuario
//   · la fila de totales al pie (suma de TODO lo filtrado, no de la página)
//   · el buscador (nombre, responsable o RUT con o sin puntos; «/» y ✕)
//   · el orden y la búsqueda en la dirección, para que «atrás» los respete
//   · la franja de 3 px de las filas vencidas o por vencer
//   · la comparación con el mes anterior que usa el Dashboard
// =====================================================================
import React, { useEffect, useRef } from 'react';
import { Search, X, Columns, ChevronDown } from 'lucide-react';
import {
    DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuCheckboxItem, DropdownMenuLabel, DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { clp, useRecordado } from './comunes';

// ── Columnas ────────────────────────────────────────────────────────────────
/** El valor de una columna en una fila (algunas viven anidadas, como los totales de Previred). */
export const leer = (col, fila) => Number(col.valor ? col.valor(fila) : fila[col.campo]) || 0;

/** Cómo se escribe: plata con $ o un conteo. */
export const formato = (col, v) => (col.conteo ? Math.round(v).toLocaleString('es-CL') : clp(v));

/** Suma de una columna sobre una lista de filas. */
export const sumar = (col, filas) => filas.reduce((t, f) => t + leer(col, f), 0);

/**
 * Columnas visibles, recordadas por usuario en este navegador.
 * @returns {[Array, Set, Function]} visibles, ocultas, alternar(campo)
 */
export const useColumnas = (clave, columnas) => {
    const [ocultasArr, setOcultas] = useRecordado(clave, []);
    const ocultas = new Set(ocultasArr);
    const visibles = columnas.filter(c => !ocultas.has(c.campo));
    const alternar = (campo) => {
        const s = new Set(ocultas);
        if (s.has(campo)) s.delete(campo); else s.add(campo);
        // Al menos una cifra a la vista: una tabla sin montos no dice nada.
        if (s.size >= columnas.length) return;
        setOcultas([...s]);
    };
    const mostrarTodas = () => setOcultas([]);
    return [visibles, ocultas, alternar, mostrarTodas];
};

/** El menú «Columnas»: dice cuántas hay ocultas, para que no se pierdan. */
export const MenuColumnas = ({ columnas, ocultas, onAlternar, onTodas }) => (
    <DropdownMenu>
        <DropdownMenuTrigger asChild>
            <button type="button" title="Mostrar u ocultar columnas de cifras"
                className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg border border-[#efe8dd] bg-white text-[13px] text-slate-700 hover:bg-slate-50">
                <Columns size={14} /> Columnas
                {ocultas.size > 0 && <span className="rounded-full bg-slate-900 text-white text-[10px] px-1.5 tabular-nums">{columnas.length - ocultas.size}/{columnas.length}</span>}
                <ChevronDown size={13} className="text-slate-400" />
            </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="bg-white border-slate-200 w-60">
            <DropdownMenuLabel className="text-[12px] font-normal text-slate-500">Cifras que se ven en la tabla</DropdownMenuLabel>
            {columnas.map(c => (
                <DropdownMenuCheckboxItem key={c.campo} checked={!ocultas.has(c.campo)} className="text-[13px] cursor-pointer"
                    onSelect={(e) => e.preventDefault()} onCheckedChange={() => onAlternar(c.campo)}>
                    {c.label}
                </DropdownMenuCheckboxItem>
            ))}
            {ocultas.size > 0 && (<>
                <DropdownMenuSeparator />
                <button type="button" onClick={onTodas} className="w-full text-left px-2 py-1.5 text-[13px] text-slate-700 hover:bg-slate-100 rounded-sm">Mostrar todas</button>
            </>)}
        </DropdownMenuContent>
    </DropdownMenu>
);

/** Un monto en la tabla: el cero va en gris, y lo que todavía no tiene cifras con «—». */
export const CeldaMonto = ({ col, fila, sinCifras }) => {
    const v = leer(col, fila);
    if (!v) return <span className="text-slate-300">{sinCifras ? '—' : '0'}</span>;
    return <span className={col.tono || ''} title={col.tituloCelda ? col.tituloCelda(fila) : undefined}>{formato(col, v)}</span>;
};

/** Encabezado de una cifra con su explicación al pasar el mouse. */
export const TituloCifra = ({ col }) => (
    <span title={col.ayuda} className={col.ayuda ? 'underline decoration-dotted decoration-slate-300 underline-offset-[3px]' : ''}>{col.label}</span>
);

// ── Búsqueda ────────────────────────────────────────────────────────────────
const soloRut = (s) => String(s || '').toLowerCase().replace(/[^0-9k]/g, '');

/**
 * ¿La fila calza con lo buscado? Por nombre o responsable, o por RUT escrito
 * como sea: «76.123.456-7», «761234567» o un pedazo. Solo se compara como RUT
 * si lo escrito parece un RUT: «Inversiones 2020» no trae RUT con 2020.
 */
export const calzaBusqueda = (q, { texto = '', rut = '' }) => {
    const t = String(q || '').trim().toLowerCase();
    if (!t) return true;
    if (texto.toLowerCase().includes(t)) return true;
    const r = /^[0-9.\-\sk]+$/.test(t) ? soloRut(t) : '';
    return r.length >= 3 && soloRut(rut).includes(r);
};

/** El buscador de las listas: «/» lo enfoca desde cualquier parte y ✕ lo limpia. */
export const Buscador = ({ valor, onChange, placeholder = 'Buscar empresa, RUT o responsable…' }) => {
    const ref = useRef(null);
    useEffect(() => {
        const tecla = (e) => {
            if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
            const t = e.target;
            if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return;
            e.preventDefault();
            ref.current?.focus();
        };
        document.addEventListener('keydown', tecla);
        return () => document.removeEventListener('keydown', tecla);
    }, []);
    return (
        <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
            <input ref={ref} placeholder={placeholder} value={valor} onChange={(e) => onChange(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Escape' && valor) { e.stopPropagation(); onChange(''); } }}
                className="w-full h-9 pl-9 pr-14 bg-white border border-[#efe8dd] rounded-lg text-[13px] text-slate-900 placeholder-slate-400 focus:outline-none focus:border-slate-400" />
            {valor ? (
                <button type="button" onClick={() => { onChange(''); ref.current?.focus(); }} aria-label="Limpiar búsqueda"
                    className="absolute right-2 top-1/2 -translate-y-1/2 h-6 w-6 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100">
                    <X size={14} />
                </button>
            ) : (
                <kbd className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-slate-400 border border-slate-200 rounded px-1.5 leading-5 pointer-events-none" title="Atajo: / para buscar">/</kbd>
            )}
        </div>
    );
};

// ── Orden y búsqueda en la dirección ───────────────────────────────────────
/** `orden=ventasNetas.desc` ↔ { campo, dir }. Así el Dashboard abre la lista ya ordenada. */
export const leerOrden = (txt) => {
    const m = /^([A-Za-z]+)\.(asc|desc)$/.exec(String(txt || ''));
    return m ? { campo: m[1], dir: m[2] } : null;
};
export const escribirOrden = (o) => (o ? `${o.campo}.${o.dir}` : '');

// ── Filas ──────────────────────────────────────────────────────────────────
/**
 * La franja del borde izquierdo (como Jira): roja si venció, ámbar si vence en
 * 3 días o menos. Va en la PRIMERA celda, que está fija a la izquierda.
 */
export const franja = (cerrada, dias) => {
    if (cerrada || dias === null || dias === undefined) return '';
    if (dias < 0) return 'shadow-[inset_3px_0_0_0_#ef4444]';
    if (dias <= 3) return 'shadow-[inset_3px_0_0_0_#f59e0b]';
    return '';
};

/** «Están marcadas las 50 de esta página · Seleccionar las 120 filtradas». */
export const AvisoSeleccionarTodas = ({ marcadasPagina, totalFiltradas, elegidas, onTodas }) => {
    if (!marcadasPagina || totalFiltradas <= elegidas) return null;
    return (
        <button type="button" onClick={onTodas} className="text-[12px] underline underline-offset-2 text-white/90 hover:text-white">
            Seleccionar las {totalFiltradas} filtradas
        </button>
    );
};

// ── Comparación con el mes anterior ────────────────────────────────────────
/**
 * Suma ahora y antes SOLO sobre los clientes que tienen cifras en los dos meses.
 * Comparar un mes a medio extraer (17 de 115) con uno completo diría que todo
 * bajó un 85 %: con los mismos clientes la variación sí dice algo.
 */
export const compararMeses = (col, ahora, antes, tieneCifras) => {
    const previo = new Map(antes.filter(tieneCifras).map(f => [f.empresaId, f]));
    let a = 0, b = 0, n = 0;
    for (const f of ahora.filter(tieneCifras)) {
        const p = previo.get(f.empresaId);
        if (!p) continue;
        a += leer(col, f); b += leer(col, p); n++;
    }
    return { ahora: a, antes: b, clientes: n };
};

/** ▲ 12 % / ▼ 4 % / = : en gris, es contexto y no alarma. */
export const Variacion = ({ ahora, antes, clientes, mes }) => {
    if (!clientes || !antes) return null;
    const pct = Math.round(((ahora - antes) / Math.abs(antes)) * 100);
    const signo = pct > 0 ? '▲' : pct < 0 ? '▼' : '=';
    return (
        <span className="ml-1.5 text-[11px] font-normal text-slate-500 tabular-nums whitespace-nowrap"
            title={`Contra ${mes}, con los mismos ${clientes} ${clientes === 1 ? 'cliente' : 'clientes'}: ${clp(antes)} → ${clp(ahora)}`}>
            {signo}{pct !== 0 ? ` ${Math.abs(pct)} %` : ''}
        </span>
    );
};
