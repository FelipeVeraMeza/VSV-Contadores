import { Suspense, lazy, useEffect } from 'react'; 
import { Routes, Route, Navigate, useLocation, Outlet } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth.jsx';
import { Toaster } from '@/components/ui/toaster';
import { Loader2 } from 'lucide-react';
import { esDominioOficinaVirtual, esRutaPublicaOv } from '@/lib/ovDominio';

const LoginPage = lazy(() => import('../components/autenticacion/LoginPage.jsx'));
const RegisterPage = lazy(() => import('../components/autenticacion/RegisterPage'));
// Página pública de cancelar suscripción (enlace al pie de los correos).
const BajaCorreo = lazy(() => import('../components/publico/BajaCorreo.jsx'));
const PagoResultado = lazy(() => import('../components/publico/PagoResultado.jsx'));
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
// Portal del cliente · 28-10-2026. Lo único que ve una cuenta con rol Cliente.
const PortalCliente = lazy(() => import('../components/portal/PortalCliente.jsx'));
const InicioPortal = lazy(() => import('../components/portal/InicioPortal.jsx'));
const MiEmpresaPortal = lazy(() => import('../components/portal/MiEmpresaPortal.jsx'));
const FacturasPortal = lazy(() => import('../components/portal/FacturasPortal.jsx'));
const PerfilPortal = lazy(() => import('../components/portal/PerfilPortal.jsx'));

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

function App() {
  const { isAuthenticated, login, register, user } = useAuth();
  // Un Cliente vive en /portal: la oficina (MainPage y sus módulos) no se le
  // monta nunca. El servidor igual le cierra el resto de la API; esto es para
  // que no aterrice en pantallas que responderían 403.
  const esCliente = user?.rol === 'Cliente';
  const inicio = esCliente ? '/portal' : '/dashboard';

  return (
    <>
      <ScrollToTop />
      <Suspense fallback={esRutaPublicaOv(window.location.pathname) || esDominioOficinaVirtual() ? (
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

          {/* OFICINA VIRTUAL (20-10-2026). Públicas como /pago: quien compra no
              tiene cuenta. La raíz de simple-pyme.cl es la landing. */}
          <Route path="/oficina-virtual" element={<LandingOficinaVirtual />} />
          <Route path="/oficina-virtual/contratar" element={<ContratarOficinaVirtual />} />
          <Route path="/oficina-virtual/solicitud/:token" element={<SolicitudOficinaVirtual />} />
          {esDominioOficinaVirtual() && <Route path="/" element={<Navigate to={`/oficina-virtual${window.location.search}`} replace />} />}

          {/* --- 🔐 PORTAL DEL CLIENTE --- */}
          {esCliente && (
            <Route element={<ProtectedRoute isAdminRequired={false} />}>
              <Route path="/portal" element={<PortalCliente />}>
                <Route index element={<InicioPortal />} />
                <Route path="empresa" element={<MiEmpresaPortal />} />
                <Route path="facturas" element={<FacturasPortal />} />
                <Route path="perfil" element={<PerfilPortal />} />
              </Route>
            </Route>
          )}

          {/* --- 🔐 RUTAS PRIVADAS --- */}
          {!esCliente && (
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
              <Route path="/documentacion" element={<Documentacion />} />
              <Route path="/comunicaciones" element={<Comunicaciones />} />
              <Route path="/tareas" element={<Tareas />} />
              <Route path="/contabilidad" element={<Contabilidad />} />
              <Route path="/rrhh" element={<RecursosHumanos />} />
              <Route path="/facturacion" element={<Facturacion />} />
              <Route path="/declaraciones" element={<Declaraciones />} />
              <Route path="/operacion-renta" element={<OperacionRenta />} />
              <Route path="/bancos" element={<Bancos />} />
              <Route path="/oficina-virtual-admin" element={<OficinaVirtual />} />

              {/* Administración accesible a todos los roles: el recorte de
                  módulos se hace por usuario en la BD, no rebotando por rol.
                  Antes un Cliente que entraba acá era devuelto al dashboard. */}
              <Route path="/admin">
                <Route index element={<Administracion />} />
                <Route path="usuarios" element={<GestionUsuarios />} />
                <Route path="empresas" element={<GestionEmpresas />} />
              </Route>
            </Route>
          </Route>
          )}

          {/* Un Cliente no tiene la ruta "/": mandarlo ahí lo dejaría girando. */}
          <Route path="*" element={<Navigate to={esCliente ? '/portal' : '/'} replace />} />
        
        </Routes>
      </Suspense>
      <Toaster />
    </>
  );
}

export default App;