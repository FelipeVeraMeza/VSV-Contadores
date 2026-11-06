const IP_PUBLICA = 'vsv-contadores-production-b077.up.railway.app';

// VITE_API_LOCAL=1 al levantar Vite apunta el frontend a un backend local
// (05-11-2026, para probar la oficina virtual en localhost sin tocar este
// archivo). Sin la variable, y siempre en el build de Vercel, va a Railway.
// En Node (el backend importa FRONTEND_URL de aquí) import.meta.env no existe.
const API_LOCAL = import.meta.env?.VITE_API_LOCAL === '1';
export const API_BASE_URL = API_LOCAL ? 'http://localhost:4000/api' : `https://${IP_PUBLICA}/api`;
// Dónde vive la app (06-11-2026): simple-pyme.cl/octopus, en Vercel, junto al
// sitio de marketing (ver vercel.json y scripts/armar-sitio.mjs). Los enlaces
// viejos a vsv-contadores.vercel.app redirigen aquí. Es la base de TODOS
// los enlaces que manda el backend (correos, Flow, avisos): lleva la ruta
// /octopus y NO termina en «/». Si Railway define FRONTEND_URL, manda esa.
export const FRONTEND_URL = `https://simple-pyme.cl/octopus`;
export const RUT_EMPRESA_LOCAL = '78306207-0';


export const IVA_RATE = 0.19;