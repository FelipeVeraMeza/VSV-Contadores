import React, { useState, useEffect, useRef, useCallback, Suspense } from 'react';
import { Helmet } from 'react-helmet';
import { motion, AnimatePresence } from 'framer-motion';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, Calculator, Users, FileText,
  Landmark, ShieldCheck, FileBarChart, LogOut, Menu, X, Package, BookOpen,
  ChevronDown, ShoppingCart, TrendingUp, UserCheck,
  Wallet, CreditCard, BookCopy, ArrowRightLeft,
  Building2, UserPlus, MessageCircle, Mail, Activity, PieChart, UserCircle,
  Clock, Settings, DollarSign, Book, Umbrella, Receipt, Coins, Stethoscope,
  CalendarDays, Download, Percent, HeartPulse, ListChecks, FileSpreadsheet, FileSignature,
  BadgeCheck, Send, PanelLeftClose, PanelLeftOpen, Network, FolderOpen,
  Megaphone, LayoutTemplate, Ticket as TicketIcon, Video, Sparkles, ClipboardCheck
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth.jsx';
import { SiiProvider } from '@/contexts/SiiContext.jsx';
// LA LLAMADA VA ACÁ ARRIBA, no dentro de una pantalla.
// MainPage es la ruta padre de todos los módulos: no se desmonta al navegar
// entre ellos. Poner el proveedor acá es lo que hace que una videollamada
// sobreviva a irse a Contabilidad y volver. Ver el archivo para el porqué.
import { LlamadaProvider } from '@/contexts/LlamadaContext.jsx';
// El asistente va acá por lo mismo que la llamada: MainPage no se desmonta al
// cambiar de módulo, así que la conversación sobrevive a irse a Contabilidad y
// volver.
import PanelAsistente from '@/components/asistente/PanelAsistente';
import DelayedLoader from './ui/DelayedLoader';
import ErrorDePantalla from './ui/ErrorDePantalla';
import GlobalCompanySelector from '@/components/ui/GlobalCompanySelector'; // Importación del nuevo selector
import AvisoFacturacion from '@/components/ui/AvisoFacturacion';
import CampanaNotificaciones from '@/components/ui/CampanaNotificaciones';
import AvisoContabilizar from '@/components/ui/AvisoContabilizar';
import QuienEstaConectado from '@/components/ui/QuienEstaConectado';
import { subRRHH } from '@/config/rrhhNav';
import { MARCA_CLIENTE } from '@/lib/vistaCliente';

