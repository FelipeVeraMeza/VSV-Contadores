// ---------------------------------------------------------------------------
// CONTABILIDAD → DASHBOARD · 10-12-2026
// ---------------------------------------------------------------------------
// La portada del módulo. Responde de un vistazo «¿qué me falta contabilizar de
// esta empresa?» y deja hacerlo todo de una vez, sin entrar a Compras y a
// Ventas por separado.
//
// «CONTABILIZAR TODO» NO CONTABILIZA DESDE ACÁ. Abre el mismo panel de
// Compras/Ventas (MovimientosContables) con el período ya puesto. Ese panel es
// el que revisa las cuentas antes de apretar —el semáforo de la cuenta de gasto,
// las compras sin cuenta conocida que quedan fuera, las notas sin documento
// afectado—, y duplicar esa lógica acá sería tener dos formas de contabilizar
// que tarde o temprano dejan asientos distintos para el mismo documento.
//
// Qué cuenta como pendiente:
//   · Ventas y compras sin comprobante (misma regla que la lista: la clave
//     completa del documento, no el folio suelto).
//   · Planillas de gastos menores por revisar: esas se autorizan una por una,
//     porque cada gasto trae su cuenta propuesta y hay que mirarla.
// Recaudaciones y pagos NO aparecen como pendientes: se contabilizan en el
// mismo acto de registrarlos (utils/caja.js), nunca quedan sin asiento.
// ---------------------------------------------------------------------------
import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  FileCheck, CheckCircle2, Loader2, ArrowRight, AlertCircle, TrendingUp, ShoppingCart, Receipt, Users,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/use-toast';
import { useAuth } from '@/hooks/useAuth';
import { useExtraccionSii } from '@/hooks/useExtraccionSii';
import BotonExtraerSii from '@/components/contabilidad/BotonExtraerSii';
import SyncSIIModal from '@/components/contabilidad/modals/SyncSIIModal';
import { useReporte } from '@/components/contabilidad/reporteria/comunes';
import { fetchWithAuth } from '@/services/apiClient';
import { obtenerHistorialBunker, obtenerComprasBunker } from '@/services/dteConsultasService';
import { listarGastosMenoresApi } from '@/services/gastosMenoresService';
import {
  claveDeDocumento, claveDeComprobante, calcularMontos, esNota, esNotaCredito, documentoEnRango, mesSii,
} from '@/lib/documento';

const formatCLP = (v) => new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', minimumFractionDigits: 0 }).format(v || 0);
const formatNum = (n) => new Intl.NumberFormat('es-CL').format(Number(n) || 0);
const MESES_CORTO = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const MESES_LARGO = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const mesCorto = (p) => `${MESES_CORTO[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`;
const fechaEnPalabras = (iso) => {
  const [a, m, d] = String(iso || '').slice(0, 10).split('-').map(Number);
  return a && m && d ? `${d} de ${MESES_LARGO[m - 1]} de ${a}` : '';
};
const ultimoDia = (p) => {
  const [a, m] = p.split('-').map(Number);
  return `${p}-${String(new Date(a, m, 0).getDate()).padStart(2, '0')}`;
};
// Una nota de crédito resta, igual que en la cabecera de la lista.
const montoConSigno = (d) => (esNotaCredito(d.tipo_dte) ? -1 : 1) * calcularMontos(d).total;

const BOTON = 'h-9 rounded-lg px-3.5 text-sm font-medium disabled:opacity-50';

const Tile = ({ titulo, valor, detalle, tono = 'text-slate-900' }) => (
  <div className="bg-white border border-[#efe8dd] rounded-xl px-4 py-3">
    <p className="text-[13px] text-slate-500">{titulo}</p>
    <p className={`text-2xl font-semibold tabular-nums mt-0.5 ${tono}`}>{valor}</p>
    {detalle && <p className="text-xs text-slate-400 mt-0.5">{detalle}</p>}
  </div>
);

