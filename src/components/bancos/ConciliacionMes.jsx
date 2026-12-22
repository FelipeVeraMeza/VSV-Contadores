// CONCILIACIÓN DEL MES · 21-12-2026
// Qué tan explicado está el mes de la cuenta y qué falta para cerrarlo: la
// cartola cuadra, las entradas explicadas, las salidas con categoría, Flow en
// sus depósitos y, si hay asientos, contabilidad igual al banco. Se baja en Excel.
// Backend: estadoDelMes en src/services/bancos/cierre.js
import { CheckCircle2, Circle, Download, X } from 'lucide-react';
import { BTN, clp, dma } from './piezas';

const pct = (a, b) => (b ? Math.round((a / b) * 100) : 100);
const mesLargo = (p) => new Date(`${p}-15T12:00:00Z`).toLocaleDateString('es-CL', { month: 'long', year: 'numeric', timeZone: 'UTC' });

const Barra = ({ titulo, hechos, total, nota }) => (
  <div className="min-w-0">
    <div className="flex items-baseline justify-between gap-2 text-xs">
      <span className="text-slate-600">{titulo}</span>
      <span className="tabular-nums font-semibold text-slate-900">{hechos} de {total} · {pct(hechos, total)} %</span>
    </div>
    <div className="mt-1 h-1.5 rounded-full bg-slate-100">
      <div className="h-1.5 rounded-full bg-emerald-600" style={{ width: `${pct(hechos, total)}%` }} />
    </div>
    {nota && <p className="mt-0.5 text-xs text-slate-500">{nota}</p>}
  </div>
);

export async function bajarExcel(m, nombre = 'cuenta') {
  const { utils, writeFile } = await import('xlsx');
  const estado = (x) => (x.abono > 0 ? (x.estado === 'PENDIENTE' ? 'Sin explicar' : x.estado === 'IGNORADO' ? 'Archivado' : 'Explicado') : (x.categoria ? 'Con categoría' : 'Sin categoría'));
  const filas = [...m.detalle].sort((a, b) => a.fecha.localeCompare(b.fecha)).map((x) => ({
    Fecha: dma(x.fecha), Descripción: x.descripcion, Documento: x.documento || '', Entrada: x.abono || 0, Salida: x.cargo || 0,
    Saldo: x.saldo ?? '', Estado: estado(x), Categoría: x.categoria || '', Nota: x.nota || '',
  }));
  const resumen = [
    { Concepto: 'Saldo inicial', Valor: m.saldoInicial }, { Concepto: 'Entradas', Valor: m.abonos }, { Concepto: 'Salidas', Valor: -m.cargos },
    { Concepto: 'Saldo final', Valor: m.saldoFinal }, { Concepto: 'Cartola cuadra', Valor: m.cuadra ? 'Sí' : 'No' },
    { Concepto: 'Entradas explicadas', Valor: `${m.avance.entradas.explicadas} de ${m.avance.entradas.total}` },
    { Concepto: 'Salidas con categoría', Valor: `${m.avance.salidas.conCategoria} de ${m.avance.salidas.total}` },
    { Concepto: 'Pagos de Flow', Valor: m.flow.pagos }, { Concepto: 'Cobrado por Flow', Valor: m.flow.monto },
    { Concepto: 'Comisión de Flow', Valor: -m.flow.comision }, { Concepto: 'Flow aprobados solos (link)', Valor: m.flow.automaticos },
    ...m.lista.map((x) => ({ Concepto: x.ok ? 'Listo' : 'Pendiente', Valor: x.texto })),
  ];
  const libro = utils.book_new();
  utils.book_append_sheet(libro, utils.json_to_sheet(resumen), 'Resumen');
  utils.book_append_sheet(libro, utils.json_to_sheet(filas), 'Movimientos');
  writeFile(libro, `Conciliacion_${String(nombre).replace(/[^\w-]+/g, '_')}_${m.periodo}.xlsx`);
}

