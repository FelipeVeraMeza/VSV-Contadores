import { motion } from 'framer-motion';
import {
  FileText, Shield, Loader2,
  ArrowUpRight, ArrowDownRight, Receipt, Banknote, Building2,
  ClipboardCheck, Users, ShoppingCart, Clock,
} from 'lucide-react';
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip,
} from 'recharts';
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
// ─────────────────────────────────────────────────────────────────────────────
// DISEÑO · 16-12-2026
// El inicio usa el mismo lenguaje que el Panel comercial del CRM (la pantalla
// que la auditoría de diseño puso de modelo): secciones con nombre, cifras que
// mandan por tamaño y no por color, y el color solo donde dice algo (rojo
// vencido, ámbar por vencer, verde lo que entra). Antes cada indicador llevaba
// un cuadro con degradé de otro color (verde, azul, naranjo, morado), los
// vencimientos un calendario de color por fila y la actividad un ícono de color
// por módulo: la pantalla se veía como un muestrario y no se sabía dónde mirar.
// ─────────────────────────────────────────────────────────────────────────────
const COLOR_INGRESOS = '#199b4d';
const COLOR_GASTOS = '#94a3b8';
const COLOR_RESULTADO = '#475569';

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
// Sin fecha válida no se inventa una: queda vacío (antes decía «Hace NaN días»).
const haceCuanto = (fecha) => {
  const t = new Date(fecha).getTime();
  if (!fecha || Number.isNaN(t)) return '';
  const min = Math.round((Date.now() - t) / 60000);
  if (min < 1) return 'Recién';
  if (min < 60) return `Hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `Hace ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? 'Ayer' : `Hace ${d} días`;
};

// Ícono de una línea de la bitácora según su módulo. Todos en gris: el módulo
// se lee en el ícono, no hace falta un color distinto para cada uno.
const ICONO_MODULO = {
  cobros: Banknote,
  facturacion: Receipt,
  contabilidad: ClipboardCheck,
  crm: Building2,
  rrhh: Users,
  compras: ShoppingCart,
};
const iconoDe = (modulo) => ICONO_MODULO[String(modulo || '').toLowerCase()] || FileText;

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

// ── Piezas ───────────────────────────────────────────────────────────────────
// Las mismas que el Panel comercial (crm/views/CrmDashboard.jsx): título de
// sección con una regla, tarjeta con cabecera y cifras con `tabular-nums`.

const BORDE = 'border-[#e8e0d2]';
const REGLA = 'border-[#f0eae0]';

const Entrada = ({ children, delay = 0, className = '' }) => (
  <motion.div
    initial={{ opacity: 0, y: 6 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.2, ease: 'easeOut', delay }}
    className={className}
  >
    {children}
  </motion.div>
);

const Seccion = ({ children }) => (
  <div className="flex items-center gap-3 pt-3 pb-0.5">
    <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500 whitespace-nowrap">{children}</h2>
    <div className="flex-1 h-px bg-[#e8e0d2]" />
  </div>
);

const Tarjeta = ({ titulo, accion, children, className = '', sinPadding = false, delay = 0 }) => (
  <Entrada delay={delay} className={`bg-white border ${BORDE} rounded-xl flex flex-col ${className}`}>
    <div className={`flex items-center justify-between gap-2 px-5 h-11 border-b ${REGLA} shrink-0`}>
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.07em] text-slate-600 truncate">{titulo}</h3>
      {accion}
    </div>
    <div className={sinPadding ? 'flex-1' : 'flex-1 px-5 py-4'}>{children}</div>
  </Entrada>
);

const Vacio = ({ children }) => (
  <p className="py-8 text-center text-[13px] text-slate-400">{children}</p>
);

// La variación se dice con una flecha y el color del texto, sin pastilla de
// fondo: al lado de una cifra grande, la pastilla de color pesaba más que ella.
const Delta = ({ valor, invertido = false }) => {
  if (valor == null || !isFinite(valor)) return null;
  const sube = valor >= 0;
  const bueno = invertido ? !sube : sube;
  const Icono = sube ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`inline-flex items-center gap-0.5 text-[12px] font-medium tabular-nums ${bueno ? 'text-emerald-700' : 'text-red-700'}`}>
      <Icono className="h-3.5 w-3.5" />
      {Math.abs(valor).toLocaleString('es-CL', { maximumFractionDigits: 1 })}%
    </span>
  );
};

