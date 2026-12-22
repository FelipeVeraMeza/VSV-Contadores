// ============================================================================
// HONORARIOS · BOLETAS RECIBIDAS · 14-12-2026
// ----------------------------------------------------------------------------
// Antes esta pestaña era la de Compras/Ventas con un arreglo vacío fijo: nunca
// mostraba nada. Ahora lista las boletas de honorarios recibidas que trae
// «Extraer del SII» (informe mensual de BHE recibidas, ver
// src/sii_core/sii_boleta_honorarios/bheRecibidas.mjs) más las que se registren
// a mano en el libro auxiliar. Llegan pendientes; «Contabilizar» les crea el
// asiento de devengo (gasto / retención / honorarios por pagar).
// ============================================================================
import React, { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { DownloadCloud, FileCheck, Loader2, RefreshCcw, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/use-toast';
import { useAuth } from '@/hooks/useAuth';
import { useExtraccionSii } from '@/hooks/useExtraccionSii';
import SyncSIIModal from '@/components/contabilidad/modals/SyncSIIModal';
import { contabilizarHonorariosApi } from '@/services/reporteriaService';
import { useReporte, ErrorReporte, formatCLP, formatNum, formatFecha, mostrarRut } from './reporteria/comunes';

const BOTON = 'h-10 rounded-lg px-4 text-sm font-medium disabled:opacity-50';
const BOTON_FUERTE = 'bg-emerald-600 text-white hover:bg-emerald-700';
const BOTON_SUAVE = 'border border-[#e6dccb] bg-white text-slate-800 hover:bg-slate-50';
const POR_PAGINA = 50;

const normalizar = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[.\-\s]/g, '');

const HonorariosRecibidos = ({ empresaId, empresaNombre, rango }) => {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [filtro, setFiltro] = useState('pendiente');
  const [busqueda, setBusqueda] = useState('');
  const [pagina, setPagina] = useState(1);
  const [contabilizando, setContabilizando] = useState(false);
  const [modalSii, setModalSii] = useState(false);
  const [vista, setVista] = useState('boletas'); // 'boletas' | 'resumen'

  const { data, isLoading, error } = useReporte('honorarios', empresaId, rango);
  const refrescar = () => qc.invalidateQueries({ queryKey: ['reporteria'] });

  const extraccion = useExtraccionSii({
    empresaId, sessionId: user?.sessionId,
    alTerminar: (r) => {
      refrescar();
      if (modalSii) return;
      toast(r.ok
        ? { title: 'Extracción del SII lista', description: `${r.honorarios?.nuevas || 0} boletas de honorarios nuevas.` }
        : { variant: 'destructive', title: 'La extracción del SII no terminó', description: r.error });
    },
  });

  // Las del período (el servidor manda todas las de la empresa).
  const delPeriodo = useMemo(() => (data?.boletas || []).filter((b) =>
    (!rango?.desde || b.fecha >= rango.desde) && (!rango?.hasta || b.fecha <= rango.hasta)), [data, rango]);
  const pendientes = delPeriodo.filter((b) => !b.anulada && !b.numeroAsiento);

  const visibles = useMemo(() => {
    let l = delPeriodo;
    if (filtro === 'pendiente') l = l.filter((b) => !b.anulada && !b.numeroAsiento);
    else if (filtro === 'contabilizado') l = l.filter((b) => b.numeroAsiento);
    const q = normalizar(busqueda);
    if (q) l = l.filter((b) => normalizar(`${b.folio} ${b.rut} ${b.nombre}`).includes(q));
    return l;
  }, [delPeriodo, filtro, busqueda]);
  React.useEffect(() => { setPagina(1); }, [filtro, busqueda, rango?.desde, rango?.hasta]);

  // Los totales no cuentan las anuladas, igual que el informe del SII.
  // En «Resumen por mes» las tarjetas cuentan todo el período, sin el filtro de estado.
  const totales = (vista === 'resumen' ? delPeriodo : visibles).filter((b) => !b.anulada).reduce((t, b) => ({
    n: t.n + 1, bruto: t.bruto + b.bruto, retencion: t.retencion + b.retencion, liquido: t.liquido + b.liquido,
  }), { n: 0, bruto: 0, retencion: 0, liquido: 0 });

  // RESUMEN POR MES · igual al «Informe anual de BHE recibidas» del SII, para
  // compararlo fila por fila: vigentes, anuladas y montos SIN las anuladas.
  const resumen = useMemo(() => {
    const porMes = new Map();
    for (const b of delPeriodo) {
      const m = b.fecha.slice(0, 7);
      if (!porMes.has(m)) porMes.set(m, { mes: m, vigentes: 0, anuladas: 0, bruto: 0, retencion: 0, liquido: 0 });
      const f = porMes.get(m);
      if (b.anulada) { f.anuladas += 1; continue; }
      f.vigentes += 1; f.bruto += b.bruto; f.retencion += b.retencion; f.liquido += b.liquido;
    }
    const filas = [...porMes.values()].sort((a, b) => a.mes.localeCompare(b.mes));
    const tot = filas.reduce((t, f) => ({ vigentes: t.vigentes + f.vigentes, anuladas: t.anuladas + f.anuladas,
      bruto: t.bruto + f.bruto, retencion: t.retencion + f.retencion, liquido: t.liquido + f.liquido }),
      { vigentes: 0, anuladas: 0, bruto: 0, retencion: 0, liquido: 0 });
    return { filas, tot };
  }, [delPeriodo]);

  const totalPaginas = Math.max(1, Math.ceil(visibles.length / POR_PAGINA));
  const filas = visibles.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);

  const contabilizar = async () => {
    if (!pendientes.length) return;
    setContabilizando(true);
    try {
      const res = await contabilizarHonorariosApi(user.sessionId, empresaId, { desde: rango?.desde, hasta: rango?.hasta });
      const d = await res.json();
      toast(d.fallidas?.length
        ? { variant: 'destructive', title: `${d.hechas} contabilizadas, ${d.fallidas.length} con problemas`,
            description: d.fallidas.slice(0, 3).map((f) => `N° ${f.folio}: ${f.error}`).join(' · ') }
        : { title: `${formatNum(d.hechas)} boletas contabilizadas`, description: 'Cada una con su asiento: gasto, retención y honorarios por pagar.' });
      refrescar();
    } catch (e) {
      toast({ variant: 'destructive', title: 'No se pudo contabilizar', description: e.message });
    } finally {
      setContabilizando(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2 sm:gap-3 flex-1 min-w-0">
          <div className="flex h-10 items-center bg-white border border-[#e6dccb] rounded-lg p-1 flex-shrink-0">
            {[['boletas', 'Boletas'], ['resumen', 'Resumen por mes']].map(([id, label]) => (
              <button key={id} onClick={() => setVista(id)} aria-pressed={vista === id}
                className={`h-8 px-3 rounded-md text-[13px] transition-colors whitespace-nowrap ${vista === id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'}`}>
                {label}
              </button>
            ))}
          </div>
          {vista === 'boletas' && <>
          <div className="relative flex-1 min-w-[180px] max-w-xs">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <input type="text" value={busqueda} onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar por N°, RUT o nombre..."
              className="h-10 w-full bg-white border border-[#e6dccb] rounded-lg pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-emerald-500" />
          </div>
          <div className="flex h-10 items-center bg-white border border-[#e6dccb] rounded-lg p-1 flex-shrink-0">
            {[['pendiente', 'Pendientes'], ['contabilizado', 'Contabilizadas'], ['todos', 'Todas']].map(([id, label]) => (
              <button key={id} onClick={() => setFiltro(id)} aria-pressed={filtro === id}
                className={`h-8 px-3 rounded-md text-[13px] transition-colors whitespace-nowrap ${filtro === id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'}`}>
                {label}
              </button>
            ))}
          </div>
          </>}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Button onClick={() => setModalSii(true)} disabled={!empresaId || empresaId === 'ALL'} className={`${BOTON} ${BOTON_SUAVE}`}>
            {extraccion.enCurso ? <RefreshCcw className="h-4 w-4 mr-2 animate-spin" /> : <DownloadCloud className="h-4 w-4 mr-2" />}
            {extraccion.enCurso ? `Extrayendo ${extraccion.avance?.porcentaje || 0}%` : 'Extraer del SII'}
          </Button>
          <Button onClick={contabilizar} disabled={contabilizando || !pendientes.length} className={`${BOTON} ${BOTON_FUERTE}`}>
            {contabilizando ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <FileCheck className="h-4 w-4 mr-2" />}
            {contabilizando ? 'Contabilizando…' : `Contabilizar${pendientes.length ? ` (${formatNum(pendientes.length)})` : ''}`}
          </Button>
        </div>
      </div>

      <dl className="grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-4 rounded-xl border border-[#efe8dd] bg-white px-5 py-4 sm:gap-x-8 sm:px-6 sm:py-5">
        {[['Boletas', formatNum(totales.n)], ['Bruto', formatCLP(totales.bruto)], ['Retención', formatCLP(totales.retencion)], ['Líquido', formatCLP(totales.liquido)]].map(([t, v]) => (
          <div key={t} className="min-w-0">
            <dt className="text-[13px] text-slate-500">{t}</dt>
            <dd className="mt-0.5 text-base font-semibold tracking-tight tabular-nums text-slate-900 sm:text-2xl">{v}</dd>
          </div>
        ))}
      </dl>

      {vista === 'resumen' ? (
        <div className="bg-white rounded-xl border border-[#efe8dd] overflow-hidden">
          {isLoading ? (
            <div className="p-16 flex justify-center"><Loader2 className="h-8 w-8 text-emerald-600 animate-spin" /></div>
          ) : error ? (
            <div className="p-5"><ErrorReporte error={error} /></div>
          ) : !resumen.filas.length ? (
            <p className="p-16 text-center text-sm text-slate-500">No hay boletas de honorarios en este período. Usa «Extraer del SII» para traerlas.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="tarjetas w-full text-sm text-slate-600 min-w-[760px]">
                <thead className="border-b border-[#efe8dd] text-[13px] text-slate-500">
                  <tr className="[&>th]:px-5 [&>th]:py-3 [&>th]:font-medium [&>th]:text-right">
                    <th className="!text-left">Período</th><th>Vigentes</th><th>Anuladas</th>
                    <th>Honorario bruto</th><th>Retención de terceros</th><th>Total líquido</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f3ede3]">
                  {resumen.filas.map((f) => (
                    <tr key={f.mes} className="[&>td]:px-5 [&>td]:py-2.5 [&>td]:text-right [&>td]:tabular-nums">
                      <td className="!text-left text-slate-900 capitalize">
                        {new Date(Number(f.mes.slice(0, 4)), Number(f.mes.slice(5, 7)) - 1, 1).toLocaleDateString('es-CL', { month: 'long', year: 'numeric' })}
                      </td>
                      <td>{formatNum(f.vigentes)}</td>
                      <td className={f.anuladas ? 'text-red-600' : 'text-slate-300'}>{f.anuladas || '—'}</td>
                      <td>{formatCLP(f.bruto)}</td><td>{formatCLP(f.retencion)}</td>
                      <td className="text-slate-900">{formatCLP(f.liquido)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-[#efe8dd] font-semibold text-slate-900">
                  <tr className="[&>td]:px-5 [&>td]:py-3 [&>td]:text-right [&>td]:tabular-nums">
                    <td className="!text-left">Totales</td>
                    <td>{formatNum(resumen.tot.vigentes)}</td><td>{formatNum(resumen.tot.anuladas)}</td>
                    <td>{formatCLP(resumen.tot.bruto)}</td><td>{formatCLP(resumen.tot.retencion)}</td><td>{formatCLP(resumen.tot.liquido)}</td>
                  </tr>
                </tfoot>
              </table>
              <p className="px-5 py-3 border-t border-[#efe8dd] text-[12px] text-slate-500">
                Los montos no consideran las boletas anuladas, igual que el informe anual del SII.
              </p>
            </div>
          )}
        </div>
      ) : (
      <div className="bg-white rounded-xl border border-[#efe8dd] overflow-hidden">
        {isLoading ? (
          <div className="p-16 flex flex-col items-center justify-center">
            <Loader2 className="h-8 w-8 text-emerald-600 animate-spin mb-3" />
            <span className="text-sm text-slate-500">Cargando boletas…</span>
          </div>
        ) : error ? (
          <div className="p-5"><ErrorReporte error={error} /></div>
        ) : !visibles.length ? (
          <div className="p-16 text-center">
            <h4 className="text-base font-medium text-slate-900">No hay nada que mostrar</h4>
            <p className="text-slate-500 text-sm mt-1">
              {delPeriodo.length
                ? <>Hay {delPeriodo.length} boletas en el período, pero el filtro las oculta. <button onClick={() => setFiltro('todos')} className="text-emerald-600 underline">Ver todas</button></>
                : 'No hay boletas de honorarios en este período. Usa «Extraer del SII» para traerlas.'}
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="tarjetas w-full text-left text-sm text-slate-600 min-w-[860px]">
                <thead className="border-b border-[#efe8dd] text-[13px] text-slate-500">
                  <tr className="[&>th]:px-5 [&>th]:py-3 [&>th]:font-medium">
                    <th>Fecha</th><th>N°</th><th>Prestador</th><th>Estado</th>
                    <th className="!text-right">Bruto</th><th className="!text-right">Retención</th><th className="!text-right">Líquido</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f3ede3]">
                  {filas.map((b) => (
                    <tr key={b.id} className={`[&>td]:px-5 [&>td]:py-2.5 ${b.anulada ? 'text-slate-400' : ''}`}>
                      <td className="font-mono text-[13px] tabular-nums">{formatFecha(b.fecha)}</td>
                      <td className="tabular-nums text-slate-900">{b.folio}<span className="block text-xs text-slate-400">{b.tipo}</span></td>
                      <td>
                        <span className={b.anulada ? 'line-through' : 'text-slate-900'}>{b.nombre}</span>
                        <span className="block text-[12px] text-slate-400 tabular-nums">{mostrarRut(b.rut)}</span>
                      </td>
                      <td className="text-[13px]">
                        {b.anulada ? <span className="text-red-600">Anulada</span>
                          : b.numeroAsiento ? <span className="text-emerald-700">Asiento N° {b.numeroAsiento}</span>
                          : <span>Pendiente</span>}
                      </td>
                      <td className="text-right tabular-nums">{formatCLP(b.bruto)}</td>
                      <td className="text-right tabular-nums">{formatCLP(b.retencion)}</td>
                      <td className="text-right tabular-nums text-slate-900">{formatCLP(b.liquido)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between px-5 py-3 border-t border-[#efe8dd] text-[13px] text-slate-500">
              <span>{(pagina - 1) * POR_PAGINA + 1}–{Math.min(pagina * POR_PAGINA, visibles.length)} de {visibles.length}</span>
              <div className="flex items-center gap-2">
                <Button variant="outline" disabled={pagina <= 1} onClick={() => setPagina((p) => p - 1)} className="h-8 px-3 text-[13px]">Anterior</Button>
                <span>Página {pagina} de {totalPaginas}</span>
                <Button variant="outline" disabled={pagina >= totalPaginas} onClick={() => setPagina((p) => p + 1)} className="h-8 px-3 text-[13px]">Siguiente</Button>
              </div>
            </div>
          </>
        )}
      </div>
      )}

      <SyncSIIModal isOpen={modalSii} setIsOpen={setModalSii} extraccion={extraccion}
        empresaNombre={empresaNombre} empresaId={empresaId} sid={user?.sessionId} esAdmin={user?.rol === 'Administrador'} />
    </div>
  );
};

export default HonorariosRecibidos;
