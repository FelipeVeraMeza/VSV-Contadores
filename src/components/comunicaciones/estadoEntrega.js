// El estado de un correo tal como se le muestra a la persona · 04-12-2026
// «Enviado» = Resend lo aceptó. «Entregado» = el servidor del cliente lo recibió.
// Antes todo lo aceptado decía «Llegó», que no lo sabíamos.
import { CheckCircle2, AlertTriangle, Clock, Ban, Send, Eye, MousePointerClick } from 'lucide-react';

const ESTADOS = {
  clic:       { texto: 'Hizo clic',  Icono: MousePointerClick, clase: 'text-emerald-700' },
  abierto:    { texto: 'Abierto',    Icono: Eye,               clase: 'text-emerald-600' },
  entregado:  { texto: 'Entregado',  Icono: CheckCircle2,      clase: 'text-emerald-600' },
  enviado:    { texto: 'Enviado',    Icono: Send,              clase: 'text-slate-500' },
  demorado:   { texto: 'Demorado',   Icono: Clock,             clase: 'text-amber-600' },
  programado: { texto: 'Programado', Icono: Clock,             clase: 'text-blue-600' },
  rebotado:   { texto: 'Rebotó',     Icono: AlertTriangle,     clase: 'text-red-500' },
  spam:       { texto: 'Spam',       Icono: AlertTriangle,     clase: 'text-red-500' },
  fallido:    { texto: 'Falló',      Icono: AlertTriangle,     clase: 'text-red-500' },
  omitido:    { texto: 'Omitido',    Icono: Ban,               clase: 'text-slate-400' },
  cancelado:  { texto: 'Cancelado',  Icono: Ban,               clase: 'text-slate-400' },
  pendiente:  { texto: 'Pendiente',  Icono: Clock,             clase: 'text-slate-400' },
};

export function claveEntrega(e) {
  if (['fallido', 'omitido', 'cancelado', 'pendiente', 'rebotado'].includes(e.estado)) return e.estado;
  if (['rebotado', 'spam', 'fallido'].includes(e.estadoEntrega)) return e.estadoEntrega;
  if (e.clicAt) return 'clic';
  if (e.abiertoAt) return 'abierto';
  return e.estadoEntrega || e.estado || 'pendiente';
}
export const estadoDe = (clave) => ESTADOS[clave] || ESTADOS.pendiente;
export const estadoEntrega = (e) => estadoDe(claveEntrega(e));
