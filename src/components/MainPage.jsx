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
import { accionDeRuta } from '@/lib/inicioPersona';
import { anotarUsoApi } from '@/services/dashboardService';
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
import BarraInferior from './armazon/BarraInferior';
import InstalarApp from './armazon/InstalarApp';
import { LogoOctopusLinea, PulpoOctopus } from './armazon/MarcaOctopus';
import { registrarServiceWorker, vestirPestana } from '@/lib/instalarApp';
import { useTablasMovil } from '@/lib/tablasMovil';
import { adelantar, adelantarEnCalma } from '@/routes/secciones';

function MainPage() {
  const { user, logout, selectedCompany } = useAuth(); 
  const location = useLocation();
  const navigate = useNavigate();
  
  const [windowWidth, setWindowWidth] = useState(window.innerWidth);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const contenido = useRef(null);
  useTablasMovil();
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
    { id: 'contratos',     name: 'Contratos',     icon: FileSignature },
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
    // El correo de LAS FACTURAS vive en Facturación → Cobranza (21-12-2026), que
    // es donde se trabaja con ellas.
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
      // Cobro del Mes + Envío de facturas, juntos desde el 21-12-2026.
      { id: 'cobranza',  name: 'Cobranza',               icon: Wallet },
    ] : []),
    { id: 'emision',    name: 'Emitir DTE',              icon: FileText },
    { id: 'documentos', name: 'Historial', icon: FileText },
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
  // El perfil de solo Cobranza no tiene otras pantallas: cualquier otra ruta vuelve acá.
  useEffect(() => {
    if (user?.soloCobranza !== true) return;
    const sub = new URLSearchParams(location.search).get('sub');
    const vale = (location.pathname === '/facturacion' && sub === 'cobranza') || (location.pathname === '/comunicaciones' && sub === 'whatsapp');
    if (!vale) navigate(location.pathname === '/comunicaciones' ? '/comunicaciones?sub=whatsapp' : '/facturacion?sub=cobranza', { replace: true });
  }, [user?.soloCobranza, location.pathname, location.search, navigate]);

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

  // Cuenta qué secciones abre cada uno, para proponerle atajos en el inicio
  // (22-12-2026). Solo el nombre de la sección; un cambio de filtro no cuenta.
  const seccion = user?.rol === 'Administrador' ? accionDeRuta(location.pathname, location.search) : null;
  useEffect(() => { if (seccion && user?.sessionId) anotarUsoApi(user.sessionId, `abrir:${seccion}`); }, [seccion, user?.sessionId]);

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
    { id: 'dashboard', path: '/dashboard', name: 'Dashboard', icon: LayoutDashboard },
    { id: 'CRM', path: '/CRM', name: 'CRM', icon: Package, sub: subCRM },
    { id: 'oficinaVirtual', path: '/oficina-virtual-admin', name: 'Oficina Virtual', icon: Building2, sub: subOficinaVirtual },
    // Todo lo que sale hacia el cliente, junto: antes el correo colgaba del CRM
    // y el correo masivo del facturador, así que «¿qué le mandamos?» obligaba a
    // mirar en dos módulos distintos.
    { id: 'comunicaciones', path: '/comunicaciones', name: 'Comunicaciones', icon: Megaphone, sub: subComunicaciones },
    // Los tickets cruzan todos los módulos, no son "algo del CRM": van al mismo
    // nivel que Contabilidad o Facturación. El id y la ruta siguen diciendo
    // `tareas` porque así se guardaron las notificaciones y los enlaces.
    { id: 'tareas', path: '/tareas', name: 'Tickets', icon: TicketIcon, sub: subTareas },
    { id: 'contabilidad', path: '/contabilidad', name: 'Contabilidad', icon: Calculator, sub: subContabilidad },
    { id: 'rrhh', path: '/rrhh', name: 'Recursos Humanos', icon: Users, sub: subRRHH },
    { id: 'facturacion', path: '/facturacion', name: 'Facturación SII', icon: FileText, sub: subFacturacion },
    // DECLARACIONES MENSUALES · 20-10-2026. El F29 y Previred de cada cliente,
    // del dato al pago. Cada sub-página se recorta con el permiso de su módulo
    // de origen (Contabilidad y RRHH), igual que en el servidor.
    ...(subDeclaraciones.length ? [{ id: 'declaraciones', path: '/declaraciones', name: 'Declaraciones', icon: ClipboardCheck, sub: subDeclaraciones }] : []),
    { id: 'operacionRenta', path: '/operacion-renta', name: 'Operación Renta', icon: FileBarChart, sub: subOperacionRenta },
    { id: 'bancos', path: '/bancos', name: 'Bancos', icon: Landmark },
    { id: 'admin', path: '/admin', name: 'Administración', icon: ShieldCheck },
    // DOCUMENTACION · como funciona cada modulo. Va antes de Mi Perfil y
    // despues de Administracion: es referencia, no operacion diaria.
    { id: 'documentacion', path: '/documentacion', name: 'Documentación', icon: BookOpen },
    { id: 'perfil', path: '/perfil', name: 'Mi Perfil', icon: UserCircle },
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
  // PERFIL «SOLO COBRANZA» · 21-12-2026: Cobranza y su propio WhatsApp. El
  // candado de verdad es del servidor (lib/perfilCobranza.js).
  const soloCobranza = user?.soloCobranza === true;
  const modulosVisibles = soloCobranza ? [
    { id: 'facturacion', path: '/facturacion', name: 'Cobranza', icon: Wallet, sub: [{ id: 'cobranza', name: 'Cobranza', icon: Wallet }] },
    { id: 'comunicaciones', path: '/comunicaciones', name: 'WhatsApp', icon: MessageCircle, sub: [{ id: 'whatsapp', name: 'WhatsApp', icon: MessageCircle }] },
  ] : modules.filter((m) => {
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

  // APP EN EL TELÉFONO · 22-12-2026. El ícono y el nombre dependen de quién
  // entró: el equipo instala Octopus; el cliente, Simple Pyme.
  useEffect(() => { vestirPestana(esCliente ? 'cliente' : 'octopus'); registrarServiceWorker(); }, [esCliente]);

  // La barra de abajo: lo que más se abre, y solo lo que esta persona puede ver.
  const visibles = new Set(menu.map((m) => m.id));
  const barra = (esCliente ? [
    { id: 'dashboard', modulo: 'dashboard', nombre: 'Inicio', icon: LayoutDashboard, ruta: '/dashboard' },
    { id: 'CRM', modulo: 'CRM', nombre: 'Mi empresa', icon: Building2, ruta: '/CRM?sub=list' },
    { id: 'facturacion', modulo: 'facturacion', nombre: 'Facturas', icon: FileText, ruta: '/facturacion' },
    { id: 'perfil', modulo: 'perfil', nombre: 'Perfil', icon: UserCircle, ruta: '/perfil' },
  ] : soloCobranza ? [
    { id: 'facturacion', modulo: 'facturacion', nombre: 'Cobranza', icon: Wallet, ruta: '/facturacion?sub=cobranza' },
    { id: 'comunicaciones', modulo: 'comunicaciones', nombre: 'WhatsApp', icon: MessageCircle, ruta: '/comunicaciones?sub=whatsapp' },
  ] : [
    { id: 'dashboard', modulo: 'dashboard', nombre: 'Inicio', icon: LayoutDashboard, ruta: '/dashboard' },
    { id: 'CRM', modulo: 'CRM', nombre: 'Clientes', icon: Building2, ruta: '/CRM?sub=list' },
    { id: 'facturacion', modulo: 'facturacion', nombre: esAdministrador ? 'Cobranza' : 'Facturas', icon: esAdministrador ? Wallet : FileText, ruta: esAdministrador ? '/facturacion?sub=cobranza' : '/facturacion' },
    { id: 'tareas', modulo: 'tareas', nombre: 'Tareas', icon: TicketIcon, ruta: '/tareas?sub=mias' },
    // Quien no ve alguna de las anteriores recibe estas en su lugar.
    { id: 'comunicaciones', modulo: 'comunicaciones', nombre: 'Mensajes', icon: Megaphone, ruta: '/comunicaciones' },
    { id: 'bancos', modulo: 'bancos', nombre: 'Bancos', icon: Landmark, ruta: '/bancos' },
  ]).filter((o) => visibles.has(o.modulo)).slice(0, 4);
  const moduloActivo = menu.find((m) => location.pathname.startsWith(m.path.split('?')[0]))?.id;

  // Lo de la barra se baja apenas la página queda quieta: abrirlo es inmediato.
  const porAdelantar = barra.map((o) => o.modulo).join(',');
  useEffect(() => adelantarEnCalma(porAdelantar.split(',')), [porAdelantar]);

  // Con el menú abierto en el teléfono, «Escape» lo cierra y el fondo no se mueve.
  useEffect(() => {
    if (!sidebarOpen) return undefined;
    const f = (e) => { if (e.key === 'Escape') setSidebarOpen(false); };
    document.addEventListener('keydown', f);
    return () => document.removeEventListener('keydown', f);
  }, [sidebarOpen]);

  // Cada sección parte desde arriba: el que se desplaza es <main>, no la ventana.
  useEffect(() => { contenido.current?.scrollTo?.(0, 0); }, [location.pathname, subActivo]);

  return (
    <LlamadaProvider>
      {/* El cliente conoce a su contador como Simple Pyme, no como «VSV Pro». */}
      <Helmet><title>{esCliente ? MARCA_CLIENTE.tituloPestana : 'Octopus | Sistema Contable'}</title></Helmet>
      <div className="alto-pantalla flex overflow-hidden bg-[#f7f5f0] font-sans">
        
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
              initial={windowWidth >= 1024 ? false : { x: -320, width: 300 }}
              animate={{ x: 0, width: windowWidth < 1024 ? 300 : rail ? 76 : 240 }}
              exit={{ x: -320 }}
              transition={{ x: { type: 'tween', ease: 'easeOut', duration: 0.2 }, width: { type: 'tween', duration: 0.18 } }}
              aria-label="Menú"
              // ESCALA DE CAPAS del armazón — subir esto tiene una razón:
              //   header 30 · fondo del menú 55 · MENÚ 60 · modales 100
              // El menú estaba en 50, el mismo valor que usan varios elementos
              // del contenido. Al empatar gana el que va después en el DOM —el
              // contenido— así que los botones de la página se dibujaban encima
              // del menú abierto. Con 60 el menú gana siempre, y los modales
              // (100) siguen por encima de él, que es lo correcto.
              className="no-imprimir fixed lg:relative inset-y-0 left-0 z-[60] h-full max-w-[86vw] bg-white border-r border-[#efe8dd] flex flex-col overflow-hidden"
              style={{ paddingTop: 'var(--sa-arriba)', paddingLeft: 'var(--sa-izq)' }}
            >
              {/* Encabezado: logo + botón para colapsar el panel */}
              <div className={`flex items-center ${rail ? 'justify-center' : 'justify-between'} gap-2 h-[60px] px-4 border-b border-[#efe8dd] flex-shrink-0`}>
                {/* El logo lleva al inicio, como en cualquier sitio. El cliente ve su
                    marca, Simple Pyme, y no la interna. */}
                {rail ? null : esCliente ? (
                  <h1 className="flex min-w-0 items-center gap-2 text-[17px] font-semibold tracking-[-0.01em] text-slate-900">
                    <ShieldCheck className="h-6 w-6 flex-shrink-0 text-emerald-600" /><span className="truncate">{MARCA_CLIENTE.nombre}</span>
                  </h1>
                ) : (
                  <button type="button" title="Ir al inicio" aria-label="Octopus ERP, ir al inicio" className="flex min-w-0 items-center rounded-lg"
                    onClick={() => { navigate(menu[0]?.path || '/dashboard'); setSidebarOpen(false); }}>
                    <LogoOctopusLinea />
                  </button>
                )}
                <button type="button" onClick={() => setSidebarOpen(false)} aria-label="Cerrar menú"
                  className="-mr-2 inline-flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg text-slate-500 lg:hidden">
                  <X className="h-5 w-5" />
                </button>
                <button onClick={toggleRail} title={rail ? 'Expandir panel' : 'Colapsar panel'} aria-label={rail ? 'Expandir panel' : 'Colapsar panel'}
                  className="hidden lg:inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors flex-shrink-0">
                  {rail ? (esCliente ? <PanelLeftOpen className="h-5 w-5" /> : <PulpoOctopus alto={30} />) : <PanelLeftClose className="h-5 w-5" />}
                </button>
              </div>

              {/* Navegación (con scroll propio) */}
              <nav className="flex-1 overflow-y-auto overflow-x-hidden custom-scrollbar p-3 space-y-0.5">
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
                        onPointerEnter={() => adelantar(m.id)}
                        onPointerDown={() => adelantar(m.id)}
                        aria-current={isActive ? 'page' : undefined}
                        aria-expanded={tieneSub && !rail ? expandido : undefined}
                        title={rail ? m.name : undefined}
                        // EL ACTIVO ES IGUAL EN TODOS LOS MÓDULOS (16-12-2026).
                        // Cada módulo tenía su degradé —el CRM rosado, Facturación
                        // naranja-rojo, RRHH morado— con sombra de color: el menú
                        // cambiaba de color según dónde uno estuviera y el rosado
                        // no aparecía en ninguna otra parte del sistema. Ahora el
                        // activo es un fondo verde muy suave con una línea a la
                        // izquierda, el mismo para todos (auditoría de diseño, regla 4).
                        className={`w-full flex items-center ${rail ? 'justify-center' : 'justify-between'} px-3 h-11 lg:h-10 rounded-lg transition-colors ${
                          isActive ? 'bg-emerald-50 text-emerald-700 shadow-[inset_3px_0_0_#199b4d]' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        <span className={`flex items-center min-w-0 ${rail ? '' : 'space-x-3'}`}>
                          <Icon className="h-5 w-5 flex-shrink-0" />
                          {!rail && <span className={`text-[13.5px] leading-tight text-left truncate ${isActive ? 'font-semibold' : 'font-medium'}`}>{m.name}</span>}
                        </span>
                        {!rail && tieneSub && <ChevronDown className={`h-4 w-4 flex-shrink-0 transition-transform ${expandido ? 'rotate-180' : ''}`} />}
                      </button>

                      {/* Sub-páginas (planas y uniformes; sus secciones internas van como pestañas dentro de la página) */}
                      {!rail && tieneSub && (
                        <AnimatePresence initial={false}>
                          {expandido && (
                            <motion.div
                              initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
                              transition={{ duration: 0.16, ease: 'easeOut' }}
                              className="overflow-hidden ml-5 my-1 border-l border-[#ebe5da] pl-2 space-y-0.5"
                            >
                              {m.sub.map((s) => {
                                const SubIcon = s.icon;
                                const subActive = isActive && (Array.isArray(s.match) ? s.match.includes(subActivo) : subActivo === s.id);
                                return (
                                  <button key={s.id}
                                    onClick={() => { navigate(`${m.path}?sub=${s.id}`); if (windowWidth < 1024) setSidebarOpen(false); }}
                                    className={`w-full flex items-center gap-2.5 px-3 h-10 lg:h-8 rounded-md transition-colors text-left ${subActive ? 'bg-emerald-50 text-emerald-700 font-medium' : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'}`}>
                                    <SubIcon className="h-4 w-4 flex-shrink-0" />
                                    <span className="text-[13px] truncate">{s.name}</span>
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

              {/* En el teléfono, quién soy y «Cerrar sesión» viven acá y no en el
                  encabezado: un toque de más arriba a la derecha lo sacaba a uno
                  del sistema (22-12-2026). */}
              <div className="pie-seguro flex-shrink-0 space-y-1 border-t border-[#efe8dd] px-3 pt-2 lg:hidden">
                <InstalarApp nombre={esCliente ? MARCA_CLIENTE.nombre : 'Octopus'} />
                <div className="flex items-center gap-3 px-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13.5px] font-semibold text-slate-900">{user?.nombre}</p>
                    {!esCliente && <p className="text-xs text-slate-500">{user?.rol}</p>}
                  </div>
                  <button type="button" onClick={logout} className="flex h-11 flex-shrink-0 items-center gap-2 rounded-lg px-3 text-[13.5px] font-medium text-slate-600 hover:bg-red-50 hover:text-red-700">
                    <LogOut className="h-[18px] w-[18px]" /> Salir
                  </button>
                </div>
              </div>
            </motion.aside>
          )}
        </AnimatePresence>

        <div className="flex-1 flex flex-col h-full overflow-hidden w-full min-w-0">
          {/* HEADER CON SELECTOR GLOBAL
              En teléfono todo esto no cabía en una fila: el encabezado se salía y
              arrastraba a toda la aplicación con scroll horizontal. Ahora los tres
              grupos pueden encogerse (`min-w-0`) y las separaciones son menores en
              pantallas chicas. */}
          <header className="barra-app no-imprimir relative z-30 w-full flex-shrink-0 border-b border-[#efe8dd] bg-white"
            style={{ paddingTop: 'var(--sa-arriba)', paddingLeft: 'var(--sa-izq)', paddingRight: 'var(--sa-der)' }}>
           <div className="mx-auto flex h-14 w-full max-w-[1664px] items-center gap-2 px-3 sm:gap-4 sm:px-5 md:h-[60px] lg:px-8">
            <div className="flex flex-shrink-0 items-center lg:hidden">
              {/* Teléfono: el pulpo lleva al inicio y el menú está abajo, al alcance
                  del pulgar. Tablet: el botón del menú de siempre. */}
              {!esCliente && (
                <button type="button" aria-label="Ir al inicio" onClick={() => navigate(menu[0]?.path || '/dashboard')} className="flex h-11 w-10 items-center justify-center md:hidden">
                  <PulpoOctopus alto={32} />
                </button>
              )}
              <Button variant="ghost" size="icon" aria-label={sidebarOpen ? 'Cerrar menú' : 'Abrir menú'} onClick={() => setSidebarOpen(!sidebarOpen)} className="hidden text-slate-700 md:inline-flex [@media(max-height:480px)]:inline-flex">
                {sidebarOpen ? <X /> : <Menu />}
              </Button>
            </div>

            {/* AQUÍ EL SELECTOR GLOBAL QUE CAMBIA LA EMPRESA EN TODO EL SISTEMA */}
            <div className="min-w-0 flex-1 md:flex-none">
              <GlobalCompanySelector />
            </div>

            <div className="ml-auto flex flex-shrink-0 items-center gap-0.5 md:gap-2">
              {/* Se marca en verde cuando está abierto: sin eso, con el panel
                  cerrado en móvil no hay forma de saber si sigue activo. */}
              {/* Asistente, quién está conectado, avisos y facturación pendiente
                  son del equipo: al cliente no se le muestran (y el servidor
                  igual se los negaría). */}
              {!esCliente && (<>
              {user?.rol === 'Administrador' && (
              <button
                onClick={alternarAsistente}
                title="Asistente VSV AI" aria-label="Asistente VSV AI"
                className={`flex h-11 w-10 md:h-10 items-center justify-center rounded-lg transition-colors ${
                  asistenteAbierto
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:bg-slate-100 hover:text-[#15803f]'
                }`}
              >
                <Sparkles className="h-5 w-5" />
              </button>
              )}
              <div className="hidden md:block"><QuienEstaConectado /></div>
              <CampanaNotificaciones />
              {/* «Hay que contabilizar» tras extraer del SII (10-12-2026). Es
                  flotante: se dibuja abajo a la derecha, no en el encabezado. */}
              <AvisoContabilizar />
              <div className="hidden md:block"><AvisoFacturacion /></div>
              </>)}
              <div className="hidden md:block text-right ml-2 mr-1 max-w-[180px]">
                <p className="truncate text-slate-900 text-[13px] font-semibold">{user?.nombre}</p>
                {/* El rol sirve para distinguir al equipo; al cliente «CLIENTE» no le dice nada. */}
                {!esCliente && <p className="text-xs text-slate-500">{user?.rol}</p>}
              </div>
              <Button variant="ghost" size="icon" onClick={logout} title="Cerrar sesión" aria-label="Cerrar sesión" className="hidden h-10 w-10 text-slate-400 hover:text-red-500 md:inline-flex"><LogOut className="h-5 w-5" /></Button>
            </div>
           </div>
          </header>

          <main ref={contenido} className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain custom-scrollbar p-3 sm:p-5 lg:px-8 lg:py-6">
            {/* En el teléfono la página crece con su contenido y se desliza entera; en el
                computador llena la pantalla y se mueve la tabla (22-12-2026). Lo que
                sí necesita alto fijo (chat, correo) usa la clase `alto-modulo`. */}
            <div className="caja-seccion max-w-[1600px] mx-auto md:h-full">
              <SiiProvider>
                <ErrorDePantalla key={location.pathname}>
                  <Suspense fallback={<DelayedLoader />}>
                    <Outlet />
                  </Suspense>
                </ErrorDePantalla>
              </SiiProvider>
            </div>
          </main>
          <BarraInferior opciones={barra} activa={moduloActivo} menuAbierto={sidebarOpen}
            onApoyar={adelantar} onMenu={() => setSidebarOpen((v) => !v)}
            onIr={(o) => { setSidebarOpen(false); navigate(o.ruta); }} />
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