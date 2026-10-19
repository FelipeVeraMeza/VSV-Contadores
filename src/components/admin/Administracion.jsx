// PANEL DE ADMINISTRACIÓN · rediseño 19-10-2026
// Eran dos tarjetas gigantes con frases («control total sobre el personal del
// búnker») y ningún dato. Ahora cada tarjeta dice cuántos usuarios y empresas
// hay y qué les falta, y lleva directo a la lista filtrada para completarlo.
// Los números salen de GET /companies/resumen-admin.
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Users, Building2, ChevronRight, Loader2, AlertTriangle } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { getResumenAdminApi } from '@/services/companyService';
import { Encabezado } from '@/components/admin/AdminUI';

const Linea = ({ n, texto, a, tono = 'slate', nota }) => (
  <li className="flex items-center justify-between gap-3 py-1.5 text-[13px]">
    <span className={`flex min-w-0 items-center gap-2 ${n > 0 && tono === 'amber' ? 'text-slate-800' : 'text-slate-500'}`}>
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${n > 0 ? (tono === 'amber' ? 'bg-amber-500' : 'bg-slate-400') : 'bg-emerald-500'}`} />
      <span className="truncate">{texto}{nota && <span className="text-slate-400"> · {nota}</span>}</span>
    </span>
    {a && n > 0
      ? <Link to={a} className="shrink-0 tabular-nums text-slate-900 underline decoration-dotted underline-offset-2 hover:text-emerald-700">{n}</Link>
      : <span className="shrink-0 tabular-nums text-slate-900">{n}</span>}
  </li>
);

function Tarjeta({ icono: Icono, titulo, a, cifra, detalle, children }) {
  return (
    // min-w-0: en la grilla, una nota larga estiraba la tarjeta y la página se
    // salía 122 px de lado en el celular (medido con Puppeteer a 390 px).
    <section className="flex min-w-0 flex-col rounded-xl border border-[#efe8dd] bg-white">
      <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-md bg-slate-100 text-slate-600"><Icono size={16} /></span>
          <div>
            <p className="text-sm font-semibold text-slate-900">{titulo}</p>
            <p className="text-xs text-slate-500"><span className="font-medium text-slate-900 tabular-nums">{cifra}</span> {detalle}</p>
          </div>
        </div>
        <Link to={a} className="inline-flex h-8 items-center gap-1 rounded-md border border-[#e5ddd0] px-3 text-xs font-medium text-slate-700 hover:bg-slate-50">
          Abrir <ChevronRight size={13} />
        </Link>
      </header>
      <ul className="divide-y divide-slate-50 px-4 py-1.5">{children}</ul>
    </section>
  );
}

export default function Administracion() {
  const { user } = useAuth();
  const { data, isLoading, error } = useQuery({
    queryKey: ['admin-resumen'],
    queryFn: async () => {
      const res = await getResumenAdminApi(user?.sessionId);
      const d = await res.json();
      if (!res.ok) throw new Error(d?.message || 'No se pudo cargar el resumen.');
      return d;
    },
    enabled: !!user?.sessionId,
  });
  const u = data?.usuarios || {};
  const e = data?.empresas || {};

  return (
    <div className="flex flex-col gap-3">
      <Encabezado titulo="Administración" subtitulo="Usuarios, permisos y datos de las empresas de la organización." />
      {isLoading && <div className="flex justify-center py-16 text-slate-400"><Loader2 className="animate-spin" /></div>}
      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <AlertTriangle size={14} /> {error.message}
        </div>
      )}
      {data && (
        <div className="grid gap-3 lg:grid-cols-2">
          <Tarjeta icono={Users} titulo="Usuarios" a="/admin/usuarios" cifra={u.total}
            detalle={`usuario${u.total === 1 ? '' : 's'} · ${u.activos} activo${u.activos === 1 ? '' : 's'}`}>
            <Linea n={u.administradores} texto="Administradores" />
            <Linea n={u.consultores} texto="Consultores" />
            <Linea n={u.clientes} texto="Clientes" />
            <Linea n={u.sinEmpresas} texto="Activos sin empresas asignadas" tono="amber" a="/admin/usuarios" />
          </Tarjeta>
          <Tarjeta icono={Building2} titulo="Empresas" a="/admin/empresas" cifra={e.total}
            detalle={`en total · ${e.activas} activa${e.activas === 1 ? '' : 's'}`}>
            <Linea n={e.incompletas} texto="Activas con datos incompletos" nota="sin giro o sin correo" tono="amber" a="/admin/empresas?filtro=incompletas" />
            <Linea n={e.sinGiro} texto="Sin giro" tono="amber" a="/admin/empresas?filtro=incompletas" />
            <Linea n={e.sinCorreo} texto="Sin correo" tono="amber" a="/admin/empresas?filtro=incompletas" />
            <Linea n={e.sinClaveEmpresa} texto="Sin clave SII de la empresa" nota="el robot no puede leer compras y ventas" tono="amber" />
            <Linea n={e.sinDireccion} texto="Sin dirección" />
            <Linea n={e.sinResponsable} texto="Sin responsable asignado" nota="se asigna en el CRM" />
            <Linea n={e.sinPlan} texto="Sin plan" nota="se asigna en el CRM" />
          </Tarjeta>
        </div>
      )}
    </div>
  );
}
