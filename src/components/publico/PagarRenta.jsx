// EL LINK DE PAGO DE LA OPERACIÓN RENTA · 21-12-2026
// Pública: lo que abre el cliente desde el correo (/pagar/:token). Le pregunta
// al servidor a dónde ir; el servidor revisa Flow y, si Flow anuló el link,
// crea otro (services/renta/enlacePago.js). Así el botón del correo sirve
// aunque Flow mate el link antes de tiempo.
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, HelpCircle, Loader2 } from 'lucide-react';
import { API_BASE_URL } from '../../../config.js';

const MENSAJES = {
  pagado: { icono: CheckCircle2, color: 'text-emerald-600', titulo: 'Tu Operación Renta ya está pagada', texto: 'No tienes que hacer nada más. Te llega (o ya te llegó) un correo con el formulario y los siguientes pasos.' },
  invalido: { icono: HelpCircle, color: 'text-slate-500', titulo: 'Este link ya no sirve', texto: 'Respóndenos el correo o escríbenos por WhatsApp y te mandamos uno nuevo.' },
  error: { icono: HelpCircle, color: 'text-slate-500', titulo: 'No pudimos abrir el pago', texto: 'Intenta de nuevo en unos minutos. Si sigue igual, respóndenos el correo y te ayudamos.' },
};

export default function PagarRenta() {
  const { token } = useParams();
  const [estado, setEstado] = useState(null);
  const [asunto, setAsunto] = useState('');

  useEffect(() => {
    let vivo = true;
    fetch(`${API_BASE_URL}/flow/renta/${encodeURIComponent(token || '')}`, { method: 'POST' })
      .then((r) => r.json().catch(() => ({})))
      .then((d) => {
        if (!vivo) return;
        if (d?.ir && /^https:\/\//.test(d.ir)) { window.location.replace(d.ir); return; }
        setAsunto(d?.asunto || '');
        setEstado(MENSAJES[d?.estado] ? d.estado : 'error');
      })
      .catch(() => { if (vivo) setEstado('error'); });
    return () => { vivo = false; };
  }, [token]);

  const m = estado ? MENSAJES[estado] : null;
  const Icono = m?.icono;
  return (
    <div className="min-h-screen bg-[#f7f5f0] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-[#e8e2d6] bg-white p-8 text-center shadow-sm">
        {!m ? <>
          <Loader2 className="mx-auto mb-4 h-10 w-10 animate-spin text-emerald-600" />
          <h1 className="text-lg font-semibold text-slate-900">Abriendo el pago…</h1>
          <p className="mt-2 text-sm text-slate-500">Te llevamos a Flow para pagar tu Operación Renta.</p>
        </> : <>
          <Icono className={`mx-auto mb-4 h-14 w-14 ${m.color}`} />
          <h1 className="text-xl font-semibold text-slate-900">{m.titulo}</h1>
          {asunto && <p className="mt-1 text-sm text-slate-500">{asunto}</p>}
          <p className="mt-4 text-sm leading-relaxed text-slate-600">{m.texto}</p>
        </>}
        <p className="mt-6 text-xs text-slate-400">Simple Pyme · VOLLAIRE &amp; OLIVOS SIMPLE PYME LTDA</p>
      </div>
    </div>
  );
}
