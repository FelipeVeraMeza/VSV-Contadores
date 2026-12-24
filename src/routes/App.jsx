import { Suspense, lazy, useEffect } from 'react'; 
import { Routes, Route, Navigate, useLocation, Outlet } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth.jsx';
import { Toaster } from '@/components/ui/toaster';
import { Loader2 } from 'lucide-react';
import { esDominioOficinaVirtual, esRutaPublicaOv } from '@/lib/ovDominio';
import { BASE_APP, rutaSinBase } from '@/lib/rutaApp';

// La raíz de simple-pyme.cl es la landing de la oficina virtual solo si la app
// ocupa la raíz del dominio. En simple-pyme.cl/octopus/ (06-11-2026) la raíz
// de la app es el CRM, como en Vercel.
const landingEnLaRaiz = () => esDominioOficinaVirtual() && !BASE_APP;
import ErrorDePantalla from '@/components/ui/ErrorDePantalla';
import { SECCIONES } from './secciones';
import { PulpoOctopus } from '@/components/armazon/MarcaOctopus';
// La factura que se está emitiendo, visible en cualquier página (11-12-2026).
import BarraEmisionEnCurso from '@/components/facturacion/BarraEmisionEnCurso';

const LoginPage = lazy(() => import('../components/autenticacion/LoginPage.jsx'));
const RegisterPage = lazy(() => import('../components/autenticacion/RegisterPage'));
// Página pública de cancelar suscripción (enlace al pie de los correos).
const BajaCorreo = lazy(() => import('../components/publico/BajaCorreo.jsx'));
const PagoResultado = lazy(() => import('../components/publico/PagoResultado.jsx'));
const PagarRenta = lazy(() => import('../components/publico/PagarRenta.jsx'));
const AbrirTarjeta = lazy(() => import('../components/publico/AbrirTarjeta.jsx'));
const FirmarContrato = lazy(() => import('../components/publico/FirmarContrato.jsx'));
const MiTarjeta = lazy(() => import('../components/publico/MiTarjeta.jsx'));
const FormularioRenta = lazy(() => import('../components/publico/FormularioRenta.jsx'));
const FormularioContrato = lazy(() => import('../components/publico/FormularioContrato.jsx'));
const AgendarReunion = lazy(() => import('../components/publico/AgendarReunion.jsx'));
const SalaReunion = lazy(() => import('../components/publico/SalaReunion.jsx'));
const RecuperarClave = lazy(() => import('../components/autenticacion/RecuperarClave.jsx').then(m => ({ default: m.RecuperarClave })));
const RestablecerClave = lazy(() => import('../components/autenticacion/RecuperarClave.jsx').then(m => ({ default: m.RestablecerClave })));
// Eliminamos la importación de CompanyGuard y SelectionPage
const MainPage = lazy(() => import('../components/MainPage'));
const Dashboard = lazy(SECCIONES.dashboard);
const CRM = lazy(SECCIONES.CRM);
const Documentacion = lazy(SECCIONES.documentacion);
const Comunicaciones = lazy(SECCIONES.comunicaciones);
const Facturacion = lazy(SECCIONES.facturacion);
const Contabilidad = lazy(SECCIONES.contabilidad);
const RecursosHumanos = lazy(SECCIONES.rrhh);
const OperacionRenta = lazy(SECCIONES.operacionRenta);
const Bancos = lazy(SECCIONES.bancos);
const GestionUsuarios = lazy(() => import('../components/admin/GestionUsuarios.jsx'));
const GestionEmpresas = lazy(() => import('../components/admin/GestionEmpresas.jsx'));
const Administracion = lazy(SECCIONES.admin);
const ProfileEditor = lazy(SECCIONES.perfil);
const Tareas = lazy(SECCIONES.tareas);
// IVA (F29) y Previred · 20-10-2026
const Declaraciones = lazy(SECCIONES.declaraciones);
// Oficina virtual · venta online · 20-10-2026. Las públicas van en su propio
// pedazo del bundle: la landing no carga el CRM.
const LandingOficinaVirtual = lazy(() => import('../components/oficinaVirtual/publico/LandingOficinaVirtual.jsx'));
const ContratarOficinaVirtual = lazy(() => import('../components/oficinaVirtual/publico/ContratarOficinaVirtual.jsx'));
const SolicitudOficinaVirtual = lazy(() => import('../components/oficinaVirtual/publico/SolicitudOficinaVirtual.jsx'));
const OficinaVirtual = lazy(SECCIONES.oficinaVirtual);

