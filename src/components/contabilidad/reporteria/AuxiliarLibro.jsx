import React, { useState } from 'react';
import {
  useReporte, Cargando, ErrorReporte, Panel, Kpi, Tabla, Pestanas, Buscador, BotonExcel, useFiltro,
  exportarExcel, formatCLP, formatFecha, formatMes, mostrarRut,
} from './comunes';

// Auxiliar de VENTAS (por cliente) o de COMPRAS (por proveedor) del período.
// Las notas de crédito ya vienen restando: el total es neto de devoluciones.
const AuxiliarLibro = ({ empresaId, rango, libro }) => {
  const esVentas = libro === 'ventas';
  const contraparte = esVentas ? 'Cliente' : 'Proveedor';
  const [vista, setVista] = useState('rut');
  const { data, isLoading, error } = useReporte(`libro/${libro}`, empresaId, rango);
  const [porRut, q, setQ] = useFiltro(data?.porRut, ['rut', 'nombre']);
  const [docs, qd, setQd] = useFiltro(data?.documentos, ['rut', 'nombre', 'folio']);

  if (isLoading) return <Cargando />;
  if (error) return <ErrorReporte error={error} />;
  const t = data.totales;

  const montos = [
    { key: 'afecto', label: 'Neto afecto', align: 'right', fmt: formatCLP, total: true },
    { key: 'exento', label: 'Exento', align: 'right', fmt: formatCLP, total: true },
    { key: 'iva', label: esVentas ? 'IVA débito' : 'IVA crédito', align: 'right', fmt: formatCLP, total: true },
    { key: 'total', label: 'Total', align: 'right', fmt: (v) => <b>{formatCLP(v)}</b>, total: true },
  ];

  const excel = () => exportarExcel(`Auxiliar_${libro}_${data.desde}_${data.hasta}`, [
    { nombre: `Por ${contraparte.toLowerCase()}`, filas: data.porRut.map((f) => ({ RUT: mostrarRut(f.rut), [contraparte]: f.nombre, Documentos: f.documentos, 'Notas de crédito': f.notasCredito, 'Neto afecto': f.afecto, Exento: f.exento, IVA: f.iva, Total: f.total, 'Último documento': f.ultimo })) },
    { nombre: 'Por mes', filas: data.porMes.map((m) => ({ Mes: m.mes, Documentos: m.documentos, 'Neto afecto': m.afecto, Exento: m.exento, IVA: m.iva, Total: m.total })) },
    { nombre: 'Documentos', filas: data.documentos.map((d) => ({ Fecha: d.fecha, Tipo: d.tipoNombre, Folio: Number(d.folio), RUT: mostrarRut(d.rut), [contraparte]: d.nombre, Neto: d.neto, IVA: d.iva, Total: d.total, 'Folio ref.': d.folioRef || '' })) },
  ]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label={`${esVentas ? 'Ventas' : 'Compras'} netas`} valor={formatCLP(t.afecto + t.exento)} sub={`${t.documentos} documentos`} tono={esVentas ? 'verde' : 'violeta'} />
        <Kpi label={esVentas ? 'IVA débito' : 'IVA crédito'} valor={formatCLP(t.iva)} />
        <Kpi label="Total con IVA" valor={formatCLP(t.total)} />
        <Kpi label="Notas de crédito" valor={t.notasCredito} sub={`${data.porRut.length} ${esVentas ? 'clientes' : 'proveedores'}`} />
      </div>

      <Panel
        titulo={`Libro auxiliar de ${libro}`}
        subtitulo={`${data.empresa} · ${formatFecha(data.desde)} al ${formatFecha(data.hasta)} · notas de crédito restadas`}
        acciones={<>
          <Pestanas valor={vista} onChange={setVista} opciones={[
            { id: 'rut', label: `Por ${contraparte.toLowerCase()}`, n: data.porRut.length },
            { id: 'mes', label: 'Por mes', n: data.porMes.length },
            { id: 'doc', label: 'Documentos', n: data.documentos.length },
          ]} />
          {vista === 'rut' && <Buscador valor={q} onChange={setQ} />}
          {vista === 'doc' && <Buscador valor={qd} onChange={setQd} />}
          <BotonExcel onClick={excel} />
        </>}>
        {vista === 'rut' && (
          <Tabla filas={porRut} maxAlto="60vh" columnas={[
            { key: 'rut', label: 'RUT', fmt: (v) => <span className="font-mono whitespace-nowrap">{mostrarRut(v)}</span> },
            { key: 'nombre', label: contraparte, className: 'font-bold text-slate-900' },
            { key: 'documentos', label: 'Docs', align: 'right', total: true },
            ...montos,
            { key: 'ultimo', label: 'Último', align: 'right', fmt: formatFecha },
          ]} />
        )}
        {vista === 'mes' && (
          <Tabla filas={data.porMes} columnas={[
            { key: 'mes', label: 'Mes', fmt: (v) => <b className="capitalize">{formatMes(v)}</b> },
            { key: 'documentos', label: 'Docs', align: 'right', total: true },
            ...montos,
          ]} />
        )}
        {vista === 'doc' && (
          <Tabla filas={docs} maxAlto="60vh" minWidth={900} filaClase={(d) => (d.tipoDte === 61 ? 'text-red-700' : '')} columnas={[
            { key: 'fecha', label: 'Fecha', fmt: formatFecha },
            { key: 'tipoNombre', label: 'Tipo' },
            { key: 'folio', label: 'Folio', align: 'right', fmt: (v, d) => <span className="font-mono">{v}{d.folioRef ? <span className="text-slate-400"> → {d.folioRef}</span> : ''}</span> },
            { key: 'rut', label: 'RUT', fmt: (v) => <span className="font-mono whitespace-nowrap">{mostrarRut(v)}</span> },
            { key: 'nombre', label: contraparte },
            { key: 'neto', label: 'Neto', align: 'right', fmt: formatCLP },
            { key: 'iva', label: 'IVA', align: 'right', fmt: formatCLP },
            { key: 'total', label: 'Total', align: 'right', fmt: (v) => <b>{formatCLP(v)}</b> },
          ]} />
        )}
      </Panel>
    </div>
  );
};

export default AuxiliarLibro;
