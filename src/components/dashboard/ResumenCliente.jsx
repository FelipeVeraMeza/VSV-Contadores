// ============================================================================
// DASHBOARD DEL CLIENTE — compras y ventas del período de su empresa.
// ----------------------------------------------------------------------------
// Sale del libro de SU empresa (documentos_emitidos_empresa / _recibidos_), el
// mismo que sincroniza la oficina desde el SII. Si la oficina todavía no lo
// sincronizó, el mes sale en cero: por eso arriba va «datos al …», para que un
// cero no se lea como «no vendí nada».
// ============================================================================
import React, { useEffect, useState } from 'react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts';
import { ChevronLeft, ChevronRight, TrendingUp, TrendingDown, Receipt, ShoppingCart, Percent, ClipboardCheck, Loader2, Info } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { getResumenPortalApi } from '@/services/portalService';
import { clp } from '@/lib/montosCobro';
import { Building2 } from 'lucide-react';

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

function Variacion({ actual, anterior }) {
  if (!anterior) return <span className="text-xs text-slate-400">Sin mes anterior para comparar</span>;
  const pct = Math.round(((actual - anterior) / Math.abs(anterior)) * 100);
  const sube = pct >= 0;
  const Icono = sube ? TrendingUp : TrendingDown;
  return (
    <span className="flex items-center gap-1 text-xs text-slate-500">
      <Icono className={`h-3.5 w-3.5 ${sube ? 'text-emerald-600' : 'text-rose-600'}`} />
      <span className="font-semibold text-slate-700">{sube ? '+' : ''}{pct}%</span> vs. mes anterior ({clp(anterior)})
    </span>
  );
}

function Tarjeta({ icono: Icono, titulo, valor, pie, acento }) {
  return (
    <div className="rounded-2xl border border-[#efe8dd] bg-white p-5 shadow-sm">
      <div className="mb-3 flex items-center gap-2">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg" style={{ background: `${acento}1a` }}>
          <Icono className="h-4 w-4" style={{ color: acento }} />
        </span>
        <p className="text-xs font-bold uppercase tracking-wider text-slate-500">{titulo}</p>
      </div>
      <p className="text-2xl font-bold tabular-nums text-[#1a1c1e]">{valor}</p>
      <div className="mt-1.5 min-h-[18px]">{pie}</div>
    </div>
  );
}