const Avance = ({ hechos, total }) => {
  if (!total) return <span className="block text-right text-slate-300">—</span>;
  const pct = Math.floor((hechos / total) * 100);
  return (
    <div className="flex items-center gap-2 justify-end">
      <div className="h-1.5 w-20 rounded-full bg-slate-100 overflow-hidden">
        <div className={`h-full ${pct === 100 ? 'bg-emerald-500' : 'bg-amber-400'}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs tabular-nums text-slate-500 w-9 text-right">{pct}%</span>
    </div>
  );
};

// TODO ES DE LA EMPRESA ELEGIDA ARRIBA. Contabilidad no abre sin una (ver
// Contabilidad.jsx), y cada consulta va con `empresaId`: con un cliente, sus
// ventas y compras; con la principal, los libros propios de la firma (el
// servidor elige el libro, dteConsulta.controllers.js). El nombre se repite en
// el aviso y en el botón para que nadie contabilice creyendo que es otra.
export default function DashboardContabilidad({ empresaId, empresaNombre = '', rango }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const sessionId = user?.sessionId;
  const activo = !!sessionId && !!empresaId;

  const { data: ventas, isLoading: cargandoV } = useQuery({
    queryKey: ['dash-contab-ventas', empresaId],
    queryFn: async () => { const r = await obtenerHistorialBunker(empresaId, sessionId); return r.ok ? (r.documentos || []) : []; },
    enabled: activo,
  });
  const { data: compras, isLoading: cargandoC } = useQuery({
    queryKey: ['dash-contab-compras', empresaId],
    queryFn: async () => { const r = await obtenerComprasBunker(empresaId, sessionId); return r.ok ? (r.documentos || []) : []; },
    enabled: activo,
  });
  // Misma clave y misma forma que en MovimientosContables: comparten la caché,
  // así que al contabilizar allá esto se entera solo.
  const { data: dataComp, isLoading: cargandoComp } = useQuery({
    queryKey: ['comprobantes', empresaId],
    queryFn: async () => {
      const res = await fetchWithAuth(`/accounting/comprobantes?empresaId=${empresaId}`, sessionId);
      if (!res.ok) return { comprobantes: [] };
      return res.json();
    },
    enabled: activo,
  });
  const { data: gastos } = useQuery({
    queryKey: ['dash-contab-gastos-menores', empresaId],
    queryFn: async () => {
      const res = await listarGastosMenoresApi(sessionId, empresaId, 'pendiente');
      const d = await res.json().catch(() => ({}));
      return d?.success ? (d.envios || []) : null;
    },
    enabled: activo,
  });

  // Boletas de honorarios recibidas: la misma consulta de su pantalla.
  const { data: dataHon } = useReporte('honorarios', empresaId, rango);
  const honorarios = useMemo(() => {
    const vigentes = (dataHon?.boletas || []).filter(b => !b.anulada
      && (!rango?.desde || b.fecha >= rango.desde) && (!rango?.hasta || b.fecha <= rango.hasta));
    const faltan = vigentes.filter(b => !b.numeroAsiento);
    return { total: vigentes.length, hechos: vigentes.length - faltan.length, pendientes: faltan.length, montoPendiente: faltan.reduce((s, b) => s + (Number(b.bruto) || 0), 0) };
  }, [dataHon, rango]);

  // «Extraer del SII»: el mismo botón y la misma ventana de Compras, Ventas y
  // Honorarios (23-12-2026). Antes acá había que irse a Compras para extraer.
  const qc = useQueryClient();
  const [modalSii, setModalSii] = useState(false);
  const extraccion = useExtraccionSii({
    empresaId, sessionId,
    alTerminar: (r) => {
      for (const k of ['dash-contab-ventas', 'dash-contab-compras']) qc.invalidateQueries({ queryKey: [k, empresaId] });
      qc.invalidateQueries({ queryKey: ['reporteria'] });
      if (modalSii) return;
      toast(r.ok
        ? { title: 'Extracción del SII lista', description: `${r.compras} compras y ${r.ventas} ventas nuevas.` }
        : { variant: 'destructive', title: 'La extracción del SII no terminó', description: r.error });
    },
  });

  const cargando = cargandoV || cargandoC || cargandoComp;

  const resumen = useMemo(() => {
    const hechos = new Set((dataComp?.comprobantes || [])
      .filter(c => c.folio !== null && c.folio !== undefined)
      .map(claveDeComprobante));
    const { desde, hasta } = rango || {};
    // El MES DEL SII, no la fecha de emisión: la misma regla de Compras, Ventas y
    // el panel de todas. Con la de emisión, una factura de octubre registrada en
    // noviembre salía en un mes acá y en otro allá.
    const dentro = (d) => documentoEnRango(d, desde, hasta);
    const porMes = {};
    const clase = (docs, tipo) => {
      const r = { total: 0, hechos: 0, pendientes: 0, montoPendiente: 0, notasPendientes: 0 };
      for (const d of (docs || []).filter(dentro)) {
        r.total++;
        if (hechos.has(claveDeDocumento(d, tipo))) { r.hechos++; continue; }
        r.pendientes++;
        r.montoPendiente += montoConSigno(d);
        if (esNota(d.tipo_dte)) r.notasPendientes++;
        const p = mesSii(d);
        if (!p) continue;
        porMes[p] ??= { ventas: 0, compras: 0, monto: 0 };
        porMes[p][tipo]++;
        porMes[p].monto += montoConSigno(d);
      }
      return r;
    };
    const v = clase(ventas, 'ventas');
    const c = clase(compras, 'compras');
    const meses = Object.entries(porMes)
      .map(([p, x]) => ({ periodo: p, ...x, total: x.ventas + x.compras }))
      .sort((a, b) => b.periodo.localeCompare(a.periodo));
    return { v, c, meses };
  }, [ventas, compras, dataComp, rango]);

  const { v, c, meses } = resumen;
  const pendientes = v.pendientes + c.pendientes;
  const totalDocs = v.total + c.total;
  const hechosDocs = v.hechos + c.hechos;
  const planillas = gastos || [];
  const gastosPorRevisar = planillas.reduce((s, e) => s + (Number(e.cantidad) || 0), 0);
  const notas = v.notasPendientes + c.notasPendientes;

  // Abre el panel de Compras/Ventas con este período. El panel es el que revisa
  // y contabiliza; acá solo se elige qué tramo.
  const contabilizar = (desde, hasta) =>
    navigate(`/contabilidad?sub=compras&contabilizar=1&desde=${desde}&hasta=${hasta}&empresa=${encodeURIComponent(empresaId)}`);

  if (cargando) {
    return (
      <div className="h-[40dvh] flex items-center justify-center text-slate-400 text-sm gap-2">
        <Loader2 className="h-4 w-4 animate-spin" /> Revisando qué falta contabilizar…
      </div>
    );
  }

  const filas = [
    { id: 'ventas', nombre: 'Ventas', icon: TrendingUp, r: v },
    { id: 'compras', nombre: 'Compras', icon: ShoppingCart, r: c },
    { id: 'honorarios', nombre: 'Honorarios', icon: Users, r: honorarios },
  ];

  return (
    <div className="space-y-5">
      {/* LA ACCIÓN. Una sola, fuerte, y diciendo exactamente qué abarca. */}
      <div className={`rounded-xl border px-5 py-4 flex flex-col md:flex-row md:items-center md:justify-between gap-4 ${
        pendientes || !totalDocs ? 'bg-white border-[#efe8dd]' : 'bg-emerald-50/60 border-emerald-200'}`}>
        <div className="flex items-start gap-3 min-w-0">
          {pendientes ? <FileCheck className="h-5 w-5 text-emerald-700 mt-0.5 shrink-0" />
            : !totalDocs ? <AlertCircle className="h-5 w-5 text-slate-400 mt-0.5 shrink-0" />
            : <CheckCircle2 className="h-5 w-5 text-emerald-600 mt-0.5 shrink-0" />}
          <div className="min-w-0">
            {pendientes ? (
              <>
                <p className="text-[15px] text-slate-900">
                  {empresaNombre ? <><b>{empresaNombre}</b> tiene </> : 'Faltan '}
                  <b>{formatNum(pendientes)}</b> documento{pendientes !== 1 ? 's' : ''} sin contabilizar
                  {' '}<span className="text-slate-500">({formatNum(v.pendientes)} ventas · {formatNum(c.pendientes)} compras)</span>
                </p>
                <p className="text-[13px] text-slate-500 mt-0.5">
                  Del {fechaEnPalabras(rango?.desde)} al {fechaEnPalabras(rango?.hasta)}. Antes de guardar se revisa la cuenta de cada asiento.
                </p>
              </>
            ) : !totalDocs ? (
              // Sin documentos no es «al día»: puede que nunca se haya extraído.
              <>
                <p className="text-[15px] text-slate-900">{empresaNombre ? <><b>{empresaNombre}</b> no tiene ventas ni compras en este período</> : 'No hay ventas ni compras en este período'}</p>
                <p className="text-[13px] text-slate-500 mt-0.5">
                  Del {fechaEnPalabras(rango?.desde)} al {fechaEnPalabras(rango?.hasta)}. Cambia las fechas de arriba o aprieta «Extraer del SII».
                </p>
              </>
            ) : (
              <>
                <p className="text-[15px] text-slate-900">{empresaNombre ? <><b>{empresaNombre}</b>: ventas y compras al día</> : 'Ventas y compras al día'}</p>
                <p className="text-[13px] text-slate-500 mt-0.5">
                  No queda nada sin contabilizar del {fechaEnPalabras(rango?.desde)} al {fechaEnPalabras(rango?.hasta)}.
                </p>
              </>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0 max-w-full">
        <BotonExtraerSii enCurso={extraccion.enCurso} porcentaje={extraccion.avance?.porcentaje} onClick={() => setModalSii(true)} />
        <Button onClick={() => contabilizar(rango.desde, rango.hasta)} disabled={!pendientes || !rango?.desde || !rango?.hasta}
          title={empresaNombre ? `Contabilizar lo pendiente de ${empresaNombre}` : undefined}
          className={`${BOTON} h-10 px-4 shrink-0 bg-emerald-600 text-white hover:bg-emerald-700 max-w-full`}>
          <FileCheck className="h-4 w-4 mr-2 shrink-0" />
          <span className="truncate">Contabilizar todo{empresaNombre ? ` de ${empresaNombre.length > 28 ? `${empresaNombre.slice(0, 26)}…` : empresaNombre}` : ''}</span>
        </Button>
        </div>
      </div>

      {/* Cifras */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Tile titulo="Pendientes" valor={formatNum(pendientes)}
          tono={pendientes ? 'text-amber-700' : 'text-slate-900'}
          detalle={pendientes ? `${formatCLP(v.montoPendiente + c.montoPendiente)} en total` : 'Nada por hacer'} />
        <Tile titulo="Contabilizados" valor={formatNum(hechosDocs)}
          detalle={totalDocs ? `${Math.round((hechosDocs / totalDocs) * 100)}% de ${formatNum(totalDocs)} del período` : 'Sin documentos en el período'} />
        <Tile titulo="Notas por asociar" valor={formatNum(notas)}
          tono={notas ? 'text-amber-700' : 'text-slate-900'}
          detalle="Crédito o débito pendientes: piden el documento que afectan" />
        <Tile titulo="Gastos menores por revisar" valor={gastos === null ? '—' : formatNum(gastosPorRevisar)}
          tono={gastosPorRevisar ? 'text-amber-700' : 'text-slate-900'}
          detalle={gastos === null ? 'No se pudieron leer' : `${formatNum(planillas.length)} planilla${planillas.length !== 1 ? 's' : ''} del cliente`} />
      </div>

      {/* Por módulo */}
      <div className="bg-white border border-[#efe8dd] rounded-xl overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#efe8dd] text-sm font-medium text-slate-700">Por módulo</div>
        <table className="tarjetas w-full text-sm">
          <thead>
            <tr className="text-xs text-slate-400 border-b border-[#f5f0e8]">
              <th className="text-left font-normal px-4 py-2">Módulo</th>
              <th className="text-right font-normal px-3 py-2">Documentos</th>
              <th className="text-right font-normal px-3 py-2">Contabilizados</th>
              <th className="text-right font-normal px-3 py-2">Pendientes</th>
              <th className="text-right font-normal px-3 py-2 hidden md:table-cell">Monto pendiente</th>
              <th className="text-right font-normal px-3 py-2 hidden sm:table-cell">Avance</th>
              <th className="px-4 py-2" />
            </tr>
          </thead>
          <tbody>
            {filas.map(({ id, nombre, icon: Icon, r }) => (
              <tr key={id} className="border-b border-[#f5f0e8] hover:bg-slate-50/60">
                <td className="px-4 py-2.5"><span className="flex items-center gap-2 text-slate-800"><Icon className="h-4 w-4 text-slate-400" />{nombre}</span></td>
                <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">{formatNum(r.total)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">{formatNum(r.hechos)}</td>
                <td className={`px-3 py-2.5 text-right tabular-nums ${r.pendientes ? 'text-amber-700 font-medium' : 'text-slate-400'}`}>{formatNum(r.pendientes)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums text-slate-600 hidden md:table-cell">{r.pendientes ? formatCLP(r.montoPendiente) : '—'}</td>
                <td className="px-3 py-2.5 hidden sm:table-cell"><Avance hechos={r.hechos} total={r.total} /></td>
                <td className="px-4 py-2.5 text-right">
                  <button onClick={() => navigate(`/contabilidad?sub=${id}`)} className="text-xs text-slate-500 hover:text-emerald-700 inline-flex items-center gap-1">
                    Abrir <ArrowRight className="h-3 w-3" />
                  </button>
                </td>
              </tr>
            ))}
            <tr className="hover:bg-slate-50/60">
              <td className="px-4 py-2.5"><span className="flex items-center gap-2 text-slate-800"><Receipt className="h-4 w-4 text-slate-400" />Gastos menores</span></td>
              <td className="px-3 py-2.5 text-right text-xs text-slate-400" colSpan={2}>se autorizan planilla por planilla</td>
              <td className={`px-3 py-2.5 text-right tabular-nums ${gastosPorRevisar ? 'text-amber-700 font-medium' : 'text-slate-400'}`}>{gastos === null ? '—' : formatNum(gastosPorRevisar)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums text-slate-600 hidden md:table-cell">
                {gastosPorRevisar ? formatCLP(planillas.reduce((s, e) => s + (Number(e.total) || 0), 0)) : '—'}
              </td>
              <td className="hidden sm:table-cell" />
              <td className="px-4 py-2.5 text-right">
                <button onClick={() => navigate('/contabilidad?sub=gastos-menores')} className="text-xs text-slate-500 hover:text-emerald-700 inline-flex items-center gap-1">
                  {gastosPorRevisar ? 'Revisar' : 'Abrir'} <ArrowRight className="h-3 w-3" />
                </button>
              </td>
            </tr>
          </tbody>
        </table>
        <p className="px-4 py-2 text-xs text-slate-400 border-t border-[#f5f0e8]">
          Recaudaciones y pagos no aparecen: se contabilizan al registrarlos. Las boletas de honorarios se contabilizan en Honorarios.
        </p>
      </div>

      {/* Por mes: para ir de a un mes cuando «todo» es demasiado. */}
      {meses.length > 0 && (
        <div className="bg-white border border-[#efe8dd] rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#efe8dd] text-sm font-medium text-slate-700 flex items-center justify-between">
            <span>Pendientes por mes</span>
            <span className="text-xs font-normal text-slate-400">{meses.length} mes{meses.length !== 1 ? 'es' : ''} con documentos sin contabilizar</span>
          </div>
          <table className="tarjetas w-full text-sm">
            <thead>
              <tr className="text-xs text-slate-400 border-b border-[#f5f0e8]">
                <th className="text-left font-normal px-4 py-2">Mes</th>
                <th className="text-right font-normal px-3 py-2">Ventas</th>
                <th className="text-right font-normal px-3 py-2">Compras</th>
                <th className="text-right font-normal px-3 py-2">Total</th>
                <th className="text-right font-normal px-3 py-2 hidden md:table-cell">Monto</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {meses.map(m => (
                <tr key={m.periodo} className="border-b border-[#f5f0e8] last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-2 text-slate-800">{mesCorto(m.periodo)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-600">{m.ventas || '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-600">{m.compras || '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-900 font-medium">{m.total}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-600 hidden md:table-cell">{formatCLP(m.monto)}</td>
                  <td className="px-4 py-2 text-right">
                    {/* El mes completo, recortado al período de arriba para no
                        tomar días que el filtro dejó fuera. */}
                    <button
                      onClick={() => {
                        const d = `${m.periodo}-01`, h = ultimoDia(m.periodo);
                        contabilizar(rango?.desde && rango.desde > d ? rango.desde : d, rango?.hasta && rango.hasta < h ? rango.hasta : h);
                      }}
                      className="text-xs text-emerald-700 hover:text-emerald-800 inline-flex items-center gap-1">
                      Contabilizar <ArrowRight className="h-3 w-3" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <SyncSIIModal isOpen={modalSii} setIsOpen={setModalSii} extraccion={extraccion}
        empresaNombre={empresaNombre} empresaId={empresaId} sid={sessionId} esAdmin={user?.rol === 'Administrador'} />
    </div>
  );
}
