// EL ENLACE DE PAGO DEL CORREO DE LA FACTURA · 31-10-2026
// Pública (el cliente no tiene cuenta). El correo de la factura trae
// /pagar/<código>; esta página le pregunta al servidor cómo está la factura HOY
// y, si está pendiente, lleva al cliente a Flow con el monto exacto de su saldo.
// Ver src/services/flow/enlaceFactura.js.
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Loader2, CheckCircle2, Clock, AlertTriangle, CreditCard } from 'lucide-react';
import { API_BASE_URL } from '../../../config.js';

// Los mismos datos del correo de la factura (mensajes_facturador_masivo.mjs).
const TRANSFERENCIA = [
  ['Titular', 'VOLLAIRE & OLIVOS SIMPLE PYME LTDA'],
  ['Banco', 'BCI · Cuenta Corriente'],
  ['N° de cuenta', '70809538'],
  ['RUT', '78.306.207-0'],
  ['Correo', 'matias.olivos@vsvconsultores.com'],
];

const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
const fecha = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' }) : '');

function DatosTransferencia({ folio }) {
  return (
    <div className="mt-6 rounded-xl border border-[#e8e2d6] bg-[#faf8f3] p-4 text-left text-sm">
      <p className="mb-2 font-medium text-slate-800">Pago por transferencia</p>
      <dl className="space-y-1">
        {TRANSFERENCIA.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3">
            <dt className="text-slate-500">{k}</dt>
            <dd className="text-right font-medium text-slate-800 break-all">{v}</dd>
          </div>
        ))}
      </dl>
      {folio && (
        <p className="mt-3 text-xs text-slate-500">
          En el comentario de la transferencia indica «Factura {folio}», así la identificamos al tiro.
        </p>
      )}
    </div>
  );
}

export default function PagarFactura() {
  const { codigo } = useParams();
  const [r, setR] = useState(null);

  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/flow/pagar/${encodeURIComponent(codigo || '')}`, { cache: 'no-store' });
        const datos = await res.json().catch(() => ({}));
        if (!vivo) return;
        setR(datos?.estado ? datos : { estado: res.status === 404 ? 'invalido' : 'no_disponible' });
        // Pendiente: directo a Flow, como si el enlace del correo fuera el de Flow.
        if (datos?.estado === 'listo' && datos.enlace) window.location.replace(datos.enlace);
      } catch {
        if (vivo) setR({ estado: 'no_disponible', motivo: 'No pudimos conectarnos. Intenta de nuevo en unos minutos o paga por transferencia.' });
      }
    })();
    return () => { vivo = false; };
  }, [codigo]);

  const estado = r?.estado || 'cargando';
  const titulo = r?.folio ? `Factura N° ${r.folio}` : 'Pago de factura';

  let Icono = Loader2; let color = 'text-slate-400 animate-spin'; let cabeza = 'Preparando tu pago…'; let texto = '';
  if (estado === 'listo') { Icono = CreditCard; color = 'text-emerald-600'; cabeza = 'Te estamos llevando a Flow…'; texto = 'Ahí puedes pagar con débito, crédito o transferencia.'; }
  if (estado === 'pagada') { Icono = CheckCircle2; color = 'text-emerald-600'; cabeza = 'Esta factura ya está pagada'; texto = 'No tienes que pagar nada. ¡Gracias!'; }
  if (estado === 'en_revision') { Icono = Clock; color = 'text-amber-600'; cabeza = 'Ya recibimos tu pago'; texto = 'Lo estamos registrando. No tienes que volver a pagar.'; }
  if (estado === 'no_disponible') { Icono = AlertTriangle; color = 'text-amber-600'; cabeza = 'El pago en línea no está disponible'; texto = r?.motivo || 'Puedes pagar por transferencia con los datos de abajo.'; }
  if (estado === 'invalido') { Icono = AlertTriangle; color = 'text-slate-500'; cabeza = 'Este enlace no es válido'; texto = 'Revisa que el enlace esté completo o responde el correo de la factura y te ayudamos.'; }

  return (
    <div className="min-h-screen bg-[#f7f5f0] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-[#e8e2d6] bg-white p-8 text-center shadow-sm">
        <Icono className={`mx-auto mb-4 h-14 w-14 ${color}`} />
        <p className="text-sm text-slate-500">{titulo}{r?.empresa ? ` · ${r.empresa}` : ''}</p>
        <h1 className="mt-1 text-xl font-semibold text-slate-900">{cabeza}</h1>
        {r?.monto > 0 && <p className="mt-2 text-2xl font-semibold tabular-nums text-slate-900">{pesos(r.monto)}</p>}
        {estado === 'listo' && r?.vence && <p className="mt-1 text-xs text-slate-500">Vence el {fecha(r.vence)}</p>}
        {texto && <p className="mt-4 text-sm leading-relaxed text-slate-600">{texto}</p>}
        {estado === 'listo' && r?.enlace && (
          <a href={r.enlace} className="mt-5 inline-block rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-emerald-700">
            Pagar {pesos(r.monto)} en Flow
          </a>
        )}
        {estado === 'no_disponible' && <DatosTransferencia folio={r?.folio} />}
        <p className="mt-6 text-xs text-slate-400">Simple Pyme · VOLLAIRE &amp; OLIVOS SIMPLE PYME LTDA</p>
      </div>
    </div>
  );
}
