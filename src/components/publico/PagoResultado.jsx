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

// LA VUELTA DE REGISTRAR LA TARJETA · 09-12-2026 (services/flow/cargoTarjeta.js).
// Solo se guarda: no se cobra ninguna factura (23-12-2026).
const tarjeta = (u) => (u ? `tu tarjeta terminada en ${u}` : 'tu tarjeta');
const ESTADOS_TARJETA = {
  tarjeta_inscrita: { icono: CheckCircle2, color: 'text-emerald-600', titulo: 'Tu tarjeta está registrada',
    texto: (u) => `Quedó guardada ${tarjeta(u)} y no se cobró nada. Si tienes una factura por pagar, sigue pendiente. Cuando carguemos una, te llegará el comprobante por correo. Para cambiarla o darla de baja, responde nuestro correo.` },
  tarjeta_no_inscrita: { icono: XCircle, color: 'text-slate-500', titulo: 'La tarjeta no se registró',
    texto: () => 'No se cobró nada. Puedes volver a intentarlo con el mismo enlace del correo.' },
  enlace_usado: { icono: CheckCircle2, color: 'text-slate-500', titulo: 'Este enlace ya se usó',
    texto: () => 'Tu tarjeta ya quedó registrada con este enlace. Ante cualquier duda, escríbenos.' },
  tarjeta_cambiada: { icono: CheckCircle2, color: 'text-emerald-600', titulo: 'Listo, cambiaste tu tarjeta',
    texto: (u) => `Quedó guardada ${tarjeta(u)} y la anterior ya no se usa. No se cobró nada.` },
  no_disponible: { icono: Clock, color: 'text-slate-500', titulo: 'Por ahora no se puede registrar la tarjeta',
    texto: () => 'No se cobró nada. Si quieres registrarla, responde nuestro correo y te mandamos otro enlace.' },
  enlace_vencido: { icono: Clock, color: 'text-slate-500', titulo: 'Este enlace venció',
    texto: () => 'Escríbenos y te mandamos uno nuevo.' },
  error: { icono: HelpCircle, color: 'text-slate-500', titulo: 'No pudimos completar el registro',
    texto: () => 'No se cobró nada. Escríbenos y lo revisamos.' },
};

export default function PagoResultado() {
  const [params] = useSearchParams();
  const conTarjeta = params.get('tarjeta') === '1';
  const t = conTarjeta ? ESTADOS_TARJETA[params.get('estado')] : null;
  const e = t ? { ...t, texto: t.texto(String(params.get('ultimos') || '').replace(/\D/g, '').slice(-4)) }
    : ESTADOS[params.get('estado')] || ESTADOS.desconocido;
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
