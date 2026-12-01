import { motion } from 'framer-motion';
import {
  TrendingUp, TrendingDown, FileText, Wallet,
  Shield, Loader2,
  ArrowUpRight, ArrowDownRight, Receipt, Banknote, Building2,
  ClipboardCheck, Users, ShoppingCart, Clock, AlertTriangle,
} from 'lucide-react';
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip,
} from 'recharts';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth.jsx';
import { useQuery } from '@tanstack/react-query';
import { getDashboardApi } from '@/services/dashboardService';
import { useNavigate } from 'react-router-dom';
import ResumenCliente from '@/components/dashboard/ResumenCliente';

// ─────────────────────────────────────────────────────────────────────────────
// SOLO DATOS DE VERDAD · 30-11-2026
// El 23-11 se agregaron aquí datos de EJEMPLO (serie, gastos, actividad,
// vencimientos y cobranza inventados, con deudores ficticios) y hasta las cuatro
// cifras de arriba caían a números inventados si el mes venía en cero. Tarea
// «DECIDIR · Qué sobra y qué falta en el dashboard»: sobra todo número
// inventado; cada sección lee del servidor (dashboard.controllers.js) o no se
// muestra. Un cero real es mejor que un número que no existe.
// ─────────────────────────────────────────────────────────────────────────────
const COLOR_INGRESOS = '#199b4d';
const COLOR_GASTOS = '#2a78d6';

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
/** '2026-01' → 'Ene 26'; el resto, solo el mes. */
const etiquetaMes = (k) => {
  const [a, m] = String(k).split('-').map(Number);
  return `${MESES[m - 1]}${m === 1 ? ` ${String(a).slice(2)}` : ''}`;
};

// Próxima fecha (desde hoy) en que cae el día `dia` del mes; `null` = fin de mes.
const proximaFecha = (dia) => {
  const hoy = new Date();
  hoy.setHours(0, 0, 0, 0);
  for (let k = 0; k < 2; k++) {
    const base = new Date(hoy.getFullYear(), hoy.getMonth() + k, 1);
    const d = dia ?? new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
    const f = new Date(base.getFullYear(), base.getMonth(), d);
    if (f >= hoy) return f;
  }
  return hoy;
};

// Cuánto hace, en palabras («Hace 12 min», «Ayer», «Hace 3 días»).
const haceCuanto = (fecha) => {
  const min = Math.round((Date.now() - new Date(fecha).getTime()) / 60000);
  if (min < 1) return 'Recién';
  if (min < 60) return `Hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `Hace ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? 'Ayer' : `Hace ${d} días`;
};

// Ícono y color de una línea de la bitácora según su módulo.
const ICONO_MODULO = {
  cobros: { icono: Banknote, color: 'bg-blue-50 text-[#2a78d6]' },
  facturacion: { icono: Receipt, color: 'bg-emerald-50 text-[#199b4d]' },
  contabilidad: { icono: ClipboardCheck, color: 'bg-amber-50 text-[#7a5c00]' },
  crm: { icono: Building2, color: 'bg-violet-50 text-violet-600' },
  rrhh: { icono: Users, color: 'bg-emerald-50 text-[#199b4d]' },
  compras: { icono: ShoppingCart, color: 'bg-slate-100 text-slate-600' },
};
const iconoDe = (modulo) => ICONO_MODULO[String(modulo || '').toLowerCase()] || { icono: FileText, color: 'bg-slate-100 text-slate-600' };

// ─────────────────────────────────────────────────────────────────────────────

const clp = (value) => {
  const num = Number(value);
  if (isNaN(num)) return '$0';
  return new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', minimumFractionDigits: 0 }).format(num);
};

const compacto = (n) => {
  const v = Math.abs(n);
  if (v >= 1_000_000) return `$${(n / 1_000_000).toLocaleString('es-CL', { maximumFractionDigits: 1 })}M`;
  if (v >= 1_000) return `$${Math.round(n / 1_000).toLocaleString('es-CL')}k`;
  return `$${n}`;
};

const variacion = (actual, anterior) => (anterior ? ((actual - anterior) / Math.abs(anterior)) * 100 : null);