function MainPage() {
  const { user, logout, selectedCompany } = useAuth(); 
  const location = useLocation();
  const navigate = useNavigate();
  
  const [windowWidth, setWindowWidth] = useState(window.innerWidth);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [expandedModule, setExpandedModule] = useState(null);
  const [railCollapsed, setRailCollapsed] = useState(() => { try { return localStorage.getItem('sidebarRail') === '1'; } catch { return false; } });
  // Se recuerda si el asistente quedó abierto: quien lo usa a diario no tiene
  // que abrirlo en cada visita, y quien no lo usa no lo ve aparecer solo.
  // EL ASISTENTE ESTÁ SIEMPRE EN PANTALLA (01-11-2026): minimizado como
  // burbuja, flotante, acoplado al costado o grande. Se recuerda el modo y el
  // último modo «abierto», para que restaurar devuelva lo que uno usaba.
  const leerModo = (clave, porOmision) => { try { return localStorage.getItem(clave) || porOmision; } catch { return porOmision; } };
  const [modoAsistente, setModoAsistente] = useState(() => leerModo('asistenteModo', 'minimizado'));
  const ultimoAbierto = useRef(leerModo('asistenteUltimoModo', 'flotante'));
  const cambiarModoAsistente = useCallback((pedido) => {
    const nuevo = pedido === 'abrir' ? ultimoAbierto.current : pedido;
    if (nuevo !== 'minimizado') {
      ultimoAbierto.current = nuevo;
      try { localStorage.setItem('asistenteUltimoModo', nuevo); } catch { /* ignore */ }
    }
    try { localStorage.setItem('asistenteModo', nuevo); } catch { /* ignore */ }
    setModoAsistente(nuevo);
  }, []);
  const asistenteAbierto = modoAsistente !== 'minimizado';
  const alternarAsistente = () => cambiarModoAsistente(asistenteAbierto ? 'minimizado' : 'abrir');
  const toggleRail = () => setRailCollapsed(v => { const n = !v; try { localStorage.setItem('sidebarRail', n ? '1' : '0'); } catch { /* ignore */ } return n; });

  // Submódulos del menú de Contabilidad
  const subContabilidad = [
    // La portada (10-12-2026): qué falta contabilizar y «Contabilizar todo».
    // `null` en match: /contabilidad sin `?sub=` también abre el dashboard.
    { id: 'dashboard',      name: 'Dashboard',         icon: LayoutDashboard, match: ['dashboard', null] },
    { id: 'compras',        name: 'Compras',           icon: ShoppingCart },
    { id: 'ventas',         name: 'Ventas',            icon: TrendingUp },
    { id: 'honorarios',     name: 'Honorarios',        icon: UserCheck },
    // Las planillas de gastos sin factura que suben los clientes (10-11-2026).
    { id: 'gastos-menores', name: 'Gastos menores',    icon: Receipt },
    { id: 'recaudaciones',  name: 'Recaudaciones',     icon: Wallet },
    { id: 'pagos',          name: 'Pagos',             icon: CreditCard },
    // Comprobantes hechos a mano —ingreso, egreso o traspaso— (10-12-2026):
    // lo que no nace de un documento del SII ni de la caja.
    { id: 'comprobantes',   name: 'Comprobantes',      icon: Book },
    { id: 'centralizacion', name: 'Centralización',    icon: BookCopy },
    { id: 'traspaso',       name: 'Traspaso Apertura', icon: ArrowRightLeft },
    { id: 'reportes',       name: 'Reportería',        icon: FileBarChart },
  ];

  // Varias secciones son de la firma completa y no de una empresa, así que se
  // reservan al Administrador. Esconderlas del menú es cortesía —para que nadie
  // haga clic y aterrice en otra pantalla sin explicación—; el candado de verdad
  // está en el backend, que responde 403.
  const esAdministrador = user?.rol === 'Administrador';
  // Una cuenta de CLIENTE (28-10-2026) usa esta misma página con menos
  // pestañas: ver `menu` más abajo. El candado de verdad está en el servidor.
  const esCliente = user?.rol === 'Cliente';

  // El CRM es la CARTERA: quiénes son los clientes y cómo va la relación.
  // Hablarles —correo, WhatsApp— se mudó a Comunicaciones, que es su propio
  // trabajo y además junta lo que antes estaba partido entre el CRM y el
  // facturador.
  const subCRM = [
    { id: 'dashboard',     name: 'Dashboard',     icon: LayoutDashboard },
    { id: 'list',          name: 'Clientes',      icon: Building2 },
    { id: 'prospectos',    name: 'Prospectos',    icon: UserPlus },
    { id: 'interacciones', name: 'Interacciones', icon: Activity },
    // El catálogo va acá y no en Administración: los planes y servicios se
    // consultan justo cuando se está dando de alta o revisando un cliente.
    { id: 'catalogo',      name: 'Catálogo',      icon: Package },
    { id: 'analytics',     name: 'Métricas',      icon: PieChart },
  ];

  // Submódulos de Comunicaciones.
  //
  // "Correo Masivo" viene de Facturación y sigue siendo solo del Administrador:
  // escribe a los clientes de toda la firma, no a los de una empresa. Mismo
  // triple candado de siempre —se esconde del menú, la página rebota a quien
  // entre por URL, y el backend responde 403—.
  //
  // Y pide DOS cosas, no una: ser Administrador y tener Facturación habilitada.
  // La pantalla se mudó de módulo pero sus datos no: sigue leyendo /api/dte y
  // /api/cobros, que exigen `requireModulo('facturacion')`. Mostrarla solo por
  // la bandera de Comunicaciones dejaría a un administrador sin facturación
  // mirando una pantalla que responde 403 en cada consulta.
  const puedeVerFacturacion = user?.modulos?.puedeVerFacturacion !== false;
  //
  // «Recibidos» e «Historial» ya no son entradas del menú: pasaron a ser
  // carpetas DENTRO de Correo, que es donde uno las busca en un cliente de
  // correo. Tenerlas acá arriba obligaba a salir de la bandeja para ver lo
  // enviado, cuando son la misma tarea.
  const subComunicaciones = [
    { id: 'correo',     name: 'Correo',        icon: Mail },
    { id: 'whatsapp',   name: 'WhatsApp',      icon: MessageCircle },
    // Reuniones se mudó desde Tickets el 27-08-2026: hablar con alguien es
    // hablar con alguien, sea por correo, por WhatsApp o por video.
    { id: 'reuniones',  name: 'Reuniones',     icon: Video },
    { id: 'plantillas', name: 'Plantillas',    icon: LayoutTemplate },
    // «Correo Masivo» volvió a Facturación como «Envío de facturas» (29-09-2026):
    // es el correo de LAS FACTURAS, y estaba lejos del Cobro del Mes, que es
    // donde se trabaja con ellas.
  ];

  // Submódulos del menú de Facturación (soporte interno / SII).
  //
  // "Correo Masivo" ya no está acá: se mudó a Comunicaciones, junto al resto de
  // lo que se le manda al cliente. Emitir un documento y avisar de él son dos
  // trabajos distintos.
  // En el orden en que se trabaja (29-09-2026): ver el mes, cobrarlo, emitir lo
  // suelto, mandar las facturas y, si hace falta, buscar en el historial.
  const subFacturacion = [
    ...(esAdministrador ? [
      { id: 'dashboard', name: 'Resumen',                icon: LayoutDashboard },
      { id: 'cobros',    name: 'Cobro del Mes',          icon: Wallet },
    ] : []),
    { id: 'emision',    name: 'Emitir DTE',              icon: FileText },
    ...(esAdministrador ? [
      { id: 'envios',    name: 'Envío de facturas',      icon: Send },
    ] : []),
    { id: 'documentos', name: 'Historial de Documentos', icon: FileText },
  ];

  // Oficina virtual · venta online (20-10-2026). Cuelga del permiso del CRM,
  // como en el servidor (/api/ov).
  const subOficinaVirtual = [
    { id: 'solicitudes', name: 'Solicitudes',  icon: ListChecks },
    // Contratos y renovaciones que arma el equipo (14-11-2026). Van en su
    // propia página: no se mezclan con las solicitudes ni el embudo de la web.
    { id: 'contratos',   name: 'Contratos',    icon: FileSignature },
    { id: 'embudo',      name: 'Embudo',       icon: TrendingUp },
    { id: 'contenido',   name: 'Contenido',    icon: LayoutTemplate },
    { id: 'anexos',      name: 'Anexos',       icon: FileText },
    { id: 'chatbot',     name: 'Chatbot',      icon: MessageCircle },
  ];

  // Submódulos de Declaraciones: cada uno con el permiso de su módulo de origen.
  const subDeclaraciones = [
    ...(user?.modulos?.puedeVerContabilidad !== false || user?.modulos?.puedeVerRrhh !== false
      ? [{ id: 'dashboard', name: 'Dashboard', icon: LayoutDashboard, match: ['dashboard', null] }] : []),
    ...(user?.modulos?.puedeVerContabilidad !== false ? [{ id: 'iva', name: 'IVA · F29', icon: Percent }] : []),
    ...(user?.modulos?.puedeVerRrhh !== false ? [{ id: 'previred', name: 'Previred', icon: Users }] : []),
  ];

  // Submódulos de Operación Renta (04-12-2026): el formulario de los clientes y
  // las novedades de su renta. Mismo patrón que Declaraciones (?sub=).
  const subOperacionRenta = [
    { id: 'dashboard',  name: 'Dashboard',  icon: LayoutDashboard, match: ['dashboard', null] },
    { id: 'clientes',   name: 'Clientes',   icon: Building2 },
    // Quien llenó el formulario con un RUT que no está en el CRM (04-12-2026).
    { id: 'externas',   name: 'Externas',   icon: UserPlus },
    { id: 'novedades',  name: 'Novedades',  icon: Activity },
    { id: 'formulario', name: 'Formulario', icon: ClipboardCheck },
  ];

  // Submódulos del menú de Tickets.
  //
  // El módulo se llama TICKETS y adentro conserva la sección "Tareas": un ticket
  // es la unidad de trabajo que entra —el pedido— y las tareas son lo que hay
  // que hacer para cerrarlo. La ruta sigue siendo `/tareas` a propósito: las
  // notificaciones guardadas y los enlaces del CRM apuntan ahí, y cambiarla
  // rompería los avisos ya emitidos sin que nadie gane nada.
  //
  // "Equipo" muestra las tareas de TODA la organización y es solo para
  // Administradores. Mismo triple candado que Facturación: se esconde del menú,
  // la página rebota a quien entre por URL, y el backend responde 403. Esconder
  // la opción es cortesía; el candado de verdad está en el servidor.
  const subTareas = [
    { id: 'inicio',    name: 'Inicio',     icon: LayoutDashboard },
    { id: 'mias',      name: 'Mis tareas', icon: UserCircle },
    { id: 'todas',     name: 'Tareas',     icon: ListChecks },
    { id: 'proyectos', name: 'Proyectos',  icon: FolderOpen },
    ...(esAdministrador ? [
      { id: 'equipo',  name: 'Equipo',     icon: Users },
    ] : []),
  ];

  // Submódulos del menú de Recursos Humanos (Remuneraciones)
  // subRRHH viene de src/config/rrhhNav.js (7 secciones planas y uniformes;
  // las sub-páginas de cada sección se muestran como pestañas DENTRO de la página).

  // Auto-expandir Contabilidad cuando estás dentro de esa ruta
  useEffect(() => {
    if (location.pathname.startsWith('/contabilidad')) setExpandedModule('contabilidad');
    else if (location.pathname.startsWith('/CRM')) setExpandedModule('CRM');
    else if (location.pathname.startsWith('/comunicaciones')) setExpandedModule('comunicaciones');
    else if (location.pathname.startsWith('/rrhh')) setExpandedModule('rrhh');
    else if (location.pathname.startsWith('/facturacion')) setExpandedModule('facturacion');
    else if (location.pathname.startsWith('/tareas')) setExpandedModule('tareas');
    else if (location.pathname.startsWith('/declaraciones')) setExpandedModule('declaraciones');
    else if (location.pathname.startsWith('/operacion-renta')) setExpandedModule('operacionRenta');
    else if (location.pathname.startsWith('/oficina-virtual-admin')) setExpandedModule('oficinaVirtual');
  }, [location.pathname]);

  const subActivo = new URLSearchParams(location.search).get('sub');

  useEffect(() => {
    const handleResize = () => {
      setWindowWidth(window.innerWidth);
      if (window.innerWidth >= 1024) setSidebarOpen(false);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // =========================================
  // MENÚ: mismos módulos para todos, recortados por usuario en la BD
  // -----------------------------------------
  // El recorte NO se hace por rol sino por usuario, con la tabla `admin_modulos`
  // (una fila por usuario, una bandera por módulo). Así se limita en un solo
  // lugar y no hay que tocar este archivo cada vez que cambia quién ve qué.
  //
  // Regla de seguridad al revés de lo habitual: sin fila en `admin_modulos` se
  // muestra TODO. Es a propósito — un usuario sin configurar no puede quedarse
  // sin acceso a su trabajo por un olvido. El recorte es una acción explícita.
  //
  // El candado de verdad está en el backend (requireModulo). Esconder la opción
  // del menú es comodidad, no seguridad.
  // =========================================
  const modules = [
    { id: 'dashboard', path: '/dashboard', name: 'Dashboard', icon: LayoutDashboard, color: 'from-emerald-500 to-green-500' },
    { id: 'CRM', path: '/CRM', name: 'CRM', icon: Package, color: 'from-pink-500 to-rose-500', sub: subCRM },
    { id: 'oficinaVirtual', path: '/oficina-virtual-admin', name: 'Oficina Virtual', icon: Building2, color: 'from-emerald-500 to-green-600', sub: subOficinaVirtual },
    // Todo lo que sale hacia el cliente, junto: antes el correo colgaba del CRM
    // y el correo masivo del facturador, así que «¿qué le mandamos?» obligaba a
    // mirar en dos módulos distintos.
    { id: 'comunicaciones', path: '/comunicaciones', name: 'Comunicaciones', icon: Megaphone, color: 'from-sky-500 to-blue-600', sub: subComunicaciones },
    // Los tickets cruzan todos los módulos, no son "algo del CRM": van al mismo
    // nivel que Contabilidad o Facturación. El id y la ruta siguen diciendo
    // `tareas` porque así se guardaron las notificaciones y los enlaces.
    { id: 'tareas', path: '/tareas', name: 'Tickets', icon: TicketIcon, color: 'from-violet-500 to-purple-600', sub: subTareas },
    { id: 'contabilidad', path: '/contabilidad', name: 'Contabilidad', icon: Calculator, color: 'from-green-500 to-emerald-500', sub: subContabilidad },
    { id: 'rrhh', path: '/rrhh', name: 'Recursos Humanos', icon: Users, color: 'from-purple-500 to-violet-500', sub: subRRHH },
    { id: 'facturacion', path: '/facturacion', name: 'Facturación SII', icon: FileText, color: 'from-orange-500 to-red-500', sub: subFacturacion },
    // DECLARACIONES MENSUALES · 20-10-2026. El F29 y Previred de cada cliente,
    // del dato al pago. Cada sub-página se recorta con el permiso de su módulo
    // de origen (Contabilidad y RRHH), igual que en el servidor.
    ...(subDeclaraciones.length ? [{ id: 'declaraciones', path: '/declaraciones', name: 'Declaraciones', icon: ClipboardCheck, color: 'from-teal-500 to-emerald-600', sub: subDeclaraciones }] : []),
    { id: 'operacionRenta', path: '/operacion-renta', name: 'Operación Renta', icon: FileBarChart, color: 'from-teal-500 to-cyan-600', sub: subOperacionRenta },
    { id: 'bancos', path: '/bancos', name: 'Bancos', icon: Landmark, color: 'from-indigo-500 to-blue-600' },
    { id: 'admin', path: '/admin', name: 'Administración', icon: ShieldCheck, color: 'from-yellow-500 to-amber-500' },
    // DOCUMENTACION · como funciona cada modulo. Va antes de Mi Perfil y
    // despues de Administracion: es referencia, no operacion diaria.
    { id: 'documentacion', path: '/documentacion', name: 'Documentación', icon: BookOpen, color: 'from-slate-500 to-slate-700' },
    { id: 'perfil', path: '/perfil', name: 'Mi Perfil', icon: UserCircle, color: 'from-cyan-500 to-blue-600' },
  ];

  // Qué módulos tiene habilitados este usuario. `user.modulos` viene del login.
  // Dashboard, Bancos, Tickets y Mi Perfil no se recortan: son transversales.
  const BANDERA_POR_MODULO = {
    contabilidad:   'puedeVerContabilidad',
    facturacion:    'puedeVerFacturacion',
    rrhh:           'puedeVerRrhh',
    operacionRenta: 'puedeVerOperacionRenta',
    CRM:            'puedeVerCrm',
    // Comunicaciones no tiene bandera propia: se esconde con la del CRM porque
    // el backend exige `requireModulo('crm')` en /api/correos. Con otra bandera,
    // alguien vería el menú y se comería un 403 al entrar. Si algún día se
    // separa, hay que cambiarlo acá Y en server.js a la vez.
    comunicaciones: 'puedeVerCrm',
    // Mismo candado que /api/ov en server.js (requireModulo('crm')).
    oficinaVirtual: 'puedeVerCrm',
    admin:          'puedeVerAdmin',
  };
  const modulosVisibles = modules.filter((m) => {
    const bandera = BANDERA_POR_MODULO[m.id];
    if (!bandera || !user?.modulos) return true;   // sin configurar = ve todo
    return user.modulos[bandera] !== false;
  });

  // EL MENÚ DEL CLIENTE: Dashboard (sus compras y ventas), CRM (solo sus
  // empresas, para mirar), Facturación (emitir e historial: el submenú ya
  // esconde lo del Administrador) y Mi Perfil (sus datos y claves del SII).
  //
  // Con sus palabras (28-10-2026): «CRM ▾ › Mis empresas» era un submenú de
  // una sola opción con una sigla que el cliente no usa; ahora es una entrada
  // directa, «Mi empresa». Y Facturación no dice «SII» ni «DTE».
  const CAMBIOS_DEL_CLIENTE = {
    CRM: { name: 'Mi empresa', icon: Building2, path: '/CRM?sub=list', sub: undefined },
    facturacion: {
      name: 'Facturación',
      sub: [
        { id: 'emision',    name: 'Emitir factura', icon: FileText },
        { id: 'documentos', name: 'Mis documentos', icon: FolderOpen },
      ],
    },
  };
  const menu = esCliente
    ? modules
        .filter((m) => ['dashboard', 'CRM', 'facturacion', 'perfil'].includes(m.id))
        .map((m) => (CAMBIOS_DEL_CLIENTE[m.id] ? { ...m, ...CAMBIOS_DEL_CLIENTE[m.id] } : m))
    : modulosVisibles;

  // El modo "rail" (solo íconos) aplica únicamente en escritorio.
  const rail = railCollapsed && windowWidth >= 1024;

  return (
    <LlamadaProvider>
      {/* El cliente conoce a su contador como Simple Pyme, no como «VSV Pro». */}
      <Helmet><title>{esCliente ? MARCA_CLIENTE.tituloPestana : 'Octopus | Sistema Contable'}</title></Helmet>
      <div className="flex h-screen overflow-hidden bg-gradient-to-br from-[#fdfcf9] via-[#f4eee3] to-[#eadfce] font-sans">
        
        {/* Fondo oscuro detrás del menú en teléfono.
            El menú se abre encima del contenido, pero antes no había forma de
            cerrarlo tocando fuera: había que apuntarle a la X o elegir una
            sección. En un teléfono eso se siente como que la aplicación se
            quedó pegada. */}
        <AnimatePresence>
          {sidebarOpen && windowWidth < 1024 && (
            <motion.div
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              onClick={() => setSidebarOpen(false)}
              className="fixed inset-0 z-[55] bg-black/40 lg:hidden"
              aria-hidden="true"
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {(sidebarOpen || windowWidth >= 1024) && (
            <motion.aside
              initial={{ x: -300, opacity: 0, width: rail ? 76 : 240 }}
              animate={{ x: 0, opacity: 1, width: rail ? 76 : 240 }}
              exit={{ x: -300, opacity: 0 }}
              transition={{ x: { type: 'tween', duration: 0.25 }, width: { type: 'tween', duration: 0.2 } }}
              // ESCALA DE CAPAS del armazón — subir esto tiene una razón:
              //   header 30 · fondo del menú 55 · MENÚ 60 · modales 100
              // El menú estaba en 50, el mismo valor que usan varios elementos
              // del contenido. Al empatar gana el que va después en el DOM —el
              // contenido— así que los botones de la página se dibujaban encima
              // del menú abierto. Con 60 el menú gana siempre, y los modales
              // (100) siguen por encima de él, que es lo correcto.
              className="fixed lg:relative inset-y-0 left-0 z-[60] h-full bg-white border-r border-[#efe8dd] flex flex-col overflow-hidden"
            >
              {/* Encabezado: logo + botón para colapsar el panel */}
              <div className={`flex items-center ${rail ? 'justify-center' : 'justify-between'} gap-2 h-[68px] px-4 border-b border-[#efe8dd] flex-shrink-0`}>
                {!rail && (
                  <h1 className="text-[#1a1c1e] font-black text-lg flex items-center gap-2 italic uppercase tracking-tighter min-w-0">
                    <ShieldCheck className="text-[#199b4d] h-6 w-6 flex-shrink-0" />{/* pr-1: la cursiva inclina la última letra fuera de la caja y `truncate` la cortaba («VSV PR», hoy «Octopu»). */}<span className="truncate pr-1">{esCliente ? MARCA_CLIENTE.nombre : 'Octopus'}</span>
                  </h1>
                )}
                <button onClick={toggleRail} title={rail ? 'Expandir panel' : 'Colapsar panel'}
                  className="hidden lg:inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors flex-shrink-0">
                  {rail ? <PanelLeftOpen className="h-5 w-5" /> : <PanelLeftClose className="h-5 w-5" />}
                </button>
              </div>

              {/* Navegación (con scroll propio) */}
              <nav className="flex-1 overflow-y-auto overflow-x-hidden custom-scrollbar p-3 space-y-1.5">
                {menu.map((m) => {
                  const Icon = m.icon;
                  // `m.path` puede traer ?sub= (la entrada directa del cliente).
                  const isActive = location.pathname.startsWith(m.path.split('?')[0]);
                  const tieneSub = Array.isArray(m.sub) && m.sub.length > 0;
                  const expandido = expandedModule === m.id && !rail;

                  return (
                    <div key={m.id}>
                      <button
                        onClick={() => {
                          if (rail) {
                            toggleRail();
                            if (tieneSub) { setExpandedModule(m.id); if (!isActive) navigate(m.path); }
                            else { navigate(m.path); }
                            return;
                          }
                          if (tieneSub) { setExpandedModule(expandido ? null : m.id); if (!isActive) navigate(m.path); }
                          else { navigate(m.path); if (windowWidth < 1024) setSidebarOpen(false); }
                        }}
                        title={rail ? m.name : undefined}
                        className={`w-full flex items-center ${rail ? 'justify-center' : 'justify-between'} px-3 py-3 rounded-xl transition-all ${
                          isActive ? `bg-gradient-to-r ${m.color} text-white shadow-lg shadow-emerald-500/25` : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        <span className={`flex items-center min-w-0 ${rail ? '' : 'space-x-3'}`}>
                          <Icon className="h-5 w-5 flex-shrink-0" />
                          {!rail && <span className="font-bold uppercase text-[11px] tracking-wider leading-tight text-left truncate">{m.name}</span>}
                        </span>
                        {!rail && tieneSub && <ChevronDown className={`h-4 w-4 flex-shrink-0 transition-transform ${expandido ? 'rotate-180' : ''}`} />}
                      </button>

                      {/* Sub-páginas (planas y uniformes; sus secciones internas van como pestañas dentro de la página) */}
                      {!rail && tieneSub && (
                        <AnimatePresence initial={false}>
                          {expandido && (
                            <motion.div
                              initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
                              className="overflow-hidden ml-3 mt-1 border-l border-[#efe8dd] pl-2 space-y-0.5"
                            >
                              {m.sub.map((s) => {
                                const SubIcon = s.icon;
                                const subActive = isActive && (Array.isArray(s.match) ? s.match.includes(subActivo) : subActivo === s.id);
                                return (
                                  <button key={s.id}
                                    onClick={() => { navigate(`${m.path}?sub=${s.id}`); if (windowWidth < 1024) setSidebarOpen(false); }}
                                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-all text-left ${subActive ? 'bg-emerald-50 text-[#199b4d]' : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'}`}>
                                    <SubIcon className="h-4 w-4 flex-shrink-0" />
                                    <span className="font-bold uppercase text-[10px] tracking-wider truncate">{s.name}</span>
                                  </button>
                                );
                              })}
                            </motion.div>
                          )}
                        </AnimatePresence>
                      )}
                    </div>
                  );
                })}
              </nav>
            </motion.aside>
          )}
        </AnimatePresence>

        <div className="flex-1 flex flex-col h-full overflow-hidden w-full">
          {/* HEADER CON SELECTOR GLOBAL
              En teléfono todo esto no cabía en una fila: el encabezado se salía y
              arrastraba a toda la aplicación con scroll horizontal. Ahora los tres
              grupos pueden encogerse (`min-w-0`) y las separaciones son menores en
              pantallas chicas. */}
          <header className="bg-white border-b border-[#efe8dd] w-full z-30 px-3 sm:px-6 py-3 sm:py-4 flex items-center justify-between gap-2 sm:gap-4">
            <div className="flex items-center flex-shrink-0">
              <Button variant="ghost" size="icon" onClick={() => setSidebarOpen(!sidebarOpen)} className="lg:hidden text-slate-700">
                {sidebarOpen ? <X /> : <Menu />}
              </Button>
            </div>

            {/* AQUÍ EL SELECTOR GLOBAL QUE CAMBIA LA EMPRESA EN TODO EL SISTEMA */}
            <div className="min-w-0 flex-shrink">
              <GlobalCompanySelector />
            </div>

            <div className="flex items-center gap-1 sm:gap-4 flex-shrink-0">
              {/* Se marca en verde cuando está abierto: sin eso, con el panel
                  cerrado en móvil no hay forma de saber si sigue activo. */}
              {/* Asistente, quién está conectado, avisos y facturación pendiente
                  son del equipo: al cliente no se le muestran (y el servidor
                  igual se los negaría). */}
              {!esCliente && (<>
              {user?.rol === 'Administrador' && (
              <button
                onClick={alternarAsistente}
                title="Asistente VSV AI"
                className={`flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-lg transition-colors ${
                  asistenteAbierto
                    ? 'bg-[#199b4d] text-white'
                    : 'text-slate-400 hover:bg-slate-100 hover:text-[#199b4d]'
                }`}
              >
                <Sparkles className="h-5 w-5" />
              </button>
              )}
              <QuienEstaConectado />
              <CampanaNotificaciones />
              {/* «Hay que contabilizar» tras extraer del SII (10-12-2026). Es
                  flotante: se dibuja abajo a la derecha, no en el encabezado. */}
              <AvisoContabilizar />
              <AvisoFacturacion />
              </>)}
              <div className="hidden md:block text-right mr-2">
                <p className="text-[#1a1c1e] text-sm font-bold italic uppercase">{user?.nombre}</p>
                {/* El rol sirve para distinguir al equipo; al cliente «CLIENTE» no le dice nada. */}
                {!esCliente && <p className="text-[9px] font-black uppercase text-[#199b4d] tracking-widest">{user?.rol}</p>}
              </div>
              <Button variant="ghost" size="icon" onClick={logout} className="h-9 w-9 sm:h-10 sm:w-10 text-slate-400 hover:text-red-500"><LogOut /></Button>
            </div>
          </header>

          <main className="flex-1 overflow-y-auto custom-scrollbar p-3 sm:p-5 lg:p-8">
            <div className="max-w-[1600px] mx-auto h-full">
              <SiiProvider>
                <ErrorDePantalla key={location.pathname}>
                  <Suspense fallback={<DelayedLoader />}>
                    <Outlet />
                  </Suspense>
                </ErrorDePantalla>
              </SiiProvider>
            </div>
          </main>
        </div>

        {/* El asistente es hermano de la columna de contenido, no hijo: así en
            escritorio le quita ancho al contenido —que se reacomoda— en vez de
            taparlo. Consultarlo casi siempre es para contrastar con lo que hay
            en pantalla, y un panel que tapa obliga a cerrarlo para comparar. */}
        {user?.rol === 'Administrador' && (
          // VSV AI es solo para administradores; el servidor también lo exige.
          // Acoplado vive en el flujo (le quita ancho al contenido); los demás
          // modos son flotantes y se dibujan encima con posición fija.
          <PanelAsistente modo={modoAsistente} onModo={cambiarModoAsistente} />
        )}
      </div>
    </LlamadaProvider>
  );
}

export default MainPage;