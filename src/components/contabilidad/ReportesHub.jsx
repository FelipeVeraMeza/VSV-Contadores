import React from 'react';
import { motion } from 'framer-motion';
import { useSearchParams } from 'react-router-dom';
import {
  FileText, Calculator, BarChart3, TrendingUp, LayoutDashboard, ShoppingCart, Receipt, UserCheck,
  Users, Truck, Wallet, Building, Package, PiggyBank,
} from 'lucide-react';
import AsientosContables from '@/components/contabilidad/AsientosContables';
import LibroMayor from '@/components/contabilidad/LibroMayor';
import Balances from '@/components/contabilidad/Balances';
import DashboardContable from '@/components/contabilidad/reporteria/DashboardContable';
import AuxiliarLibro from '@/components/contabilidad/reporteria/AuxiliarLibro';
import AuxiliarCuentas from '@/components/contabilidad/reporteria/AuxiliarCuentas';
import AuxiliarHonorarios from '@/components/contabilidad/reporteria/AuxiliarHonorarios';
import AuxiliarRemuneraciones from '@/components/contabilidad/reporteria/AuxiliarRemuneraciones';
import AuxiliarActivoFijo from '@/components/contabilidad/reporteria/AuxiliarActivoFijo';
import AuxiliarInventario from '@/components/contabilidad/reporteria/AuxiliarInventario';
import AuxiliarRetiros from '@/components/contabilidad/reporteria/AuxiliarRetiros';

// REPORTERÍA · 28-10-2026
// Antes eran solo los cuatro estados (Diario, Mayor, Balance, Resultados). Ahora
// es la reportería completa de Contabilidad, en tres grupos: el dashboard, los
// libros auxiliares (el detalle de cada cuenta de control) y los estados
// financieros. Cada reporte tiene su enlace: ?sub=reportes&rep=clientes.
const GRUPOS = [
  { titulo: 'General', items: [
    { id: 'dashboard', name: 'Dashboard', icon: LayoutDashboard },
  ] },
  { titulo: 'Libros auxiliares', items: [
    { id: 'ventas',         name: 'Ventas',                 icon: TrendingUp },
    { id: 'compras',        name: 'Compras',                icon: ShoppingCart },
    { id: 'honorarios',     name: 'Honorarios',             icon: UserCheck },
    { id: 'clientes',       name: 'Clientes · por cobrar',  icon: Users },
    { id: 'proveedores',    name: 'Proveedores · por pagar', icon: Truck },
    { id: 'remuneraciones', name: 'Remuneraciones',         icon: Wallet },
    { id: 'activo-fijo',    name: 'Activo fijo',            icon: Building },
    { id: 'inventario',     name: 'Inventario',             icon: Package },
    { id: 'retiros',        name: 'Retiros',                icon: PiggyBank },
  ] },
  { titulo: 'Estados financieros', items: [
    { id: 'libro-diario', name: 'Libro Diario',         icon: FileText },
    { id: 'libro-mayor',  name: 'Libro Mayor',          icon: Calculator },
    { id: 'balance',      name: 'Balance General',      icon: BarChart3 },
    { id: 'resultados',   name: 'Estado de Resultados', icon: Receipt },
  ] },
];
const IDS = GRUPOS.flatMap((g) => g.items.map((i) => i.id));

const ReportesHub = ({ empresaId, rango }) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const pedido = searchParams.get('rep');
  const activo = IDS.includes(pedido) ? pedido : 'dashboard';
  const ir = (id) => {
    if (!IDS.includes(id)) return;
    const p = new URLSearchParams(searchParams);
    p.set('rep', id);
    setSearchParams(p, { replace: true });
  };

  const render = () => {
    const comun = { empresaId, rango };
    switch (activo) {
      case 'dashboard':      return <DashboardContable {...comun} onIr={ir} />;
      case 'ventas':         return <AuxiliarLibro {...comun} libro="ventas" />;
      case 'compras':        return <AuxiliarLibro {...comun} libro="compras" />;
      case 'honorarios':     return <AuxiliarHonorarios {...comun} />;
      case 'clientes':       return <AuxiliarCuentas {...comun} lado="cobrar" />;
      case 'proveedores':    return <AuxiliarCuentas {...comun} lado="pagar" />;
      case 'remuneraciones': return <AuxiliarRemuneraciones {...comun} />;
      case 'activo-fijo':    return <AuxiliarActivoFijo {...comun} />;
      case 'inventario':     return <AuxiliarInventario {...comun} />;
      case 'retiros':        return <AuxiliarRetiros {...comun} />;
      case 'libro-diario':   return <AsientosContables {...comun} />;
      case 'libro-mayor':    return <LibroMayor {...comun} />;
      case 'balance':        return <Balances {...comun} vista="balance" />;
      case 'resultados':     return <Balances {...comun} vista="resultados" />;
      default:               return null;
    }
  };

  return (
    <div className="space-y-5">
      <nav className="bg-slate-50 p-2 rounded-2xl border border-[#efe8dd] space-y-2" aria-label="Reportes">
        {GRUPOS.map((g) => (
          <div key={g.titulo} className="flex flex-col md:flex-row md:items-center gap-1.5">
            <span className="text-[9px] font-black uppercase tracking-[0.2em] text-slate-400 md:w-32 shrink-0 px-2">{g.titulo}</span>
            <div className="flex flex-wrap gap-1.5">
              {g.items.map((r) => {
                const Icon = r.icon;
                const on = activo === r.id;
                return (
                  <button key={r.id} type="button" onClick={() => ir(r.id)} aria-current={on ? 'page' : undefined}
                    className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${
                      on ? 'bg-gradient-to-r from-emerald-600 to-green-600 text-white shadow-lg shadow-emerald-900/30'
                         : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'}`}>
                    <Icon className="h-3.5 w-3.5" /> {r.name}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <motion.div key={activo} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
        {render()}
      </motion.div>
    </div>
  );
};

export default ReportesHub;
