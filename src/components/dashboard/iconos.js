import {
  Banknote, BookOpen, Building2, CalendarClock, ClipboardCheck, FileBarChart, FileSignature, FileText, FolderOpen, Landmark,
  ListChecks, Mail, MessageCircle, Percent, Plus, Receipt, ShieldCheck, ShoppingCart, TrendingUp, UserPlus, Users, Video, Wallet,
} from 'lucide-react';

/** El ícono de cada acción de lib/atajos.js. */
export const ICONOS = {
  factura: FileText, cobranza: Wallet, vencidas: CalendarClock, banco: Landmark, documento: FolderOpen, cliente: Building2, prospecto: UserPlus,
  tarea: Plus, tareas: ListChecks, correo: Mail, whatsapp: MessageCircle, reunion: Video, impuesto: Percent, previred: ClipboardCheck, renta: FileBarChart,
  personas: Users, compras: ShoppingCart, ventas: TrendingUp, libro: BookOpen, gasto: Receipt, oficina: FileSignature, admin: ShieldCheck, plata: Banknote,
};
