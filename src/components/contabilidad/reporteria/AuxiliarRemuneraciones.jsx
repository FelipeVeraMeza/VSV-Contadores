import React, { useState } from 'react';
import { Info } from 'lucide-react';
import {
  useReporte, Cargando, ErrorReporte, Panel, Kpi, Tabla, Pestanas, Buscador, BotonExcel, CuadreMayor, useFiltro,
  exportarExcel, formatCLP, formatFecha, formatMes,
} from './comunes';

const MONTOS = [
  { key: 'imponible', label: 'Imponible' },
  { key: 'noImponible', label: 'No imponible' },
  { key: 'haberes', label: 'Total haberes' },
  { key: 'afp', label: 'AFP' },
  { key: 'salud', label: 'Salud' },
  { key: 'cesantia', label: 'Cesantía' },
  { key: 'impuestoUnico', label: 'Imp. único' },
  { key: 'otrosDescuentos', label: 'Otros desc.' },
  { key: 'liquido', label: 'Líquido' },
  { key: 'aportes', label: 'Aportes empleador' },
];

// Libro auxiliar de REMUNERACIONES desde las liquidaciones del módulo de
// Remuneraciones. Solo entran las cerradas (aprobada o pagada).
const AuxiliarRemuneraciones = ({ empresaId, rango }) => {
  const [vista, setVista] = useState('lineas');
  const { data, isLoading, error } = useReporte('remuneraciones', empresaId, rango);
  const [lineas, q, setQ] = useFiltro(data?.lineas, ['trabajador', 'rut', 'cargo']);

  if (isLoading) return <Cargando />;
  if (error) return <ErrorReporte error={error} />;
  const t = data.totales;
  const cols = MONTOS.map((m) => ({ key: m.key, label: m.label, align: 'right', fmt: m.key === 'liquido' ? (v) => <b>{formatCLP(v)}</b> : formatCLP, total: true }));

  const excel = () => exportarExcel(`Libro_remuneraciones_${data.desde}_${data.hasta}`, [
    { nombre: 'Libro', filas: data.lineas.map((l) => ({ Período: l.periodo, RUT: l.rut || '', Trabajador: l.trabajador, Cargo: l.cargo || '', Días: l.dias, ...Object.fromEntries(MONTOS.map((m) => [m.label, l[m.key]])), Estado: l.estado })) },
    { nombre: 'Por mes', filas: data.porMes.map((m) => ({ Período: m.periodo, Trabajadores: m.trabajadores, ...Object.fromEntries(MONTOS.map((c) => [c.label, m[c.key]])) })) },
  ]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label="Costo empresa" valor={formatCLP(t.costoEmpresa)} sub="haberes + aportes del empleador" tono="verde" />
        <Kpi label="Líquido a pagar" valor={formatCLP(t.liquido)} sub={`${t.liquidaciones} liquidaciones`} />
        <Kpi label="Leyes sociales (AFP + salud + AFC)" valor={formatCLP(t.afp + t.salud + t.cesantia)} />
        <Kpi label="Impuesto único" valor={formatCLP(t.impuestoUnico)} sub="F29 código 48" />
      </div>
      {data.borradores > 0 && (
        <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900 flex gap-2">
          <Info className="h-4 w-4 shrink-0 mt-0.5" />
          <span>Hay <b>{data.borradores} liquidación(es) en borrador</b> en el período. No entran al libro hasta que se aprueben en Remuneraciones.</span>
        </div>
      )}
      <CuadreMayor cuadre={data.cuadre} explicacion="Lo abonado a 2105-02 en el período debe ser el líquido de las liquidaciones. Si no cuadra, falta centralizar la nómina del mes." />

      <Panel titulo="Libro de remuneraciones" subtitulo={`${data.empresa} · ${formatFecha(data.desde)} al ${formatFecha(data.hasta)}`}
        acciones={<>
          <Pestanas valor={vista} onChange={setVista} opciones={[
            { id: 'lineas', label: 'Por trabajador', n: data.lineas.length },
            { id: 'mes', label: 'Por mes', n: data.porMes.length },
          ]} />
          {vista === 'lineas' && <Buscador valor={q} onChange={setQ} placeholder="Buscar trabajador o RUT…" />}
          <BotonExcel onClick={excel} />
        </>}>
        {vista === 'lineas' && (
          <Tabla filas={lineas} maxAlto="60vh" minWidth={1400} vacio="No hay liquidaciones aprobadas en el período." columnas={[
            { key: 'periodo', label: 'Período', fmt: (v) => <span className="capitalize">{formatMes(v)}</span> },
            { key: 'trabajador', label: 'Trabajador', className: 'font-bold text-slate-900', fmt: (v, l) => <span>{v}<span className="block text-[10px] font-mono text-slate-400">{l.rut}</span></span> },
            { key: 'dias', label: 'Días', align: 'right' },
            ...cols,
          ]} />
        )}
        {vista === 'mes' && (
          <Tabla filas={data.porMes} minWidth={1200} columnas={[
            { key: 'periodo', label: 'Período', fmt: (v) => <b className="capitalize">{formatMes(v)}</b> },
            { key: 'trabajadores', label: 'Trab.', align: 'right' },
            ...cols,
          ]} />
        )}
      </Panel>
    </div>
  );
};

export default AuxiliarRemuneraciones;