const Tarjeta = ({ children, className = '', delay = 0 }) => (
  <motion.div
    initial={{ opacity: 0, y: 16 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.45, delay }}
    className={`bg-white rounded-2xl p-6 border border-[#efe8dd] shadow-sm ${className}`}
  >
    {children}
  </motion.div>
);

const Encabezado = ({ titulo, subtitulo, accion }) => (
  <div className="flex items-start justify-between gap-3 mb-5">
    <div className="min-w-0">
      <h3 className="text-lg font-semibold text-[#1a1c1e]">{titulo}</h3>
      {subtitulo && <p className="text-slate-500 text-sm mt-0.5">{subtitulo}</p>}
    </div>
    {accion}
  </div>
);

const Vacio = ({ children }) => (
  <p className="rounded-xl bg-[#f8f5ef] px-4 py-6 text-center text-sm text-slate-500">{children}</p>
);

const Delta = ({ valor, invertido = false }) => {
  if (valor == null || !isFinite(valor)) return null;
  const sube = valor >= 0;
  const bueno = invertido ? !sube : sube;
  const Icono = sube ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-xs font-semibold ${bueno ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-600'}`}>
      <Icono className="h-3.5 w-3.5" />
      {Math.abs(valor).toLocaleString('es-CL', { maximumFractionDigits: 1 })}%
    </span>
  );
};

const Sparkline = ({ data, dataKey, color, id }) => (
  <div className="h-10 w-24 shrink-0" aria-hidden="true">
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} margin={{ top: 2, right: 0, left: 0, bottom: 2 }}>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.25} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <Area type="monotone" dataKey={dataKey} stroke={color} strokeWidth={1.75} fill={`url(#${id})`} isAnimationActive={false} />
      </AreaChart>
    </ResponsiveContainer>
  </div>
);

const DetalleFlujo = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="rounded-xl border border-[#efe8dd] bg-white px-3 py-2 text-xs shadow-md">
      <p className="mb-1 font-semibold text-slate-900">{label}</p>
      <p className="flex justify-between gap-4"><span className="text-slate-500">Ingresos</span><span className="font-medium" style={{ color: COLOR_INGRESOS }}>{clp(p.ingresos)}</span></p>
      <p className="flex justify-between gap-4"><span className="text-slate-500">Gastos</span><span className="font-medium" style={{ color: COLOR_GASTOS }}>{clp(p.gastos)}</span></p>
      <p className="mt-1 flex justify-between gap-4 border-t border-[#f4eee3] pt-1"><span className="text-slate-500">Resultado</span><span className="font-semibold text-slate-900">{clp(p.resultado)}</span></p>
    </div>
  );
};

