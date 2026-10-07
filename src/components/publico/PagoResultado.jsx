// LA VUELTA DEL CLIENTE DESPUÉS DE PAGAR EN FLOW · 06-10-2026
// Pública (el cliente no tiene cuenta): /api/flow/retorno consulta el estado a
// Flow y redirige acá con lo justo para mostrar. Casos A05, A24, A42.
import { useSearchParams } from 'react-router-dom';
import { CheckCircle2, Clock, XCircle, HelpCircle } from 'lucide-react';

const ESTADOS = {
  pagado: { icono: CheckCircle2, color: 'text-emerald-600', titulo: '¡Pago recibido!', texto: 'Gracias. Te llegará el comprobante de Flow a tu correo y nosotros registramos el pago.' },
  pendiente: { icono: Clock, color: 'text-amber-600', titulo: 'Pago en proceso', texto: 'Flow todavía está confirmando el pago. Si lo hiciste por transferencia, puede tardar unos minutos.' },
  rechazado: { icono: XCircle, color: 'text-red-600', titulo: 'El pago no se completó', texto: 'El medio de pago lo rechazó. Puedes volver a intentarlo con el mismo enlace o escribirnos.' },
  anulado: { icono: XCircle, color: 'text-slate-500', titulo: 'El pago fue anulado', texto: 'Si quieres pagar, pídenos un enlace nuevo.' },
  desconocido: { icono: HelpCircle, color: 'text-slate-500', titulo: 'No pudimos confirmar el pago', texto: 'Si ya pagaste, no te preocupes: Flow nos avisa igual. Ante cualquier duda, escríbenos.' },
};

export default function PagoResultado() {
  const [params] = useSearchParams();
  const e = ESTADOS[params.get('estado')] || ESTADOS.desconocido;
  const monto = Number(params.get('monto')) || 0;
  const asunto = params.get('asunto') || '';
  const Icono = e.icono;
  return (
    <div className="min-h-screen bg-[#f7f5f0] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-[#e8e2d6] bg-white p-8 text-center shadow-sm">
        <Icono className={`mx-auto mb-4 h-14 w-14 ${e.color}`} />
        <h1 className="text-xl font-semibold text-slate-900">{e.titulo}</h1>
        {monto > 0 && <p className="mt-2 text-2xl font-semibold tabular-nums text-slate-900">${monto.toLocaleString('es-CL')}</p>}
        {asunto && <p className="mt-1 text-sm text-slate-500">{asunto}</p>}
        <p className="mt-4 text-sm leading-relaxed text-slate-600">{e.texto}</p>
        <p className="mt-6 text-xs text-slate-400">Simple Pyme · VOLLAIRE &amp; OLIVOS SIMPLE PYME LTDA</p>
      </div>
    </div>
  );
}
