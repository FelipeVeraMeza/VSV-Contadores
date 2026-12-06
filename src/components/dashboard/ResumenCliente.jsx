// ============================================================================
// DASHBOARD DEL CLIENTE — el estado de su empresa en una pantalla.
// ----------------------------------------------------------------------------
// Se lee de izquierda a derecha, como el trabajo del mes (28-10-2026):
//
//   1. Arriba, cuatro números: ventas, compras, el F29 y su cuenta con
//      Simple Pyme.
//   2. Tres columnas: el F29 del período con su desglose · ventas y compras de
//      seis meses · el acumulado del año.
//   3. Remuneraciones, solo si Simple Pyme lleva esa parte.
//
// Todo sale de lo que ya trabaja la oficina: los libros de SU empresa
// (documentos_*_empresa) y la declaración que prepara Declaraciones
// (f29_declaracion). Si el F29 todavía no existe, los números del bloque salen
// de los libros y se rotulan como estimación: un cero o un estimado no se
// pueden leer como «esto es lo que pago».
// ============================================================================
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, AreaChart, Area, ReferenceLine,
} from 'recharts';
import {
  ChevronLeft, ChevronRight, TrendingUp, TrendingDown, Receipt, ShoppingCart, Landmark, Wallet, Loader2, Info,
  Building2, FilePlus2, CheckCircle2, Circle, KeyRound, RefreshCw, CalendarClock, Users, ClipboardCheck, AlertTriangle,
} from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { getResumenPortalApi } from '@/services/portalService';
import { getCredencialGlobalApi } from '@/services/siiService';
import { clp } from '@/lib/montosCobro';
import { estadoF29Cliente } from '@/lib/vistaCliente';
import AgendaYGastosCliente from '@/components/dashboard/AgendaYGastosCliente';
import BancoCliente from '@/components/dashboard/BancoCliente';

// Validados con el script de dataviz (light, 2 series): verde de la marca y azul.
const COLOR_VENTAS = '#199b4d';
const COLOR_COMPRAS = '#2a78d6';

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const nombreMes = (p, largo = false) => {
  const [a, m] = p.split('-').map(Number);
  const corto = MESES[m - 1];
  return largo
    ? `${new Date(a, m - 1, 1).toLocaleString('es-CL', { month: 'long' })} ${a}`
    : `${corto} ${String(a).slice(2)}`;
};
const moverMes = (p, n) => {
  const [a, m] = p.split('-').map(Number);
  const d = new Date(a, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
// No se avanza más allá del mes en curso (en Chile).
const MES_HOY = (() => {
  const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Santiago' }));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
})();
const compacto = (n) => {
  const v = Math.abs(n);
  if (v >= 1_000_000) return `$${(n / 1_000_000).toLocaleString('es-CL', { maximumFractionDigits: 1 })}M`;
  if (v >= 1_000) return `$${Math.round(n / 1_000).toLocaleString('es-CL')}k`;
  return `$${n}`;
};
// Las fechas viajan como 'AAAA-MM-DD': se dan vuelta como texto. Pasarlas por
// `new Date` las corre un día en Chile (medianoche UTC = 21:00 del día antes).
const fechaCorta = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('-') : '—');
const diasDesde = (instante) => Math.floor((Date.now() - new Date(instante).getTime()) / 86_400_000);

const CAJA = 'rounded-2xl border border-[#efe8dd] bg-white shadow-sm';

// ── Piezas ───────────────────────────────────────────────────────────────────

function Variacion({ actual, anterior }) {
  if (!anterior) return <span className="text-xs text-slate-400">Sin mes anterior para comparar</span>;
  const pct = Math.round(((actual - anterior) / Math.abs(anterior)) * 100);
  const sube = pct >= 0;
  const Icono = sube ? TrendingUp : TrendingDown;
  return (
    <span className="flex items-center gap-1 text-xs text-slate-500">
      <Icono className={`h-3.5 w-3.5 ${sube ? 'text-emerald-600' : 'text-rose-600'}`} aria-hidden="true" />
      <span className="font-semibold text-slate-700">{sube ? '+' : ''}{pct}%</span> vs. mes anterior
    </span>
  );
}

function Indicador({ icono: Icono, titulo, valor, pie, acento, a }) {
  const cuerpo = (
    <>
      <div className="mb-3 flex items-center gap-2">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg" style={{ background: `${acento}1a` }}>
          <Icono className="h-4 w-4" style={{ color: acento }} aria-hidden="true" />
        </span>
        <p className="text-xs font-bold uppercase tracking-wider text-slate-500">{titulo}</p>
      </div>
      <div className="text-2xl font-bold tabular-nums text-[#1a1c1e]">{valor}</div>
      <div className="mt-1.5 min-h-[18px]">{pie}</div>
    </>
  );
  return a
    ? <Link to={a} className={`${CAJA} block p-5 transition-colors hover:border-[#199b4d]/40`}>{cuerpo}</Link>
    : <div className={`${CAJA} p-5`}>{cuerpo}</div>;
}

function Panel({ icono: Icono, titulo, sub, extra, children, className = '' }) {
  return (
    <section className={`${CAJA} flex flex-col p-5 ${className}`}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Icono className="h-4 w-4 text-[#199b4d]" aria-hidden="true" />{titulo}
          </h2>
          {sub && <p className="mt-0.5 text-xs text-slate-500">{sub}</p>}
        </div>
        {extra}
      </div>
      {children}
    </section>
  );
}

function Fila({ etiqueta, valor, fuerte, tenue, ayuda }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5 text-sm" title={ayuda}>
      <dt className={tenue ? 'text-slate-400' : 'text-slate-600'}>{etiqueta}</dt>
      <dd className={`shrink-0 tabular-nums ${fuerte ? 'font-bold text-slate-900' : tenue ? 'text-slate-400' : 'text-slate-800'}`}>{valor}</dd>
    </div>
  );
}