function DetalleBarra({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-[#efe8dd] bg-white px-3 py-2 text-xs shadow-md">
      <p className="mb-1 font-bold text-slate-900">{nombreMes(label, true)}</p>
      {payload.map(p => (
        <p key={p.dataKey} className="flex items-center gap-2 text-slate-600">
          <span className="h-2 w-2 rounded-sm" style={{ background: p.color }} />
          {p.name}: <span className="font-semibold tabular-nums text-slate-900">{clp(p.value)}</span>
        </p>
      ))}
    </div>
  );
}

function Ranking({ titulo, filas, color, vacio }) {
  const maximo = Math.max(1, ...filas.map(f => f.neto));
  return (
    <div className="rounded-2xl border border-[#efe8dd] bg-white p-5 shadow-sm">
      <h3 className="mb-3 text-sm font-bold text-slate-900">{titulo}</h3>
      {filas.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-400">{vacio}</p>
      ) : (
        <ul className="space-y-3">
          {filas.map(f => (
            <li key={f.rut}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="truncate text-slate-700" title={f.nombre || f.rut}>{f.nombre || f.rut}</span>
                <span className="shrink-0 font-semibold tabular-nums text-slate-900">{clp(f.neto)}</span>
              </div>
              <div className="mt-1 h-1.5 rounded-full bg-slate-100">
                <div className="h-1.5 rounded-full" style={{ width: `${Math.max(2, (f.neto / maximo) * 100)}%`, background: color }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function ResumenCliente() {
  const { user, selectedCompany } = useAuth();
  // La empresa elegida en el selector de arriba (solo las suyas).
  const empresa = selectedCompany?.id
    ? { id: selectedCompany.id, razonSocial: selectedCompany.razonSocial || selectedCompany.razon_social }
    : null;
  const [periodo, setPeriodo] = useState('');      // '' = el mes en curso, lo decide el servidor
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState(null);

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

  if (!empresa) return <SinEmpresa />;

  const actual = datos?.periodo;
  const sinMovimiento = datos && !datos.ventas.mes.documentos && !datos.compras.mes.documentos;
  const iva = datos?.ivaEstimado ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[#1a1c1e]">Hola, {String(user?.nombre || '').split(' ')[0]}</h1>
          <p className="text-sm text-slate-500">Así va {empresa.razonSocial} este período.</p>
        </div>
        <div className="flex items-center gap-1 self-start rounded-xl border border-[#efe8dd] bg-white p-1 shadow-sm sm:self-auto">
          <button onClick={() => actual && setPeriodo(moverMes(actual, -1))} disabled={!actual}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-40" aria-label="Mes anterior">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-[130px] text-center text-sm font-bold capitalize text-slate-800">{actual ? nombreMes(actual, true) : '…'}</span>
          <button onClick={() => actual && setPeriodo(moverMes(actual, 1))} disabled={!actual || actual >= MES_HOY}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-40" aria-label="Mes siguiente">
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {error && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      {!datos && !error && (
        <div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-[#199b4d]" /></div>
      )}

      {datos && (
        <>
          <p className="flex items-center gap-1.5 text-xs text-slate-500">
            <Info className="h-3.5 w-3.5" />
            {datos.datosAl
              ? <>Datos traídos del SII al {new Date(datos.datosAl).toLocaleDateString('es-CL')}. Lo emitido o recibido después todavía no aparece.</>
              : <>Todavía no hemos traído tus compras y ventas desde el SII. Simple Pyme las sincroniza por ti.</>}
          </p>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Tarjeta icono={Receipt} acento={COLOR_VENTAS} titulo="Ventas netas" valor={clp(datos.ventas.mes.neto)}
              pie={<Variacion actual={datos.ventas.mes.neto} anterior={datos.ventas.anterior.neto} />} />
            <Tarjeta icono={ShoppingCart} acento={COLOR_COMPRAS} titulo="Compras netas" valor={clp(datos.compras.mes.neto)}
              pie={<Variacion actual={datos.compras.mes.neto} anterior={datos.compras.anterior.neto} />} />
            <Tarjeta icono={Percent} acento="#7a5c00" titulo={iva >= 0 ? 'IVA estimado a pagar' : 'IVA a favor (estimado)'}
              valor={clp(Math.abs(iva))}
              pie={<span className="text-xs text-slate-500">IVA ventas {clp(datos.ventas.mes.iva)} − IVA compras {clp(datos.compras.mes.iva)}</span>} />
            <Tarjeta icono={ClipboardCheck} acento="#52514e" titulo="Declaración F29"
              valor={<span className="text-lg capitalize">{datos.f29.estado || 'Sin información'}</span>}
              pie={<span className="text-xs text-slate-500">{datos.f29.periodo ? `Período ${datos.f29.periodo}` : 'La lleva Simple Pyme'}</span>} />
          </div>

          {sinMovimiento && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              No hay compras ni ventas registradas en {nombreMes(actual, true)}. Si sí tuviste movimiento, puede que todavía no se haya sincronizado.
            </div>
          )}

          <div className="rounded-2xl border border-[#efe8dd] bg-white p-5 shadow-sm">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Ventas y compras netas</h3>
                <p className="text-xs text-slate-500">Últimos 6 meses</p>
              </div>
              <div className="flex gap-4 text-xs text-slate-600" aria-hidden="true">
                <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: COLOR_VENTAS }} />Ventas</span>
                <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: COLOR_COMPRAS }} />Compras</span>
              </div>
            </div>
            <div className="h-64" role="img" aria-label={`Ventas y compras netas de los últimos 6 meses: ${datos.serie.map(s => `${nombreMes(s.mes)} ventas ${clp(s.ventas)}, compras ${clp(s.compras)}`).join('; ')}`}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={datos.serie} barGap={2} barCategoryGap="28%">
                  <CartesianGrid vertical={false} stroke="#efe8dd" />
                  <XAxis dataKey="mes" tickFormatter={(m) => nombreMes(m)} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={compacto} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} width={56} />
                  <Tooltip content={<DetalleBarra />} cursor={{ fill: '#f4eee3', opacity: 0.6 }} />
                  <Bar dataKey="ventas" name="Ventas" fill={COLOR_VENTAS} radius={[4, 4, 0, 0]} maxBarSize={22} />
                  <Bar dataKey="compras" name="Compras" fill={COLOR_COMPRAS} radius={[4, 4, 0, 0]} maxBarSize={22} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Ranking titulo="A quién le vendiste más" filas={datos.principalesClientes} color={COLOR_VENTAS} vacio="Sin ventas este mes." />
            <Ranking titulo="A quién le compraste más" filas={datos.principalesProveedores} color={COLOR_COMPRAS} vacio="Sin compras este mes." />
          </div>
        </>
      )}
    </div>
  );
}

/** Una cuenta de cliente sin empresa asignada todavía. */
function SinEmpresa() {
  return (
    <div className="rounded-2xl border border-[#efe8dd] bg-white p-8 text-center shadow-sm">
      <Building2 className="mx-auto mb-3 h-10 w-10 text-slate-300" />
      <h2 className="text-lg font-bold text-slate-900">Tu cuenta todavía no tiene una empresa asignada</h2>
      <p className="mt-1 text-sm text-slate-500">Simple Pyme tiene que vincularla. Escríbenos y lo dejamos listo.</p>
    </div>
  );
}
