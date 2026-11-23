import { motion } from 'framer-motion';
import {
  TrendingUp, TrendingDown, FileText, Wallet,
  BarChart3, PieChart as PieChartIcon, Calendar, Shield, Loader2,
  ArrowUpRight, ArrowDownRight, Receipt, HandCoins, Building2,
  ClipboardCheck, Users, ShoppingCart, Clock, AlertTriangle,
} from 'lucide-react';
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip,
  PieChart, Pie, Cell,
} from 'recharts';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/use-toast';
import { useAuth } from '@/hooks/useAuth.jsx';
import { useQuery } from '@tanstack/react-query';
import { getDashboardApi } from '@/services/dashboardService';
import { useNavigate } from 'react-router-dom';
import ResumenCliente from '@/components/dashboard/ResumenCliente';

// ─────────────────────────────────────────────────────────────────────────────
// DATOS DE EJEMPLO (23-11-2026). El panel todavía no tiene de dónde sacar la
// serie mensual, la distribución de gastos ni la actividad; mientras tanto se
// muestran estos valores, marcados en pantalla con la etiqueta «Ejemplo».
// ─────────────────────────────────────────────────────────────────────────────
const COLOR_INGRESOS = '#199b4d';
const COLOR_GASTOS = '#2a78d6';

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

const DEMO_SERIE = (() => {
  const ingresos = [9.8, 8.4, 8.9, 10.2, 11.5, 10.9, 11.8, 12.4, 11.9, 12.8, 13.6, 14.2];
  const gastos = [6.1, 5.9, 6.0, 6.4, 6.8, 6.6, 7.1, 7.0, 7.3, 7.6, 7.9, 8.1];
  const dte = [96, 84, 88, 101, 109, 104, 112, 118, 111, 121, 117, 128];
  const hoy = new Date();
  return ingresos.map((ing, i) => {
    const f = new Date(hoy.getFullYear(), hoy.getMonth() - 11 + i, 1);
    return {
      mes: `${MESES[f.getMonth()]}${f.getMonth() === 0 ? ` ${String(f.getFullYear()).slice(2)}` : ''}`,
      ingresos: Math.round(ing * 1_000_000),
      gastos: Math.round(gastos[i] * 1_000_000),
      resultado: Math.round((ing - gastos[i]) * 1_000_000),
      dte: dte[i],
    };
  });
})();

const DEMO_GASTOS = [
  { nombre: 'Remuneraciones', monto: 4_200_000, color: '#199b4d' },
  { nombre: 'Arriendo', monto: 1_350_000, color: '#2a78d6' },
  { nombre: 'Software y licencias', monto: 860_000, color: '#7a5c00' },
  { nombre: 'Honorarios', monto: 740_000, color: '#8b5cf6' },
  { nombre: 'Otros', monto: 530_000, color: '#e0793a' },
  { nombre: 'Servicios básicos', monto: 420_000, color: '#94a3b8' },
];

const DEMO_ACTIVIDAD = [
  { icono: Receipt, color: 'bg-emerald-50 text-[#199b4d]', titulo: 'Factura N° 1842 emitida', detalle: 'Comercial Los Andes SpA · $1.250.000', hace: 'Hace 12 min' },
  { icono: HandCoins, color: 'bg-blue-50 text-[#2a78d6]', titulo: 'Pago recibido', detalle: 'Transportes del Sur Ltda. · $890.000', hace: 'Hace 1 h' },
  { icono: ClipboardCheck, color: 'bg-amber-50 text-[#7a5c00]', titulo: 'F29 de octubre declarado', detalle: 'Inversiones Altamira SpA', hace: 'Hace 3 h' },
  { icono: Building2, color: 'bg-violet-50 text-violet-600', titulo: 'Nueva empresa en cartera', detalle: 'Panadería La Espiga EIRL', hace: 'Ayer' },
  { icono: Users, color: 'bg-emerald-50 text-[#199b4d]', titulo: 'Liquidaciones de octubre', detalle: '14 trabajadores · 3 empresas', hace: 'Ayer' },
  { icono: ShoppingCart, color: 'bg-slate-100 text-slate-600', titulo: 'Compra registrada', detalle: 'Arriendo oficina noviembre · $1.350.000', hace: 'Hace 2 días' },
];

