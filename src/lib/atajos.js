// ============================================================================
// LO QUE SE PUEDE HACER DESDE EL INICIO · 21-12-2026
// ----------------------------------------------------------------------------
// Una sola lista para los atajos y para el buscador. Cada acción dice a dónde
// lleva y qué módulo pide: a nadie se le ofrece una pantalla que no puede abrir
// (el candado de verdad sigue siendo del servidor).
// Puro, para probarlo: qa/casos/dashboard-inicio.test.mjs.
// ============================================================================

// `modulo`: la bandera de user.modulos. `otras`: palabras con que la gente lo busca.
export const ACCIONES = [
  { id: 'factura',       nombre: 'Emitir factura',         icono: 'factura',    ruta: '/facturacion?sub=emision',               modulo: 'puedeVerFacturacion',    otras: 'dte boleta nota credito exenta facturar' },
  { id: 'cobranza',      nombre: 'Cobranza',               icono: 'cobranza',   ruta: '/facturacion?sub=cobranza',              modulo: 'puedeVerFacturacion',    otras: 'cobrar cobro del mes pagos deuda envio de facturas marcar pagada facturacion mensual facturar el mes masiva' },
  { id: 'vencidas',      nombre: 'Facturas vencidas',      icono: 'vencidas',   ruta: '/facturacion?sub=cobranza&filtro=VENCIDOS', modulo: 'puedeVerFacturacion', otras: 'morosos atrasados deuda recordatorio' },
  { id: 'pagos',         nombre: 'Aprobar pagos',          icono: 'banco',      ruta: '/bancos#pagos',                          modulo: 'puedeVerFacturacion',    otras: 'flow conciliar conciliacion transferencias banco' },
  { id: 'documentos',    nombre: 'Historial de documentos', icono: 'documento', ruta: '/facturacion?sub=documentos',            modulo: 'puedeVerFacturacion',    otras: 'dte emitidos pdf buscar factura' },
  { id: 'cliente',       nombre: 'Clientes',               icono: 'cliente',    ruta: '/CRM?sub=list',                          modulo: 'puedeVerCrm',            otras: 'empresas cartera crm ficha' },
  { id: 'prospectos',    nombre: 'Prospectos',             icono: 'prospecto',  ruta: '/CRM?sub=prospectos',                    modulo: 'puedeVerCrm',            otras: 'ventas embudo nuevos leads' },
  { id: 'tarea',         nombre: 'Nueva tarea',            icono: 'tarea',      ruta: '/tareas?sub=mias&nueva=1',               modulo: 'puedeVerCrm',            otras: 'ticket pendiente crear' },
  { id: 'mis_tareas',    nombre: 'Mis tareas',             icono: 'tareas',     ruta: '/tareas?sub=mias',                       modulo: 'puedeVerCrm',            otras: 'tickets pendientes' },
  { id: 'correo',        nombre: 'Correo',                 icono: 'correo',     ruta: '/comunicaciones?sub=correo',             modulo: 'puedeVerCrm',            otras: 'email mandar escribir masivo' },
  { id: 'whatsapp',      nombre: 'WhatsApp',               icono: 'whatsapp',   ruta: '/comunicaciones?sub=whatsapp',           modulo: 'puedeVerCrm',            otras: 'wsp mensaje chat qr' },
  { id: 'reuniones',     nombre: 'Reuniones',              icono: 'reunion',    ruta: '/comunicaciones?sub=reuniones',          modulo: 'puedeVerCrm',            otras: 'agenda video llamada calendario' },
  { id: 'f29',           nombre: 'IVA y F29',              icono: 'impuesto',   ruta: '/declaraciones?sub=iva',                 modulo: 'puedeVerContabilidad',   otras: 'declaracion impuestos mensual sii' },
  { id: 'previred',      nombre: 'Previred',               icono: 'previred',   ruta: '/declaraciones?sub=previred',            modulo: 'puedeVerRrhh',           otras: 'cotizaciones sueldos' },
  { id: 'renta',         nombre: 'Operación Renta',        icono: 'renta',      ruta: '/operacion-renta?sub=clientes',          modulo: 'puedeVerOperacionRenta', otras: 'f22 formulario devolucion' },
  { id: 'liquidaciones', nombre: 'Liquidaciones',          icono: 'personas',   ruta: '/rrhh?sub=liquidaciones',                modulo: 'puedeVerRrhh',           otras: 'sueldos remuneraciones trabajadores nomina' },
  { id: 'compras',       nombre: 'Compras',                icono: 'compras',    ruta: '/contabilidad?sub=compras',              modulo: 'puedeVerContabilidad',   otras: 'libro proveedores recibidas' },
  { id: 'ventas',        nombre: 'Ventas',                 icono: 'ventas',     ruta: '/contabilidad?sub=ventas',               modulo: 'puedeVerContabilidad',   otras: 'libro emitidas' },
  { id: 'comprobantes',  nombre: 'Comprobantes',           icono: 'libro',      ruta: '/contabilidad?sub=comprobantes',         modulo: 'puedeVerContabilidad',   otras: 'asientos contables' },
  { id: 'gastos',        nombre: 'Gastos menores',         icono: 'gasto',      ruta: '/contabilidad?sub=gastos-menores',       modulo: 'puedeVerContabilidad',   otras: 'rendicion caja chica' },
  { id: 'oficinas',      nombre: 'Contratos de oficina virtual', icono: 'oficina', ruta: '/oficina-virtual-admin?sub=contratos', modulo: 'puedeVerCrm',            otras: 'renovar vencidos ov' },
  { id: 'admin',         nombre: 'Administración',         icono: 'admin',      ruta: '/admin',                                 modulo: 'puedeVerAdmin',          otras: 'usuarios permisos configuracion' },
  { id: 'ayuda',         nombre: 'Documentación',          icono: 'libro',      ruta: '/documentacion',                         modulo: null,                     otras: 'ayuda como funciona manual' },
];

