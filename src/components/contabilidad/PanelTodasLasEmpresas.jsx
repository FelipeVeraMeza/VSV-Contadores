// ---------------------------------------------------------------------------
// CONTABILIDAD → DASHBOARD CON «TODAS LAS EMPRESAS» · 23-12-2026
// ---------------------------------------------------------------------------
// Felipe: «cuando yo coloco todas las empresas, debería aparecerme el dashboard
// completo de todas las empresas. No elige una empresa… añadir un botón de
// extraer toda la información de todas las empresas y dejar un registro en
// contabilidad de cómo modificar las claves en caso de ciertas empresas en las
// cuales no puedan extraer la información».
//
// ACÁ NO SE CONTABILIZA NADA. Cada asiento sigue naciendo dentro de SU empresa:
// «Contabilizar» elige esa empresa arriba y abre su panel de revisión con el
// mismo período. Mezclar empresas en un botón que escribe asientos es lo que
// dejó 29 sin dueño (ver Contabilidad.jsx).
//
// Las cifras vienen sumadas del servidor (src/services/contabilidadPanel.js) con
// las mismas reglas del dashboard de una empresa: al abrir una, no cambian.
// ---------------------------------------------------------------------------
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ChevronDown, DownloadCloud, KeyRound, Loader2, Search } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useExtraccionSii } from '@/hooks/useExtraccionSii';
import { useExtraccionTodas } from '@/hooks/useExtraccionTodas';
import { toast } from '@/components/ui/use-toast';
import { Pildoras, Boton } from '@/components/declaraciones/comunes';
import { ModalClaveSii } from '@/components/declaraciones/ClavesSii';
import { BotonExcel, exportarExcel, mostrarRut } from '@/components/contabilidad/reporteria/comunes';
import BotonExtraerSii from '@/components/contabilidad/BotonExtraerSii';
import SyncSIIModal, { tramo } from '@/components/contabilidad/modals/SyncSIIModal';
import ExtraerTodasModal from '@/components/contabilidad/modals/ExtraerTodasModal';
import { leerOFallar } from '@/services/declaracionesService';
import { panelContableApi, registroExtraccionesApi } from '@/services/contabilidadPanelService';
import CampoClaveSii from '@/components/contabilidad/CampoClaveSii';
import { MENSAJE_PROPIA, ORDEN_PROBLEMAS, SITUACION_SII, leFalta, tieneAlgo } from '@/lib/panelContable';

const num = (n) => Number(n || 0).toLocaleString('es-CL');
const clp = (n) => `${Number(n) < 0 ? '−' : ''}$${Math.abs(Math.round(Number(n) || 0)).toLocaleString('es-CL')}`;
const cuantas = (n, uno, varios) => `${num(n)} ${n === 1 ? uno : varios}`;
const dia = (v) => (v ? new Date(v).toLocaleDateString('es-CL', { day: 'numeric', month: 'short' }) : '');
const diaHora = (v) => (v ? new Date(v).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).replace(',', '') : '');
const meses = (d, h) => (d && h ? tramo(d, h) : '');
const normalizar = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const PUNTO = { verde: 'bg-emerald-500', ambar: 'bg-amber-400', rojo: 'bg-red-500', gris: 'bg-slate-300' };
const TARJETA = 'bg-white border border-[#efe8dd] rounded-xl';
const ENLACE = 'text-[13px] text-emerald-700 hover:text-emerald-900 whitespace-nowrap';

const Cifra = ({ titulo, valor, detalle, tono = 'text-slate-900', className = '', onClick }) => {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag type={onClick ? 'button' : undefined} onClick={onClick} className={`${TARJETA} flex min-w-0 flex-col items-start justify-start px-4 py-2.5 text-left ${onClick ? 'hover:border-slate-300' : ''} ${className}`}>
      <p className="text-[13px] text-slate-500">{titulo}</p>
      <p className={`text-lg font-semibold tabular-nums sm:text-[22px] sm:leading-7 ${tono}`}>{valor}</p>
      {detalle && <p className="text-xs text-slate-500">{detalle}</p>}
    </Tag>
  );
};

/** El monto y, en chico, cuántos documentos. Un cero se lee como «—». */
const Monto = ({ monto, n }) => (n ? (
  <span className="whitespace-nowrap tabular-nums text-slate-700">{clp(monto)} <span className="inline-block min-w-[26px] text-xs text-slate-400">{num(n)}</span></span>
) : <span className="text-slate-300">—</span>);

const EstadoSii = ({ f }) => {
  const s = SITUACION_SII[f.situacion] || SITUACION_SII.otro;
  const u = f.situacion === 'propia' ? null : f.ultima;
  const ayuda = f.situacion === 'propia' ? MENSAJE_PROPIA : [u ? `Última vez: ${diaHora(u.at)}${u.usuario ? `, ${u.usuario}` : ''}${meses(u.desde, u.hasta) ? ` · ${meses(u.desde, u.hasta)}` : ''}` : s.t, s.problema ? (u?.motivo || s.t) : null].filter(Boolean).join('\n');
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap" title={ayuda}>
      <span className={`h-2 w-2 shrink-0 rounded-full ${PUNTO[s.tono]}`} />
      <span className="text-slate-700">{s.corto}</span>
      {u?.ok && <span className="text-xs text-slate-400">{dia(u.at)}</span>}
    </span>
  );
};