const DEMO_COBRANZA = {
  porCobrar: 5_420_000,
  vencido: 1_210_000,
  clientesConDeuda: 7,
  deudores: [
    { nombre: 'Constructora Pehuén Ltda.', monto: 540_000, dias: 38 },
    { nombre: 'Café Mirador SpA', monto: 380_000, dias: 21 },
    { nombre: 'Ferretería El Roble', monto: 290_000, dias: 12 },
  ],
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

const DEMO_VENCIMIENTOS = [
  { titulo: 'Cierre de remuneraciones', detalle: 'Liquidaciones del mes · 6 empresas', fecha: proximaFecha(null) },
  { titulo: 'Facturación del cobro mensual', detalle: '82 clientes activos', fecha: proximaFecha(1) },
  { titulo: 'Cotizaciones Previred', detalle: '9 empresas con trabajadores', fecha: proximaFecha(13) },
  { titulo: 'Declaración F29', detalle: '35 empresas pendientes', fecha: proximaFecha(20) },
].sort((a, b) => a.fecha - b.fecha);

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

const TagEjemplo = () => (
  <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-700">
    Ejemplo
  </span>
);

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

const Encabezado = ({ titulo, subtitulo, ejemplo, accion }) => (
  <div className="flex items-start justify-between gap-3 mb-5">
    <div className="min-w-0">
      <div className="flex items-center gap-2">
        <h3 className="text-lg font-semibold text-[#1a1c1e]">{titulo}</h3>
        {ejemplo && <TagEjemplo />}
      </div>
      {subtitulo && <p className="text-slate-500 text-sm mt-0.5">{subtitulo}</p>}
    </div>
    {accion}
  </div>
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
      if (!res.ok) throw new Error('Error al obtener métricas del búnker');
      return res.json();
    },
    enabled: !!selectedCompany?.id && selectedCompany.id.length > 20,
    staleTime: 1000 * 60 * 5,
  });

  const showNotImplementedToast = () => {
    toast({
      title: '🚧 Funcionalidad en desarrollo',
      description: '¡Esta característica no está implementada aún!',
      duration: 4000,
    });
  };

  if (!selectedCompany?.id && !isAdmin) {
    return (
      <div className="flex flex-col items-center justify-center h-[70vh] text-center text-slate-900 bg-white rounded-2xl border border-[#efe8dd] shadow-sm p-8">
        <Loader2 className="h-12 w-12 text-[#199b4d] animate-spin mb-6" />
        <h1 className="text-2xl font-black uppercase italic tracking-tighter mb-4">Sincronizando con el Búnker</h1>
        <p className="text-sm text-slate-500 max-w-sm uppercase tracking-widest font-bold">
          Estableciendo contexto de entidad. Si no avanza, selecciona una empresa en el menú superior.
        </p>
      </div>
    );
  }

  if (isLoading && !!selectedCompany?.id) {
    return (
      <div className="flex flex-col items-center justify-center h-[70vh] text-slate-900">
        <Loader2 className="h-12 w-12 text-[#199b4d] animate-spin mb-4" />
        <p className="text-slate-500 animate-pulse">Sincronizando con el búnker...</p>
      </div>
    );
  }

  // Si la API trae cifras reales del mes se usan; si no, las de ejemplo.
  const real = {
    ingresos: Number(dashboardData?.ingresosMes) || 0,
    gastos: Number(dashboardData?.gastosMes) || 0,
    dte: Number(dashboardData?.dteEmitidos) || 0,
  };
  const hayReales = real.ingresos > 0 || real.gastos > 0 || real.dte > 0;

  const actual = DEMO_SERIE[DEMO_SERIE.length - 1];
  const anterior = DEMO_SERIE[DEMO_SERIE.length - 2];

  const ingresos = hayReales ? real.ingresos : actual.ingresos;
  const gastos = hayReales ? real.gastos : actual.gastos;
  const resultado = ingresos - gastos;
  const margen = ingresos ? (resultado / ingresos) * 100 : 0;
  const dte = hayReales ? real.dte : actual.dte;

  const razonSocial = selectedCompany?.razonSocial || (isAdmin ? 'Todas las empresas (vista global)' : 'Sin razón social');
  const nombreMesActual = new Date().toLocaleString('es-CL', { month: 'long', year: 'numeric' });
  const hora = new Date().getHours();
  const saludo = hora < 12 ? 'Buenos días' : hora < 20 ? 'Buenas tardes' : 'Buenas noches';

  const stats = [
    {
      title: 'Ingresos del mes', value: clp(ingresos), icon: TrendingUp, color: 'from-green-500 to-emerald-600',
      delta: hayReales ? null : variacion(actual.ingresos, anterior.ingresos), spark: 'ingresos', sparkColor: COLOR_INGRESOS,
    },
    {
      title: 'Gastos del mes', value: clp(gastos), icon: TrendingDown, color: 'from-blue-500 to-cyan-600',
      delta: hayReales ? null : variacion(actual.gastos, anterior.gastos), invertido: true, spark: 'gastos', sparkColor: COLOR_GASTOS,
    },
    {
      title: 'Resultado del mes', value: clp(resultado), icon: Wallet, color: 'from-amber-500 to-orange-500',
      sub: `Margen ${margen.toLocaleString('es-CL', { maximumFractionDigits: 1 })}%`,
      delta: hayReales ? null : variacion(actual.resultado, anterior.resultado), spark: 'resultado', sparkColor: '#7a5c00',
    },
    {
      title: 'DTE emitidos', value: dte.toLocaleString('es-CL'), icon: FileText, color: 'from-purple-500 to-violet-600',
      delta: hayReales ? null : variacion(actual.dte, anterior.dte), spark: 'dte', sparkColor: '#8b5cf6',
    },
  ];

  const totalGastos = DEMO_GASTOS.reduce((s, g) => s + g.monto, 0);
  const ingresosAnio = DEMO_SERIE.reduce((s, m) => s + m.ingresos, 0);
  const gastosAnio = DEMO_SERIE.reduce((s, m) => s + m.gastos, 0);
  const pctVencido = (DEMO_COBRANZA.vencido / DEMO_COBRANZA.porCobrar) * 100;

  const hoy = new Date();
  hoy.setHours(0, 0, 0, 0);

  return (
    <div className="space-y-6">
      {/* Encabezado */}
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-[#199b4d] capitalize">{nombreMesActual}</p>
          <h1 className="text-3xl font-bold text-[#1a1c1e] mt-1">{saludo}, {user?.nombre?.split(' ')[0] || 'equipo'}</h1>
          <p className="text-slate-600 mt-1">
            Resumen de <span className="text-slate-900 font-semibold">{razonSocial}</span>
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full sm:w-auto">
          <Button
            onClick={showNotImplementedToast}
            className="bg-[#199b4d] hover:bg-[#147a3d] text-white h-11 px-4 w-full sm:w-auto flex items-center justify-center text-sm font-bold transition-all shadow-sm"
          >
            <Calendar className="h-4 w-4 mr-2 shrink-0" />
            <span className="whitespace-nowrap">Generar reporte</span>
          </Button>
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
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {stats.map((stat, index) => {
          const Icon = stat.icon;
          return (
            <Tarjeta key={stat.title} delay={index * 0.07} className="!p-5 hover:shadow-md transition-shadow">
              <div className="flex items-start justify-between">
                <div className={`w-10 h-10 bg-gradient-to-r ${stat.color} rounded-xl flex items-center justify-center shadow-sm`}>
                  <Icon className="h-5 w-5 text-white" />
                </div>
                {hayReales ? null : <TagEjemplo />}
              </div>
              <p className="text-slate-500 text-sm mt-4">{stat.title}</p>
              <div className="flex items-end justify-between gap-2 mt-1">
                <div className="min-w-0">
                  <h3 className="text-2xl font-bold text-[#1a1c1e] truncate">{stat.value}</h3>
                  <div className="flex items-center gap-2 mt-1.5 min-h-[22px]">
                    <Delta valor={stat.delta} invertido={stat.invertido} />
                    {stat.delta != null && <span className="text-xs text-slate-400">vs mes anterior</span>}
                    {stat.delta == null && stat.sub && <span className="text-xs text-slate-500">{stat.sub}</span>}
                  </div>
                  {stat.delta != null && stat.sub && <p className="text-xs text-slate-500 mt-1">{stat.sub}</p>}
                </div>
                {!hayReales && <Sparkline data={DEMO_SERIE} dataKey={stat.spark} color={stat.sparkColor} id={`spark-${stat.spark}`} />}
              </div>
            </Tarjeta>
          );
        })}
      </div>

      {/* Flujo + distribución */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <Tarjeta className="xl:col-span-2" delay={0.15}>
          <Encabezado
            titulo="Ingresos vs gastos"
            subtitulo="Últimos 12 meses"
            ejemplo
            accion={
              <Button variant="ghost" size="sm" onClick={showNotImplementedToast} className="text-slate-600 hover:bg-slate-100 shrink-0">
                <BarChart3 className="h-4 w-4 mr-2" />
                Ver detalle
              </Button>
            }
          />

          <div className="grid grid-cols-3 gap-3 mb-5">
            <div className="rounded-xl bg-[#f8f5ef] px-4 py-3">
              <p className="text-xs text-slate-500">Ingresos 12 meses</p>
              <p className="text-lg font-bold text-[#1a1c1e]">{compacto(ingresosAnio)}</p>
            </div>
            <div className="rounded-xl bg-[#f8f5ef] px-4 py-3">
              <p className="text-xs text-slate-500">Gastos 12 meses</p>
              <p className="text-lg font-bold text-[#1a1c1e]">{compacto(gastosAnio)}</p>
            </div>
            <div className="rounded-xl bg-[#f8f5ef] px-4 py-3">
              <p className="text-xs text-slate-500">Resultado</p>
              <p className="text-lg font-bold text-[#199b4d]">{compacto(ingresosAnio - gastosAnio)}</p>
            </div>
          </div>

          <div className="flex gap-4 text-xs text-slate-600 mb-2">
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: COLOR_INGRESOS }} />Ingresos</span>
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: COLOR_GASTOS }} />Gastos</span>
          </div>
          <div className="h-64" role="img" aria-label="Ingresos y gastos de los últimos 12 meses (datos de ejemplo)">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={DEMO_SERIE} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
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
                <XAxis dataKey="mes" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={compacto} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} width={52} />
                <Tooltip content={<DetalleFlujo />} cursor={{ stroke: '#94a3b8', strokeDasharray: '3 3' }} />
                <Area type="monotone" dataKey="ingresos" stroke={COLOR_INGRESOS} strokeWidth={2.25} fill="url(#relleno-ingresos)" />
                <Area type="monotone" dataKey="gastos" stroke={COLOR_GASTOS} strokeWidth={2} fill="url(#relleno-gastos)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Tarjeta>

        <Tarjeta delay={0.2}>
          <Encabezado
            titulo="Distribución de gastos"
            subtitulo="Mes en curso"
            ejemplo
            accion={
              <Button variant="ghost" size="sm" onClick={showNotImplementedToast} className="text-slate-600 hover:bg-slate-100 shrink-0">
                <PieChartIcon className="h-4 w-4" />
              </Button>
            }
          />
          <div className="relative h-44" role="img" aria-label="Distribución de gastos del mes (datos de ejemplo)">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={DEMO_GASTOS} dataKey="monto" nameKey="nombre" innerRadius="62%" outerRadius="92%" paddingAngle={2} stroke="none">
                  {DEMO_GASTOS.map((g) => <Cell key={g.nombre} fill={g.color} />)}
                </Pie>
                <Tooltip formatter={(v, n) => [clp(v), n]} contentStyle={{ borderRadius: 12, border: '1px solid #efe8dd', fontSize: 12 }} />
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-xs text-slate-500">Total</span>
              <span className="text-lg font-bold text-[#1a1c1e]">{compacto(totalGastos)}</span>
            </div>
          </div>
          <ul className="mt-4 space-y-2.5">
            {DEMO_GASTOS.map((g) => {
              const pct = (g.monto / totalGastos) * 100;
              return (
                <li key={g.nombre} className="text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-slate-700 min-w-0">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: g.color }} />
                      <span className="truncate">{g.nombre}</span>
                    </span>
                    <span className="text-slate-500 tabular-nums shrink-0">
                      {compacto(g.monto)} · {pct.toLocaleString('es-CL', { maximumFractionDigits: 0 })}%
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </Tarjeta>
      </div>

      {/* Actividad, vencimientos y cobranza */}
      <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-6">
        <Tarjeta delay={0.25}>
          <Encabezado
            titulo="Actividad reciente"
            ejemplo
            accion={
              <Button variant="ghost" size="sm" onClick={showNotImplementedToast} className="text-slate-600 hover:bg-slate-100 shrink-0">
                Ver todo
              </Button>
            }
          />
          <ul className="space-y-1">
            {DEMO_ACTIVIDAD.map((a, i) => {
              const Icono = a.icono;
              return (
                <li key={i} className="flex items-start gap-3 rounded-xl p-2.5 -mx-2.5 hover:bg-[#f8f5ef] transition-colors">
                  <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${a.color}`}>
                    <Icono className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-slate-900">{a.titulo}</p>
                    <p className="text-xs text-slate-500 truncate">{a.detalle}</p>
                  </div>
                  <span className="text-xs text-slate-400 shrink-0 whitespace-nowrap">{a.hace}</span>
                </li>
              );
            })}
          </ul>
        </Tarjeta>

        <Tarjeta delay={0.3}>
          <Encabezado titulo="Próximos vencimientos" subtitulo="Obligaciones de la cartera" ejemplo />
          <ul className="space-y-3">
            {DEMO_VENCIMIENTOS.map((v) => {
              const dias = Math.round((v.fecha - hoy) / 86_400_000);
              const urgente = dias <= 3;
              const pronto = dias <= 10;
              return (
                <li key={v.titulo} className="flex items-center gap-3 rounded-xl border border-[#f0eadf] p-3">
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

        <Tarjeta delay={0.35} className="lg:col-span-2 xl:col-span-1">
          <Encabezado
            titulo="Cobranza"
            subtitulo={`${DEMO_COBRANZA.clientesConDeuda} clientes con saldo pendiente`}
            ejemplo
            accion={
              <Button variant="ghost" size="sm" onClick={() => navigate('/facturacion')} className="text-slate-600 hover:bg-slate-100 shrink-0">
                Gestionar
              </Button>
            }
          />
          <div className="flex items-end justify-between gap-3">
            <div>
              <p className="text-xs text-slate-500">Por cobrar</p>
              <p className="text-2xl font-bold text-[#1a1c1e]">{clp(DEMO_COBRANZA.porCobrar)}</p>
            </div>
            <div className="text-right">
              <p className="text-xs text-slate-500">Vencido</p>
              <p className="text-base font-semibold text-red-600">{clp(DEMO_COBRANZA.vencido)}</p>
            </div>
          </div>
          <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-emerald-100">
            <div className="h-full rounded-full bg-red-400" style={{ width: `${pctVencido}%` }} />
          </div>
          <p className="mt-1.5 text-xs text-slate-500">
            {pctVencido.toLocaleString('es-CL', { maximumFractionDigits: 0 })}% del saldo está vencido
          </p>

          <p className="mt-5 mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Mayores atrasos</p>
          <ul className="space-y-2">
            {DEMO_COBRANZA.deudores.map((d) => (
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
        </Tarjeta>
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