export default function ConciliacionMes({ mes: m, nombreCuenta, onCerrar }) {
  if (!m) return null;
  return (
    <div className="fixed inset-0 z-[55] flex items-end justify-center bg-black/30 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={`Conciliación de ${mesLargo(m.periodo)}`}
      onClick={(e) => { if (e.target === e.currentTarget) onCerrar(); }}>
      <div className="max-h-[92dvh] w-full max-w-2xl overflow-auto rounded-t-2xl bg-white shadow-xl sm:rounded-2xl">
        <header className="flex items-start justify-between gap-3 border-b border-[#efe8dd] px-5 py-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900">Conciliación de {mesLargo(m.periodo)}</h2>
            <p className="text-xs text-slate-500">{m.listo ? 'Lista para cerrar.' : 'Falta para cerrar: mira los puntos sin marcar.'}{m.cerrado ? ' · Mes cerrado.' : ''}</p>
          </div>
          <button onClick={onCerrar} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Cerrar"><X size={18} /></button>
        </header>

        <div className="grid grid-cols-2 gap-x-4 gap-y-1 px-5 pt-3 text-xs sm:grid-cols-4">
          {[['Saldo inicial', m.saldoInicial], ['Entradas', m.abonos], ['Salidas', -m.cargos], ['Saldo final', m.saldoFinal]].map(([k, v]) => (
            <div key={k} className="min-w-0"><p className="text-xs text-slate-500">{k}</p><p className="font-semibold tabular-nums text-slate-900">{clp(v)}</p></div>
          ))}
        </div>

        <section className="px-5 pt-4">
          <h3 className="text-xs font-semibold text-slate-900">Lista para cerrar</h3>
          <ul className="mt-1.5 space-y-1">
            {m.lista.map((x) => (
              <li key={x.clave} className="flex items-start gap-2 text-xs">
                {x.ok ? <CheckCircle2 size={14} className="mt-px shrink-0 text-emerald-600" /> : <Circle size={14} className="mt-px shrink-0 text-amber-500" />}
                <span className={x.ok ? 'text-slate-600' : 'text-slate-900'}>{x.texto}</span>
              </li>
            ))}
          </ul>
          {m.cortes?.length > 0 && (
            <p className="mt-1.5 rounded bg-amber-50 px-2 py-1 text-xs text-amber-800">
              El saldo salta {m.cortes.length === 1 ? 'una vez' : `${m.cortes.length} veces`}: {m.cortes.slice(0, 3).map((c) => `el ${dma(c.fecha)} se esperaba ${clp(c.esperado)} y el banco dice ${clp(c.encontrado)}`).join('; ')}. Ahí falta (o sobra) un movimiento.
            </p>
          )}
        </section>

        <section className="grid gap-3 px-5 pt-4 sm:grid-cols-2">
          <Barra titulo="Entradas explicadas" hechos={m.avance.entradas.explicadas} total={m.avance.entradas.total} nota="Pagos aprobados, depósitos de Flow y abonos archivados." />
          <Barra titulo="Salidas con categoría" hechos={m.avance.salidas.conCategoria} total={m.avance.salidas.total} nota="Se clasifican en Bancos › Gastos." />
        </section>

        {m.flow.pagos > 0 && (
          <section className="px-5 pt-4">
            <h3 className="text-xs font-semibold text-slate-900">Flow del mes</h3>
            <div className="mt-1 grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
              <div><p className="text-xs text-slate-500">Pagos</p><p className="font-semibold tabular-nums">{m.flow.pagos} · {clp(m.flow.monto)}</p></div>
              <div><p className="text-xs text-slate-500">Comisión</p><p className="font-semibold tabular-nums">{clp(-m.flow.comision)}</p></div>
              <div><p className="text-xs text-slate-500">En su depósito</p><p className="font-semibold tabular-nums">{m.flow.conDeposito} de {m.flow.pagos}</p></div>
              <div><p className="text-xs text-slate-500">Aprobados solos (link)</p><p className="font-semibold tabular-nums">{m.flow.automaticos}</p></div>
            </div>
          </section>
        )}

        {m.contabilidad?.conAsientos && (
          <p className="px-5 pt-3 text-xs text-slate-600">Contabilidad dice {clp(m.contabilidad.saldo)} · diferencia con el banco {clp(m.contabilidad.diferencia)}.</p>
        )}

        <footer className="mt-4 flex flex-wrap justify-end gap-2 border-t border-[#efe8dd] px-5 py-3">
          <button className={BTN} onClick={() => bajarExcel(m, nombreCuenta)}><Download size={13} /> Excel</button>
          <button className={BTN} onClick={onCerrar}>Cerrar</button>
        </footer>
      </div>
    </div>
  );
}
