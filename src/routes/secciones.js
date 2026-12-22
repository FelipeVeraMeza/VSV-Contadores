// ============================================================================
// LAS SECCIONES, Y CÓMO SE ADELANTAN · 22-12-2026
// ----------------------------------------------------------------------------
// Cada sección se baja recién cuando uno entra. Con señal de celular eso era
// medio segundo o más de pantalla vacía en CADA cambio de módulo. Ahora se
// adelantan: las que más se usan, cuando la página ya está quieta; las demás,
// al apoyar el dedo (o el mouse) en el menú, antes de soltar.
//
// App.jsx y el menú usan los MISMOS importadores: así lo adelantado es
// exactamente lo que se va a abrir.
// ============================================================================
export const SECCIONES = {
  dashboard: () => import('../components/Dashboard'),
  CRM: () => import('../components/CRM'),
  oficinaVirtual: () => import('../components/OficinaVirtual.jsx'),
  comunicaciones: () => import('../components/Comunicaciones'),
  tareas: () => import('../components/Tareas.jsx'),
  contabilidad: () => import('../components/Contabilidad'),
  rrhh: () => import('../components/RecursosHumanos'),
  facturacion: () => import('../components/Facturacion'),
  declaraciones: () => import('../components/Declaraciones.jsx'),
  operacionRenta: () => import('../components/OperacionRenta'),
  bancos: () => import('../components/Bancos'),
  admin: () => import('../components/admin/Administracion.jsx'),
  documentacion: () => import('../components/Documentacion'),
  perfil: () => import('../components/ProfileEditor.jsx'),
};

// Mientras se adelanta, un archivo que ya no existe (se publicó otra versión)
// NO recarga la página: nadie pidió nada todavía y podría haber un formulario a
// medio llenar. Se recarga recién cuando la persona entra de verdad.
let adelantando = 0;
export const estaAdelantando = () => adelantando > 0;

const listas = new Set();
export function adelantar(id) {
  const traer = SECCIONES[id];
  if (!traer || listas.has(id)) return;
  listas.add(id);
  adelantando += 1;
  Promise.resolve().then(traer).catch(() => listas.delete(id))
    .finally(() => { setTimeout(() => { adelantando -= 1; }, 0); });
}

/** Las más usadas, de a una y con la página quieta. Con «ahorro de datos» o señal mala, no. */
export function adelantarEnCalma(ids) {
  const red = typeof navigator !== 'undefined' ? navigator.connection : null;
  if (red?.saveData || /(^|-)2g$/.test(red?.effectiveType || '')) return () => {};
  let vivo = true; let id;
  const cola = ids.filter((x) => SECCIONES[x] && !listas.has(x));
  const enCalma = window.requestIdleCallback || ((f) => setTimeout(f, 200));
  const paso = () => {
    if (!vivo || !cola.length) return;
    adelantar(cola.shift());
    id = setTimeout(() => enCalma(paso), 900);
  };
  id = setTimeout(() => enCalma(paso), 2500);
  return () => { vivo = false; clearTimeout(id); };
}