const DashboardEquipo = () => {
  const navigate = useNavigate();
  const { user, selectedCompany, logout } = useAuth();

  const isAdmin = user?.rol === 'Administrador';

  const { data: dashboardData, isLoading } = useQuery({
    queryKey: ['dashboard-data', selectedCompany?.id],
    queryFn: async () => {
      if (!selectedCompany?.id) return null;
      const res = await getDashboardApi(user.sessionId, selectedCompany.id);
      if (res.status === 401) {
        logout();
        throw new Error('Sesión expirada');
      }
      if (!res.ok) throw new Error('No se pudieron leer las cifras del panel');
      return res.json();
    },
    enabled: !!selectedCompany?.id && selectedCompany.id.length > 20,
    staleTime: 1000 * 60 * 5,
  });

  if (!selectedCompany?.id && !isAdmin) {
    return (
      <div className="flex flex-col items-center justify-center h-[70vh] text-center text-slate-900 bg-white rounded-2xl border border-[#efe8dd] shadow-sm p-8">
        <Loader2 className="h-12 w-12 text-[#199b4d] animate-spin mb-6" />
        <h1 className="text-2xl font-bold mb-3">Cargando tu empresa</h1>
        <p className="text-sm text-slate-500 max-w-sm">
          Si no avanza, elige una empresa en el menú de arriba.
        </p>
      </div>
    );
  }

  if (isLoading && !!selectedCompany?.id) {
    return (
      <div className="flex flex-col items-center justify-center h-[70vh] text-slate-900">
        <Loader2 className="h-12 w-12 text-[#199b4d] animate-spin mb-4" />
        <p className="text-slate-500 animate-pulse">Cargando las cifras del mes…</p>
      </div>
    );
  }

  // Todo lo que se muestra viene del servidor. Si algo no llegó, se dice; no se
  // rellena con números de ejemplo.
  const serie = (dashboardData?.serie || []).map((m) => ({ ...m, etiqueta: etiquetaMes(m.mes) }));
  const anterior = serie.length >= 2 ? serie[serie.length - 2] : null;

  const ingresos = Number(dashboardData?.ingresosMes) || 0;
  const gastos = Number(dashboardData?.gastosMes) || 0;
  const resultado = ingresos - gastos;
  const margen = ingresos ? (resultado / ingresos) * 100 : null;
  const dte = Number(dashboardData?.dteEmitidos) || 0;

  const proveedores = dashboardData?.proveedores || [];
  const actividad = dashboardData?.actividad || [];
  const cobranza = dashboardData?.cobranza || null;
  const vencimientos = dashboardData?.vencimientos || null;
  const oficinas = dashboardData?.oficinas || null;

  const razonSocial = selectedCompany?.razonSocial || (isAdmin ? 'Todas las empresas (vista global)' : 'Sin razón social');
  const nombreMesActual = new Date().toLocaleString('es-CL', { month: 'long', year: 'numeric' });
  const hora = new Date().getHours();
  const saludo = hora < 12 ? 'Buenos días' : hora < 20 ? 'Buenas tardes' : 'Buenas noches';

  const hayHistoria = serie.some((m) => m.ingresos || m.gastos);
  const stats = [
    {
      title: 'Ingresos del mes', value: clp(ingresos), icon: TrendingUp, color: 'from-green-500 to-emerald-600',
      delta: anterior ? variacion(ingresos, anterior.ingresos) : null, spark: 'ingresos', sparkColor: COLOR_INGRESOS,
    },
    {
      title: 'Gastos del mes', value: clp(gastos), icon: TrendingDown, color: 'from-blue-500 to-cyan-600',
      delta: anterior ? variacion(gastos, anterior.gastos) : null, invertido: true, spark: 'gastos', sparkColor: COLOR_GASTOS,
    },
    {
      title: 'Resultado del mes', value: clp(resultado), icon: Wallet, color: 'from-amber-500 to-orange-500',
      sub: margen == null ? 'Sin ventas este mes' : `Margen ${margen.toLocaleString('es-CL', { maximumFractionDigits: 1 })}%`,
      delta: anterior ? variacion(resultado, anterior.resultado) : null, spark: 'resultado', sparkColor: '#7a5c00',
    },
    {
      title: 'DTE emitidos', value: dte.toLocaleString('es-CL'), icon: FileText, color: 'from-purple-500 to-violet-600',
      sub: 'Facturas, boletas y notas del mes',
    },
  ];

  const ingresos12 = serie.reduce((s, m) => s + m.ingresos, 0);
  const gastos12 = serie.reduce((s, m) => s + m.gastos, 0);
  const totalProveedores = proveedores.reduce((s, p) => s + p.monto, 0);
  const pctVencido = cobranza?.porCobrar ? (cobranza.vencido / cobranza.porCobrar) * 100 : 0;

  const hoy = new Date();
  hoy.setHours(0, 0, 0, 0);
  const proximos = (vencimientos || [])
    .map((v) => ({ ...v, fecha: proximaFecha(v.dia) }))
    .sort((a, b) => a.fecha - b.fecha);

  return (
    <div className="space-y-6" data-testid="dashboard-equipo">
      {/* Encabezado */}
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-[#199b4d] capitalize">{nombreMesActual}</p>
          <h1 className="text-3xl font-bold text-[#1a1c1e] mt-1">{saludo}, {user?.nombre?.split(' ')[0] || 'equipo'}</h1>
          <p className="text-slate-600 mt-1">
            Resumen de <span className="text-slate-900 font-semibold">{razonSocial}</span>
          </p>
        </div>

        {isAdmin && (
          <Button
            variant="outline"
            onClick={() => navigate('/admin')}
            className="border border-[#e5ddd0] bg-white text-slate-700 hover:bg-slate-100 h-11 px-4 w-full sm:w-auto flex items-center justify-center text-sm font-bold transition-all"
          >
            <Shield className="h-4 w-4 mr-2 shrink-0" />
            <span className="whitespace-nowrap">Administración</span>
          </Button>
        )}
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {stats.map((stat, index) => {
          const Icon = stat.icon;
          return (
            <Tarjeta key={stat.title} delay={index * 0.07} className="!p-5 hover:shadow-md transition-shadow">
              <div className={`w-10 h-10 bg-gradient-to-r ${stat.color} rounded-xl flex items-center justify-center shadow-sm`}>
                <Icon className="h-5 w-5 text-white" />
              </div>
              <p className="text-slate-500 text-sm mt-4">{stat.title}</p>
              <div className="flex items-end justify-between gap-2 mt-1">
                <div className="min-w-0">
                  <h3 className="text-2xl font-bold text-[#1a1c1e] truncate">{stat.value}</h3>
                  <div className="flex items-center gap-2 mt-1.5 min-h-[22px]">
                    <Delta valor={stat.delta} invertido={stat.invertido} />
                    {stat.delta != null && isFinite(stat.delta) && <span className="text-xs text-slate-400">vs mes anterior</span>}
                  </div>
                  {stat.sub && <p className="text-xs text-slate-500 mt-1">{stat.sub}</p>}
                </div>
                {stat.spark && hayHistoria && <Sparkline data={serie} dataKey={stat.spark} color={stat.sparkColor} id={`spark-${stat.spark}`} />}
              </div>
            </Tarjeta>
          );
        })}
      </div>

      {/* Oficinas virtuales: la misma cuenta que «Contratos → Por renovar» */}
      {oficinas && oficinas.total > 0 && (
        <Tarjeta delay={0.12} className="!p-5">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between" data-testid="dashboard-oficinas">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-50 text-violet-600">
                <Building2 className="h-5 w-5" />
              </span>
              <div>
                <p className="text-sm font-semibold text-[#1a1c1e]">Oficinas virtuales</p>
                <p className="text-xs text-slate-500">{oficinas.total} cliente{oficinas.total === 1 ? '' : 's'} con el plan · aviso {oficinas.diasAviso} días antes</p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 md:flex md:gap-3">
              {[
                { t: 'Vigentes', n: oficinas.vigentes, c: 'text-[#199b4d] bg-emerald-50' },
                { t: 'Por vencer', n: oficinas.porVencer, c: 'text-amber-700 bg-amber-50' },
                { t: 'Vencidas', n: oficinas.vencidas, c: 'text-red-600 bg-red-50' },
                { t: 'Sin fecha', n: oficinas.sinFecha, c: 'text-slate-600 bg-slate-100' },
              ].map((x) => (
                <div key={x.t} className={`rounded-xl px-4 py-2 text-center ${x.c}`}>
                  <p className="text-xl font-bold leading-tight">{x.n}</p>
                  <p className="text-[11px] font-medium">{x.t}</p>
                </div>
              ))}
              <Button variant="ghost" size="sm" onClick={() => navigate('/oficina-virtual-admin?sub=contratos')} className="col-span-2 text-slate-600 hover:bg-slate-100 sm:col-span-4 md:col-span-1 md:self-center">
                Ver por renovar
              </Button>
            </div>
          </div>
        </Tarjeta>
      )}

      {/* Flujo + proveedores */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <Tarjeta className="xl:col-span-2" delay={0.15}>
          <Encabezado titulo="Ingresos vs gastos" subtitulo="Últimos 12 meses, montos netos" />

          <div className="grid grid-cols-3 gap-3 mb-5">
            <div className="rounded-xl bg-[#f8f5ef] px-4 py-3">
              <p className="text-xs text-slate-500">Ingresos 12 meses</p>
              <p className="text-lg font-bold text-[#1a1c1e]">{compacto(ingresos12)}</p>
            </div>
            <div className="rounded-xl bg-[#f8f5ef] px-4 py-3">
              <p className="text-xs text-slate-500">Gastos 12 meses</p>
              <p className="text-lg font-bold text-[#1a1c1e]">{compacto(gastos12)}</p>
            </div>
            <div className="rounded-xl bg-[#f8f5ef] px-4 py-3">
              <p className="text-xs text-slate-500">Resultado</p>
              <p className={`text-lg font-bold ${ingresos12 - gastos12 >= 0 ? 'text-[#199b4d]' : 'text-red-600'}`}>{compacto(ingresos12 - gastos12)}</p>
            </div>
          </div>

          {hayHistoria ? (
            <>
              <div className="flex gap-4 text-xs text-slate-600 mb-2">
                <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: COLOR_INGRESOS }} />Ingresos</span>
                <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: COLOR_GASTOS }} />Gastos</span>
              </div>
              <div className="h-64" role="img" aria-label="Ingresos y gastos de los últimos 12 meses">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={serie} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="relleno-ingresos" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={COLOR_INGRESOS} stopOpacity={0.22} />
                        <stop offset="100%" stopColor={COLOR_INGRESOS} stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id="relleno-gastos" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={COLOR_GASTOS} stopOpacity={0.14} />
                        <stop offset="100%" stopColor={COLOR_GASTOS} stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid vertical={false} stroke="#efe8dd" />
                    <XAxis dataKey="etiqueta" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis tickFormatter={compacto} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} width={52} />
                    <Tooltip content={<DetalleFlujo />} cursor={{ stroke: '#94a3b8', strokeDasharray: '3 3' }} />
                    <Area type="monotone" dataKey="ingresos" stroke={COLOR_INGRESOS} strokeWidth={2.25} fill="url(#relleno-ingresos)" />
                    <Area type="monotone" dataKey="gastos" stroke={COLOR_GASTOS} strokeWidth={2} fill="url(#relleno-gastos)" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </>
          ) : (
            <Vacio>Todavía no hay ventas ni compras registradas en los últimos 12 meses.</Vacio>
          )}
        </Tarjeta>

        <Tarjeta delay={0.2}>
          <Encabezado titulo="Principales proveedores" subtitulo="Compras del mes, montos netos" />
          {proveedores.length ? (
            <ul className="space-y-3" data-testid="dashboard-proveedores">
              {proveedores.map((p) => {
                const pct = totalProveedores ? (p.monto / totalProveedores) * 100 : 0;
                return (
                  <li key={p.nombre} className="text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-slate-700">{p.nombre}</span>
                      <span className="text-slate-500 tabular-nums shrink-0">{compacto(p.monto)}</span>
                    </div>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#f4eee3]">
                      <div className="h-full rounded-full" style={{ width: `${pct}%`, background: COLOR_GASTOS }} />
                    </div>
                    <p className="mt-0.5 text-xs text-slate-400">{p.documentos} documento{p.documentos === 1 ? '' : 's'}</p>
                  </li>
                );
              })}
            </ul>
          ) : (
            <Vacio>Sin compras registradas este mes.</Vacio>
          )}
        </Tarjeta>
      </div>

      {/* Actividad, vencimientos y cobranza */}
      <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-6">
        <Tarjeta delay={0.25}>
          <Encabezado titulo="Actividad reciente" subtitulo="Lo último que quedó en la bitácora" />
          {actividad.length ? (
            <ul className="space-y-1" data-testid="dashboard-actividad">
              {actividad.map((a, i) => {
                const { icono: Icono, color } = iconoDe(a.modulo);
                return (
                  <li key={i} className="flex items-start gap-3 rounded-xl p-2.5 -mx-2.5 hover:bg-[#f8f5ef] transition-colors">
                    <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${color}`}>
                      <Icono className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-slate-900 line-clamp-2">{a.descripcion || a.accion}</p>
                      <p className="text-xs text-slate-500 truncate">{a.usuario_nombre || 'Automático'}</p>
                    </div>
                    <span className="text-xs text-slate-400 shrink-0 whitespace-nowrap">{haceCuanto(a.created_at)}</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <Vacio>Sin movimientos registrados todavía.</Vacio>
          )}
        </Tarjeta>

        {vencimientos && (
          <Tarjeta delay={0.3}>
            <Encabezado titulo="Próximos vencimientos" subtitulo="Fechas fijas de la oficina" />
            <ul className="space-y-3" data-testid="dashboard-vencimientos">
              {proximos.map((v) => {
                const dias = Math.round((v.fecha - hoy) / 86_400_000);
                const urgente = dias <= 3;
                const pronto = dias <= 10;
                return (
                  <li key={v.clave} className="flex items-center gap-3 rounded-xl border border-[#f0eadf] p-3">
                    <div className={`flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-lg ${urgente ? 'bg-red-50 text-red-600' : pronto ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-[#199b4d]'}`}>
                      <span className="text-lg font-bold leading-none">{v.fecha.getDate()}</span>
                      <span className="text-[10px] font-semibold uppercase">{MESES[v.fecha.getMonth()]}</span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-slate-900">{v.titulo}</p>
                      <p className="text-xs text-slate-500 truncate">{v.detalle}</p>
                    </div>
                    <span className={`flex items-center gap-1 text-xs font-medium shrink-0 ${urgente ? 'text-red-600' : 'text-slate-500'}`}>
                      <Clock className="h-3.5 w-3.5" />
                      {dias === 0 ? 'Hoy' : dias === 1 ? 'Mañana' : `${dias} días`}
                    </span>
                  </li>
                );
              })}
            </ul>
          </Tarjeta>
        )}

        {cobranza && (
          <Tarjeta delay={0.35} className="lg:col-span-2 xl:col-span-1">
            <Encabezado
              titulo="Cobranza"
              subtitulo={`${cobranza.clientesConDeuda} cliente${cobranza.clientesConDeuda === 1 ? '' : 's'} con saldo pendiente`}
              accion={
                <Button variant="ghost" size="sm" onClick={() => navigate('/facturacion')} className="text-slate-600 hover:bg-slate-100 shrink-0">
                  Gestionar
                </Button>
              }
            />
            <div className="flex items-end justify-between gap-3" data-testid="dashboard-cobranza">
              <div>
                <p className="text-xs text-slate-500">Por cobrar (con IVA)</p>
                <p className="text-2xl font-bold text-[#1a1c1e]">{clp(cobranza.porCobrar)}</p>
              </div>
              <div className="text-right">
                <p className="text-xs text-slate-500">Vencido</p>
                <p className="text-base font-semibold text-red-600">{clp(cobranza.vencido)}</p>
              </div>
            </div>
            <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-emerald-100">
              <div className="h-full rounded-full bg-red-400" style={{ width: `${pctVencido}%` }} />
            </div>
            <p className="mt-1.5 text-xs text-slate-500">
              {pctVencido.toLocaleString('es-CL', { maximumFractionDigits: 0 })}% del saldo está vencido
            </p>

            {cobranza.deudores.length > 0 && (
              <>
                <p className="mt-5 mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Mayores atrasos</p>
                <ul className="space-y-2">
                  {cobranza.deudores.map((d) => (
                    <li key={d.nombre} className="flex items-center justify-between gap-3 text-sm">
                      <span className="flex items-center gap-2 min-w-0">
                        {d.dias > 30 && <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-500" />}
                        <span className="truncate text-slate-700">{d.nombre}</span>
                      </span>
                      <span className="shrink-0 tabular-nums text-slate-500">
                        {compacto(d.monto)} · <span className={d.dias > 30 ? 'text-red-600 font-medium' : ''}>{d.dias} d</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Tarjeta>
        )}
      </div>
    </div>
  );
};

// El cliente (28-10-2026) entra al mismo Dashboard, pero ve las compras y
// ventas del período de SU empresa en vez del panel de la oficina.
const Dashboard = () => {
  const { user } = useAuth();
  return user?.rol === 'Cliente' ? <ResumenCliente /> : <DashboardEquipo />;
};

export default Dashboard;
