// REGISTRAR LA TARJETA · lo que abre el enlace del correo · 23-12-2026
// Pública (/tarjeta/:token). Muestra lo que el cliente autoriza y sigue SOLA a la
// página de Flow donde pone la tarjeta: sin casilla ni botón extra (09-12-2026).
// Solo la guarda: no paga ninguna factura.
// Va con un POST para que los revisores de enlaces de los correos, que abren todo
// solos, no dejen una autorización que el cliente nunca dio. El texto que se
// muestra es el que queda guardado (lib/cargoTarjeta.js · TEXTO_AUTORIZACION).
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CreditCard, HelpCircle, Loader2 } from 'lucide-react';
import { API_BASE_URL } from '../../../config.js';
import { TEXTO_AUTORIZACION } from '../../lib/cargoTarjeta.js';

export default function AbrirTarjeta() {
  const { token } = useParams();
  const [fallo, setFallo] = useState(null);

  useEffect(() => {
    let vivo = true;
    fetch(`${API_BASE_URL}/flow/tarjeta/${encodeURIComponent(token || '')}`, { method: 'POST' })
      .then((r) => r.json().catch(() => ({})))
      .then((d) => {
        if (!vivo) return;
        if (d?.ir && /^https?:\/\//.test(d.ir)) { window.location.replace(d.ir); return; }
        setFallo(d?.estado === 'espera' ? 'espera' : 'error');
      })
      .catch(() => { if (vivo) setFallo('error'); });
    return () => { vivo = false; };
  }, [token]);

  return (
    <main className="min-h-screen bg-[#f7f5f0] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-[#e8e2d6] bg-white p-8 text-center shadow-sm" aria-live="polite">
        {fallo ? <>
          <HelpCircle className="mx-auto mb-4 h-14 w-14 text-slate-500" aria-hidden="true" />
          <h1 className="text-xl font-semibold text-slate-900">No pudimos abrir la página de Flow</h1>
          <p className="mt-4 text-sm leading-relaxed text-slate-600">
            {fallo === 'espera' ? 'Se abrió demasiadas veces seguidas. Espera unos minutos y vuelve a intentarlo.' : 'No se cobró nada. Intenta de nuevo en unos minutos o responde nuestro correo.'}
          </p>
        </> : <>
          <CreditCard className="mx-auto mb-4 h-12 w-12 text-emerald-600" aria-hidden="true" />
          <h1 className="text-xl font-semibold text-slate-900">Registrar tu tarjeta</h1>
          <p className="mt-4 text-sm leading-relaxed text-slate-600">{TEXTO_AUTORIZACION}</p>
          <p className="mt-6 inline-flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Te llevamos a la página segura de Flow…</p>
        </>}
        <p className="mt-6 text-xs text-slate-500">Simple Pyme · VOLLAIRE &amp; OLIVOS SIMPLE PYME LTDA</p>
      </div>
    </main>
  );
}
