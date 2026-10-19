// EMPRESAS · rediseño 19-10-2026
// Antes: tarjetas grandes en mayúsculas-itálica, de a 10, y un «inspector» que
// mostraba la clave del SII con un ojito. Ahora una tabla con lo que importa
// —RUT, giro, correo, comuna, estado y qué le falta— con filtros por estado y
// «datos incompletos», y un panel lateral para editar (EmpresaFormModal.jsx).
import { useCallback, useEffect, useRef, useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Search, Plus, X, Loader2 } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { getCompaniesApi } from '@/services/companyService';
import { formatRut } from '@/lib/rut';
import EmpresaFormModal from '@/components/admin/modals/EmpresaFormModal.jsx';
import { Encabezado, BTN, Estado, Chip, inputCls } from '@/components/admin/AdminUI';

const COLUMNAS = 'md:grid-cols-[minmax(0,1.6fr)_7rem_minmax(0,1fr)_7.5rem_5.5rem]';

export default function GestionEmpresas() {
  const { user, logout } = useAuth();
  const sid = user?.sessionId;
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [buscar, setBuscar] = useState('');
  const [estado, setEstado] = useState('activas');
  const incompletas = params.get('filtro') === 'incompletas';
  const setIncompletas = (v) => { const p = new URLSearchParams(params); if (v) p.set('filtro', 'incompletas'); else p.delete('filtro'); setParams(p, { replace: true }); };
  const [editando, setEditando] = useState(null);   // null = cerrado · {} = nueva · { id }

  // Se busca en el servidor (RUT por hash): se espera a que deje de escribir.
  useEffect(() => { const t = setTimeout(() => setBuscar(q.trim()), 350); return () => clearTimeout(t); }, [q]);

  const { data, fetchNextPage, hasNextPage, isFetchingNextPage, isLoading } = useInfiniteQuery({
    queryKey: ['companies', 'admin', buscar, estado, incompletas],
    queryFn: async ({ pageParam = 0 }) => {
      const res = await getCompaniesApi(sid, { page: pageParam, limit: 50, search: buscar, estado, incompletas });
      if (res.status === 401) { logout(); throw new Error('Sesión expirada'); }
      if (!res.ok) throw new Error('No se pudo cargar la lista.');
      return res.json();
    },
    getNextPageParam: (ultima) => ultima.nextPage ?? undefined,
    initialPageParam: 0,
    enabled: !!sid,
  });
  const empresas = data?.pages.flatMap((p) => p.companies) || [];
  const total = data?.pages[0]?.totalCount ?? 0;

  // Carga continua al llegar al final de la lista.
  const observer = useRef();
  const finRef = useCallback((nodo) => {
    if (observer.current) observer.current.disconnect();
    if (!nodo) return;
    observer.current = new IntersectionObserver((e) => { if (e[0].isIntersecting && hasNextPage && !isFetchingNextPage) fetchNextPage(); }, { rootMargin: '300px' });
    observer.current.observe(nodo);
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const filtrando = Boolean(q || estado !== 'activas' || incompletas);

  return (
    <div className="flex flex-col gap-3">
      <Encabezado volver="/admin" titulo="Empresas"
        subtitulo="Datos legales, contacto y acceso al SII de cada empresa. El plan, el honorario y el responsable se editan en el CRM."
        acciones={<button onClick={() => setEditando({})} className={BTN.primario}><Plus size={13} /> Nueva empresa</button>} />

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative min-w-0 flex-1">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por razón social o RUT" className={`${inputCls} pl-8`} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-[#e5ddd0] bg-white p-0.5" role="group" aria-label="Estado">
            {[['activas', 'Activas'], ['inactivas', 'Inactivas'], ['', 'Todas']].map(([v, t]) => (
              <button key={t} onClick={() => setEstado(v)}
                className={`h-7 rounded px-2.5 text-xs ${estado === v ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'}`}>{t}</button>
            ))}
          </div>
          <label className="flex h-8 items-center gap-1.5 rounded-md border border-[#e5ddd0] bg-white px-2.5 text-xs text-slate-700">
            <input type="checkbox" checked={incompletas} onChange={(e) => setIncompletas(e.target.checked)} className="accent-amber-600" />
            Datos incompletos
          </label>
          {filtrando && <button onClick={() => { setQ(''); setEstado('activas'); setIncompletas(false); }} className={BTN.secundario}><X size={13} /> Limpiar</button>}
        </div>
      </div>

      <section className="rounded-xl border border-[#efe8dd] bg-white">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2 text-xs text-slate-500">
          <span>{isLoading ? 'Cargando…' : `${total} empresa${total === 1 ? '' : 's'}${incompletas ? ' con datos incompletos (sin giro o sin correo)' : ''}`}</span>
        </div>
        <div className={`hidden md:grid ${COLUMNAS} gap-x-4 border-b border-slate-100 px-4 py-2 text-[11px] text-slate-400`}>
          <span>Razón social</span><span>RUT</span><span>Correo</span><span>Comuna</span><span>Estado</span>
        </div>
        {isLoading && <div className="flex justify-center py-10 text-slate-400"><Loader2 className="animate-spin" /></div>}
        {!isLoading && empresas.length === 0 && (
          <p className="px-4 py-10 text-center text-sm text-slate-500">{filtrando ? 'Ninguna empresa coincide con los filtros.' : 'Todavía no hay empresas.'}</p>
        )}
        {empresas.map((c) => (
          <button key={c.id} type="button" onClick={() => setEditando({ id: c.id, razonSocial: c.razonSocial })}
            className={`grid w-full grid-cols-[minmax(0,1fr)_auto] ${COLUMNAS} items-center gap-x-4 gap-y-0.5 border-b border-slate-100 px-4 py-2 text-left last:border-0 hover:bg-slate-50/70`}>
            <span className="min-w-0">
              <span className="block truncate text-[13px] text-slate-900">{c.razonSocial}</span>
              <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-slate-500">
                <span className="truncate">{c.giro || <span className="text-slate-400">Sin giro</span>}</span>
                {c.faltan?.length > 0 && <Chip tono="amber">falta {c.faltan.join(' y ')}</Chip>}
              </span>
            </span>
            <span className="md:hidden"><Estado activo={c.activo} si="Activa" no="Inactiva" /></span>
            <span className="col-span-2 md:col-span-1 tabular-nums text-xs text-slate-600">
              {formatRut(c.rut)}
              <span className="text-slate-400 md:hidden">{c.emailCorporativo ? ` · ${c.emailCorporativo}` : ''}{c.comuna ? ` · ${c.comuna}` : ''}</span>
            </span>
            <span className="hidden md:block truncate text-xs text-slate-600">{c.emailCorporativo || <span className="text-slate-400">—</span>}</span>
            <span className="hidden md:block truncate text-xs text-slate-600">{c.comuna || <span className="text-slate-400">—</span>}</span>
            <span className="hidden md:block"><Estado activo={c.activo} si="Activa" no="Inactiva" /></span>
          </button>
        ))}
        <div ref={finRef} className="h-1" />
        {isFetchingNextPage && <div className="flex justify-center py-3 text-slate-400"><Loader2 size={16} className="animate-spin" /></div>}
      </section>

      <EmpresaFormModal
        abierto={editando !== null}
        empresaId={editando?.id || null}
        nombre={editando?.razonSocial}
        onCerrar={() => setEditando(null)}
        onGuardado={() => {
          queryClient.invalidateQueries({ queryKey: ['companies'] });
          queryClient.invalidateQueries({ queryKey: ['companies-razons'] });
          queryClient.invalidateQueries({ queryKey: ['admin-resumen'] });
          setEditando(null);
        }}
      />
    </div>
  );
}
