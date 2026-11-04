import React, { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import {
  useReporte, Cargando, ErrorReporte, Panel, Kpi, Tabla, Pestanas, Buscador, BotonExcel, CuadreMayor, useFiltro,
  exportarExcel, formatCLP, formatFecha, mostrarRut,
} from './comunes';

const ESTADO = {
  pendiente: 'bg-amber-50 text-amber-800 border-amber-200',
  parcial: 'bg-sky-50 text-sky-800 border-sky-200',
  'a favor': 'bg-violet-50 text-violet-800 border-violet-200',
  saldada: 'bg-emerald-50 text-emerald-800 border-emerald-200',
};

// La antigüedad se dibuja en un solo tono que se oscurece con los días: es una
// magnitud ordenada, no categorías distintas.
const TONO_TRAMO = ['#fbd9b4', '#f5b57a', '#eb8c45', '#cc5f22', '#8f3a10'];

/**
 * Libro auxiliar de CLIENTES (= cuentas por cobrar, lado «cobrar») o de
 * PROVEEDORES (= cuentas por pagar, lado «pagar»), con saldos al corte.
 */
const AuxiliarCuentas = ({ empresaId, rango, lado }) => {
  const esCobrar = lado === 'cobrar';
  const contraparte = esCobrar ? 'Cliente' : 'Proveedor';
  const [vista, setVista] = useState('rut');
  const [todas, setTodas] = useState(false);
  const [rutSel, setRutSel] = useState(null);
  const { data, isLoading, error } = useReporte(`cuentas/${lado}`, empresaId, rango, todas ? { todas: '1' } : {});
  const [porRut, q, setQ] = useFiltro(data?.porRut, ['rut', 'nombre']);
  const partidasBase = rutSel ? (data?.partidas || []).filter((p) => p.rut === rutSel.rut) : data?.partidas;
  const [partidas, qp, setQp] = useFiltro(partidasBase, ['rut', 'nombre', 'folio']);

  if (isLoading) return <Cargando texto="Calculando saldos al corte…" />;
  if (error) return <ErrorReporte error={error} />;

  const t = data.totales;
  const def = data.tramosDef;
  const totalTramos = Object.values(data.tramos).reduce((s, v) => s + Math.max(0, v), 0);
  const mas90 = (data.tramos['91-180'] || 0) + (data.tramos['180+'] || 0);

  const excel = () => exportarExcel(`Auxiliar_${esCobrar ? 'clientes' : 'proveedores'}_al_${data.corte}`, [
    { nombre: `Saldos por ${contraparte.toLowerCase()}`, filas: data.porRut.map((f) => ({
      RUT: mostrarRut(f.rut), [contraparte]: f.nombre, 'Docs abiertos': f.abiertos, ...Object.fromEntries(def.map((d) => [d.label, f.tramos[d.id]])),
      'Saldo a favor': -f.anticipos, Saldo: f.saldo, 'Saldo Mayor': f.saldoMayor, Diferencia: f.saldo - f.saldoMayor, 'Máx. días': f.maxDias,
    })) },
    { nombre: 'Partidas abiertas', filas: data.partidas.map((p) => ({
      Fecha: p.fecha, Tipo: p.tipoNombre, Folio: Number(p.folio), RUT: mostrarRut(p.rut), [contraparte]: p.nombre, Total: p.total,
      'Notas de crédito': p.notas, [esCobrar ? 'Cobrado' : 'Pagado']: p.pagado, Saldo: p.saldo, Días: p.dias, Tramo: p.tramo, Estado: p.estado,
      ...(data.esFirma && esCobrar ? { 'Sin seguimiento en Cobro del Mes': p.sinSeguimiento ? 'Sí' : '' } : {}),
    })) },
    { nombre: 'Saldos a favor', filas: data.anticipos.map((a) => ({ RUT: mostrarRut(a.rut), Nombre: a.nombre, Fecha: a.fecha, Monto: a.monto, Motivo: a.motivo })) },
  ]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label={esCobrar ? 'Total por cobrar' : 'Total por pagar'} valor={formatCLP(t.saldo)} sub={`al ${formatFecha(data.corte)}`} tono={esCobrar ? 'verde' : 'violeta'} />
        <Kpi label="Documentos abiertos" valor={t.abiertos} sub={`${data.porRut.filter((f) => f.saldo > 1).length} ${esCobrar ? 'clientes' : 'proveedores'} con saldo`} />
        <Kpi label="Más de 90 días" valor={formatCLP(mas90)} sub={totalTramos ? `${Math.round((mas90 / totalTramos) * 100)}% del saldo` : '—'} tono={mas90 > 0 ? 'rojo' : 'slate'} />
        <Kpi label="Saldos a favor" valor={formatCLP(t.anticipos)} sub={`${data.anticipos.length} partida(s)`} />
      </div>

      {/* Antigüedad de saldos: barra apilada + leyenda con montos (no depende solo del color). */}
      <Panel titulo="Antigüedad de saldos" subtitulo="Días desde la emisión del documento hasta la fecha de corte">
        <div className="p-4 space-y-3">
          <div className="flex h-4 w-full rounded overflow-hidden gap-[2px] bg-slate-100" role="img" aria-label="Distribución del saldo por antigüedad">
            {def.map((d, i) => {
              const v = Math.max(0, data.tramos[d.id] || 0);
              if (!v || !totalTramos) return null;
              return <div key={d.id} title={`${d.label}: ${formatCLP(v)}`} style={{ width: `${(v / totalTramos) * 100}%`, background: TONO_TRAMO[i] }} />;
            })}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {def.map((d, i) => (
              <div key={d.id} className="flex items-start gap-2">
                <span className="mt-1 h-2.5 w-2.5 rounded-sm shrink-0" style={{ background: TONO_TRAMO[i] }} />
                <div className="min-w-0">
                  <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">{d.label}</p>
                  <p className="text-sm font-black text-slate-900 tabular-nums">{formatCLP(data.tramos[d.id])}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </Panel>

      <CuadreMayor cuadre={data.cuadre} />

      {data.esFirma && esCobrar && data.sinSeguimiento > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 flex gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span><b>{data.sinSeguimiento} facturas abiertas no tienen fila en el Cobro del Mes.</b> Nadie las está cobrando desde ahí: pueden ser deuda real o pagos registrados por fuera. Están marcadas en «Partidas abiertas».</span>
        </div>
      )}

      <Panel
        titulo={`Libro auxiliar de ${esCobrar ? 'clientes · cuentas por cobrar' : 'proveedores · cuentas por pagar'}`}
        subtitulo={`${data.empresa} · saldos al ${formatFecha(data.corte)} · el pago se cruza por RUT + folio`}
        acciones={<>
          <Pestanas valor={vista} onChange={(v) => { setVista(v); if (v !== 'doc') setRutSel(null); }} opciones={[
            { id: 'rut', label: `Por ${contraparte.toLowerCase()}`, n: data.porRut.length },
            { id: 'doc', label: 'Partidas abiertas', n: data.partidas.length },
            { id: 'favor', label: 'Saldos a favor', n: data.anticipos.length },
          ]} />
          {vista === 'rut' && <Buscador valor={q} onChange={setQ} />}
          {vista === 'doc' && <Buscador valor={qp} onChange={setQp} />}
          <label className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-slate-500">
            <input type="checkbox" checked={todas} onChange={(e) => setTodas(e.target.checked)} /> Incluir saldados
          </label>
          <BotonExcel onClick={excel} />
        </>}>
        {vista === 'rut' && (
          <Tabla filas={porRut} maxAlto="60vh" minWidth={1100}
            onFila={(f) => { setRutSel(f); setVista('doc'); }}
            columnas={[
              { key: 'rut', label: 'RUT', fmt: (v) => <span className="font-mono whitespace-nowrap">{mostrarRut(v)}</span> },
              { key: 'nombre', label: contraparte, className: 'font-bold text-slate-900' },
              { key: 'abiertos', label: 'Docs', align: 'right', total: true },
              ...def.map((d) => ({ key: `t${d.id}`, label: d.id === '180+' ? '+180' : d.id, align: 'right', fmt: (_, f) => (f.tramos?.[d.id] ? formatCLP(f.tramos[d.id]) : <span className="text-slate-300">—</span>), total: (l) => formatCLP(l.reduce((s, f) => s + (f.tramos?.[d.id] || 0), 0)) })),
              { key: 'saldo', label: 'Saldo', align: 'right', fmt: (v) => <b>{formatCLP(v)}</b>, total: true },
              { key: 'saldoMayor', label: 'Mayor', align: 'right', fmt: formatCLP, total: true },
              { key: 'dif', label: 'Diferencia', align: 'right', fmt: (_, f) => { const d = f.saldo - f.saldoMayor; return Math.abs(d) > 1 ? <span className="text-amber-700">{formatCLP(d)}</span> : <span className="text-emerald-600">✓</span>; } },
              { key: 'maxDias', label: 'Máx. días', align: 'right' },
            ]} />
        )}
        {vista === 'doc' && (
          <>
            {rutSel && (
              <div className="px-4 py-2 bg-emerald-50 border-b border-emerald-100 text-xs flex items-center gap-2">
                Mostrando solo <b>{rutSel.nombre}</b> ({mostrarRut(rutSel.rut)})
                <button type="button" className="ml-auto text-emerald-700 font-bold underline" onClick={() => setRutSel(null)}>Ver todos</button>
              </div>
            )}
            <Tabla filas={partidas} maxAlto="60vh" minWidth={1100} columnas={[
              { key: 'fecha', label: 'Emisión', fmt: formatFecha },
              { key: 'tipoNombre', label: 'Tipo' },
              { key: 'folio', label: 'Folio', align: 'right', fmt: (v) => <span className="font-mono">{v}</span> },
              { key: 'nombre', label: contraparte, fmt: (v, p) => <span>{v}{p.sinSeguimiento && <span className="ml-1.5 text-[9px] font-black uppercase px-1.5 py-0.5 rounded border bg-amber-50 text-amber-800 border-amber-200">sin seguimiento</span>}</span> },
              { key: 'total', label: 'Total', align: 'right', fmt: formatCLP, total: true },
              { key: 'notas', label: 'NC', align: 'right', fmt: (v) => (v ? formatCLP(v) : '—'), total: true },
              { key: 'pagado', label: esCobrar ? 'Cobrado' : 'Pagado', align: 'right', fmt: formatCLP, total: true },
              { key: 'saldo', label: 'Saldo', align: 'right', fmt: (v) => <b>{formatCLP(v)}</b>, total: true },
              { key: 'dias', label: 'Días', align: 'right' },
              { key: 'estado', label: 'Estado', align: 'center', fmt: (v) => <span className={`text-[9px] font-black uppercase px-2 py-0.5 rounded border ${ESTADO[v] || ''}`}>{v}</span> },
            ]} />
          </>
        )}
        {vista === 'favor' && (
          <Tabla filas={data.anticipos.map((a, i) => ({ ...a, id: `${a.rut}-${i}` }))} vacio="No hay saldos a favor." columnas={[
            { key: 'fecha', label: 'Fecha', fmt: formatFecha },
            { key: 'rut', label: 'RUT', fmt: (v) => <span className="font-mono whitespace-nowrap">{mostrarRut(v)}</span> },
            { key: 'nombre', label: contraparte },
            { key: 'motivo', label: 'Motivo', fmt: (v, a) => <span className={a.causa === 'notas' ? 'text-red-700 font-bold' : ''}>{v}</span> },
            { key: 'monto', label: 'Monto', align: 'right', fmt: formatCLP, total: true },
          ]} />
        )}
      </Panel>
      {vista === 'favor' && data.anticipos.some((a) => a.causa === 'notas') && (
        <p className="text-xs text-slate-500">Una nota de crédito que excede su factura suele ser una <b>NC emitida dos veces</b> por el mismo documento: revísalo en el Historial del facturador antes de devolver la plata.</p>
      )}
    </div>
  );
};

export default AuxiliarCuentas;
