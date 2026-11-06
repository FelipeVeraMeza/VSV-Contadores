import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './routes/App.jsx';
import '@/index.css';
import { AuthProvider } from '@/hooks/useAuth.jsx';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { recargarPorVersionNueva } from '@/lib/versionNueva';
import { BASE_APP } from '@/lib/rutaApp';

// Vite avisa con este evento cuando no pudo bajar un archivo que la sección
// necesita (típico: se publicó una versión nueva y el viejo ya no existe).
// Ver lib/versionNueva.js.
window.addEventListener('vite:preloadError', (event) => {
  if (recargarPorVersionNueva()) event.preventDefault();
});

// ============================================================================
// CUÁNDO SE VUELVEN A PEDIR LOS DATOS
// ----------------------------------------------------------------------------
// Antes: refetchOnWindowFocus en false y 5 minutos de vigencia. O sea que uno se
// iba al SII, volvía a la pestaña y seguía viendo lo de antes; y aunque cambiara
// de pantalla y regresara, tampoco se volvía a pedir. De ahí la sensación de
// "tengo que actualizar la página para que se note el cambio".
//
// Ahora se refresca solo al volver a la pestaña y al recuperar la conexión. Los
// 30 segundos de vigencia evitan el otro extremo: pedir lo mismo dos veces
// seguidas por cambiar de pantalla y volver.
//
// Una consulta que sea cara puede subir su propio staleTime; esto es el default,
// no una regla.
// ============================================================================
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: true,
      // Se cortó internet y volvió: lo primero es dejar de mostrar datos viejos.
      refetchOnReconnect: true,
      retry: 1,
      staleTime: 1000 * 30,
    },
  },
});

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {/* '/octopus' en producción (ver lib/rutaApp.js). Sin la barra final:
        así también funciona simple-pyme.cl/octopus, sin «/» al final. */}
    <BrowserRouter basename={BASE_APP || '/'}>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
            <App/>
        </AuthProvider>
      </QueryClientProvider>
    </BrowserRouter>
  </React.StrictMode>
);