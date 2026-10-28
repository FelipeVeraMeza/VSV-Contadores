// ============================================================================
// PORTAL DEL CLIENTE · armazón (28-10-2026)
// ----------------------------------------------------------------------------
// Una cuenta con rol Cliente no entra a MainPage: no ve el menú de la oficina,
// ni la campana, ni quién está conectado. Entra acá, a un portal con cuatro
// secciones y su empresa arriba.
//
// SUS EMPRESAS: un representante legal puede tener varias. La elegida se
// recuerda en el navegador y se comparte con cada sección por el contexto del
// Outlet. Si tiene una sola, el selector ni aparece.
// ============================================================================
import React, { useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { Helmet } from 'react-helmet';
import { LayoutDashboard, Building2, FileText, UserCircle, LogOut, Loader2 } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { getMisEmpresasApi } from '@/services/portalService';

const SECCIONES = [
  { to: '/portal',          fin: true, nombre: 'Inicio',     icono: LayoutDashboard },
  { to: '/portal/empresa',             nombre: 'Mi empresa', icono: Building2 },
  { to: '/portal/facturas',            nombre: 'Facturas',   icono: FileText },
  { to: '/portal/perfil',              nombre: 'Mi perfil',  icono: UserCircle },
];

const CLAVE_EMPRESA = 'portalEmpresa';

export default function PortalCliente() {
  const { user, logout } = useAuth();
  const [empresas, setEmpresas] = useState(null);   // null = cargando
  const [empresaId, setEmpresaId] = useState(() => {
    try { return localStorage.getItem(CLAVE_EMPRESA) || ''; } catch { return ''; }
  });

  useEffect(() => {
    if (!user?.sessionId) return;
    let cancelado = false;
    (async () => {
      try {
        const res = await getMisEmpresasApi(user.sessionId);
        const data = await res.json();
        if (cancelado) return;
        const lista = res.ok ? (data.empresas || []) : [];
        setEmpresas(lista);
        // La recordada puede haber dejado de ser suya.
        setEmpresaId((actual) => (lista.some(e => e.id === actual) ? actual : (lista[0]?.id || '')));
      } catch {
        if (!cancelado) setEmpresas([]);
      }
    })();
    return () => { cancelado = true; };
  }, [user?.sessionId]);

  useEffect(() => {
    try { if (empresaId) localStorage.setItem(CLAVE_EMPRESA, empresaId); } catch { /* sin almacenamiento */ }
  }, [empresaId]);

  const empresa = empresas?.find(e => e.id === empresaId) || null;

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#fdfcf9] via-[#f4eee3] to-[#eadfce] font-sans">
      <Helmet><title>Simple Pyme | Mi portal</title></Helmet>

      <header className="sticky top-0 z-30 border-b border-[#efe8dd] bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#199b4d] text-sm font-black text-white">SP</div>
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Simple Pyme · Mi portal</p>
              {empresas && empresas.length > 1 ? (
                <select
                  value={empresaId}
                  onChange={(e) => setEmpresaId(e.target.value)}
                  aria-label="Empresa"
                  className="max-w-full truncate rounded-md border border-[#efe8dd] bg-white px-2 py-0.5 text-sm font-bold text-slate-900"
                >
                  {empresas.map(e => <option key={e.id} value={e.id}>{e.razonSocial}</option>)}
                </select>
              ) : (
                <p className="truncate text-sm font-bold text-slate-900">{empresa?.razonSocial || user?.nombre}</p>
              )}
            </div>
          </div>
          <button
            onClick={logout}
            className="flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold text-slate-500 hover:bg-slate-100 hover:text-slate-800"
          >
            <LogOut className="h-4 w-4" /> <span className="hidden sm:inline">Salir</span>
          </button>
        </div>

        <nav className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-4" aria-label="Secciones del portal">
          {SECCIONES.map(({ to, fin, nombre, icono: Icono }) => (
            <NavLink
              key={to} to={to} end={fin}
              className={({ isActive }) => `flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-semibold transition-colors ${
                isActive ? 'border-[#199b4d] text-[#199b4d]' : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Icono className="h-4 w-4" /> {nombre}
            </NavLink>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6">
        {empresas === null ? (
          <div className="flex justify-center py-24"><Loader2 className="h-8 w-8 animate-spin text-[#199b4d]" /></div>
        ) : (
          <Outlet context={{ empresa, empresas }} />
        )}
      </main>
    </div>
  );
}

/** Lo que muestra una sección cuando la cuenta todavía no tiene empresa. */
export function SinEmpresa() {
  return (
    <div className="rounded-2xl border border-[#efe8dd] bg-white p-8 text-center shadow-sm">
      <Building2 className="mx-auto mb-3 h-10 w-10 text-slate-300" />
      <h2 className="text-lg font-bold text-slate-900">Tu cuenta todavía no tiene una empresa asignada</h2>
      <p className="mt-1 text-sm text-slate-500">Simple Pyme tiene que vincularla. Escríbenos y lo dejamos listo.</p>
    </div>
  );
}
