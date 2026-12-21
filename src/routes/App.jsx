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
// La factura que se está emitiendo, visible en cualquier página (11-12-2026).
import BarraEmisionEnCurso from '@/components/facturacion/BarraEmisionEnCurso';

const LoginPage = lazy(() => import('../components/autenticacion/LoginPage.jsx'));
const RegisterPage = lazy(() => import('../components/autenticacion/RegisterPage'));
// Página pública de cancelar suscripción (enlace al pie de los correos).
const BajaCorreo = lazy(() => import('../components/publico/BajaCorreo.jsx'));
const PagoResultado = lazy(() => import('../components/publico/PagoResultado.jsx'));
const PagarRenta = lazy(() => import('../components/publico/PagarRenta.jsx'));
const FormularioRenta = lazy(() => import('../components/publico/FormularioRenta.jsx'));
const FormularioContrato = lazy(() => import('../components/publico/FormularioContrato.jsx'));
const AgendarReunion = lazy(() => import('../components/publico/AgendarReunion.jsx'));
const SalaReunion = lazy(() => import('../components/publico/SalaReunion.jsx'));
const RecuperarClave = lazy(() => import('../components/autenticacion/RecuperarClave.jsx').then(m => ({ default: m.RecuperarClave })));
const RestablecerClave = lazy(() => import('../components/autenticacion/RecuperarClave.jsx').then(m => ({ default: m.RestablecerClave })));
// Eliminamos la importación de CompanyGuard y SelectionPage
const MainPage = lazy(() => import('../components/MainPage'));
const Dashboard = lazy(() => import('../components/Dashboard'));
const CRM = lazy(() => import('../components/CRM'));
const Documentacion = lazy(() => import('../components/Documentacion'));
const Comunicaciones = lazy(() => import('../components/Comunicaciones'));
const Facturacion = lazy(() => import('../components/Facturacion'));
const Contabilidad = lazy(() => import('../components/Contabilidad'));
const RecursosHumanos = lazy(() => import('../components/RecursosHumanos'));
const OperacionRenta = lazy(() => import('../components/OperacionRenta'));
const Bancos = lazy(() => import('../components/Bancos'));
const GestionUsuarios = lazy(() => import('../components/admin/GestionUsuarios.jsx'));
const GestionEmpresas = lazy(() => import('../components/admin/GestionEmpresas.jsx'));
const Administracion = lazy(() => import('../components/admin/Administracion.jsx'));
const ProfileEditor = lazy(() => import('../components/ProfileEditor.jsx'));
const Tareas = lazy(() => import('../components/Tareas.jsx'));
// IVA (F29) y Previred · 20-10-2026
const Declaraciones = lazy(() => import('../components/Declaraciones.jsx'));
// Oficina virtual · venta online · 20-10-2026. Las públicas van en su propio
// pedazo del bundle: la landing no carga el CRM.
const LandingOficinaVirtual = lazy(() => import('../components/oficinaVirtual/publico/LandingOficinaVirtual.jsx'));
const ContratarOficinaVirtual = lazy(() => import('../components/oficinaVirtual/publico/ContratarOficinaVirtual.jsx'));
const SolicitudOficinaVirtual = lazy(() => import('../components/oficinaVirtual/publico/SolicitudOficinaVirtual.jsx'));
const OficinaVirtual = lazy(() => import('../components/OficinaVirtual.jsx'));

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
  const { isAuthenticated, login, register } = useAuth();
  const inicio = '/dashboard';

  return (
    <>
      <ScrollToTop />
      {/* La de afuera cubre el login, las públicas y el propio MainPage; cada
          sección tiene además la suya dentro de MainPage, con el menú a salvo. */}
      <ErrorDePantalla>
      <Suspense fallback={esRutaPublicaOv(rutaSinBase(window.location.pathname)) || (['/formulario-renta', '/formulario-contrato', '/agendar'].includes(rutaSinBase(window.location.pathname)) || rutaSinBase(window.location.pathname).startsWith('/reunion/')) || landingEnLaRaiz() ? (
        // Quien llega desde un anuncio no ve la pantalla negra del CRM.
        <div className="h-screen w-full flex items-center justify-center bg-[#f6f7f5]">
          <Loader2 className="h-8 w-8 text-[#1fa34a] animate-spin" />
        </div>
      ) : (
        <div className="h-screen w-full flex flex-col items-center justify-center bg-[#0a0a0c] gap-4">
          <Loader2 className="h-10 w-10 text-blue-500 animate-spin" />
          <span className="text-[10px] text-gray-500 uppercase font-black tracking-[0.3em]">Cargando Sistemas...</span>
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