const Avance = ({ hechos, total }) => {
  if (!total) return <span className="text-slate-300">—</span>;
  const pct = Math.floor((hechos / total) * 100);
  return (
    <span className="inline-flex items-center gap-2">
      <span className="h-1.5 w-10 overflow-hidden rounded-full bg-slate-100"><span className={`block h-full ${pct === 100 ? 'bg-emerald-500' : 'bg-amber-400'}`} style={{ width: `${pct}%` }} /></span>
      <span className="w-9 text-right text-xs tabular-nums text-slate-500">{pct}%</span>
    </span>
  );
};

const Buscador = ({ valor, onChange, texto = 'Buscar empresa o RUT' }) => (
  <div className="relative w-full sm:w-64">
    <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
    <input type="search" value={valor} onChange={e => onChange(e.target.value)} placeholder={texto} aria-label={texto}
      className="h-9 w-full rounded-lg border border-[#e6dccb] bg-white pl-9 pr-3 text-[13px] text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none" />
  </div>
);

const Th = ({ campo, orden, setOrden, children, izquierda = false, className = '' }) => {
  const activo = orden.campo === campo;
  const Flecha = orden.baja ? ArrowDown : ArrowUp;
  return (
    <th className={`sticky top-0 z-10 bg-white px-3 py-2 font-normal ${izquierda ? 'text-left' : 'text-right'} ${className}`} aria-sort={activo ? (orden.baja ? 'descending' : 'ascending') : undefined}>
      <button type="button" onClick={() => setOrden({ campo, baja: activo ? !orden.baja : campo !== 'razonSocial' })}
        className={`inline-flex items-center gap-1 whitespace-nowrap hover:text-slate-900 ${activo ? 'text-slate-900' : ''}`}>
        {children}{activo && <Flecha className="h-3 w-3" />}
      </button>
    </th>
  );
};

// ── La extracción de UNA empresa desde el panel ────────────────────────────
// La misma ventana de Compras. Si se cierra mientras corre, sigue y avisa sola.
const ExtraerUna = ({ pedido, sid, esAdmin, onListo, onSoltar }) => {
  const [abierta, setAbierta] = useState(true);
  const extraccion = useExtraccionSii({
    empresaId: pedido.empresaId, sessionId: sid,
    alTerminar: (r) => {
      onListo();
      if (abierta) return;
      toast(r.ok ? { title: `${pedido.razonSocial}: extracción lista`, description: `${r.compras} compras y ${r.ventas} ventas nuevas.` }
        : { variant: 'destructive', title: `${pedido.razonSocial}: no se pudo extraer`, description: r.error });
      onSoltar();
    },
  });
  const { iniciar, enCurso } = extraccion;
  // Tras «Guardar y extraer de nuevo»: los mismos meses que habían fallado.
  const { desde, hasta } = pedido.rango || {};
  useEffect(() => {
    if (desde && hasta) iniciar({ anioDesde: desde.slice(0, 4), mesDesde: desde.slice(5), anioHasta: hasta.slice(0, 4), mesHasta: hasta.slice(5) });
  }, [desde, hasta, iniciar]);
  return (
    <SyncSIIModal isOpen={abierta} setIsOpen={(v) => { setAbierta(v); if (!v && !enCurso) onSoltar(); }} extraccion={extraccion}
      empresaNombre={pedido.razonSocial} empresaId={pedido.empresaId} sid={sid} esAdmin={esAdmin} />
  );
};

// ── Empresas ───────────────────────────────────────────────────────────────
const FILTROS = {
  todas: () => true,
  pendientes: leFalta,
  al_dia: (f) => tieneAlgo(f) && !leFalta(f),
  sin_documentos: (f) => !tieneAlgo(f),
};

// Lo que falta aparte de ventas y compras: se contabiliza en su propia sección.
const aparte = (f) => [
  f.honorariosPendientes > 0 && cuantas(f.honorariosPendientes, 'boleta de honorarios', 'boletas de honorarios'),
  f.gastosPendientes > 0 && cuantas(f.gastosPendientes, 'gasto menor', 'gastos menores'),
].filter(Boolean).join(' y ');