/** Ventas o compras del F29, con su color de serie en el borde (no en el texto). */
function Libro({ titulo, color, icono: Icono, netas, exentas, iva, etiquetaIva }) {
  return (
    <div className="rounded-xl border border-[#efe8dd] p-3" style={{ borderTop: `3px solid ${color}` }}>
      <p className="mb-1 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500">
        <Icono className="h-3.5 w-3.5" style={{ color }} aria-hidden="true" />{titulo}
      </p>
      <p className="text-lg font-bold tabular-nums text-slate-900">{clp(netas + exentas)}</p>
      <dl className="mt-1 divide-y divide-[#f4eee3]">
        <Fila etiqueta="Netas" valor={clp(netas)} />
        <Fila etiqueta="Exentas" valor={clp(exentas)} tenue={!exentas} />
        <Fila etiqueta={etiquetaIva} valor={clp(iva)} />
      </dl>
    </div>
  );
}

function DetalleBarra({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-[#efe8dd] bg-white px-3 py-2 text-xs shadow-md">
      <p className="mb-1 font-bold capitalize text-slate-900">{nombreMes(label, true)}</p>
      {payload.map(p => (
        <p key={p.dataKey} className="flex items-center gap-2 text-slate-600">
          <span className="h-2 w-2 rounded-sm" style={{ background: p.color }} />
          {p.name}: <span className="font-semibold tabular-nums text-slate-900">{clp(p.value)}</span>
        </p>
      ))}
    </div>
  );
}

function DetalleAcumulado({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="rounded-lg border border-[#efe8dd] bg-white px-3 py-2 text-xs shadow-md">
      <p className="mb-1 font-bold capitalize text-slate-900">{nombreMes(label, true)}</p>
      <p className="text-slate-600">Del mes: <span className="font-semibold tabular-nums text-slate-900">{clp(p.diferencia)}</span></p>
      <p className="text-slate-600">Acumulado: <span className="font-semibold tabular-nums text-slate-900">{clp(p.acumulado)}</span></p>
    </div>
  );
}

function Ranking({ titulo, filas, color, vacio }) {
  const maximo = Math.max(1, ...filas.map(f => f.neto));
  return (
    <div>
      <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">{titulo}</h3>
      {filas.length === 0 ? (
        <p className="py-3 text-sm text-slate-400">{vacio}</p>
      ) : (
        <ul className="space-y-2.5">
          {filas.map(f => (
            <li key={f.rut || f.nombre}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="truncate text-slate-700" title={f.nombre || f.rut}>{f.nombre || f.rut}</span>
                <span className="shrink-0 font-semibold tabular-nums text-slate-900">{clp(f.neto)}</span>
              </div>
              <div className="mt-1 flex items-center gap-2">
                <div className="h-1.5 flex-1 rounded-full bg-slate-100">
                  <div className="h-1.5 rounded-full" style={{ width: `${Math.max(2, (f.neto / maximo) * 100)}%`, background: color }} />
                </div>
                <span className="w-14 shrink-0 text-right text-[11px] tabular-nums text-slate-400">{f.documentos} doc.</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Los doce meses del F29, cada uno con su estado. El color va con la palabra (en el título y en el resumen). */
function TiraF29({ historial }) {
  const conteo = {};
  historial.forEach(h => { if (h.estado) { const l = estadoF29Cliente(h.estado).label; conteo[l] = (conteo[l] || 0) + 1; } });
  return (
    <div>
      <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">Últimos 12 meses</h3>
      <ol className="grid grid-cols-6 gap-1.5 sm:grid-cols-12 lg:grid-cols-6 xl:grid-cols-12">
        {historial.map(h => {
          const e = estadoF29Cliente(h.estado);
          const texto = `${nombreMes(h.mes, true)}: ${h.estado ? e.label : 'sin declaración registrada'}${h.totalPagar ? ` · ${clp(h.totalPagar)}` : ''}`;
          return (
            <li key={h.mes} title={texto} aria-label={texto} className="flex flex-col items-center gap-1">
              <span className={`h-6 w-full rounded-md ${h.estado ? e.punto : 'bg-slate-100'}`} />
              <span className="text-[10px] text-slate-500">{MESES[Number(h.mes.slice(5)) - 1]}</span>
            </li>
          );
        })}
      </ol>
      <p className="mt-2 text-xs text-slate-500">
        {Object.keys(conteo).length
          ? Object.entries(conteo).map(([l, c]) => `${l}: ${c}`).join(' · ')
          : 'Todavía no hay declaraciones registradas en Simple Pyme.'}
      </p>
    </div>
  );
}

/** Lo que falta para usar la página entera. Desaparece cuando está todo. */
function PrimerosPasos({ clavesListas, emitidas, sincronizado }) {
  const pasos = [
    { hecho: clavesListas, icono: KeyRound, texto: 'Carga tus claves del SII', detalle: 'Tu RUT, tu clave tributaria y la de tu certificado.', a: '/perfil', accion: 'Ir a Mi Perfil' },
    { hecho: sincronizado, icono: RefreshCw, texto: 'Traemos tus compras y ventas del SII', detalle: 'Lo hace Simple Pyme; no tienes que hacer nada.' },
    { hecho: emitidas > 0, icono: FilePlus2, texto: 'Emite tu primera factura', detalle: 'Toma un par de minutos y la revisas antes de enviarla.', a: '/facturacion?sub=emision', accion: 'Emitir' },
  ];
  if (clavesListas === null || pasos.every(p => p.hecho)) return null;
  const hechos = pasos.filter(p => p.hecho).length;
  return (
    <section className={`${CAJA} p-5`} aria-label="Primeros pasos">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-sm font-bold text-slate-900">Primeros pasos</h2>
        <span className="text-xs font-semibold text-slate-500">{hechos} de {pasos.length}</span>
      </div>
      <ol className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {pasos.map(p => (
          <li key={p.texto} className={`flex gap-3 rounded-xl border p-3 ${p.hecho ? 'border-emerald-100 bg-emerald-50/50' : 'border-[#efe8dd]'}`}>
            {p.hecho
              ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#199b4d]" aria-label="Hecho" />
              : <Circle className="mt-0.5 h-5 w-5 shrink-0 text-slate-300" aria-label="Pendiente" />}
            <div className="min-w-0">
              <p className={`text-sm font-semibold ${p.hecho ? 'text-slate-500 line-through decoration-slate-300' : 'text-slate-900'}`}>{p.texto}</p>
              <p className="text-xs text-slate-500">{p.detalle}</p>
              {!p.hecho && p.a && <Link to={p.a} className="mt-1 inline-block text-xs font-bold text-[#199b4d] hover:underline">{p.accion} →</Link>}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

// ── Bloques ──────────────────────────────────────────────────────────────────

function BloqueF29({ f29, historial, periodo }) {
  const e = estadoF29Cliente(f29.estado);
  const estimado = f29.fuente === 'libros';
  const total = estimado ? f29.ivaDeterminado : f29.totalPagar;
  const pagado = f29.estado === 'declarado';
  return (
    <Panel icono={Landmark} titulo="Declaración de IVA · F29" sub={<span className="capitalize">Período {nombreMes(periodo, true)}</span>}
      extra={<span className={`rounded-full px-2.5 py-1 text-xs font-bold ring-1 ${e.badge}`}>{e.label}</span>}>
      <p className="-mt-2 mb-3 text-xs text-slate-500">{e.ayuda}</p>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
        <Libro titulo="Ventas" color={COLOR_VENTAS} icono={Receipt} netas={f29.ventasNetas} exentas={f29.ventasExentas} iva={f29.debito} etiquetaIva="IVA débito" />
        <Libro titulo="Compras" color={COLOR_COMPRAS} icono={ShoppingCart} netas={f29.comprasNetas} exentas={f29.comprasExentas} iva={f29.creditoCompras} etiquetaIva="IVA crédito" />
      </div>
      {/* MR. PASTA, sept.: $17,5 M de compras en el libro y $12,9 M en el F29.
          Sin esta línea, los dos números juntos en pantalla parecen un error. */}
      {!estimado && (
        <p className="mt-2 text-[11px] text-slate-400">Son los montos declarados: pueden diferir de tus libros (por ejemplo, compras sin derecho a crédito).</p>
      )}

      <dl className="mt-4 divide-y divide-[#f4eee3]">
        {!estimado && f29.remanenteAnterior > 0 && <Fila etiqueta="Remanente del mes anterior" valor={`− ${clp(f29.remanenteAnterior)}`} ayuda="IVA a favor que venía del mes pasado." />}
        <Fila etiqueta={f29.ivaDeterminado >= 0 ? 'IVA del mes' : 'IVA a favor del mes'} valor={clp(Math.abs(f29.ivaDeterminado || 0))} ayuda="Débito menos crédito (y menos el remanente, si hay)." />
        {!estimado && (
          <>
            <Fila etiqueta={`PPM${f29.tasaPpm ? ` (${f29.tasaPpm.toLocaleString('es-CL')}%)` : ''}`} valor={clp(f29.ppm)} tenue={!f29.ppm} ayuda="Pago provisional mensual: un adelanto del impuesto a la renta." />
            <Fila etiqueta="Retención de honorarios" valor={clp(f29.retencionHonorarios)} tenue={!f29.retencionHonorarios} />
            <Fila etiqueta="Impuesto único trabajadores" valor={clp(f29.impuestoUnico)} tenue={!f29.impuestoUnico} />
            {f29.remanenteSiguiente > 0 && <Fila etiqueta="Remanente para el mes siguiente" valor={clp(f29.remanenteSiguiente)} />}
          </>
        )}
      </dl>

      <div className={`mt-3 rounded-xl px-4 py-3 ${pagado ? 'bg-emerald-50' : 'bg-amber-50'}`}>
        <div className="flex items-baseline justify-between gap-3">
          <p className={`text-xs font-bold uppercase tracking-wider ${pagado ? 'text-emerald-800' : 'text-amber-900'}`}>
            {estimado ? (total >= 0 ? 'IVA a pagar (estimado)' : 'IVA a favor (estimado)') : pagado ? 'Total declarado' : 'Total a pagar'}
          </p>
          <p className="text-xl font-bold tabular-nums text-slate-900">{clp(Math.abs(total || 0))}</p>
        </div>
        <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-600">
          <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
          {pagado && f29.fechaPago ? `Pagado el ${fechaCorta(f29.fechaPago)}` : `Vence el ${fechaCorta(f29.vencimiento)}`}
        </p>
        {estimado && (
          <p className="mt-1 text-xs text-slate-500">
            Calculado con tus libros. El monto final lo prepara Simple Pyme en tu F29 y puede cambiar por PPM, remanente y retenciones.
          </p>
        )}
      </div>

      <div className="mt-5 border-t border-[#f4eee3] pt-4">
        <TiraF29 historial={historial} />
      </div>
    </Panel>
  );
}

function BloqueMovimientos({ datos }) {
  return (
    <Panel icono={Receipt} titulo="Ventas y compras" sub="Netas, últimos 6 meses"
      extra={
        <div className="flex gap-3 text-xs text-slate-600">
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: COLOR_VENTAS }} />Ventas</span>
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: COLOR_COMPRAS }} />Compras</span>
        </div>
      }>
      <div className="h-56" role="img" aria-label={`Ventas y compras netas de los últimos 6 meses: ${datos.serie.map(s => `${nombreMes(s.mes)} ventas ${clp(s.ventas)}, compras ${clp(s.compras)}`).join('; ')}`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={datos.serie} barGap={2} barCategoryGap="28%">
            <CartesianGrid vertical={false} stroke="#efe8dd" />
            <XAxis dataKey="mes" tickFormatter={(m) => nombreMes(m)} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
            <YAxis tickFormatter={compacto} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} width={52} />
            <Tooltip content={<DetalleBarra />} cursor={{ fill: '#f4eee3', opacity: 0.6 }} />
            <Bar dataKey="ventas" name="Ventas" fill={COLOR_VENTAS} radius={[4, 4, 0, 0]} maxBarSize={20} />
            <Bar dataKey="compras" name="Compras" fill={COLOR_COMPRAS} radius={[4, 4, 0, 0]} maxBarSize={20} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-5 space-y-5 border-t border-[#f4eee3] pt-4">
        <Ranking titulo="A quién le vendiste más" filas={datos.principalesClientes} color={COLOR_VENTAS} vacio="Sin ventas este mes." />
        <Ranking titulo="A quién le compraste más" filas={datos.principalesProveedores} color={COLOR_COMPRAS} vacio="Sin compras este mes." />
      </div>
    </Panel>
  );
}

function BloqueAnual({ anual }) {
  const diferencia = anual.ventas.neto - anual.compras.neto;
  const rango = anual.desde === anual.hasta ? nombreMes(anual.hasta, true) : `${nombreMes(anual.desde)} a ${nombreMes(anual.hasta)}`;
  return (
    <Panel icono={TrendingUp} titulo={`Acumulado ${anual.anio}`} sub={<span className="capitalize">{rango}</span>}>
      <div className="overflow-hidden rounded-xl border border-[#efe8dd]">
        <p className="bg-emerald-50/70 px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-emerald-900">Ventas</p>
        <dl className="divide-y divide-[#f4eee3] px-3">
          <Fila etiqueta="Afectas (netas)" valor={clp(anual.ventas.afecto)} />
          <Fila etiqueta="Exentas" valor={clp(anual.ventas.exento)} tenue={!anual.ventas.exento} />
          <Fila etiqueta="Notas de crédito" valor={`− ${clp(anual.ventas.notas)}`} tenue={!anual.ventas.notas} />
          <Fila etiqueta="Total ventas" valor={clp(anual.ventas.neto)} fuerte />
        </dl>
        <p className="border-t border-[#efe8dd] bg-sky-50/70 px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-sky-900">Compras</p>
        <dl className="divide-y divide-[#f4eee3] px-3">
          <Fila etiqueta="Afectas (netas)" valor={clp(anual.compras.afecto)} />
          <Fila etiqueta="Exentas" valor={clp(anual.compras.exento)} tenue={!anual.compras.exento} />
          <Fila etiqueta="Notas de crédito" valor={`− ${clp(anual.compras.notas)}`} tenue={!anual.compras.notas} />
          <Fila etiqueta="Total compras" valor={clp(anual.compras.neto)} fuerte />
        </dl>
      </div>

      <div className="mt-3 rounded-xl bg-[#f4eee3]/60 px-4 py-3">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-xs font-bold uppercase tracking-wider text-slate-700">Ventas − compras</p>
          <p className="text-xl font-bold tabular-nums text-slate-900">{diferencia < 0 ? '− ' : ''}{clp(Math.abs(diferencia))}</p>
        </div>
        <p className="mt-1 text-xs text-slate-500">Referencial: no es tu renta. Faltan sueldos, honorarios, arriendos y todo gasto sin factura.</p>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2">
        {[
          ['F29 pagados', anual.f29Pagado],
          ['PPM del año', anual.ppm],
          ['Retenciones', anual.retenciones],
        ].map(([t, v]) => (
          <div key={t} className="rounded-xl border border-[#efe8dd] px-2.5 py-2">
            <p className="text-[11px] font-semibold text-slate-500">{t}</p>
            <p className="text-sm font-bold tabular-nums text-slate-900">{compacto(v)}</p>
          </div>
        ))}
      </div>

      {anual.serie.length > 1 && (
        <div className="mt-5 border-t border-[#f4eee3] pt-4">
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">Ventas − compras, acumulado</h3>
          <div className="h-36" role="img" aria-label={`Diferencia acumulada entre ventas y compras: ${anual.serie.map(s => `${nombreMes(s.mes)} ${clp(s.acumulado)}`).join('; ')}`}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={anual.serie} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="relleno-acumulado" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={COLOR_VENTAS} stopOpacity={0.18} />
                    <stop offset="100%" stopColor={COLOR_VENTAS} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke="#efe8dd" />
                <XAxis dataKey="mes" tickFormatter={(m) => MESES[Number(m.slice(5)) - 1]} tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={compacto} tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} width={48} />
                <ReferenceLine y={0} stroke="#cbd5e1" />
                <Tooltip content={<DetalleAcumulado />} cursor={{ stroke: '#94a3b8', strokeDasharray: '3 3' }} />
                <Area type="monotone" dataKey="acumulado" stroke={COLOR_VENTAS} strokeWidth={2} fill="url(#relleno-acumulado)"
                  dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: '#fff' }} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </Panel>
  );
}

function BloqueRemuneraciones({ rem }) {
  const p = rem.previred;
  return (
    <Panel icono={Users} titulo="Remuneraciones" sub="Lo que lleva Simple Pyme de tus trabajadores">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="rounded-xl border border-[#efe8dd] p-3">
          <p className="text-xs font-semibold text-slate-500">Trabajadores vigentes</p>
          <p className="text-2xl font-bold tabular-nums text-slate-900">{rem.trabajadores}</p>
        </div>
        {p ? (
          <>
            <div className="rounded-xl border border-[#efe8dd] p-3">
              <p className="text-xs font-semibold text-slate-500">Previred <span className="capitalize">{nombreMes(p.mes, true)}</span></p>
              <p className="text-sm font-bold capitalize text-slate-900">{String(p.estado || '').replace(/_/g, ' ')}</p>
            </div>
            <div className="rounded-xl border border-[#efe8dd] p-3">
              <p className="text-xs font-semibold text-slate-500">Total a pagar</p>
              <p className="text-lg font-bold tabular-nums text-slate-900">{clp(p.totalPagar)}</p>
            </div>
            <div className="rounded-xl border border-[#efe8dd] p-3">
              <p className="text-xs font-semibold text-slate-500">{p.fechaPago ? 'Pagado el' : 'Vence el'}</p>
              <p className="text-lg font-bold tabular-nums text-slate-900">{fechaCorta(p.fechaPago || p.vencimiento)}</p>
            </div>
          </>
        ) : (
          <p className="col-span-1 self-center text-sm text-slate-500 md:col-span-3">Todavía no hay planillas de Previred registradas.</p>
        )}
      </div>
    </Panel>
  );
}

// ── Más detalle (28-10-2026) ─────────────────────────────────────────────────
// Cinco bloques para mirar, con lo que ya está en la respuesta del resumen.

const COLOR_IVA = '#7a5c00';   // el acento del F29; validado junto a los otros dos

const NOMBRE_GRUPO = {
  facturas: 'Facturas', exentas: 'Facturas exentas', boletas: 'Boletas',
  tarjeta: 'Pagos con tarjeta', notas_debito: 'Notas de débito', otros: 'Otros documentos',
  notas_credito: 'Notas de crédito',
};
// Boletas y tarjeta llegan como un total del mes: su «1 documento» no dice nada.
const CUENTA_DOCUMENTOS = new Set(['facturas', 'exentas', 'notas_debito', 'notas_credito', 'otros']);

/** Cómo vende: el mes repartido por tipo de documento. Un solo color: es una sola serie. */
function BloqueComoVendes({ composicion, periodo }) {
  const positivos = composicion.filter(g => g.monto > 0);
  const total = positivos.reduce((t, g) => t + g.monto, 0);
  const maximo = Math.max(1, ...composicion.map(g => Math.abs(g.monto)));
  return (
    <Panel icono={Receipt} titulo="Cómo vendes" sub={<span className="capitalize">Ventas de {nombreMes(periodo, true)} por tipo de documento</span>}>
      {composicion.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-400">Sin ventas este mes.</p>
      ) : (
        <ul className="space-y-3">
          {composicion.map(g => {
            const resta = g.monto < 0;
            return (
              <li key={g.grupo}>
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="text-slate-700">{NOMBRE_GRUPO[g.grupo]}</span>
                  <span className="shrink-0 tabular-nums">
                    <span className="font-semibold text-slate-900">{resta ? '− ' : ''}{clp(Math.abs(g.monto))}</span>
                    {!resta && total > 0 && <span className="ml-1.5 text-xs text-slate-400">{Math.round((g.monto / total) * 100)}%</span>}
                  </span>
                </div>
                <div className="mt-1 flex items-center gap-2">
                  <div className="h-2 flex-1 rounded-full bg-slate-100">
                    <div className={`h-2 rounded-full ${resta ? 'bg-slate-300' : ''}`}
                      style={{ width: `${Math.max(2, (Math.abs(g.monto) / maximo) * 100)}%`, ...(resta ? {} : { background: COLOR_VENTAS }) }} />
                  </div>
                  <span className="w-14 shrink-0 text-right text-[11px] tabular-nums text-slate-400">
                    {CUENTA_DOCUMENTOS.has(g.grupo) ? `${g.documentos} doc.` : 'total mes'}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-4 text-xs text-slate-500">Montos netos; las exentas, por su total. Las notas de crédito restan.</p>
    </Panel>
  );
}

function DetalleIva({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="rounded-lg border border-[#efe8dd] bg-white px-3 py-2 text-xs shadow-md">
      <p className="mb-1 font-bold capitalize text-slate-900">{nombreMes(label, true)}</p>
      <p className="text-slate-600">IVA de ventas: <span className="font-semibold tabular-nums text-slate-900">{clp(p.debito)}</span></p>
      <p className="text-slate-600">IVA de compras: <span className="font-semibold tabular-nums text-slate-900">{clp(p.credito)}</span></p>
      <p className="text-slate-600">{p.neto >= 0 ? 'Diferencia a pagar' : 'Diferencia a favor'}: <span className="font-semibold tabular-nums text-slate-900">{clp(Math.abs(p.neto))}</span></p>
      {p.declarado !== null && <p className="mt-1 border-t border-[#f4eee3] pt-1 text-slate-600">F29 de ese mes: <span className="font-semibold tabular-nums text-slate-900">{clp(p.declarado)}</span></p>}
    </div>
  );
}

/** El IVA de doce meses: arriba de la línea se paga, abajo queda a favor. */
function BloqueIva({ serie }) {
  const hayDatos = serie.some(s => s.debito || s.credito);
  return (
    <Panel icono={Landmark} titulo="IVA mes a mes" sub="IVA de ventas − IVA de compras, últimos 12 meses">
      {!hayDatos ? (
        <p className="py-6 text-center text-sm text-slate-400">Todavía no hay IVA registrado en estos meses.</p>
      ) : (
        <div className="h-52" role="img" aria-label={`IVA de ventas menos IVA de compras por mes: ${serie.map(s => `${nombreMes(s.mes)} ${clp(s.neto)}`).join('; ')}`}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={serie} barCategoryGap="22%">
              <CartesianGrid vertical={false} stroke="#efe8dd" />
              <XAxis dataKey="mes" tickFormatter={(m) => MESES[Number(m.slice(5)) - 1]} tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} interval={0} />
              <YAxis tickFormatter={compacto} tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} width={48} />
              <ReferenceLine y={0} stroke="#94a3b8" />
              <Tooltip content={<DetalleIva />} cursor={{ fill: '#f4eee3', opacity: 0.6 }} />
              <Bar dataKey="neto" name="IVA" fill={COLOR_IVA} radius={[4, 4, 0, 0]} maxBarSize={18} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
      <p className="mt-3 text-xs text-slate-500">Calculado con tus libros. Lo que pagas de verdad es el F29, que además suma PPM y retenciones.</p>
    </Panel>
  );
}

const HOY_CHILE = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
const diasHasta = (iso) => {
  const [a, m, d] = iso.split('-').map(Number);
  const [ha, hm, hd] = HOY_CHILE().split('-').map(Number);
  return Math.round((Date.UTC(a, m - 1, d) - Date.UTC(ha, hm - 1, hd)) / 86_400_000);
};
const ICONO_VENCIMIENTO = { f29: Landmark, previred: Users, simple_pyme: Wallet, renta: ClipboardCheck };

/** Lo que viene, en orden. La cuenta regresiva va en palabras, no solo en color. */
function BloqueVencimientos({ lista }) {
  return (
    <Panel icono={CalendarClock} titulo="Próximos vencimientos" sub="Desde hoy, en orden">
      {lista.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-400">No hay vencimientos registrados.</p>
      ) : (
        <ol className="space-y-2.5">
          {lista.map(v => {
            const dias = diasHasta(v.fecha);
            const Icono = ICONO_VENCIMIENTO[v.tipo] || CalendarClock;
            const [, mm, dd] = v.fecha.split('-');
            const cuando = dias < 0 ? `Venció hace ${-dias} día${dias === -1 ? '' : 's'}` : dias === 0 ? 'Hoy' : dias === 1 ? 'Mañana' : `En ${dias} días`;
            const tono = dias < 0 ? 'text-red-700' : dias <= 7 ? 'text-amber-700' : 'text-slate-500';
            const e = v.tipo === 'f29' && v.estado ? estadoF29Cliente(v.estado) : null;
            return (
              <li key={`${v.tipo}-${v.fecha}-${v.detalle}`} className="flex items-center gap-3 rounded-xl border border-[#efe8dd] p-2.5">
                <div className="flex w-11 shrink-0 flex-col items-center rounded-lg bg-[#f4eee3]/70 py-1">
                  <span className="text-base font-bold leading-none tabular-nums text-slate-900">{Number(dd)}</span>
                  <span className="text-[10px] uppercase text-slate-500">{MESES[Number(mm) - 1]}</span>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 truncate text-sm font-semibold text-slate-900">
                    <Icono className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />{v.titulo}
                  </p>
                  <p className="truncate text-xs text-slate-500">
                    {v.detalle}{v.monto ? ` · ${clp(v.monto)}` : ''}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className={`text-xs font-bold ${tono}`}>{cuando}</p>
                  {e && <span className={`mt-0.5 inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${e.badge}`}>{e.label}</span>}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </Panel>
  );
}

/** Con quién trabajó en el año, y qué parte del total es cada uno. */
function BloquePrincipalesAnio({ principales, anual }) {
  const lista = (titulo, filas, total, color, vacio) => (
    <div>
      <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">{titulo}</h3>
      {filas.length === 0 ? <p className="py-3 text-sm text-slate-400">{vacio}</p> : (
        <ul className="space-y-2.5">
          {filas.map(f => {
            const parte = total > 0 ? (f.neto / total) * 100 : 0;
            return (
              <li key={f.rut}>
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="truncate text-slate-700" title={f.nombre || f.rut}>{f.nombre || f.rut}</span>
                  <span className="shrink-0 font-semibold tabular-nums text-slate-900">{clp(f.neto)}</span>
                </div>
                <div className="mt-1 flex items-center gap-2">
                  <div className="h-1.5 flex-1 rounded-full bg-slate-100">
                    <div className="h-1.5 rounded-full" style={{ width: `${Math.min(100, Math.max(2, parte))}%`, background: color }} />
                  </div>
                  <span className="w-16 shrink-0 text-right text-[11px] tabular-nums text-slate-500">{parte < 1 ? '<1' : Math.round(parte)}% del total</span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
  return (
    <Panel icono={Users} titulo={`Con quién trabajaste en ${anual.anio}`} sub="Tus 5 principales clientes y proveedores del año, y su parte del total" className="lg:col-span-2">
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        {lista('Clientes (con factura)', principales.clientes, anual.ventas.neto, COLOR_VENTAS, 'Sin facturas a clientes este año.')}
        {lista('Proveedores', principales.proveedores, anual.compras.neto, COLOR_COMPRAS, 'Sin compras este año.')}
      </div>
      <p className="mt-4 text-xs text-slate-500">Las ventas con boleta o tarjeta no tienen cliente con RUT: cuentan en el total, pero no aparecen en la lista.</p>
    </Panel>
  );
}

// Los colores de estado van siempre con su palabra (leyenda y título de cada mes).
const ESTADO_PAGO = {
  a_tiempo:   { label: 'Pagada a tiempo', punto: 'bg-emerald-500' },
  con_atraso: { label: 'Pagada con atraso', punto: 'bg-amber-500' },
  por_pagar:  { label: 'Por pagar', punto: 'bg-slate-300' },
  vencida:    { label: 'Vencida', punto: 'bg-red-500' },
};

/** Sus últimas facturas de Simple Pyme, cada una con cómo se pagó. */
function BloquePagos({ pagos }) {
  const pagadas = pagos.filter(p => p.estado === 'a_tiempo' || p.estado === 'con_atraso');
  const aTiempo = pagos.filter(p => p.estado === 'a_tiempo').length;
  const presentes = Object.keys(ESTADO_PAGO).filter(k => pagos.some(p => p.estado === k));
  return (
    <Panel icono={Wallet} titulo="Tus pagos a Simple Pyme" sub="Últimas facturas, de la más antigua a la más nueva">
      {pagos.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-400">Todavía no hay facturas de Simple Pyme a tu nombre.</p>
      ) : (
        <>
          <p className="mb-3 text-2xl font-bold tabular-nums text-slate-900">
            {pagadas.length ? `${aTiempo} de ${pagadas.length}` : '—'}
            <span className="ml-2 text-sm font-medium text-slate-500">pagadas a tiempo</span>
          </p>
          <ol className="flex gap-1.5">
            {pagos.map((p, i) => {
              const e = ESTADO_PAGO[p.estado];
              const texto = `${p.periodo ? nombreMes(p.periodo, true) : ''}${p.folio ? ` · N° ${p.folio}` : ''} · ${clp(p.total)} · ${e.label}${p.pago ? ` el ${fechaCorta(p.pago)}` : p.vencimiento ? ` · vence el ${fechaCorta(p.vencimiento)}` : ''}`;
              return (
                <li key={`${p.folio}-${i}`} title={texto} aria-label={texto} className="flex flex-1 flex-col items-center gap-1">
                  <span className={`h-7 w-full rounded-md ${e.punto}`} />
                  <span className="text-[10px] text-slate-500">{p.periodo ? MESES[Number(p.periodo.slice(5)) - 1] : ''}</span>
                </li>
              );
            })}
          </ol>
          <ul className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600">
            {presentes.map(k => (
              <li key={k} className="flex items-center gap-1.5"><span className={`h-2.5 w-2.5 rounded-sm ${ESTADO_PAGO[k].punto}`} />{ESTADO_PAGO[k].label}</li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}

// ── Página ───────────────────────────────────────────────────────────────────

export default function ResumenCliente() {
  const { user, selectedCompany } = useAuth();
  // La empresa elegida en el selector de arriba (solo las suyas).
  const empresa = selectedCompany?.id
    ? { id: selectedCompany.id, razonSocial: selectedCompany.razonSocial || selectedCompany.razon_social }
    : null;
  const [periodo, setPeriodo] = useState('');      // '' = el mes en curso, lo decide el servidor
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState(null);
  const [clavesListas, setClavesListas] = useState(null);   // null = revisando

  useEffect(() => {
    if (!empresa?.id || !user?.sessionId) return;
    let cancelado = false;
    setDatos(null); setError(null);
    (async () => {
      try {
        const res = await getResumenPortalApi(user.sessionId, empresa.id, periodo);
        const d = await res.json();
        if (cancelado) return;
        if (!res.ok || d.success === false) setError(d.message || 'No se pudo cargar el resumen.');
        else setDatos(d);
      } catch {
        if (!cancelado) setError('No se pudo conectar con el servidor.');
      }
    })();
    return () => { cancelado = true; };
  }, [empresa?.id, user?.sessionId, periodo]);

  // Las claves son de la persona, no de la empresa: se piden una vez.
  useEffect(() => {
    if (!user?.sessionId) return;
    (async () => {
      try {
        const res = await getCredencialGlobalApi(user.sessionId);
        const d = await res.json();
        setClavesListas(!!(d.tieneCredenciales && d.tienePfx));
      } catch { setClavesListas(false); }
    })();
  }, [user?.sessionId]);

  if (!empresa) return <SinEmpresa />;

  const actual = datos?.periodo;
  const nuncaSincronizado = datos && !datos.datosAl;
  const atrasado = datos?.datosAl && diasDesde(datos.datosAl) > 7;

  return (
    <div className="space-y-5">
      {/* ENCABEZADO: a quién, qué mes y la acción de todos los días. */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-[#1a1c1e]">Hola, {String(user?.nombre || '').split(' ')[0]}</h1>
          <p className="truncate text-sm text-slate-500">Así va {empresa.razonSocial}.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {actual && actual !== MES_HOY && (
            <button onClick={() => setPeriodo(MES_HOY)} className="rounded-lg px-2.5 py-1.5 text-xs font-bold text-[#199b4d] hover:bg-emerald-50">
              Volver a este mes
            </button>
          )}
          <div className="flex items-center gap-1 rounded-xl border border-[#efe8dd] bg-white p-1 shadow-sm">
            <button onClick={() => actual && setPeriodo(moverMes(actual, -1))} disabled={!actual}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-40" aria-label="Mes anterior">
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-[130px] text-center text-sm font-bold capitalize text-slate-800" aria-live="polite">{actual ? nombreMes(actual, true) : '…'}</span>
            <button onClick={() => actual && setPeriodo(moverMes(actual, 1))} disabled={!actual || actual >= MES_HOY}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-40" aria-label="Mes siguiente">
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <Link to="/facturacion?sub=emision"
            className="inline-flex items-center gap-2 rounded-xl bg-[#199b4d] px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[#147a3d]">
            <FilePlus2 className="h-4 w-4" aria-hidden="true" />Emitir factura
          </Link>
        </div>
      </div>

      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      {!datos && !error && (
        <div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-[#199b4d]" aria-label="Cargando" /></div>
      )}

      {datos && (
        <>
          <PrimerosPasos clavesListas={clavesListas} emitidas={datos.emitidasPorElCliente} sincronizado={!nuncaSincronizado} />

          {/* Reuniones y gastos menores (10-11-2026): no dependen de la
              sincronización con el SII, así que van siempre. */}
          <AgendaYGastosCliente empresa={empresa} sessionId={user?.sessionId} />
          <BancoCliente empresaId={empresa?.id} />

          {nuncaSincronizado ? (
            // Sin ningún documento todavía: un solo mensaje claro en vez de
            // una pantalla entera de ceros que se lee como «no vendí nada».
            <div className={`${CAJA} p-8 text-center`} role="status">
              <RefreshCw className="mx-auto mb-3 h-10 w-10 text-[#199b4d]" aria-hidden="true" />
              <h2 className="text-lg font-bold text-slate-900">Estamos trayendo tus compras y ventas del SII</h2>
              <p className="mx-auto mt-1 max-w-lg text-sm text-slate-500">
                Simple Pyme las sincroniza por ti. Apenas estén, acá vas a ver tu F29, tus ventas y compras mes a mes y el acumulado del año.
              </p>
              <CuentaEnLinea cuenta={datos.cuenta} />
            </div>
          ) : (
            <>
              <p className={`flex items-center gap-1.5 text-xs ${atrasado ? 'text-amber-700' : 'text-slate-500'}`}>
                {atrasado ? <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" /> : <Info className="h-3.5 w-3.5" aria-hidden="true" />}
                Datos traídos del SII al {new Date(datos.datosAl).toLocaleDateString('es-CL')}
                {` (${diasDesde(datos.datosAl) === 0 ? 'hoy' : `hace ${diasDesde(datos.datosAl)} día${diasDesde(datos.datosAl) === 1 ? '' : 's'}`})`}.
                {' '}Lo emitido o recibido después todavía no aparece.
              </p>

              {/* CUATRO NÚMEROS */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <Indicador icono={Receipt} acento={COLOR_VENTAS} titulo="Ventas netas" valor={clp(datos.ventas.mes.neto)}
                  pie={<Variacion actual={datos.ventas.mes.neto} anterior={datos.ventas.anterior.neto} />} />
                <Indicador icono={ShoppingCart} acento={COLOR_COMPRAS} titulo="Compras netas" valor={clp(datos.compras.mes.neto)}
                  pie={<Variacion actual={datos.compras.mes.neto} anterior={datos.compras.anterior.neto} />} />
                <IndicadorF29 f29={datos.f29} />
                <IndicadorCuenta cuenta={datos.cuenta} />
              </div>

              {/* TRES COLUMNAS */}
              <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
                <BloqueF29 f29={datos.f29} historial={datos.historialF29} periodo={datos.periodo} />
                <BloqueMovimientos datos={datos} />
                <BloqueAnual anual={datos.anual} />
              </div>

              {datos.remuneraciones && <BloqueRemuneraciones rem={datos.remuneraciones} />}

              {/* MÁS DETALLE: solo para mirar. */}
              <h2 className="pt-2 text-xs font-bold uppercase tracking-wider text-slate-500">Más detalle</h2>
              <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
                <BloqueComoVendes composicion={datos.composicionVentas} periodo={datos.periodo} />
                <BloqueIva serie={datos.ivaSerie} />
                <BloqueVencimientos lista={datos.vencimientos} />
              </div>
              <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
                <BloquePrincipalesAnio principales={datos.principalesAnio} anual={datos.anual} />
                <BloquePagos pagos={datos.pagosSimplePyme} />
              </div>
            </>
          )}

          {/* Los vencimientos y los pagos no dependen de la sincronización:
              también los ve quien todavía no tiene compras y ventas. */}
          {nuncaSincronizado && (
            <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
              <BloqueVencimientos lista={datos.vencimientos} />
              <BloquePagos pagos={datos.pagosSimplePyme} />
            </div>
          )}
        </>
      )}
    </div>
  );
}

function IndicadorF29({ f29 }) {
  const e = estadoF29Cliente(f29.estado);
  const estimado = f29.fuente === 'libros';
  const monto = estimado ? f29.ivaDeterminado : f29.totalPagar;
  return (
    <Indicador icono={ClipboardCheck} acento="#7a5c00"
      titulo={estimado ? (monto >= 0 ? 'IVA estimado' : 'IVA a favor (est.)') : 'F29 a pagar'}
      valor={clp(Math.abs(monto || 0))}
      pie={
        <span className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ring-1 ${e.badge}`}>{e.label}</span>
          {f29.estado === 'declarado' && f29.fechaPago ? `pagado el ${fechaCorta(f29.fechaPago)}` : `vence el ${fechaCorta(f29.vencimiento)}`}
        </span>
      } />
  );
}

function IndicadorCuenta({ cuenta }) {
  const debe = cuenta.deuda > 0;
  return (
    <Indicador icono={Wallet} acento="#52514e" titulo="Tu cuenta con Simple Pyme" a="/CRM?sub=list"
      valor={debe ? clp(cuenta.deuda) : <span className="text-emerald-700">Al día</span>}
      pie={
        <span className="text-xs text-slate-500">
          {debe
            ? `${cuenta.facturasImpagas} factura${cuenta.facturasImpagas === 1 ? '' : 's'} por pagar${cuenta.proximoVencimiento ? ` · vence el ${fechaCorta(cuenta.proximoVencimiento)}` : ''}`
            : 'Sin facturas pendientes'}
        </span>
      } />
  );
}

function CuentaEnLinea({ cuenta }) {
  if (!cuenta?.deuda) return null;
  return (
    <p className="mt-4 text-sm text-slate-600">
      Tu cuenta con Simple Pyme: <span className="font-bold text-slate-900">{clp(cuenta.deuda)} por pagar</span>.{' '}
      <Link to="/CRM?sub=list" className="font-bold text-[#199b4d] hover:underline">Ver detalle</Link>
    </p>
  );
}

/** Una cuenta de cliente sin empresa asignada todavía. */
function SinEmpresa() {
  return (
    <div className={`${CAJA} p-8 text-center`}>
      <Building2 className="mx-auto mb-3 h-10 w-10 text-slate-300" />
      <h2 className="text-lg font-bold text-slate-900">Tu cuenta todavía no tiene una empresa asignada</h2>
      <p className="mt-1 text-sm text-slate-500">Simple Pyme tiene que vincularla. Escríbenos y lo dejamos listo.</p>
    </div>
  );
}
