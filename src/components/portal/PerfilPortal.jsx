// ============================================================================
// PORTAL · MI PERFIL — quién es y con qué claves factura.
// ----------------------------------------------------------------------------
// Las claves del SII se guardan cifradas en `credencial_global` con el mismo
// formulario que usa la oficina (CredencialesSII). Nunca vuelven al navegador:
// la pantalla solo sabe SI hay una guardada.
// ============================================================================
import React from 'react';
import { ShieldCheck } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import CredencialesSII from '@/components/facturacion/tabs/CredencialesSII';

export default function PerfilPortal() {
  const { user } = useAuth();
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-[#1a1c1e]">Mi perfil</h1>
        <p className="text-sm text-slate-500">Tus datos y las claves con las que facturas.</p>
      </div>

      <section className="rounded-2xl border border-[#efe8dd] bg-white p-5 shadow-sm">
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div><dt className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Nombre</dt><dd className="mt-0.5 text-sm text-slate-800">{user?.nombre || '—'}</dd></div>
          <div><dt className="text-[11px] font-bold uppercase tracking-wider text-slate-400">RUT</dt><dd className="mt-0.5 text-sm text-slate-800">{user?.rut || '—'}</dd></div>
          <div><dt className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Correo</dt><dd className="mt-0.5 break-words text-sm text-slate-800">{user?.email || '—'}</dd></div>
        </dl>
      </section>

      <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          Tu clave del SII y la de tu certificado digital se guardan cifradas y solo se usan para emitir
          las facturas que tú pidas desde este portal. Nadie las ve en pantalla, ni siquiera tú después de guardarlas.
          Si cambias tu clave en el SII, actualízala acá.
        </span>
      </div>

      <CredencialesSII />
    </div>
  );
}
