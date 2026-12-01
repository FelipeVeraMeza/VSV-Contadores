// LÓGICA PURA DE ADMINISTRACIÓN (usuarios y empresas) · 19-10-2026
// Felipe: «se ve asqueroso, arreglemos todo». Las pantallas se rehicieron en
// formato tabla + panel lateral; lo que decide qué mostrar y qué se puede
// guardar vive acá para probarlo sin navegador (qa/casos/administracion.test.mjs).
import { cleanRut, validateRut } from './rut.js';
import { problemasDeClave } from './politicaClave.js';
import { sumarDias } from './hoyChile.js';

export const MODULOS = [
  { id: 'crm', nombre: 'CRM y comunicaciones' },
  { id: 'facturacion', nombre: 'Facturación' },
  { id: 'contabilidad', nombre: 'Contabilidad' },
  { id: 'rrhh', nombre: 'Recursos humanos' },
  { id: 'operacionRenta', nombre: 'Operación renta' },
  { id: 'admin', nombre: 'Administración' },
];

export const ROLES = [
  { id: 'Administrador', ayuda: 'Ve y configura todo, incluidos usuarios y empresas.' },
  { id: 'Consultor', ayuda: 'Trabaja con los clientes en los módulos que tenga habilitados.' },
  { id: 'Cliente', ayuda: 'Acceso de un cliente a sus propias empresas.' },
];

/** Sin fila en admin_modulos (null) = ve todo, igual que el servidor. */
export const modulosCompletos = (modulos) =>
  Object.fromEntries(MODULOS.map((m) => [m.id, modulos ? modulos[m.id] !== false : true]));

/** «Todos», «Ninguno» o «4 de 6». */
export const resumenModulos = (modulos) => {
  const m = modulosCompletos(modulos);
  const n = MODULOS.filter((x) => m[x.id]).length;
  if (n === MODULOS.length) return 'Todos';
  if (n === 0) return 'Ninguno';
  return `${n} de ${MODULOS.length}`;
};

/**
 * Último acceso en palabras: «hoy 15:19», «ayer 09:02», «15-10-2026» o
 * «Nunca». `hoy` es 'AAAA-MM-DD' en hora de Chile.
 */
export const textoAcceso = (iso, hoy) => {
  if (!iso) return 'Nunca';
  const f = new Date(iso);
  if (Number.isNaN(f.getTime())) return 'Nunca';
  const dia = f.toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
  const hora = f.toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hour12: false });
  if (dia === hoy) return `hoy ${hora}`;
  if (dia === sumarDias(hoy, -1)) return `ayer ${hora}`;
  return dia.split('-').reverse().join('-');
};

/** Cómo se lee el alcance de empresas de un usuario en la tabla. */
export const textoEmpresas = (u) => {
  const n = Array.isArray(u?.assignedCompanies) ? u.assignedCompanies.length : 0;
  if (!u?.veSoloEmpresasAsignadas) return { texto: 'Todas', detalle: n ? `${n} asignadas` : 'ninguna asignada' };
  return { texto: n === 1 ? '1 empresa' : `${n} empresas`, detalle: 'solo las asignadas', alerta: n === 0 };
};

const CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const vacio = (v) => v === null || v === undefined || String(v).trim() === '';

/**
 * Uno o varios correos separados por «;», «,» o espacios: así los guarda el
 * CRM (A&L SOLUCIONES tiene dos). Con la regla de un solo correo, esas
 * empresas no se podían guardar desde Administración (19-10-2026).
 */
export const correosValidos = (texto) => {
  const partes = String(texto || '').split(/[;,\s]+/).filter(Boolean);
  return partes.length > 0 && partes.every((c) => CORREO.test(c));
};

/** Errores del formulario de usuario: { campo: mensaje }. Vacío = se puede guardar. */
export const validarUsuario = (f, esNuevo) => {
  const e = {};
  if (vacio(f?.nombre) || String(f.nombre).trim().length < 3) e.nombre = 'Mínimo 3 caracteres.';
  if (!validateRut(f?.rut || '')) e.rut = 'RUT no válido.';
  if (!CORREO.test(String(f?.email || '').trim())) e.email = 'Correo no válido.';
  const clave = String(f?.clave || '');
  // La misma regla que aplica el servidor (01-12-2026). Un usuario nuevo por
  // invitación no lleva clave: la elige él desde el correo.
  const debeTenerClave = esNuevo && !f?.invitar;
  if (debeTenerClave || clave) {
    const p = problemasDeClave(clave, { rut: f?.rut, nombre: f?.nombre, email: f?.email });
    if (p.length) e.clave = p.join(' ');
  }
  if (!ROLES.some((r) => r.id === f?.rol)) e.rol = 'Elige un rol.';
  return e;
};