const ScrollToTop = () => {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return null;
};

const ProtectedRoute = ({ isAdminRequired = false }) => {
  const { isAuthenticated, user, loading } = useAuth();
  const location = useLocation();

  if (loading) return null;

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (isAdminRequired && user?.rol !== 'Administrador') {
    return <Navigate to="/dashboard" replace />;
  }

  return <Outlet />;
};

// LA OFICINA NO ES DEL CLIENTE · 28-10-2026
// Una cuenta Cliente usa la misma página con cuatro secciones: Dashboard, CRM
// (sus empresas), Facturación (emitir e historial) y Mi Perfil. Cualquier otra
// sección, escrita a mano en la barra de direcciones, lo devuelve al Dashboard
// en vez de mostrarle una pantalla que el servidor respondería con 403.
const SoloEquipo = ({ children }) => {
  const { user } = useAuth();
  return user?.rol === 'Cliente' ? <Navigate to="/dashboard" replace /> : children;
};

function App() {
  const { isAuthenticated, login, register, user } = useAuth();
  const inicio = '/dashboard';

  return (
    <>
      <ScrollToTop />
      {/* La de afuera cubre el login, las públicas y el propio MainPage; cada
          sección tiene además la suya dentro de MainPage, con el menú a salvo. */}
      <ErrorDePantalla>
      <Suspense fallback={esRutaPublicaOv(rutaSinBase(window.location.pathname)) || (['/formulario-renta', '/formulario-contrato', '/agendar', '/pago', '/baja'].includes(rutaSinBase(window.location.pathname)) || /^\/(reunion|pagar|tarjeta|mi-tarjeta)\//.test(rutaSinBase(window.location.pathname))) || landingEnLaRaiz() || user?.rol === 'Cliente' ? (
        // Quien llega desde un anuncio no ve la pantalla negra del CRM.
        <div className="alto-pantalla w-full flex items-center justify-center bg-[#f6f7f5]">
          <Loader2 className="h-8 w-8 text-[#1fa34a] animate-spin" />
        </div>
      ) : (
        // El mismo fondo claro de la app (22-12-2026): antes era una pantalla negra
        // que parpadeaba entre el ingreso y el inicio.
        <div className="alto-pantalla w-full flex items-center justify-center bg-[#f7f5f0]" role="status" aria-label="Cargando">
          <PulpoOctopus alto={64} className="animate-pulse" />
        </div>
      )}>
        <Routes>
          {/* --- 🔓 RUTAS PÚBLICAS --- */}
          <Route 
            path="/login" 
            element={!isAuthenticated ? <LoginPage onLogin={login} /> : <Navigate to={inicio} replace />}
          />

          <Route
            path="/register"
            element={!isAuthenticated ? <RegisterPage onRegister={register} /> : <Navigate to={inicio} replace />}
          />

          {/* Cancelar suscripción. Es donde aterriza el cliente que pulsa el
              enlace al pie de un correo, y NO se puede proteger: quien llega es
              un cliente sin cuenta en el sistema. Va acá arriba, fuera de
              ProtectedRoute, y sin el `!isAuthenticated` de login/register —
              tiene que funcionar igual esté o no la sesión iniciada. */}
          <Route path="/baja" element={<BajaCorreo />} />

          {/* ¿Olvidaste tu clave? (28-10-2026). Públicas: quien las usa no puede
              entrar. El enlace del correo apunta a /restablecer-clave. */}
          <Route path="/recuperar-clave" element={<RecuperarClave />} />
          <Route path="/restablecer-clave" element={<RestablecerClave />} />

          {/* La vuelta del cliente después de pagar en Flow (06-10-2026). Pública
              igual que /baja: quien paga no tiene cuenta en el sistema. */}
          <Route path="/pago" element={<PagoResultado />} />
          {/* El link de pago de la Operación Renta (21-12-2026): revisa Flow y,
              si Flow anuló el link, crea otro. Pública como /pago. */}
          <Route path="/pagar/:token" element={<PagarRenta />} />
          {/* La tarjeta del cobro automático (23-12-2026): registrarla desde el correo
              de la factura, y verla, cambiarla o darla de baja. Públicas como /pago. */}
          <Route path="/tarjeta/:token" element={<AbrirTarjeta />} />
          <Route path="/mi-tarjeta/:token" element={<MiTarjeta />} />
          {/* Contrato de contabilidad (24-12-2026): el cliente lo lee y lo firma. */}
          <Route path="/firmar/:token" element={<FirmarContrato />} />

          {/* Operación Renta (04-12-2026): el cliente entra con el RUT de su empresa. */}
          <Route path="/formulario-renta" element={<FormularioRenta />} />
          <Route path="/formulario-contrato" element={<FormularioContrato />} />

          {/* Agendar una videollamada de venta (16-12-2026). Pública: quien
              agenda todavía no es cliente. La IA del WhatsApp manda acá. */}
          <Route path="/agendar" element={<AgendarReunion />} />
          {/* La sala de la reunión (16-12-2026): lo que abre el cliente desde la
              confirmación. Pública: entra con el token firmado del enlace. */}
          <Route path="/reunion/:token" element={<SalaReunion />} />

          {/* OFICINA VIRTUAL (20-10-2026). Públicas como /pago: quien compra no
              tiene cuenta. La raíz de simple-pyme.cl es la landing. */}
          <Route path="/oficina-virtual" element={<LandingOficinaVirtual />} />
          <Route path="/oficina-virtual/contratar" element={<ContratarOficinaVirtual />} />
          <Route path="/oficina-virtual/solicitud/:token" element={<SolicitudOficinaVirtual />} />
          {landingEnLaRaiz() && <Route path="/" element={<Navigate to={`/oficina-virtual${window.location.search}`} replace />} />}

          {/* --- 🔐 RUTAS PRIVADAS --- */}
          <Route element={<ProtectedRoute isAdminRequired={false} />}>

            <Route path="/" element={<Navigate to="/dashboard" replace />} />
            
            {/* Si por alguna razón el sistema intenta ir a select-company, lo rebotamos al dashboard */}
            <Route path="/select-company" element={<Navigate to="/dashboard" replace />} />

            {/* Los correos de «Resumen de tareas» enviados hasta el 06-10-2026
                apuntaban a /tickets, que no existía: terminaban en el dashboard.
                Los nuevos llevan a la tarea; los que ya están en las bandejas,
                al menos a «Mis tareas». */}
            <Route path="/tickets" element={<Navigate to="/tareas?sub=mias" replace />} />

            <Route element={<MainPage />}>
              {/* Rutas directas sin el CompanyGuard */}
              <Route path="/dashboard" element={<Dashboard />} />
              <Route path="/perfil" element={<ProfileEditor />} />
              <Route path="/CRM" element={<CRM />} />
              <Route path="/documentacion" element={<SoloEquipo><Documentacion /></SoloEquipo>} />
              <Route path="/comunicaciones" element={<SoloEquipo><Comunicaciones /></SoloEquipo>} />
              <Route path="/tareas" element={<SoloEquipo><Tareas /></SoloEquipo>} />
              <Route path="/contabilidad" element={<SoloEquipo><Contabilidad /></SoloEquipo>} />
              <Route path="/rrhh" element={<SoloEquipo><RecursosHumanos /></SoloEquipo>} />
              <Route path="/facturacion" element={<Facturacion />} />
              <Route path="/declaraciones" element={<SoloEquipo><Declaraciones /></SoloEquipo>} />
              <Route path="/operacion-renta" element={<SoloEquipo><OperacionRenta /></SoloEquipo>} />
              <Route path="/bancos" element={<SoloEquipo><Bancos /></SoloEquipo>} />
              <Route path="/oficina-virtual-admin" element={<SoloEquipo><OficinaVirtual /></SoloEquipo>} />

              {/* Administración accesible a todos los roles: el recorte de
                  módulos se hace por usuario en la BD, no rebotando por rol.
                  Antes un Cliente que entraba acá era devuelto al dashboard. */}
              <Route path="/admin">
                <Route index element={<SoloEquipo><Administracion /></SoloEquipo>} />
                <Route path="usuarios" element={<SoloEquipo><GestionUsuarios /></SoloEquipo>} />
                <Route path="empresas" element={<SoloEquipo><GestionEmpresas /></SoloEquipo>} />
              </Route>
            </Route>
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        
        </Routes>
      </Suspense>
      </ErrorDePantalla>
      <Toaster />
      <BarraEmisionEnCurso />
    </>
  );
}

export default App;