const Sparkline = ({ data, dataKey, color, id }) => (
  <div className="h-9 w-24 shrink-0" aria-hidden="true">
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} margin={{ top: 2, right: 0, left: 0, bottom: 2 }}>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.18} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <Area type="monotone" dataKey={dataKey} stroke={color} strokeWidth={1.5} fill={`url(#${id})`} isAnimationActive={false} />
      </AreaChart>
    </ResponsiveContainer>
  </div>
);

// Cifra secundaria dentro de una tarjeta, separada por reglas verticales como
// las columnas de un informe.
const Mini = ({ label, value, tono }) => (
  <div className={`min-w-0 px-4 first:pl-0 last:pr-0 border-r ${REGLA} last:border-r-0`}>
    <div className="text-[11px] font-medium uppercase tracking-[0.07em] text-slate-500 truncate">{label}</div>
    <div className={`text-[20px] font-semibold tabular-nums leading-none mt-2 truncate ${
      tono === 'error' ? 'text-red-700' : tono === 'aviso' ? 'text-amber-700' : tono === 'ok' ? 'text-emerald-700' : 'text-slate-900'}`}>{value}</div>
  </div>
);

const DetalleFlujo = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className={`rounded-lg border ${BORDE} bg-white px-3 py-2 text-[12px] shadow-md`}>
      <p className="mb-1 font-medium text-slate-900">{label}</p>
      <p className="flex justify-between gap-4"><span className="text-slate-500">Ingresos</span><span className="font-medium tabular-nums text-slate-900">{clp(p.ingresos)}</span></p>
      <p className="flex justify-between gap-4"><span className="text-slate-500">Gastos</span><span className="font-medium tabular-nums text-slate-900">{clp(p.gastos)}</span></p>
      <p className={`mt-1 flex justify-between gap-4 border-t ${REGLA} pt-1`}><span className="text-slate-500">Resultado</span><span className="font-semibold tabular-nums text-slate-900">{clp(p.resultado)}</span></p>
    </div>
  );
};

