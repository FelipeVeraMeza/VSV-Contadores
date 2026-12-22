import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { useSearchParams } from 'react-router-dom';
import { Hammer, Building2 } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';

import MovimientosContables from '@/components/contabilidad/MovimientosContables';
import HonorariosRecibidos from '@/components/contabilidad/HonorariosRecibidos';
import AsientosContables from '@/components/contabilidad/AsientosContables';
import ComprobantesManuales from '@/components/contabilidad/ComprobantesManuales';
import ReportesHub from '@/components/contabilidad/ReportesHub';
import GestionCaja from '@/components/contabilidad/GestionCaja';
import GastosMenoresContador from '@/components/contabilidad/GastosMenoresContador';
import DashboardContabilidad from '@/components/contabilidad/DashboardContabilidad';
import CampoFecha from '@/components/ui/CampoFecha';
import { hoyChile } from '@/lib/hoyChile';

const TITULOS = {
  dashboard: 'Contabilidad',
  compras: 'Compras', ventas: 'Ventas', honorarios: 'Honorarios', 'gastos-menores': 'Gastos menores',
  recaudaciones: 'Recaudaciones', pagos: 'Pagos', comprobantes: 'Comprobantes', centralizacion: 'Centralización',
  traspaso: 'Traspaso Apertura', reportes: 'Reportería',
};

const hoy = () => hoyChile();

// El rango con el que abre el módulo. Va en una función y no en un objeto
// suelto porque se usa en dos sitios —el estado inicial y el reinicio al
// cambiar de empresa— y un objeto compartido entre los dos se mutaría en uno y
// aparecería cambiado en el otro.
const rangoPorDefecto = () => ({ desde: '2025-01-01', hasta: hoy() });

const EnConstruccion = ({ titulo }) => (
  <div className="h-[55dvh] flex flex-col items-center justify-center text-center">
    <div className="bg-slate-50 p-6 rounded-full mb-4 border border-[#efe8dd]">
      <Hammer className="h-10 w-10 text-amber-600" />
    </div>
    <h3 className="text-slate-900 font-semibold tracking-tight text-lg">{titulo}</h3>
    <p className="text-slate-400 text-xs mt-2 font-medium max-w-md leading-relaxed">
      Este submódulo está en construcción. Próximamente disponible.
    </p>
  </div>
);