const TablaEmpresas = ({ empresas, totales, filtro, setFiltro, buscar, setBuscar, onAbrir, onContabilizar, onSii, esAdmin }) => {
  const [orden, setOrden] = useState({ campo: 'pendientes', baja: true });
  const filas = useMemo(() => {
    const q = normalizar(buscar.trim()), qRut = q.replace(/[^0-9k]/g, '');
    const porRut = /^[0-9.\-\sk]+$/.test(q) && qRut.length >= 3;
    const valor = (f) => (orden.campo === 'razonSocial' ? normalizar(f.razonSocial) : orden.campo === 'situacion' ? (f.ultima?.at || '') : f[orden.campo] || 0);
    return empresas.filter(FILTROS[filtro] || FILTROS.todas)
      .filter(f => !q || normalizar(f.razonSocial).includes(q) || (porRut && String(f.rut || '').toLowerCase().replace(/[^0-9k]/g, '').includes(qRut)))
      .sort((a, b) => {
        const x = valor(a), y = valor(b);
        const d = typeof x === 'string' ? x.localeCompare(y) : x - y;
        return (orden.baja ? -d : d) || normalizar(a.razonSocial).localeCompare(normalizar(b.razonSocial));
      });
  }, [empresas, filtro, buscar, orden]);
  const suma = (k) => filas.reduce((s, f) => s + (f[k] || 0), 0);
  const th = { orden, setOrden };
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#efe8dd] px-3 py-2">
        <Pildoras valor={filtro} onChange={setFiltro} opciones={[
          { id: 'todas', label: 'Todas', n: totales.empresas }, { id: 'pendientes', label: 'Por contabilizar', n: totales.conPendientes },
          { id: 'al_dia', label: 'Al día', n: totales.alDia }, { id: 'sin_documentos', label: 'Sin documentos', n: totales.sinDocumentos }]} />
        <Buscador valor={buscar} onChange={setBuscar} />
      </div>
      <div className="md:max-h-[max(20rem,calc(100dvh-30rem))] md:overflow-auto">
        <table className="tarjetas w-full text-[13px]">
          <thead>
            <tr className="text-xs text-slate-500 [&>th]:border-b [&>th]:border-[#efe8dd]">
              <Th campo="razonSocial" izquierda {...th} className="w-full !pl-4">Empresa</Th>
              <Th campo="montoVentas" {...th}>Ventas</Th>
              <Th campo="montoCompras" {...th}>Compras</Th>
              <Th campo="montoHonorarios" {...th} className="hidden min-[1440px]:table-cell">Honorarios</Th>
              <Th campo="pendientes" {...th}>Por contabilizar</Th>
              <th className="sticky top-0 z-10 hidden bg-white px-3 py-2 text-right font-normal xl:table-cell">Avance</th>
              <Th campo="situacion" izquierda {...th}>SII</Th>
              <th className="sticky top-0 z-10 bg-white px-4 py-2" aria-label="Acciones" />
            </tr>
          </thead>
          <tbody>
            {filas.map(f => {
              const s = SITUACION_SII[f.situacion] || SITUACION_SII.otro;
              return (
                <tr key={f.empresaId} className="border-b border-[#f5f0e8] hover:bg-slate-50/60">
                  <td className="titulo w-full max-w-0 py-1.5 pl-4 pr-3" data-col="">
                    <button type="button" onClick={() => onAbrir(f)} title={`Abrir la contabilidad de ${f.razonSocial}`} className="block max-w-full truncate text-left text-slate-900 hover:text-emerald-700 hover:underline">{f.razonSocial}</button>
                  </td>
                  <td className="px-3 py-1.5 text-right" data-col="Ventas"><Monto monto={f.montoVentas} n={f.docsVentas} /></td>
                  <td className="px-3 py-1.5 text-right" data-col="Compras"><Monto monto={f.montoCompras} n={f.docsCompras} /></td>
                  <td className="hidden px-3 py-1.5 text-right min-[1440px]:table-cell" data-col="Honorarios"><Monto monto={f.montoHonorarios} n={f.honorarios} /></td>
                  <td className={`px-3 py-1.5 text-right tabular-nums ${f.pendientes ? 'text-amber-700' : 'text-slate-300'}`} data-col="Por contabilizar" title={f.pendientes ? `${clp(f.montoPendiente)} por contabilizar${f.notasPendientes ? ` · ${cuantas(f.notasPendientes, 'nota pide', 'notas piden')} el documento que afectan` : ''}` : undefined}>
                    {f.pendientes ? num(f.pendientes) : aparte(f) ? '' : '—'}
                    {aparte(f) && <span className="block text-xs text-amber-700/80">{f.pendientes ? '+ ' : ''}{aparte(f)}</span>}
                  </td>
                  <td className="hidden px-3 py-1.5 text-right xl:table-cell" data-col="Avance"><Avance hechos={f.contabilizados} total={f.docs} /></td>
                  <td className="px-3 py-1.5" data-col="SII"><EstadoSii f={f} /></td>
                  <td className="acciones py-1.5 pl-3 pr-4 text-right" data-col="">
                    <span className="inline-flex items-center justify-end gap-4">
                      {leFalta(f) && <button type="button" onClick={() => onContabilizar(f)} className={ENLACE}>Contabilizar</button>}
                      {s.accion && (esAdmin || s.accion === 'ficha') && (
                        <button type="button" onClick={() => onSii(f)} className={`${ENLACE} min-w-[92px] text-right`}>
                          {s.accion === 'clave' ? (f.situacion === 'clave' ? 'Cambiar clave' : 'Colocar clave') : s.accion === 'ficha' ? 'Abrir ficha' : 'Extraer'}
                        </button>
                      )}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
          {filas.length > 1 && (
            <tfoot>
              <tr className="text-slate-900 [&>td]:bg-white [&>td]:py-2 md:[&>td]:sticky md:[&>td]:bottom-0 md:[&>td]:shadow-[0_-1px_0_#e6dccb]">
                <td className="titulo pl-4 pr-3" data-col="">{cuantas(filas.length, 'empresa', 'empresas')}</td>
                <td className="px-3 text-right" data-col="Ventas"><Monto monto={suma('montoVentas')} n={suma('docsVentas')} /></td>
                <td className="px-3 text-right" data-col="Compras"><Monto monto={suma('montoCompras')} n={suma('docsCompras')} /></td>
                <td className="hidden px-3 text-right min-[1440px]:table-cell" data-col="Honorarios"><Monto monto={suma('montoHonorarios')} n={suma('honorarios')} /></td>
                <td className="px-3 text-right tabular-nums" data-col="Por contabilizar">{num(suma('pendientes'))}</td>
                <td className="hidden px-3 text-right xl:table-cell" data-col="Avance"><Avance hechos={suma('contabilizados')} total={suma('docs')} /></td>
                <td className="vacia" data-col="" /><td className="vacia" data-col="" />
              </tr>
            </tfoot>
          )}
        </table>
        {!filas.length && <p className="px-4 py-10 text-center text-[13px] text-slate-500">{buscar ? `Ninguna empresa calza con «${buscar.trim()}».` : 'Ninguna empresa en este estado.'}</p>}
      </div>
    </>
  );
};

// ── Por mes ────────────────────────────────────────────────────────────────
const TablaMeses = ({ lista, onMes }) => (!lista.length ? <p className="px-4 py-10 text-center text-[13px] text-slate-500">No hay documentos en este período.</p> : (
  <table className="tarjetas w-full text-[13px]">
    <thead>
      <tr className="border-b border-[#efe8dd] text-xs text-slate-500 [&>th]:px-3 [&>th]:py-2 [&>th]:text-right [&>th]:font-normal">
        <th className="!pl-4 !text-left">Mes</th><th>Empresas con documentos</th><th>Ventas</th><th>Compras</th><th>Honorarios</th><th>Por contabilizar</th><th aria-label="Acciones" />
      </tr>
    </thead>
    <tbody>
      {lista.map(m => (
        <tr key={m.periodo} className="border-b border-[#f5f0e8] last:border-0 hover:bg-slate-50/60 [&>td]:px-3 [&>td]:py-1.5 [&>td]:text-right">
          <td className="titulo !pl-4 !text-left text-slate-900 first-letter:uppercase" data-col="">{tramo(m.periodo, m.periodo)}</td>
          <td className="tabular-nums text-slate-700" data-col="Empresas">{num(m.empresas)}</td>
          <td data-col="Ventas"><Monto monto={m.montoVentas} n={m.ventas} /></td>
          <td data-col="Compras"><Monto monto={m.montoCompras} n={m.compras} /></td>
          <td data-col="Honorarios"><Monto monto={m.montoHonorarios} n={m.honorarios} /></td>
          <td className={`tabular-nums ${m.pendientes ? 'text-amber-700' : 'text-slate-300'}`} data-col="Por contabilizar">{m.pendientes ? num(m.pendientes) : '—'}</td>
          <td className="acciones !pr-4" data-col=""><button type="button" onClick={() => onMes(m.periodo)} className={ENLACE}>Ver solo este mes</button></td>
        </tr>
      ))}
    </tbody>
  </table>
));

// ── Claves y problemas ─────────────────────────────────────────────────────
const PASOS = [
  ['Consigue la clave correcta', 'Es la clave tributaria de la empresa, no la del representante. Pídesela al cliente. Si no la recuerda, se recupera en sii.cl con «¿Olvidaste tu clave?».'],
  ['Pruébala en sii.cl', 'Entra a «Mi SII» con el RUT de la empresa y esa clave. Con varios intentos fallidos el SII bloquea la cuenta: por eso conviene probarla antes.'],
  ['Escríbela en la fila', 'Con Enter se guarda y pasa a la siguiente. Queda cifrada en la ficha del cliente y anotado quién la cambió.'],
  ['Extrae las que guardaste', 'Arriba aparece «Extraer estas». Si justo se están extrayendo todas, la empresa se suma sola a esa cola.'],
];

/** Una empresa con problema: el motivo y, en la misma fila, dónde escribir la clave. */
const FilaProblema = ({ f, tipo, sid, esAdmin, onSii, onProbar, onGuardada }) => {
  const [abierto, setAbierto] = useState(false);
  const s = SITUACION_SII[tipo];
  const porClave = s.accion === 'clave';
  const campo = esAdmin && (porClave || abierto);
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-t border-[#f5f0e8] px-4 py-1.5 text-[13px] first:border-0 md:grid-cols-[minmax(0,260px)_110px_minmax(0,1fr)_auto]">
      <span className="truncate text-slate-900" title={f.razonSocial}>{f.razonSocial}</span>
      <span className="hidden tabular-nums text-slate-500 md:block">{f.rut ? mostrarRut(f.rut) : 'Sin RUT'}</span>
      <span className="col-span-2 row-start-2 text-xs text-slate-500 md:col-span-1 md:row-start-auto md:line-clamp-2 md:text-[13px]" title={f.ultima?.motivo || s.t}>
        {tipo === 'sin_clave' ? 'Todavía no se le ha guardado una clave.' : tipo === 'clave_nueva' ? 'La clave se cambió después de la última falla. Extrae para probarla.' : (f.ultima?.motivo || s.t)}
        {f.ultima && !['sin_clave', 'datos'].includes(tipo) && <span className="text-slate-400"> · {dia(f.ultima.at)}</span>}
      </span>
      <span className={`flex flex-wrap items-center justify-end gap-x-4 gap-y-1 ${campo ? 'col-span-2 row-start-3 md:col-span-1 md:row-start-auto' : ''}`}>
        {campo && (
          <CampoClaveSii sid={sid} empresaId={f.empresaId} etiqueta={`Clave del SII de ${f.razonSocial}`} autoFocus={abierto} className="w-full md:w-[270px]"
            placeholder={tipo === 'sin_clave' ? 'Clave del SII' : 'Clave nueva del SII'} onGuardada={(saltar) => { setAbierto(false); saltar(); onGuardada(f); }} />
        )}
        {esAdmin && tipo === 'clave' && <button type="button" onClick={() => onProbar(f)} title="Si ya la probaste en sii.cl y entra, prueba de nuevo con la misma" className={`${ENLACE} py-1`}>Probar igual</button>}
        {esAdmin && !porClave && s.accion !== 'ficha' && !abierto && <button type="button" onClick={() => setAbierto(true)} className={`${ENLACE} py-1`}>Cambiar clave</button>}
        {!porClave && (esAdmin || s.accion === 'ficha') && <button type="button" onClick={() => onSii(f)} className={`${ENLACE} py-1`}>{s.accion === 'ficha' ? 'Abrir ficha' : 'Extraer de nuevo'}</button>}
      </span>
    </li>
  );
};

const Problemas = ({ empresas, onSii, onProbar, onVarias, esAdmin, ocupado, sid, guardadas, onGuardada, actualizando }) => {
  const [ayuda, setAyuda] = useState(true);
  const grupos = ORDEN_PROBLEMAS.map(t => [t, empresas.filter(f => f.situacion === t)]).filter(([, l]) => l.length);
  return (
    <div data-claves>
      {guardadas.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-200 bg-emerald-50 px-4 py-2.5 text-[13px] text-slate-900">
          <span>{guardadas.length === 1 ? 'Guardaste 1 clave. Falta probarla.' : `Guardaste ${num(guardadas.length)} claves. Falta probarlas.`}</span>
          <Boton primario onClick={() => onVarias(guardadas)} disabled={ocupado || actualizando}><DownloadCloud size={14} /> {guardadas.length === 1 ? 'Extraer esta' : `Extraer estas ${num(guardadas.length)}`}</Boton>
        </div>
      )}
      <div className="border-b border-[#efe8dd] bg-slate-50/70 px-4 py-2.5">
        <button type="button" onClick={() => setAyuda(v => !v)} aria-expanded={ayuda} className="flex w-full items-center gap-2 text-left text-[13px] font-medium text-slate-800">
          <KeyRound className="h-4 w-4 text-slate-400" /> Cómo cambiar la clave de una empresa
          <ChevronDown className={`ml-auto h-4 w-4 text-slate-400 transition-transform ${ayuda ? 'rotate-180' : ''}`} />
        </button>
        {ayuda && (
          <ol className="mt-2 grid gap-x-6 gap-y-2 pb-1 sm:grid-cols-2 xl:grid-cols-4">
            {PASOS.map(([t, d], i) => (
              <li key={t} className="text-[13px] leading-snug text-slate-600"><span className="font-medium text-slate-900">{i + 1}. {t}.</span> {d}</li>
            ))}
          </ol>
        )}
      </div>
      {!grupos.length && <p className="px-4 py-10 text-center text-[13px] text-slate-500">Todas las empresas tienen su clave y su última extracción salió bien.</p>}
      {grupos.map(([tipo, lista]) => {
        const s = SITUACION_SII[tipo];
        return (
          <section key={tipo} className="border-b border-[#efe8dd] last:border-0">
            <header className="flex flex-wrap items-center justify-between gap-2 px-4 pb-1 pt-3">
              <h3 className="flex items-center gap-2 text-[13px] font-medium text-slate-900"><span className={`h-2 w-2 rounded-full ${PUNTO[s.tono]}`} />{s.t} <span className="font-normal tabular-nums text-slate-400">{num(lista.length)}</span></h3>
              {esAdmin && s.accion === 'extraer' && lista.length > 1 && (
                <Boton onClick={() => onVarias(lista.map(f => f.empresaId))} disabled={ocupado}><DownloadCloud size={14} /> Extraer estas {num(lista.length)}</Boton>
              )}
            </header>
            <ul>
              {lista.map(f => <FilaProblema key={f.empresaId} f={f} tipo={tipo} sid={sid} esAdmin={esAdmin} onSii={onSii} onProbar={onProbar} onGuardada={onGuardada} />)}
            </ul>
          </section>
        );
      })}
    </div>
  );
};

// ── Registro ───────────────────────────────────────────────────────────────
const ORIGEN = { todas: 'Todas las empresas', contabilidad: 'Contabilidad', f29: 'F29', clave: 'Clave' };
const RESULTADO = { ok: ['Extraída', 'verde'], parcial: ['A medias', 'ambar'], error: ['No se pudo', 'rojo'], clave: ['Clave cambiada', 'gris'] };
const detalleDe = (r) => {
  if (r.resultado === 'clave') return r.motivo;
  const trajo = [[r.compras, 'compra nueva', 'compras nuevas'], [r.ventas, 'venta nueva', 'ventas nuevas'], [r.honorarios, 'boleta de honorarios', 'boletas de honorarios']]
    .filter(([n]) => n > 0).map(([n, a, b]) => cuantas(n, a, b)).join(', ');
  if (r.resultado === 'error') return r.motivo || 'Sin motivo anotado.';
  return [r.resultado === 'parcial' ? r.motivo : null, trajo || 'Sin documentos nuevos'].filter(Boolean).join(' '); // el motivo primero: es lo que hay que resolver
};

const Registro = ({ sid, version }) => {
  const [ver, setVer] = useState('todo');
  const [buscar, setBuscar] = useState('');
  const [aplicado, setAplicado] = useState('');
  const [limite, setLimite] = useState(50);
  useEffect(() => { const t = setTimeout(() => setAplicado(buscar.trim()), 300); return () => clearTimeout(t); }, [buscar]);
  const { data, isLoading, error } = useQuery({
    queryKey: ['contabilidad-registro', ver, aplicado, limite, version],
    queryFn: () => leerOFallar(registroExtraccionesApi(sid, { ver, buscar: aplicado, limite })),
    enabled: !!sid, placeholderData: keepPreviousData, retry: false,
  });
  const lista = data?.registro || [];
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#efe8dd] px-3 py-2">
        <Pildoras valor={ver} onChange={(v) => { setVer(v); setLimite(50); }} opciones={[{ id: 'todo', label: 'Todo' }, { id: 'fallas', label: 'No se pudo' }, { id: 'claves', label: 'Cambios de clave' }]} />
        <Buscador valor={buscar} onChange={setBuscar} texto="Buscar empresa" />
      </div>
      {error ? <p className="px-4 py-10 text-center text-[13px] text-red-700">{error.message}</p>
        : isLoading ? <p className="flex items-center justify-center gap-2 px-4 py-10 text-[13px] text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Leyendo el registro…</p>
          : !lista.length ? <p className="px-4 py-10 text-center text-[13px] text-slate-500">{ver === 'claves' ? 'Todavía nadie ha cambiado una clave desde aquí.' : 'No hay extracciones que mostrar.'}</p> : (
            <div className="md:max-h-[max(20rem,calc(100dvh-30rem))] md:overflow-auto">
              <table className="tarjetas w-full text-[13px]">
                <thead>
                  <tr className="text-xs text-slate-500 [&>th]:sticky [&>th]:top-0 [&>th]:z-10 [&>th]:border-b [&>th]:border-[#efe8dd] [&>th]:bg-white [&>th]:px-3 [&>th]:py-2 [&>th]:text-left [&>th]:font-normal">
                    <th className="!pl-4">Fecha y hora</th><th>Empresa</th><th>Meses</th><th>Resultado</th><th className="w-full">Detalle</th><th>Desde</th><th>Quién</th>
                  </tr>
                </thead>
                <tbody>
                  {lista.map(r => {
                    const [texto, tono] = RESULTADO[r.resultado] || RESULTADO.ok;
                    return (
                      <tr key={r.id} className="border-b border-[#f5f0e8] last:border-0 hover:bg-slate-50/60 [&>td]:px-3 [&>td]:py-1.5">
                        <td className="whitespace-nowrap !pl-4 tabular-nums text-slate-600" data-col="Fecha y hora">{diaHora(r.at)}</td>
                        <td className="titulo max-w-[220px] text-slate-900" data-col=""><span className="block truncate" title={r.razonSocial}>{r.razonSocial}</span></td>
                        <td className="whitespace-nowrap text-slate-600" data-col="Meses">{meses(r.desde, r.hasta) || '—'}</td>
                        <td data-col="Resultado"><span className="inline-flex items-center gap-1.5 whitespace-nowrap text-slate-700"><span className={`h-2 w-2 rounded-full ${PUNTO[tono]}`} />{texto}</span></td>
                        <td className="w-full max-w-0 text-slate-600" data-col="Detalle"><span className="block md:truncate" title={detalleDe(r)}>{detalleDe(r)}</span></td>
                        <td className="whitespace-nowrap text-slate-500" data-col="Desde">{ORIGEN[r.origen] || r.origen}</td>
                        <td className="whitespace-nowrap text-slate-500" data-col="Quién">{r.usuario}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {data.hayMas && limite < 200 && <div className="px-4 py-3 text-center"><Boton onClick={() => setLimite(l => Math.min(200, l + 50))} className="mx-auto">Ver más antiguas</Boton></div>}
            </div>
          )}
    </>
  );
};

// ── La pantalla ────────────────────────────────────────────────────────────
export default function PanelTodasLasEmpresas({ rango, onRango, onAbrirEmpresa, sinPermiso }) {
  const { user } = useAuth();
  const sid = user?.sessionId;
  const esAdmin = user?.rol === 'Administrador';
  const navigate = useNavigate();
  const qc = useQueryClient();
  // La pestaña va en la dirección: el aviso de la campana y «atrás» la respetan.
  const [params, setParams] = useSearchParams();
  const vista = ['meses', 'problemas', 'registro'].includes(params.get('ver')) ? params.get('ver') : 'empresas';
  const setVista = (v) => setParams(p => { const n = new URLSearchParams(p); if (v === 'empresas') n.delete('ver'); else n.set('ver', v); return n; }, { replace: true });
  const [filtro, setFiltro] = useState('todas');
  const [buscar, setBuscar] = useState('');
  const [modalTodas, setModalTodas] = useState(null); // null | { soloIds, inicial }
  const [guardadas, setGuardadas] = useState([]);     // claves recién puestas, todavía sin probar
  const [una, setUna] = useState(null);               // empresa que se extrae sola
  const [clave, setClave] = useState(null);           // empresa a la que se le cambia la clave
  const [version, setVersion] = useState(0);          // sube cuando algo cambió: vuelve a leer el registro
  const [bajando, setBajando] = useState(false);

  const { data, isLoading, error, isFetching } = useQuery({
    queryKey: ['contabilidad-panel', rango.desde, rango.hasta],
    queryFn: () => leerOFallar(panelContableApi(sid, rango)),
    enabled: !!sid && !!rango.desde && !!rango.hasta && rango.desde <= rango.hasta,
    placeholderData: keepPreviousData, staleTime: 30_000, retry: false,
  });
  const refrescar = useCallback(() => { qc.invalidateQueries({ queryKey: ['contabilidad-panel'] }); setVersion(v => v + 1); }, [qc]);

  const todas = useExtraccionTodas({
    sessionId: sid,
    alTerminar: (l) => {
      refrescar();
      if (modalTodas || !l) return;
      toast({ title: 'Terminó la extracción de todas las empresas', description: `${num(l.listas)} de ${num(l.total)} listas${l.conProblema ? `, ${num(l.conProblema)} con problemas` : ''}.` });
    },
  });

  // Se guardó una clave: si están corriendo todas, la empresa se suma a esa cola.
  const claveGuardada = async (f) => {
    const enCola = todas.activo && await todas.agregar(f.empresaId);
    if (enCola) toast({ title: 'Clave guardada', description: `${f.razonSocial} se sumó a la extracción que está corriendo.` });
    anotarGuardada(f, enCola);
  };
  const anotarGuardada = (f, enCola) => {
    if (!enCola) setGuardadas(g => [...g.filter(id => id !== f.empresaId), f.empresaId]);
    refrescar();
  };

  if (error && !data) {
    if (/administradores/i.test(error.message)) return sinPermiso;
    return <div className={`${TARJETA} px-5 py-8 text-center text-[13px] text-red-700`}>{error.message} <button type="button" onClick={refrescar} className="ml-2 underline">Intentar de nuevo</button></div>;
  }
  if (isLoading || !data) {
    return <div className="flex h-[40dvh] items-center justify-center gap-2 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Sumando todas las empresas…</div>;
  }

  const { empresas, meses: porMes, totales: t } = data;
  const problemas = empresas.filter(f => SITUACION_SII[f.situacion]?.problema);
  const sinClave = empresas.filter(f => ['clave', 'sin_clave'].includes(f.situacion)).length;
  // Apenas se extraen cambian de situación y salen solas de aquí.
  const porProbar = guardadas.filter(id => empresas.some(f => f.empresaId === id && ['clave_nueva', 'sin_extraer'].includes(f.situacion)));

  const contabilizar = (f) => {
    onAbrirEmpresa(f);
    if (!f.pendientes) navigate(`/contabilidad?sub=${f.honorariosPendientes ? 'honorarios' : 'gastos-menores'}`);
    else navigate(`/contabilidad?sub=compras&contabilizar=1&desde=${rango.desde}&hasta=${rango.hasta}&empresa=${encodeURIComponent(f.empresaId)}`);
  };
  const resolver = (f) => {
    const { accion } = SITUACION_SII[f.situacion] || SITUACION_SII.otro;
    if (accion === 'ficha') navigate(`/CRM?sub=list&empresa=${f.empresaId}`);
    else if (accion === 'clave') setClave(f);
    else probar(f);
  };
  const probar = (f) => setUna({ empresaId: f.empresaId, razonSocial: f.razonSocial });
  const exportar = async () => {
    setBajando(true);
    try {
      const reg = (await leerOFallar(registroExtraccionesApi(sid, { limite: 200 }))).registro;
      await exportarExcel(`contabilidad-todas-${rango.desde}-a-${rango.hasta}`, [
        { nombre: 'Empresas', filas: empresas.map(f => ({
          Empresa: f.razonSocial, RUT: f.rut ? mostrarRut(f.rut) : '', 'Ventas (documentos)': f.docsVentas, 'Ventas ($)': Math.round(f.montoVentas),
          'Compras (documentos)': f.docsCompras, 'Compras ($)': Math.round(f.montoCompras), 'Honorarios (boletas)': f.honorarios, 'Honorarios ($)': Math.round(f.montoHonorarios),
          Contabilizados: f.contabilizados, 'Por contabilizar': f.pendientes, 'Por contabilizar ($)': Math.round(f.montoPendiente),
          'Honorarios por contabilizar': f.honorariosPendientes, 'Gastos menores por revisar': f.gastosPendientes,
          SII: SITUACION_SII[f.situacion]?.t || '', 'Última extracción': diaHora(f.ultima?.at), Meses: meses(f.ultima?.desde, f.ultima?.hasta) })) },
        { nombre: 'Por mes', filas: porMes.map(m => ({
          Mes: m.periodo, Empresas: m.empresas, 'Ventas (documentos)': m.ventas, 'Ventas ($)': Math.round(m.montoVentas), 'Compras (documentos)': m.compras, 'Compras ($)': Math.round(m.montoCompras),
          'Honorarios (boletas)': m.honorarios, 'Honorarios ($)': Math.round(m.montoHonorarios), 'Por contabilizar': m.pendientes })) },
        { nombre: 'Claves y problemas', filas: problemas.map(f => ({ Empresa: f.razonSocial, RUT: f.rut ? mostrarRut(f.rut) : '', Problema: SITUACION_SII[f.situacion].t, Motivo: f.ultima?.motivo || '', Fecha: diaHora(f.ultima?.at) })) },
        { nombre: 'Registro', filas: reg.map(r => ({ Fecha: diaHora(r.at), Empresa: r.razonSocial, Meses: meses(r.desde, r.hasta), Resultado: RESULTADO[r.resultado]?.[0] || r.resultado, Detalle: detalleDe(r), Desde: ORIGEN[r.origen] || r.origen, Quién: r.usuario })) },
      ]);
    } catch (e) { toast({ variant: 'destructive', title: 'No se pudo exportar', description: e.message }); } finally { setBajando(false); }
  };

  const l = todas.lote;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Cifra titulo="Por contabilizar" valor={num(t.pendientes)} tono={t.pendientes ? 'text-amber-700' : 'text-slate-900'}
          detalle={t.docs ? `${cuantas(t.conPendientes, 'empresa', 'empresas')} · ${Math.floor((t.contabilizados / t.docs) * 100)}% de ${num(t.docs)} ya está` : 'Sin documentos en el período'} onClick={() => { setVista('empresas'); setFiltro('pendientes'); }} />
        <Cifra titulo="Honorarios y gastos por revisar" valor={num(t.honorariosPendientes + t.gastosPendientes)} tono={aparte(t) ? 'text-amber-700' : 'text-slate-900'}
          detalle={aparte(t) || 'Nada por revisar'} />
        <Cifra titulo="Ventas del período" valor={clp(t.montoVentas)} detalle={cuantas(t.docsVentas, 'documento', 'documentos')} />
        <Cifra titulo="Compras del período" valor={clp(t.montoCompras)} detalle={cuantas(t.docsCompras, 'documento', 'documentos')} />
        <Cifra className="col-span-2 lg:col-span-1" titulo="Con problema en el SII" valor={num(t.conProblema)} tono={t.conProblema ? 'text-red-700' : 'text-slate-900'}
          detalle={sinClave ? `${num(sinClave)} por la clave` : t.conProblema ? 'Falta extraer de nuevo' : 'Todas las claves funcionan'} onClick={() => setVista('problemas')} />
      </div>

      {!l && esAdmin && todas.corte && !modalTodas && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-[13px] text-slate-900">
          <span>La extracción de todas las empresas del {diaHora(todas.corte.at)} se cortó: el servidor se reinició. Faltan {num(todas.corte.faltan.length)} de {num(todas.corte.total)}, de {meses(todas.corte.desde, todas.corte.hasta)}.</span>
          <Boton onClick={() => setModalTodas({ soloIds: todas.corte.faltan, inicial: { desde: todas.corte.desde, hasta: todas.corte.hasta } })}>Seguir con las que faltan</Boton>
        </div>
      )}
      {l && !modalTodas && (
        <button type="button" onClick={() => setModalTodas({})} className={`${TARJETA} flex w-full flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 text-left text-[13px] hover:border-slate-300`}>
          {l.activo ? <Loader2 className="h-4 w-4 animate-spin text-emerald-700" /> : <DownloadCloud className="h-4 w-4 text-slate-400" />}
          <span className="text-slate-900">{l.activo ? 'Extrayendo todas las empresas del SII' : l.cortada ? 'La extracción se cortó' : 'Extracción terminada'}</span>
          <span className="tabular-nums text-slate-500">{num(l.terminadas)} de {num(l.total)}{l.conProblema ? ` · ${num(l.conProblema)} con problemas` : ''}</span>
          <span className="h-1.5 min-w-[120px] flex-1 overflow-hidden rounded-full bg-slate-100"><span className="block h-full bg-emerald-600 transition-all duration-700" style={{ width: `${todas.porcentaje}%` }} /></span>
          <span className="text-emerald-700">Ver detalle</span>
        </button>
      )}

      <section className={`${TARJETA} overflow-hidden`}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#efe8dd] px-3 py-2.5">
          <nav className="fila-desliza flex max-w-full gap-1 overflow-x-auto" aria-label="Vistas del panel">
            {[['empresas', 'Empresas', t.empresas], ['meses', 'Por mes', null], ['problemas', 'Claves y problemas', t.conProblema], ['registro', 'Registro', null]].map(([id, texto, n]) => (
              <button key={id} type="button" onClick={() => setVista(id)} aria-current={vista === id ? 'page' : undefined}
                className={`h-9 whitespace-nowrap rounded-lg px-3 text-[13px] ${vista === id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'}`}>
                {texto}{n !== null && <span className={`ml-1.5 tabular-nums ${vista === id ? 'text-slate-300' : 'text-slate-400'}`}>{num(n)}</span>}
              </button>
            ))}
          </nav>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            {isFetching && <Loader2 className="h-4 w-4 animate-spin text-slate-300" aria-label="Actualizando" />}
            <BotonExcel onClick={exportar} disabled={bajando} />
            {esAdmin && <BotonExtraerSii todas enCurso={todas.activo} porcentaje={todas.porcentaje} onClick={() => setModalTodas({})} className="flex-1 sm:flex-none" />}
          </div>
        </div>
        {vista === 'empresas' && (
          <TablaEmpresas empresas={empresas} totales={t} filtro={filtro} setFiltro={setFiltro} buscar={buscar} setBuscar={setBuscar} esAdmin={esAdmin}
            onAbrir={(f) => { onAbrirEmpresa(f); navigate('/contabilidad?sub=dashboard'); }} onContabilizar={contabilizar} onSii={resolver} />
        )}
        {vista === 'meses' && <TablaMeses lista={porMes} onMes={(m) => { onRango(m); setVista('empresas'); }} />}
        {vista === 'problemas' && <Problemas empresas={problemas} onSii={resolver} onProbar={probar} onVarias={(ids) => setModalTodas({ soloIds: ids })} esAdmin={esAdmin} ocupado={todas.activo}
          sid={sid} guardadas={porProbar} onGuardada={claveGuardada} actualizando={isFetching} />}
        {vista === 'registro' && <Registro sid={sid} version={version} />}
      </section>

      {modalTodas && (
        <ExtraerTodasModal isOpen onCerrar={() => setModalTodas(null)} extraccion={todas} empresas={empresas} soloIds={modalTodas.soloIds || null} inicial={modalTodas.inicial || null}
          sid={sid} esAdmin={esAdmin} onVerProblemas={() => setVista('problemas')} onClaveGuardada={anotarGuardada} />
      )}
      {una && <ExtraerUna key={una.empresaId + (una.rango ? una.rango.desde : '')} pedido={una} sid={sid} esAdmin={esAdmin} onListo={refrescar} onSoltar={() => setUna(null)} />}
      {clave && (
        <ModalClaveSii sid={sid} origen="contabilidad" onCerrar={() => setClave(null)}
          problema={{ empresaId: clave.empresaId, razonSocial: clave.razonSocial, tipo: clave.situacion, motivo: clave.ultima?.motivo || SITUACION_SII[clave.situacion].t, faltaRut: false }}
          onGuardado={({ reextraer }) => {
            const { empresaId, razonSocial, ultima } = clave;
            setClave(null);
            if (reextraer) refrescar(); else claveGuardada(clave);
            // Con meses anteriores se repiten esos; si nunca se extrajo, la ventana los pregunta.
            if (reextraer) setUna({ empresaId, razonSocial, rango: ultima?.desde && ultima?.hasta ? { desde: ultima.desde, hasta: ultima.hasta } : null });
          }} />
      )}
    </div>
  );
}