// Mientras llegan las cifras: la forma de la pantalla en gris, no un spinner
// en el medio. Así no salta todo cuando llegan los datos.
const Esqueleto = () => (
  <div className="space-y-4 animate-pulse" aria-busy="true" aria-label="Cargando las cifras del mes">
    <div className="h-7 w-72 rounded-md bg-[#ece6db]" />
    <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
      {[0, 1, 2, 3].map((i) => <div key={i} className="h-[118px] rounded-xl bg-white border border-[#ece6db]" />)}
    </div>
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-3">
      <div className="xl:col-span-2 h-80 rounded-xl bg-white border border-[#ece6db]" />
      <div className="h-80 rounded-xl bg-white border border-[#ece6db]" />
    </div>
  </div>
);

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
      <div className={`flex flex-col items-center justify-center h-[70vh] text-center bg-white rounded-xl border ${BORDE} p-8`}>
        <Loader2 className="h-8 w-8 text-[#199b4d] animate-spin mb-5" />
        <h1 className="text-[20px] font-semibold text-slate-900 mb-2">Cargando tu empresa</h1>
        <p className="text-[13px] text-slate-500 max-w-sm">
          Si no avanza, elige una empresa en el menú de arriba.
        </p>
      </div>
    );
  }

  if (isLoading && !!selectedCompany?.id) return <Esqueleto />;

  // Todo lo que se muestra viene del servidor. Si algo no llegó, se dice; no se
  // rellena con números inventados.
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
  // «Diciembre de 2026», no «Diciembre De 2026»: `capitalize` subía cada palabra.
  const nombreMesActual = (t => t.charAt(0).toUpperCase() + t.slice(1))(
    new Date().toLocaleString('es-CL', { month: 'long', year: 'numeric' }));
  const hora = new Date().getHours();
  const saludo = hora < 12 ? 'Buenos días' : hora < 20 ? 'Buenas tardes' : 'Buenas noches';

  const hayHistoria = serie.some((m) => m.ingresos || m.gastos);
  const stats = [
    {
      title: 'Ingresos del mes', value: clp(ingresos),
      delta: anterior ? variacion(ingresos, anterior.ingresos) : null, spark: 'ingresos', sparkColor: COLOR_INGRESOS,
    },
    {
      title: 'Gastos del mes', value: clp(gastos),
      delta: anterior ? variacion(gastos, anterior.gastos) : null, invertido: true, spark: 'gastos', sparkColor: COLOR_GASTOS,
    },
    {
      title: 'Resultado del mes', value: clp(resultado), negativo: resultado < 0,
      sub: margen == null ? 'Sin ventas este mes' : `Margen ${margen.toLocaleString('es-CL', { maximumFractionDigits: 1 })}%`,
      delta: anterior ? variacion(resultado, anterior.resultado) : null, spark: 'resultado', sparkColor: COLOR_RESULTADO,
    },
    {
      title: 'DTE emitidos', value: dte.toLocaleString('es-CL'),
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

  const enlace = 'text-[12.5px] font-medium text-[#199b4d] hover:text-[#147f3f] shrink-0';

  return (
    <div className="space-y-4 pb-6" data-testid="dashboard-equipo">
      {/* Encabezado: el saludo y de qué empresa son las cifras, en dos líneas. */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[22px] font-semibold tracking-[-0.01em] text-slate-900">{saludo}, {user?.nombre?.split(' ')[0] || 'equipo'}</h1>
          <p className="text-[13px] text-slate-500 mt-1 truncate">
            {nombreMesActual} · Resumen de <span className="text-slate-800 font-medium">{razonSocial}</span>
          </p>
        </div>

        {isAdmin && (
          <button
            onClick={() => navigate('/admin')}
            className="flex items-center justify-center gap-2 h-9 px-3.5 rounded-lg border border-[#e8e2d6] bg-white text-[13px] font-medium text-slate-700 hover:bg-slate-50 transition-colors w-full sm:w-auto"
          >
            <Shield className="h-4 w-4 shrink-0 text-slate-400" />
            Administración
          </button>
        )}
      </div>

      {/* ===== Este mes ===== */}
      <Seccion>Este mes</Seccion>
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        {stats.map((stat, index) => (
          <Entrada key={stat.title} delay={index * 0.04} className={`bg-white border ${BORDE} rounded-xl px-4 sm:px-5 py-4 flex flex-col min-w-0`}>
            <span className="text-[11px] font-medium uppercase tracking-[0.07em] text-slate-500 truncate">{stat.title}</span>
            {/* El monto va solo en su línea: al lado de la minigráfica, en una
                notebook (1280 px, 4 tarjetas) quedaba «$5.200....». 20 px en el
                teléfono, donde un «$5.200.000» no cabe a 26 px en media pantalla. */}
            <p className={`mt-2 text-[20px] sm:text-[26px] leading-none font-semibold tabular-nums tracking-[-0.02em] truncate ${stat.negativo ? 'text-red-700' : 'text-slate-900'}`}>{stat.value}</p>
            <div className="flex items-end justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 mt-2.5 min-h-[18px] flex-wrap">
                  <Delta valor={stat.delta} invertido={stat.invertido} />
                  {stat.delta != null && isFinite(stat.delta) && <span className="text-[12px] text-slate-400">vs mes anterior</span>}
                  {stat.sub && (stat.delta == null || !isFinite(stat.delta)) && <span className="text-[12px] text-slate-500 truncate">{stat.sub}</span>}
                </div>
                {stat.sub && stat.delta != null && isFinite(stat.delta) && <p className="text-[12px] text-slate-500 mt-1 truncate">{stat.sub}</p>}
              </div>
              {stat.spark && hayHistoria && <span className="hidden sm:block shrink-0"><Sparkline data={serie} dataKey={stat.spark} color={stat.sparkColor} id={`spark-${stat.spark}`} /></span>}
            </div>
          </Entrada>
        ))}
      </div>

      {/* Oficinas virtuales: la misma cuenta que «Contratos → Por renovar».
          El color solo en lo que pide renovar (por vencer, vencidas) y solo
          si hay alguna; antes las cuatro cajas iban siempre pintadas. */}
      {oficinas && oficinas.total > 0 && (
        <Tarjeta
          titulo="Oficinas virtuales"
          delay={0.1}
          accion={<button onClick={() => navigate('/oficina-virtual-admin?sub=contratos')} className={enlace}>Ver por renovar →</button>}
        >
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between" data-testid="dashboard-oficinas">
            <p className="text-[13px] text-slate-500">
              {oficinas.total} cliente{oficinas.total === 1 ? '' : 's'} con el plan · aviso {oficinas.diasAviso} días antes
            </p>
            <div className="flex">
              <Mini label="Vigentes" value={oficinas.vigentes} />
              <Mini label="Por vencer" value={oficinas.porVencer} tono={oficinas.porVencer > 0 ? 'aviso' : undefined} />
              <Mini label="Vencidas" value={oficinas.vencidas} tono={oficinas.vencidas > 0 ? 'error' : undefined} />
              <Mini label="Sin fecha" value={oficinas.sinFecha} />
            </div>
          </div>
        </Tarjeta>
      )}

      {/* ===== Movimiento: flujo + proveedores ===== */}
      <Seccion>Movimiento</Seccion>
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-3 items-stretch">
        <Tarjeta
          titulo="Ingresos vs gastos"
          className="xl:col-span-2"
          delay={0.12}
          accion={<span className="text-[12px] text-slate-500">Últimos 12 meses · neto</span>}
        >
          <div className="flex mb-4">
            <Mini label="Ingresos 12 meses" value={compacto(ingresos12)} />
            <Mini label="Gastos 12 meses" value={compacto(gastos12)} />
            <Mini label="Resultado" value={compacto(ingresos12 - gastos12)} tono={ingresos12 - gastos12 >= 0 ? 'ok' : 'error'} />
          </div>

          {hayHistoria ? (
            <>
              <div className="flex gap-4 text-[12px] text-slate-500 mb-1">
                <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: COLOR_INGRESOS }} />Ingresos</span>
                <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: COLOR_GASTOS }} />Gastos</span>
              </div>
              <div className="h-60" role="img" aria-label="Ingresos y gastos de los últimos 12 meses">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={serie} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="relleno-ingresos" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={COLOR_INGRESOS} stopOpacity={0.16} />
                        <stop offset="100%" stopColor={COLOR_INGRESOS} stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid vertical={false} stroke="#f0eae0" />
                    <XAxis dataKey="etiqueta" tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                    <YAxis tickFormatter={compacto} tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} width={52} />
                    <Tooltip content={<DetalleFlujo />} cursor={{ stroke: '#cbd5e1', strokeDasharray: '3 3' }} />
                    <Area type="monotone" dataKey="gastos" stroke={COLOR_GASTOS} strokeWidth={1.75} fill="none" />
                    <Area type="monotone" dataKey="ingresos" stroke={COLOR_INGRESOS} strokeWidth={2} fill="url(#relleno-ingresos)" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </>
          ) : (
            <Vacio>Todavía no hay ventas ni compras registradas en los últimos 12 meses.</Vacio>
          )}
        </Tarjeta>

        <Tarjeta titulo="Principales proveedores" delay={0.16} accion={<span className="text-[12px] text-slate-500 whitespace-nowrap">Del mes · neto</span>}>
          {proveedores.length ? (
            <ul className="space-y-3.5" data-testid="dashboard-proveedores">
              {proveedores.map((p) => {
                const pct = totalProveedores ? (p.monto / totalProveedores) * 100 : 0;
                return (
                  <li key={p.nombre}>
                    <div className="flex items-baseline justify-between gap-2 text-[13px]">
                      <span className="truncate text-slate-800">{p.nombre}</span>
                      <span className="text-slate-900 font-medium tabular-nums shrink-0">{compacto(p.monto)}</span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#f4efe6]">
                      <div className="h-full rounded-full bg-slate-400" style={{ width: `${pct}%` }} />
                    </div>
                    <p className="mt-1 text-[12px] text-slate-400">{p.documentos} documento{p.documentos === 1 ? '' : 's'}</p>
                  </li>
                );
              })}
            </ul>
          ) : (
            <Vacio>Sin compras registradas este mes.</Vacio>
          )}
        </Tarjeta>
      </div>

      {/* ===== Pendientes: cobranza, vencimientos y actividad =====
          La cobranza va primero: es lo único de la fila que pide actuar. */}
      <Seccion>Pendientes y actividad</Seccion>
      <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-3 items-stretch">
        {cobranza && (
          <Tarjeta
            titulo="Cobranza"
            delay={0.2}
            accion={<button onClick={() => navigate('/facturacion')} className={enlace}>Gestionar →</button>}
          >
            <div data-testid="dashboard-cobranza">
              <div className="flex items-end justify-between gap-3">
                <div>
                  <p className="text-[12px] text-slate-500">Por cobrar (con IVA)</p>
                  <p className="text-[24px] font-semibold tabular-nums tracking-[-0.02em] text-slate-900 leading-tight">{clp(cobranza.porCobrar)}</p>
                </div>
                <div className="text-right">
                  <p className="text-[12px] text-slate-500">Vencido</p>
                  <p className={`text-[15px] font-semibold tabular-nums ${cobranza.vencido > 0 ? 'text-red-700' : 'text-slate-900'}`}>{clp(cobranza.vencido)}</p>
                </div>
              </div>
              <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[#f0eae0]">
                <div className="h-full rounded-full bg-red-500" style={{ width: `${pctVencido}%` }} />
              </div>
              <p className="mt-1.5 text-[12px] text-slate-500">
                {pctVencido.toLocaleString('es-CL', { maximumFractionDigits: 0 })}% del saldo está vencido · {cobranza.clientesConDeuda} cliente{cobranza.clientesConDeuda === 1 ? '' : 's'} con saldo
              </p>

              {cobranza.deudores.length > 0 && (
                <>
                  <p className="mt-5 mb-1 text-[11px] font-medium uppercase tracking-[0.07em] text-slate-500">Mayores atrasos</p>
                  <ul>
                    {cobranza.deudores.map((d) => (
                      <li key={d.nombre} className={`flex items-center justify-between gap-3 py-2 border-b ${REGLA} last:border-0 text-[13px]`}>
                        <span className="truncate text-slate-800">{d.nombre}</span>
                        <span className="shrink-0 tabular-nums text-slate-500">
                          {compacto(d.monto)} · <span className={d.dias > 30 ? 'text-red-700 font-medium' : ''}>{d.dias} días</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </Tarjeta>
        )}

        {vencimientos && (
          <Tarjeta titulo="Próximos vencimientos" delay={0.24} sinPadding>
            <ul className="px-5 py-1" data-testid="dashboard-vencimientos">
              {proximos.map((v) => {
                const dias = Math.round((v.fecha - hoy) / 86_400_000);
                const urgente = dias <= 3;
                const pronto = dias <= 10;
                return (
                  <li key={v.clave} className={`flex items-center gap-3 py-3 border-b ${REGLA} last:border-0`}>
                    <div className={`flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-lg border ${BORDE} bg-[#faf8f4]`}>
                      <span className="text-[16px] font-semibold leading-none tabular-nums text-slate-900">{v.fecha.getDate()}</span>
                      <span className="text-[10.5px] font-medium uppercase text-slate-500 mt-0.5">{MESES[v.fecha.getMonth()]}</span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-medium text-slate-900">{v.titulo}</p>
                      <p className="text-[12px] text-slate-500 truncate">{v.detalle}</p>
                    </div>
                    <span className={`flex items-center gap-1 text-[12px] font-medium shrink-0 tabular-nums ${urgente ? 'text-red-700' : pronto ? 'text-amber-700' : 'text-slate-500'}`}>
                      <Clock className="h-3.5 w-3.5" />
                      {dias === 0 ? 'Hoy' : dias === 1 ? 'Mañana' : `${dias} días`}
                    </span>
                  </li>
                );
              })}
            </ul>
          </Tarjeta>
        )}

        <Tarjeta titulo="Actividad reciente" delay={0.28} sinPadding className={!cobranza && !vencimientos ? 'lg:col-span-2 xl:col-span-3' : ''}>
          {actividad.length ? (
            <ul className="px-5 py-1" data-testid="dashboard-actividad">
              {actividad.map((a, i) => {
                const Icono = iconoDe(a.modulo);
                // El cliente de la API pasa las columnas a camelCase
                // (services/apiClient.js): `usuario_nombre` llega como
                // `usuarioNombre` y `created_at` como `createdAt`. Se leía
                // solo la forma con guion bajo, así que siempre decía
                // «Automático» y la hora salía «Hace NaN días».
                const quien = a.usuarioNombre ?? a.usuario_nombre;
                const cuando = a.createdAt ?? a.created_at;
                return (
                  <li key={i} className={`flex items-start gap-3 py-2.5 border-b ${REGLA} last:border-0`}>
                    <Icono className="h-4 w-4 mt-0.5 shrink-0 text-slate-400" />
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] text-slate-800 line-clamp-2 leading-snug">{a.descripcion || a.accion}</p>
                      <p className="text-[12px] text-slate-500 truncate mt-0.5">{quien || 'Automático'}</p>
                    </div>
                    <span className="text-[12px] text-slate-400 shrink-0 whitespace-nowrap">{haceCuanto(cuando)}</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <Vacio>Sin movimientos registrados todavía.</Vacio>
          )}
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
