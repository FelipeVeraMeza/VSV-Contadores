import React, { useState } from 'react';
import { useSearchParams, useNavigate, Navigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { Building2, Plus } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { useSii } from '@/contexts/SiiContext.jsx';
import { useAuth } from '@/hooks/useAuth.jsx';
import { useEmpresasLista } from '@/hooks/useEmpresasLista';
import { Button } from '@/components/ui/button';
import { TITULOS_FACTURACION_CLIENTE } from '@/lib/vistaCliente';

// IMPORTACIONES
import SIILoginModal from '@/components/facturacion/modals/SIILoginModal';
import EmisionDTE from '@/components/facturacion/tabs/EmisionDTE';
import EmisionCliente from '@/components/facturacion/tabs/EmisionCliente';
import DocumentosDTE from '@/components/facturacion/tabs/DocumentosDTE';
import CobrosMensuales from '@/components/facturacion/tabs/CobrosMensuales';
import FacturacionDashboard from '@/components/facturacion/tabs/FacturacionDashboard';
import CorreoMasivo from '@/components/facturacion/tabs/CorreoMasivo';

import FacturaElectronicaModal from '@/components/facturacion/modals/dte/FacturaElectronicaModal';
import ExentaElectronicaModal from '@/components/facturacion/modals/dte/ExentaElectronicaModal';
import GuiaDespachoModal from '@/components/facturacion/modals/dte/GuiaDespachoModal';
import NotaCreditoDebitoModal from '@/components/facturacion/modals/dte/NotaCreditoDebitoModal';

// Encabezado por sub-página. La navegación entre sub-páginas vive en el menú
// lateral (?sub=...), igual que el CRM.
const TITULOS = {
  dashboard:  { title: 'Resumen',                 sub: 'El mes de un vistazo: cobranza, facturación y deudores' },
  emision:    { title: 'Emitir DTE',              sub: 'Emisión de documentos tributarios electrónicos' },
  documentos: { title: 'Historial de Documentos', sub: 'Documentos emitidos y recibidos en el SII' },
  cobros:     { title: 'Cobro del Mes',           sub: 'Ciclo de cobro mensual a los clientes del CRM' },
  envios:     { title: 'Envío de facturas',       sub: 'Correos de las facturas: enviados, fallidos y pendientes' },
};

const Facturacion = () => {
  const { dtes } = useSii();
  const { selectedCompany, user } = useAuth();
  const navigate = useNavigate();
  const isAdmin = user?.rol === 'Administrador';
  const esCliente = user?.rol === 'Cliente';
  // Para distinguir "no eligió empresa" de "no tiene ninguna".
  const { empresas, isLoading: cargandoEmpresas } = useEmpresasLista();
  const empresaId = selectedCompany?.id;

  // La sub-página activa se controla desde el menú lateral (?sub=...).
  // El cobro del mes es solo para el administrador; si un cliente llega a esa
  // URL, cae de vuelta a la emisión de DTE.
  const [searchParams] = useSearchParams();
  // El administrador entra al resumen; el resto, a emitir.
  let activeTab = searchParams.get('sub') || (isAdmin ? 'dashboard' : 'emision');
  if (['cobros', 'dashboard', 'envios'].includes(activeTab) && !isAdmin) activeTab = 'emision';

  const [isSIILoginModalOpen, setIsSIILoginModalOpen] = useState(false);
  const [isDocumentoModalOpen, setIsDocumentoModalOpen] = useState(false);
  const [tipoDocumentoSeleccionado, setTipoDocumentoSeleccionado] = useState(null);

  // «Correo Masivo» se mudó a Comunicaciones, junto al resto de lo que se le
  // manda al cliente. El enlace viejo llega a destino en vez de aterrizar en
  // una pestaña que ya no existe. Va ANTES del candado de empresa: el correo
  // masivo es de la firma completa y nunca necesitó una empresa elegida.
  // Enlaces viejos: la pantalla vuelve a vivir acá, como «Envío de facturas».
  if (activeTab === 'correos') return <Navigate to="/facturacion?sub=envios" replace />;

  // Sin empresa seleccionada hay DOS situaciones muy distintas, y antes las dos
  // mostraban el mismo mensaje: "selecciona una empresa en el menú superior".
  // A quien todavía no tiene NINGUNA empresa eso le pide algo imposible —el
  // selector le sale vacío— y lo deja sin salida desde la pantalla.
  if (!empresaId && !isAdmin) {
    const sinNinguna = !cargandoEmpresas && empresas.length === 0;

    return (
      <div className="flex flex-col items-center justify-center h-[70vh] text-center animate-in fade-in duration-500 px-4">
        <div className="w-24 h-24 bg-blue-500/10 border border-blue-500/20 rounded-full flex items-center justify-center mb-6 shadow-[0_0_50px_rgba(59,130,246,0.15)]">
          <Building2 className="h-10 w-10 text-blue-600" />
        </div>
        <h2 className="text-2xl md:text-3xl font-black text-slate-900 uppercase tracking-tighter italic">
          {sinNinguna ? 'Aún no tienes empresas' : 'Módulo Facturador'}
        </h2>

        {cargandoEmpresas ? (
          <p className="text-slate-400 text-xs mt-3 font-bold uppercase tracking-widest">Cargando tus empresas…</p>
        ) : sinNinguna && esCliente ? (
          <p className="text-slate-500 text-xs md:text-sm mt-3 font-medium max-w-md leading-relaxed">
            Tu cuenta todavía no tiene una empresa vinculada. Escríbele a Simple Pyme y la dejamos lista.
          </p>
        ) : sinNinguna ? (
          <>
            <p className="text-slate-500 text-xs md:text-sm mt-3 font-medium max-w-md leading-relaxed">
              Para emitir documentos tributarios necesitas al menos una empresa registrada.
              Créala en el CRM y vuelve acá: quedará asignada a ti automáticamente.
            </p>
            <Button
              onClick={() => navigate('/CRM?sub=list')}
              className="mt-6 h-11 px-6 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-black uppercase text-[11px] tracking-widest shadow-lg shadow-emerald-600/25 inline-flex items-center gap-2"
            >
              <Plus size={16} /> Crear mi primera empresa
            </Button>
          </>
        ) : (
          <p className="text-slate-500 text-xs md:text-sm mt-3 font-bold uppercase tracking-widest max-w-md">
            Selecciona una empresa en el menú superior para emitir o revisar documentos.
          </p>
        )}
      </div>
    );
  }

  const handleAddFactura = (dteJson) => {
    toast({ title: "Borrador Guardado", description: "El documento está listo para procesar." });
  };

  const renderModal = () => {
    if (!tipoDocumentoSeleccionado) return null;
    const tipo = tipoDocumentoSeleccionado.toLowerCase();

    if (tipo === 'factura') {
      return <FacturaElectronicaModal isOpen={isDocumentoModalOpen} setIsOpen={setIsDocumentoModalOpen} onAddFactura={handleAddFactura} />;
    }

    if (tipo === 'exenta' || tipo === 'excenta') {
      return <ExentaElectronicaModal isOpen={isDocumentoModalOpen} setIsOpen={setIsDocumentoModalOpen} onAddFactura={handleAddFactura} />;
    }
    
    if (tipo === 'guia_despacho') {
      return <GuiaDespachoModal isOpen={isDocumentoModalOpen} setIsOpen={setIsDocumentoModalOpen} onAddFactura={handleAddFactura} />;
    }

    if (tipo === 'nota_credito_debito' || tipo === 'boleta') {
        return <NotaCreditoDebitoModal isOpen={isDocumentoModalOpen} setIsOpen={setIsDocumentoModalOpen} />;
    }
    
    return null;
  };

  const info = (esCliente && TITULOS_FACTURACION_CLIENTE[activeTab]) || TITULOS[activeTab] || TITULOS.emision;
  // La emisión del cliente trae sus propias tarjetas: dentro de la caja blanca
  // quedaba una tarjeta dentro de otra.
  const sinCaja = activeTab === 'dashboard' || (esCliente && activeTab === 'emision');

  return (
    <div className="h-full flex flex-col gap-3 relative">
      {/* Título en una línea y chico (29-09-2026): en un notebook el encabezado
          y los márgenes dejaban la tabla del Cobro del Mes con fila y media. */}
      <div className="flex items-baseline gap-3 flex-shrink-0 flex-wrap">
        {esCliente ? (<>
          <h1 className="text-xl font-bold text-[#1a1c1e]">{info.title}</h1>
          <p className="text-sm text-slate-500">{info.sub}</p>
        </>) : (<>
          <h1 className="text-lg md:text-xl font-black text-slate-900 uppercase tracking-tight">{info.title}</h1>
          <p className="text-slate-400 text-[11px] font-semibold tracking-wider uppercase">{info.sub}</p>
        </>)}
      </div>

      {/* En Cobro del Mes el panel se ajusta al contenido (`items-start` sobre el
          eje del padre vía `self-start`) en vez de estirarse: con 8 filas quedaba
          media pantalla de blanco entre la tabla y el pie. `max-h-full` lo acota
          para que con 100 filas no se pase de la ventana. */}
      <div className={`flex flex-col rounded-2xl overflow-hidden min-h-0 ${
        sinCaja ? 'flex-1' : 'bg-white border border-[#efe8dd] shadow-sm'} ${
        activeTab === 'cobros' ? 'flex-1 max-h-full' : 'flex-1'}`}>
        {/* El Cobro del Mes trae su propia tabla con scroll: si el panel también
            desplaza, quedan dos barras anidadas y la tabla se corta a media fila
            con el pie fuera de la vista. Las otras pestañas sí necesitan scroll
            aquí, porque su contenido crece hacia abajo sin límite. */}
        <div className={`flex-1 min-h-0 ${activeTab === 'dashboard' ? '' : sinCaja ? 'pt-1' : 'p-3 md:p-4'} ${
          activeTab === 'cobros' || activeTab === 'dashboard' ? 'overflow-hidden' : 'overflow-y-auto custom-scrollbar'}`}>
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
              className="h-full min-h-0"
            >
              {/* El cliente emite a nombre de SU empresa con sus claves; el
                  emisor de la oficina está atado al Cobro del Mes y a los planes. */}
              {activeTab === 'emision' && esCliente && <EmisionCliente />}
              {activeTab === 'emision' && !esCliente && (
                <EmisionDTE
                  onEmitir={(tipo) => {
                    setTipoDocumentoSeleccionado(tipo);
                    setIsDocumentoModalOpen(true);
                  }}
                />
              )}
              {activeTab === 'documentos' && <DocumentosDTE />}
              {activeTab === 'dashboard' && isAdmin && <FacturacionDashboard />}
              {activeTab === 'cobros' && isAdmin && <CobrosMensuales />}
              {activeTab === 'envios' && isAdmin && <CorreoMasivo />}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      <SIILoginModal isOpen={isSIILoginModalOpen} onClose={() => setIsSIILoginModalOpen(false)} />
      {renderModal()}
    </div>
  );
};

export default Facturacion;