/**
 * Errores del formulario de empresa. Desde el 19-10-2026 solo razón social y
 * RUT son obligatorios (decisión de Felipe); lo demás se valida si se escribe.
 */
export const validarEmpresa = (f, esNueva) => {
  const e = {};
  const rs = String(f?.razonSocial || '').trim();
  if (rs.length < 3) e.razonSocial = 'Mínimo 3 caracteres.';
  if (rs.length > 200) e.razonSocial = 'Máximo 200 caracteres.';
  if (!validateRut(f?.rut || '')) e.rut = 'RUT no válido.';
  if (!vacio(f?.emailCorporativo) && !correosValidos(f.emailCorporativo)) e.emailCorporativo = 'Correo no válido (varios: sepáralos con «;»).';
  if (!vacio(f?.siiEmail) && !correosValidos(f.siiEmail)) e.siiEmail = 'Correo no válido (varios: sepáralos con «;»).';
  if (!vacio(f?.rutRep) && !validateRut(f.rutRep)) e.rutRep = 'RUT no válido.';
  if (!vacio(f?.siiRut) && !validateRut(f.siiRut)) e.siiRut = 'RUT no válido.';
  const tel = String(f?.telefono || '').replace(/\D/g, '');
  if (tel && (tel.length < 8 || tel.length > 12)) e.telefono = 'Entre 8 y 12 dígitos.';
  for (const k of ['siiPassword', 'webPassword']) {
    if (!vacio(f?.[k]) && String(f[k]).trim().length < 4) e[k] = 'Mínimo 4 caracteres.';
  }
  return e;
};

/** Lo que le falta a una empresa, en palabras (para el detalle y la tabla). */
export const faltantesEmpresa = (f) => [
  vacio(f?.giro) && 'giro',
  vacio(f?.emailCorporativo) && 'correo',
  vacio(f?.direccion) && 'dirección',
  f && f.webClaveGuardada === false && 'clave SII de la empresa',
].filter(Boolean);

/** El cuerpo que se manda al guardar una empresa: claves solo si se escribieron. */
export const cuerpoEmpresa = (f) => {
  const limpio = (v) => (vacio(v) ? '' : String(v).trim());
  const tel = String(f?.telefono || '').replace(/\D/g, '');
  const cuerpo = {
    razonSocial: limpio(f.razonSocial),
    rut: cleanRut(f.rut || ''),
    giro: limpio(f.giro),
    regimenTributario: limpio(f.regimenTributario),
    emailCorporativo: limpio(f.emailCorporativo).toLowerCase(),
    telefonoCorporativo: tel ? `${f.prefijo || '+56'} ${tel}` : '',
    direccion: limpio(f.direccion),
    comuna: limpio(f.comuna),
    ciudad: limpio(f.ciudad),
    nombreRep: limpio(f.nombreRep),
    rutRep: vacio(f.rutRep) ? '' : cleanRut(f.rutRep),
    siiRut: vacio(f.siiRut) ? '' : cleanRut(f.siiRut),
    siiEmail: limpio(f.siiEmail).toLowerCase(),
    activo: f.activo !== false,
  };
  if (!vacio(f.siiPassword)) cuerpo.siiPassword = String(f.siiPassword).trim();
  if (!vacio(f.webPassword)) cuerpo.webPassword = String(f.webPassword).trim();
  if (f.id) cuerpo.id = f.id;
  return cuerpo;
};

/**
 * '+56 912345678' → { prefijo: '+56', telefono: '912345678' }.
 * 159 de 165 teléfonos guardados (19-10-2026) son «56 9 7373 5745», sin «+»:
 * ese 56 es el código de país. Sin reconocerlo, al guardar quedaba
 * «+56 56973735745».
 */
export const separarTelefono = (t) => {
  const s = String(t || '').trim();
  const m = s.match(/^(\+\d{1,3})\s*(.*)$/);
  if (m) return { prefijo: m[1], telefono: m[2].replace(/\D/g, '') };
  const d = s.replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('56')) return { prefijo: '+56', telefono: d.slice(2) };
  return { prefijo: '+56', telefono: d };
};
