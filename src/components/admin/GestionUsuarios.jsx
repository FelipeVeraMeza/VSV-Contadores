// USUARIOS · rediseño 19-10-2026
// Antes: tarjetas grandes en mayúsculas-itálica, un «inspector» vacío que decía
// «ESPERANDO SELECCIÓN» y ningún dato de permisos. Ahora una tabla con lo que
// importa —rol, empresas que ve, módulos, último acceso, estado— y un panel
// lateral para crear o editar (UserFormModal.jsx).
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Search, UserPlus, X, Loader2 } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { getUsersApi } from '@/services/userService.js';
import { getCompaniesApi } from '@/services/companyService';
import { formatRut } from '@/lib/rut';
import { hoyChile } from '@/lib/hoyChile';
import { resumenModulos, textoAcceso, textoEmpresas } from '@/lib/administracion';
import UserFormModal from '@/components/admin/modals/UserFormModal';
import { Encabezado, BTN, Estado, Chip, inputCls } from '@/components/admin/AdminUI';

const TONO_ROL = { Administrador: 'violet', Consultor: 'sky', Cliente: 'slate' };
const COLUMNAS = 'md:grid-cols-[minmax(0,1.4fr)_7.5rem_7rem_minmax(0,1fr)_5.5rem_6.5rem_5.5rem]';

export default function GestionUsuarios() {
  const { user, logout } = useAuth();
  const queryClient = useQueryClient();
  const sid = user?.sessionId;
  const [q, setQ] = useState('');
  const [rol, setRol] = useState('');
  const [estado, setEstado] = useState('');
  const [editando, setEditando] = useState(null);   // null = cerrado · {} = nuevo · usuario

  // Son pocos (3 al 19-10-2026): se traen todos y se filtra acá.
  const { data: usuarios = [], isLoading } = useQuery({
    queryKey: ['users', 'admin'],
    queryFn: async () => {
      const res = await getUsersApi(sid, { page: 0, limit: 500 });
      if (res.status === 401) { logout(); throw new Error('Sesión expirada'); }
      return (await res.json()).users || [];
    },
    enabled: !!sid,
  });
  const { data: empresas = [] } = useQuery({
    queryKey: ['companies-razons'],
    queryFn: async () => (await (await getCompaniesApi(sid, { limit: 1000 })).json()).companies || [],
    enabled: !!sid,
    staleTime: 10 * 60 * 1000,
  });

  const lista = useMemo(() => {
    const t = q.trim().toLowerCase().replace(/[.\s-]/g, '');
    return usuarios.filter((u) => (!t || `${u.nombre} ${u.email} ${u.rut}`.toLowerCase().replace(/[.\s-]/g, '').includes(t))
      && (!rol || u.rol === rol)
      && (!estado || (estado === 'activos' ? u.activo : !u.activo)));
  }, [usuarios, q, rol, estado]);
  const hoy = hoyChile();
  const filtrando = Boolean(q || rol || estado);

  return (
    <div className="flex flex-col gap-3">
      <Encabezado volver="/admin" titulo="Usuarios"
        subtitulo={`${usuarios.length} usuario${usuarios.length === 1 ? '' : 's'} · quién entra, con qué rol, a qué módulos y a qué empresas.`}
        acciones={<button onClick={() => setEditando({})} className={BTN.primario}><UserPlus size={13} /> Nuevo usuario</button>} />

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative min-w-0 flex-1">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nombre, RUT o correo" className={`${inputCls} pl-8`} />
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <select value={rol} onChange={(e) => setRol(e.target.value)} className={`${inputCls} sm:w-40`} aria-label="Rol">
            <option value="">Todos los roles</option>
            <option>Administrador</option><option>Consultor</option><option>Cliente</option>
          </select>
          <select value={estado} onChange={(e) => setEstado(e.target.value)} className={`${inputCls} sm:w-44`} aria-label="Estado">
            <option value="">Activos e inactivos</option>
            <option value="activos">Activos</option>
            <option value="inactivos">Inactivos</option>
          </select>
        </div>
        {filtrando && <button onClick={() => { setQ(''); setRol(''); setEstado(''); }} className={BTN.secundario}><X size={13} /> Limpiar</button>}
      </div>

      <section className="rounded-xl border border-[#efe8dd] bg-white">
        <div className={`hidden md:grid ${COLUMNAS} gap-x-4 border-b border-slate-100 px-4 py-2 text-[11px] text-slate-400`}>
          <span>Nombre</span><span>RUT</span><span>Rol</span><span>Empresas</span><span>Módulos</span><span>Último acceso</span><span>Estado</span>
        </div>
        {isLoading && <div className="flex justify-center py-10 text-slate-400"><Loader2 className="animate-spin" /></div>}
        {!isLoading && lista.length === 0 && (
          <p className="px-4 py-10 text-center text-sm text-slate-500">{filtrando ? 'Ningún usuario coincide con los filtros.' : 'Todavía no hay usuarios.'}</p>
        )}
        {lista.map((u) => {
          const emp = textoEmpresas(u);
          return (
            <button key={u.id} type="button" onClick={() => setEditando(u)}
              className={`grid w-full grid-cols-[minmax(0,1fr)_auto] ${COLUMNAS} items-center gap-x-4 gap-y-1 border-b border-slate-100 px-4 py-2.5 text-left last:border-0 hover:bg-slate-50/70`}>
              <span className="min-w-0">
                <span className="block truncate text-[13px] text-slate-900">{u.nombre}{u.id === user?.id && <span className="text-slate-400"> (tú)</span>}</span>
                <span className="block truncate text-[11px] text-slate-500">{u.email}</span>
              </span>
              <span className="md:hidden"><Estado activo={u.activo} /></span>
              <span className="hidden md:block tabular-nums text-xs text-slate-600">{formatRut(u.rut)}</span>
              <span className="col-span-2 md:col-span-1 flex flex-wrap items-center gap-1.5 md:block">
                <Chip tono={TONO_ROL[u.rol]}>{u.rol}</Chip>
                <span className="text-[11px] text-slate-400 md:hidden">· {emp.texto} · módulos: {resumenModulos(u.modulos)} · {textoAcceso(u.ultimoAcceso, hoy)}</span>
              </span>
              <span className="hidden md:block min-w-0 text-xs">
                <span className={emp.alerta ? 'text-amber-700' : 'text-slate-700'}>{emp.texto}</span>
                <span className="block text-[11px] text-slate-400">{emp.detalle}</span>
              </span>
              <span className="hidden md:block text-xs text-slate-700">{resumenModulos(u.modulos)}</span>
              <span className="hidden md:block text-xs text-slate-600">{textoAcceso(u.ultimoAcceso, hoy)}</span>
              <span className="hidden md:block"><Estado activo={u.activo} /></span>
            </button>
          );
        })}
      </section>

      <UserFormModal
        isOpen={editando !== null}
        user={editando?.id ? editando : null}
        companies={empresas}
        esYo={editando?.id === user?.id}
        onClose={() => setEditando(null)}
        onSaved={() => { queryClient.invalidateQueries({ queryKey: ['users'] }); queryClient.invalidateQueries({ queryKey: ['admin-resumen'] }); setEditando(null); }}
      />
    </div>
  );
}