export const MAX_ATAJOS = 8;
// Lo que más se usa en la oficina. Cada persona lo cambia con «Personalizar».
const POR_DEFECTO = ['factura', 'vencidas', 'pagos', 'cliente', 'tarea', 'whatsapp', 'f29', 'renta'];

/** Sin tildes ni mayúsculas: «operacion» encuentra «Operación». */
export const plano = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Las acciones que esta persona puede abrir. Sin módulos configurados, todas (igual que el menú). */
export const accionesDe = (user) => ACCIONES.filter((a) => !a.modulo || !user?.modulos || user.modulos[a.modulo] !== false);

/** Sus atajos: los que eligió (si siguen existiendo y puede abrirlos) o los de siempre. */
export const atajosDe = (user, guardados = null) => {
  const puede = new Map(accionesDe(user).map((a) => [a.id, a]));
  const elegidos = Array.isArray(guardados) ? [...new Set(guardados)].filter((id) => puede.has(id)) : null;
  // Una lista vacía elegida a propósito se respeta; una que quedó vacía por permisos, no.
  const ids = elegidos && (elegidos.length || !guardados.length) ? elegidos
    : [...POR_DEFECTO, ...puede.keys()].filter((id, i, l) => puede.has(id) && l.indexOf(id) === i);
  return ids.slice(0, MAX_ATAJOS).map((id) => puede.get(id));
};

/** Todas las palabras escritas tienen que aparecer. Primero lo que empieza igual. */
export const buscarAcciones = (acciones, texto) => {
  const q = plano(texto);
  if (!q) return [];
  const palabras = q.split(/\s+/);
  return acciones
    .map((a) => { const n = plano(a.nombre); const todo = `${n} ${plano(a.otras)}`; return palabras.every((p) => todo.includes(p)) ? { a, peso: n.startsWith(q) ? 0 : n.includes(q) ? 1 : 2 } : null; })
    .filter(Boolean).sort((x, y) => x.peso - y.peso).map((x) => x.a);
};

/** Por nombre o por RUT (sin puntos ni guion). */
export const buscarEmpresas = (empresas, texto, max = 5) => {
  const q = plano(texto);
  if (q.length < 2) return [];
  const palabras = q.split(/\s+/);
  const rut = /^[0-9.\-\sk]+$/.test(q) ? q.replace(/[^0-9k]/g, '') : '';
  return (empresas || [])
    .map((e) => {
      const n = plano(e.razonSocial);
      if (palabras.every((p) => n.includes(p))) return { e, peso: n.startsWith(q) ? 0 : 1 };
      if (rut.length >= 3 && plano(e.rut).replace(/[^0-9k]/g, '').includes(rut)) return { e, peso: 2 };
      return null;
    })
    .filter(Boolean).sort((x, y) => x.peso - y.peso || x.e.razonSocial.localeCompare(y.e.razonSocial, 'es')).slice(0, max).map((x) => x.e);
};

/** «1797», «N° 1797» o «factura 1797» → '1797'. Un RUT no es un folio. */
export const folioEscrito = (texto) => String(texto || '').trim().match(/^(?:factura\s*)?(?:n[°ºo.]*\s*)?(\d{3,7})$/i)?.[1] || null;

/** Lo que se dejó para mañana: solo vale para ese día. */
export const sinPospuestos = (pendientes, pospuestos, hoy) => {
  const fuera = pospuestos?.dia === hoy && Array.isArray(pospuestos.claves) ? new Set(pospuestos.claves) : new Set();
  return { ver: (pendientes || []).filter((p) => !fuera.has(p.clave)), ocultos: (pendientes || []).filter((p) => fuera.has(p.clave)) };
};