// Selector de rango de fechas global (compartido por todas las secciones)
const SelectorRango = ({ rango, setRango }) => {
  const anioActual = new Date().getFullYear();
  const presets = [
    { label: 'Este mes',  desde: `${anioActual}-${String(new Date().getMonth() + 1).padStart(2, '0')}-01`, hasta: hoy() },
    { label: `${anioActual}`, desde: `${anioActual}-01-01`, hasta: `${anioActual}-12-31` },
    { label: `${anioActual - 1}`, desde: `${anioActual - 1}-01-01`, hasta: `${anioActual - 1}-12-31` },
    { label: 'Todo', desde: '2020-01-01', hasta: '2030-12-31' },
  ];
  const activo = (p) => rango.desde === p.desde && rango.hasta === p.hasta;

  return (
    <div className="flex flex-col xl:flex-row xl:items-center gap-2.5 bg-white border border-[#efe8dd] rounded-xl p-2">
      {/* Campos desde / hasta. Cada uno se puede TECLEAR o elegir del calendario
          con su ícono. El calendario decorativo que iba antes acá a la izquierda
          se quitó: con dos íconos de calendario que ahora sí hacen algo, un
          tercero que no hace nada solo confunde dónde hay que apretar. */}
      <div className="grid grid-cols-[1fr_auto_1fr] md:flex items-center gap-2 md:gap-3 bg-slate-50 rounded-xl px-3 py-2 border border-[#efe8dd]">
        <CampoFecha label="Desde" value={rango.desde} max={rango.hasta}
          onChange={iso => setRango(r => ({ ...r, desde: iso }))} />
        <div className="flex items-center self-stretch">
          <div className="h-7 w-px bg-slate-100" />
        </div>
        <CampoFecha label="Hasta" value={rango.hasta} min={rango.desde}
          onChange={iso => setRango(r => ({ ...r, hasta: iso }))} />
      </div>

      {/* Presets como chips */}
      <div className="fila-desliza flex items-center gap-1.5 md:flex-wrap">
        {presets.map(p => (
          <button key={p.label} onClick={() => setRango({ desde: p.desde, hasta: p.hasta })}
            className={`h-9 px-3.5 rounded-full text-[13px] transition-colors ${
              activo(p) ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>
            {p.label}
          </button>
        ))}
      </div>
    </div>
  );
};

const Contabilidad = () => {
  const { selectedCompany } = useAuth();
  const empresaId = selectedCompany?.id;
  const [searchParams, setSearchParams] = useSearchParams();
  // Sin `?sub=` se abre la portada (10-12-2026): lo primero es ver qué falta.
  const sub = searchParams.get('sub') || 'dashboard';

  // «Contabilizar todo» del dashboard llega como
  // `?sub=compras&contabilizar=1&desde=…&hasta=…` y abre el panel de
  // contabilización con ese período. Una vez abierto se quita de la URL: si se
  // quedara, recargar la página volvería a abrir el panel sin que nadie lo pida.
  // Lleva la empresa: si arriba ya hay OTRA (se cambió entre medio), no se abre.
  const pedidoContabilizar = searchParams.get('contabilizar') === '1'
    && searchParams.get('empresa') === String(empresaId || '')
    && /^\d{4}-\d{2}-\d{2}$/.test(searchParams.get('desde') || '')
    && /^\d{4}-\d{2}-\d{2}$/.test(searchParams.get('hasta') || '')
    // `revision=1` (aviso tras extraer del SII): directo a la lista de asientos
    // con su número de cuenta, sin pasar por el paso del período.
    ? { desde: searchParams.get('desde'), hasta: searchParams.get('hasta'), revision: searchParams.get('revision') === '1' }
    : null;
  const limpiarPedido = () => setSearchParams(p => {
    const n = new URLSearchParams(p);
    n.delete('contabilizar'); n.delete('desde'); n.delete('hasta'); n.delete('empresa'); n.delete('revision');
    return n;
  }, { replace: true });

  // Rango de fechas GLOBAL — compartido por todos los submódulos
  const [rango, setRango] = useState(rangoPorDefecto);

  // EL PERIODO NO SE ARRASTRA DE UNA EMPRESA A OTRA.
  //
  // Reportado por Felipe el 23-09-2026 como «cuando me cambio del mes debería
  // cambiar a la empresa que estoy seleccionando». La empresa nunca se perdía
  // —sale de selectedCompany y vive en localStorage—; el que se quedaba pegado
  // era este rango, que se inicializaba una vez y no volvía a moverse.
  //
  // El síntoma: mirabas enero-marzo de A&L, cambiabas a MR PASTA, y la
  // pantalla salía vacía porque MR PASTA no tiene documentos en enero-marzo.
  // Parecía que la empresa se había cambiado mal, cuando lo que sobraba era el
  // periodo de la empresa anterior.
  //
  // Depende SOLO de empresaId: si dependiera de más cosas, se dispararía en
  // cada render y borraría el rango que el usuario acaba de elegir.
  useEffect(() => {
    setRango(rangoPorDefecto());
  }, [empresaId]);

  // CONTABILIDAD EXIGE UNA EMPRESA. Sin excepciones, tampoco para el Administrador.
  //
  // Antes el consolidado «Todas las empresas» estaba permitido para los
  // administradores, y era una trampa: se abría el módulo, el selector quedaba
  // en «Todas», y lo que se contabilizaba caía con `empresa_id` en NULL —sin
  // dueño, invisible al elegir cualquier empresa— o peor, se contabilizaba el
  // mes de un cliente creyendo que era el de otro. El 25-08-2026 había 29
  // asientos así.
  //
  // Ver la suma de todas las empresas es una pregunta legítima, pero es una
  // pregunta de REPORTES, no de un módulo donde cada botón escribe asientos.
  if (!empresaId) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60dvh] text-center px-6">
        <div className="bg-amber-500/10 p-5 rounded-full mb-5 border border-amber-500/20">
          <Building2 className="h-10 w-10 text-amber-600" />
        </div>
        <h2 className="text-xl font-semibold text-slate-900 tracking-tight">Elige una empresa</h2>
        <p className="text-slate-500 text-sm mt-3 max-w-md leading-relaxed">
          Contabilidad trabaja sobre <b>una</b> empresa a la vez.
        </p>
        <button type="button" onClick={() => window.dispatchEvent(new CustomEvent('octopus:elegir-empresa'))}
          className="mt-4 h-11 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold inline-flex items-center gap-2">
          <Building2 size={16} /> Elegir empresa
        </button>
        <p className="text-slate-400 text-xs mt-4 max-w-md leading-relaxed">
          No se puede contabilizar con «Todas las empresas»: el asiento quedaría sin dueño y
          después no hay forma de saber a qué libro pertenecía.
        </p>
      </div>
    );
  }

  const nombreEmpresa = selectedCompany?.razon_social || selectedCompany?.razonSocial || '';

  const renderSub = () => {
    switch (sub) {
      case 'dashboard':     return <DashboardContabilidad empresaId={empresaId} empresaNombre={nombreEmpresa} rango={rango} />;
      case 'compras':       return <MovimientosContables empresaId={empresaId} tipoInicial="compras" ocultarTabs rango={rango}
                                     abrirContabilizar={pedidoContabilizar} onContabilizarAbierto={limpiarPedido} />;
      case 'ventas':        return <MovimientosContables empresaId={empresaId} tipoInicial="ventas" ocultarTabs rango={rango} />;
      // Su propia pantalla: boletas de honorarios recibidas del SII (14-12-2026).
      case 'honorarios':    return <HonorariosRecibidos empresaId={empresaId} empresaNombre={nombreEmpresa} rango={rango} />;
      case 'gastos-menores':return <GastosMenoresContador empresaId={empresaId} />;
      case 'recaudaciones': return <GestionCaja empresaId={empresaId} rango={rango} tipo="recaudacion" />;
      case 'pagos':         return <GestionCaja empresaId={empresaId} rango={rango} tipo="pago" />;
      case 'comprobantes':  return <ComprobantesManuales empresaId={empresaId} rango={rango} />;
      case 'centralizacion':return <AsientosContables empresaId={empresaId} rango={rango} />;
      case 'reportes':      return <ReportesHub empresaId={empresaId} rango={rango} />;
      case 'traspaso':      return <EnConstruccion titulo="Traspaso Apertura" />;
      default:              return <DashboardContabilidad empresaId={empresaId} empresaNombre={nombreEmpresa} rango={rango} />;
    }
  };

  // Submódulos que usan el rango global
  const usaRango = ['dashboard', 'compras', 'ventas', 'honorarios', 'comprobantes', 'centralizacion', 'reportes', 'recaudaciones', 'pagos'].includes(sub);

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          {/* En el dashboard el título ES la empresa: es un resumen de SUS
              libros, y «Contabilidad» a secas no dice de quién. */}
          <h1 className="text-[20px] md:text-[22px] font-semibold tracking-[-0.01em] text-slate-900">
            {sub === 'dashboard' && nombreEmpresa ? nombreEmpresa : (TITULOS[sub] || 'Contabilidad')}
          </h1>
          {/* De qué empresa es lo que estás viendo. Acá ya no hay caso «todas»:
              sin empresa la pantalla ni siquiera llega a este punto. */}
          <p className="text-slate-500 text-sm">
            {sub === 'dashboard'
              ? `Contabilidad${selectedCompany?.esPrincipal ? ' · empresa principal (libros propios de la firma)' : ''}`
              : nombreEmpresa}
          </p>
        </div>
        {usaRango && <SelectorRango rango={rango} setRango={setRango} />}
      </div>
      <motion.div key={sub} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
        {renderSub()}
      </motion.div>
    </div>
  );
};

export default Contabilidad;
