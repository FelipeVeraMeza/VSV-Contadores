import React, { useState, useMemo } from 'react';
import { Plus, Loader2, Trash2, Copy, ChevronRight, Search } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/hooks/useAuth';
import { fetchWithAuth } from '@/services/apiClient';
import { toast } from '@/components/ui/use-toast';
import NuevoAsientoModal, { TIPOS_COMPROBANTE } from '@/components/contabilidad/modals/NuevoAsientoModal';

// COMPROBANTES · 10-12-2026, pedido por Felipe en la reunión con Víctor:
// «faltan los movimientos contables: ingresos, egresos y traspasos».
//
// Es el lugar para los asientos que NO nacen de un documento del SII ni de la
// caja: aportes de capital, préstamos, provisiones, depreciación,
// reclasificaciones. Por defecto muestra solo esos (los hechos a mano); con
// «Todos los orígenes» se ven también los de compras, ventas y caja, que se
// siguen corrigiendo desde su propia pantalla.
//
// Comparte la consulta con Centralización (`comprobantes-libro`): guardar
// acá refresca allá, y al revés.

const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
const fechaCorta = (f) => {
  const s = String(f || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)}` : '—';
};

// Un asiento es manual si se marcó así, o si es de los antiguos sin clase ni
// folio (antes de julio no se guardaba la clase).
const esManual = (c) => c.clase === 'manual' || (!c.clase && !c.folio);

const ORIGEN = {
  manual: 'Manual', compra: 'Compra', venta: 'Venta', honorario: 'Honorario', caja: 'Caja',
  conciliacion: 'Conciliación', auxiliar: 'Libro auxiliar', remuneraciones: 'Remuneraciones',
};

const COLOR_TIPO = {
  INGRESO: 'text-emerald-700 bg-emerald-50 border-emerald-200',
  EGRESO: 'text-red-700 bg-red-50 border-red-200',
  TRASPASO: 'text-blue-700 bg-blue-50 border-blue-200',
};

const ESTADO = {
  Contabilizado: { label: 'Por revisar', cls: 'text-slate-600' },
  Aprobado: { label: 'Aprobado', cls: 'text-emerald-700' },
  Rechazado: { label: 'Devuelto', cls: 'text-red-700' },
};

const ComprobantesManuales = ({ empresaId, rango }) => {
  const { user, selectedCompany } = useAuth();
  const queryClient = useQueryClient();
  const empresaNombre = selectedCompany?.razon_social || selectedCompany?.razonSocial || '';

  const [filtroTipo, setFiltroTipo] = useState('todos');
  const [todosOrigenes, setTodosOrigenes] = useState(false);
  const [busqueda, setBusqueda] = useState('');
  const [abierto, setAbierto] = useState(() => new Set());
  const [modal, setModal] = useState({ open: false, tipo: 'ingreso', base: null });
  const [borrando, setBorrando] = useState(null);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['comprobantes-libro', empresaId],
    queryFn: async () => {
      const res = await fetchWithAuth(`/accounting/comprobantes?empresaId=${empresaId}`, user.sessionId);
      if (!res.ok) throw new Error('No se pudieron cargar los comprobantes.');
      return res.json();
    },
    enabled: !!user?.sessionId && !!empresaId,
  });

  // Período (rango global) + origen. El tipo va aparte para poder contar.
  const delPeriodo = useMemo(() => (data?.comprobantes || []).filter(c => {
    const f = String(c.fecha || '').slice(0, 10);
    if (rango?.desde && f < rango.desde) return false;
    if (rango?.hasta && f > rango.hasta) return false;
    return todosOrigenes || esManual(c);
  }), [data, rango, todosOrigenes]);

  const conteo = useMemo(() => delPeriodo.reduce((acc, c) => {
    const t = String(c.tipo || '').toUpperCase();
    acc[t] = (acc[t] || 0) + 1;
    return acc;
  }, {}), [delPeriodo]);

  const lista = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return delPeriodo
      .filter(c => filtroTipo === 'todos' || String(c.tipo || '').toUpperCase() === filtroTipo.toUpperCase())
      .filter(c => !q
        || String(c.glosa || '').toLowerCase().includes(q)
        || String(c.numero_comprobante || '').includes(q)
        || (c.lineas || []).some(l => String(l.cuenta_codigo || '').includes(q)
          || String(l.descripcion || '').toLowerCase().includes(q)))
      .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha))
        || (Number(b.numero_comprobante) || 0) - (Number(a.numero_comprobante) || 0));
  }, [delPeriodo, filtroTipo, busqueda]);

  const totalLista = useMemo(
    () => lista.reduce((s, c) => s + (c.lineas || []).reduce((x, l) => x + (Number(l.debe) || 0), 0), 0),
    [lista]);

  const refrescar = () => {
    queryClient.invalidateQueries({ queryKey: ['comprobantes-libro'] });
    queryClient.invalidateQueries({ queryKey: ['comprobantes'] });
  };

  const abrirNuevo = (base = null) => setModal({
    open: true,
    base,
    tipo: filtroTipo !== 'todos' ? filtroTipo : 'ingreso',
  });

  const eliminar = async (c) => {
    if (!window.confirm(`¿Eliminar el comprobante N° ${c.numero_comprobante} «${c.glosa}»? No se puede deshacer.`)) return;
    setBorrando(c.id);
    try {
      const res = await fetchWithAuth(`/accounting/comprobantes/${c.id}`, user.sessionId, { method: 'DELETE' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.message || 'No se pudo eliminar.');
      toast({ title: `Comprobante N° ${c.numero_comprobante} eliminado` });
      refrescar();
    } catch (e) {
      toast({ variant: 'destructive', title: 'No se eliminó', description: e.message });
    } finally {
      setBorrando(null);
    }
  };

  const alternar = (id) => setAbierto(prev => {
    const n = new Set(prev);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  const chip = (activo) => `h-8 px-3 whitespace-nowrap whitespace-nowrap rounded-md text-sm border transition-colors ${
    activo ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`;

  return (
    <div className="space-y-3">
      {/* Barra: tipo · origen · búsqueda · nuevo */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="fila-desliza flex items-center gap-1.5">
          <button className={chip(filtroTipo === 'todos')} onClick={() => setFiltroTipo('todos')}>
            Todos <span className="opacity-60 ml-1">{delPeriodo.length}</span>
          </button>
          {TIPOS_COMPROBANTE.map(t => (
            <button key={t.value} className={chip(filtroTipo === t.value)} onClick={() => setFiltroTipo(t.value)}>
              {t.label}s <span className="opacity-60 ml-1">{conteo[t.value.toUpperCase()] || 0}</span>
            </button>
          ))}
        </div>

        <label className="flex items-center gap-1.5 text-sm text-slate-600 ml-1 cursor-pointer select-none">
          <input type="checkbox" checked={todosOrigenes} onChange={e => setTodosOrigenes(e.target.checked)}
            className="h-3.5 w-3.5 accent-slate-900" />
          Incluir los de compras, ventas y caja
        </label>

        <div className="relative w-full md:w-auto md:ml-auto">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input value={busqueda} onChange={e => setBusqueda(e.target.value)} placeholder="Glosa, N° o cuenta"
            className="h-8 w-full md:w-56 pl-8 pr-2 rounded-md border border-slate-200 text-sm focus:outline-none focus:border-slate-400" />
        </div>
        <button onClick={() => abrirNuevo()}
          className="h-8 px-3 rounded-md bg-emerald-600 text-white text-sm flex items-center gap-1.5 hover:bg-emerald-700">
          <Plus className="h-4 w-4" /> Nuevo comprobante
        </button>
      </div>

      {/* Tabla */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <div className="grid min-w-[840px] grid-cols-[20px_64px_92px_84px_1fr_110px_120px_100px_64px] gap-2 px-3 py-2 bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
          <span /><span>N°</span><span>Fecha</span><span>Tipo</span><span>Glosa</span>
          <span>Origen</span><span className="text-right">Monto</span><span>Revisión</span><span />
        </div>

        {isLoading ? (
          <div className="py-10 flex items-center justify-center gap-2 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" /> Cargando comprobantes…
          </div>
        ) : isError ? (
          <div className="py-10 text-center text-sm text-red-600">No se pudieron cargar los comprobantes. Recarga la página.</div>
        ) : lista.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-sm text-slate-700">
              {delPeriodo.length === 0
                ? `No hay comprobantes ${todosOrigenes ? '' : 'manuales '}entre el ${fechaCorta(rango?.desde)} y el ${fechaCorta(rango?.hasta)}.`
                : 'Ningún comprobante calza con el filtro.'}
            </p>
            <button onClick={() => abrirNuevo()} className="mt-2 text-sm text-blue-700 hover:underline">
              Crear un comprobante
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {lista.map(c => {
              const lineas = c.lineas || [];
              const monto = lineas.reduce((s, l) => s + (Number(l.debe) || 0), 0);
              const tipo = String(c.tipo || '').toUpperCase();
              const manual = esManual(c);
              const est = ESTADO[c.estado] || ESTADO.Contabilizado;
              const exp = abierto.has(c.id);
              return (
                <div key={c.id}>
                  <div onClick={() => alternar(c.id)}
                    className="grid min-w-[840px] grid-cols-[20px_64px_92px_84px_1fr_110px_120px_100px_64px] gap-2 px-3 py-1.5 items-center text-sm hover:bg-slate-50 cursor-pointer group">
                    <ChevronRight className={`h-3.5 w-3.5 text-slate-400 transition-transform ${exp ? 'rotate-90' : ''}`} />
                    <span className="font-mono text-xs text-slate-500">{c.numero_comprobante}</span>
                    <span className="text-slate-600 tabular-nums">{fechaCorta(c.fecha)}</span>
                    <span className={`text-xs px-1.5 py-0.5 rounded border w-fit capitalize ${COLOR_TIPO[tipo] || COLOR_TIPO.TRASPASO}`}>
                      {tipo.toLowerCase()}
                    </span>
                    <span className="text-slate-800 truncate" title={c.glosa}>{c.glosa}</span>
                    <span className="text-slate-500 text-xs">{ORIGEN[c.clase] || (manual ? 'Manual' : c.clase || '—')}</span>
                    <span className="text-right font-mono tabular-nums text-slate-900">{clp(monto)}</span>
                    <span className={`text-xs ${est.cls}`}
                      title={c.estado === 'Rechazado' && c.motivo_rechazo ? `Motivo: ${c.motivo_rechazo}` : (c.aprobado_por ? `Por ${c.aprobado_por}` : '')}>
                      {est.label}
                    </span>
                    <div className="flex items-center justify-end gap-0.5 opacity-0 group-hover:opacity-100" onClick={e => e.stopPropagation()}>
                      <button onClick={() => abrirNuevo(c)} title="Duplicar (por ejemplo, para el mes siguiente)"
                        className="h-7 w-7 flex items-center justify-center rounded text-slate-500 hover:bg-slate-100 hover:text-slate-900">
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      {/* Solo los manuales se borran acá: los de un documento o
                          de la caja se deshacen desde su pantalla (el servidor
                          también lo impide para caja, auxiliares y sueldos). */}
                      {manual && c.estado !== 'Aprobado' && (
                        <button onClick={() => eliminar(c)} disabled={borrando === c.id} title="Eliminar"
                          className="h-7 w-7 flex items-center justify-center rounded text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-40">
                          {borrando === c.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                        </button>
                      )}
                    </div>
                  </div>

                  {exp && (
                    <div className="bg-slate-50/60 border-t border-slate-100 pl-[112px] pr-[84px] py-2">
                      {c.estado === 'Rechazado' && c.motivo_rechazo && (
                        <p className="text-xs text-red-700 mb-1.5">
                          Devuelto por {c.aprobado_por || 'alguien'}: {c.motivo_rechazo}
                        </p>
                      )}
                      {lineas.map((l, i) => (
                        <div key={l.id || i} className="grid grid-cols-2 [&>:first-child]:col-span-2 sm:[&>:first-child]:col-span-1 sm:grid-cols-[1fr_120px_120px] gap-2 py-0.5 text-xs">
                          <span className="truncate">
                            <span className="font-mono text-slate-500 mr-2">{l.cuenta_codigo}</span>
                            <span className="text-slate-700">{l.descripcion}</span>
                          </span>
                          <span className="text-right font-mono tabular-nums text-slate-800">{Number(l.debe) > 0 ? clp(l.debe) : ''}</span>
                          <span className="text-right font-mono tabular-nums text-slate-800">{Number(l.haber) > 0 ? clp(l.haber) : ''}</span>
                        </div>
                      ))}
                      <p className="text-xs text-slate-400 mt-1">
                        Contabilizó {c.contabilizado_por || '—'}
                        {c.aprobado_por && c.estado === 'Aprobado' ? ` · aprobó ${c.aprobado_por}` : ''}
                        {c.estado !== 'Aprobado' ? ' · se aprueba o devuelve en Centralización' : ''}
                      </p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {lista.length > 0 && (
          <div className="flex items-center justify-between px-3 py-2 border-t border-slate-200 bg-slate-50 text-xs text-slate-500">
            <span>{lista.length} comprobante{lista.length === 1 ? '' : 's'}</span>
            <span>Total debe <span className="font-mono tabular-nums text-slate-900 ml-1">{clp(totalLista)}</span></span>
          </div>
        )}
      </div>

      <NuevoAsientoModal
        isOpen={modal.open}
        setIsOpen={(v) => setModal(m => ({ ...m, open: v }))}
        empresaId={empresaId}
        empresaNombre={empresaNombre}
        tipoInicial={modal.tipo}
        base={modal.base}
        onGuardadoExitoso={refrescar}
      />
    </div>
  );
};

export default ComprobantesManuales;
