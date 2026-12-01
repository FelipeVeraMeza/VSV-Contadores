// ============================================================================
// QUÉ CLAVE SE ACEPTA · 01-12-2026
// ----------------------------------------------------------------------------
// Antes la única regla era «mínimo 8 caracteres», y cada pantalla la repetía a
// su manera: «12345678», «password1» o el propio RUT (con el que se entra)
// pasaban. Esta es la regla ÚNICA, la usan el servidor (crear usuario, editarlo,
// Mi perfil, restablecer, activar cuenta) y las pantallas (para avisar antes de
// enviar y dibujar el medidor). Si cambia, cambia en todos lados a la vez.
//
// No exige símbolos ni mayúsculas a la fuerza: con largo y sin claves obvias se
// gana más que obligando a «Clave1!» (NIST SP 800-63B).
// ============================================================================

export const LARGO_MINIMO = 8;
export const LARGO_MAXIMO = 128;

// Las que más se prueban en ataques y las propias del negocio.
const COMUNES = new Set([
    '12345678', '123456789', '1234567890', '87654321', '11111111', '00000000',
    'password', 'password1', 'contraseña', 'contrasena', 'qwerty123', 'qwertyui',
    'abc12345', 'abcd1234', 'asdf1234', 'iloveyou', 'admin123', 'administrador',
    'bienvenido', 'bienvenido1', 'chile123', 'chile2026', 'simplepyme', 'simplepyme1',
    'simple123', 'octopus1', 'octopus123', 'vsvcontadores', 'contador1', 'clave123',
    'clave1234', 'cambiar1', 'cambiar123', 'temporal1', 'temporal123',
]);

const soloDigitos = (s) => String(s || '').replace(/[^0-9kK]/g, '').toLowerCase();

/**
 * Lo que le falta a una clave para ser aceptada. Vacío = se acepta.
 * @param {string} clave
 * @param {{ rut?: string, nombre?: string, email?: string }} [datos] de la cuenta, para que no se use como clave
 * @returns {string[]} frases cortas, en el orden en que conviene arreglarlas
 */
export function problemasDeClave(clave, datos = {}) {
    const c = typeof clave === 'string' ? clave : '';
    const p = [];
    if (c.length < LARGO_MINIMO) p.push(`Mínimo ${LARGO_MINIMO} caracteres (le faltan ${LARGO_MINIMO - c.length}).`);
    if (c.length > LARGO_MAXIMO) p.push(`Máximo ${LARGO_MAXIMO} caracteres.`);
    if (!c) return p;
    if (!/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/.test(c) || !/[0-9]/.test(c)) p.push('Combina letras y números.');
    const baja = c.toLowerCase();
    if (COMUNES.has(baja) || /^(.)\1+$/.test(c)) p.push('Es una clave demasiado conocida.');
    const cuerpoRut = soloDigitos(datos.rut).replace(/k$/, '');
    if (cuerpoRut.length >= 7 && soloDigitos(c).includes(cuerpoRut.slice(0, -1))) p.push('No uses tu RUT.');
    const usuarioCorreo = String(datos.email || '').toLowerCase().split('@')[0];
    if (usuarioCorreo.length >= 4 && baja.includes(usuarioCorreo)) p.push('No uses tu correo.');
    const palabras = String(datos.nombre || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/\s+/).filter((w) => w.length >= 4);
    const sinTildes = baja.normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (palabras.some((w) => sinTildes.includes(w)) && c.length < 14) p.push('No uses tu nombre (o hazla más larga).');
    return p;
}

/** true si la clave se acepta. */
export const claveAceptable = (clave, datos) => problemasDeClave(clave, datos).length === 0;

/**
 * Fuerza para el medidor: 0 (no se acepta) a 4 (muy buena).
 * @returns {{ nivel: 0|1|2|3|4, texto: string }}
 */
export function fuerzaDeClave(clave, datos) {
    const c = typeof clave === 'string' ? clave : '';
    if (!c) return { nivel: 0, texto: '' };
    if (!claveAceptable(c, datos)) return { nivel: 0, texto: 'No sirve todavía' };
    let puntos = 1;
    if (c.length >= 12) puntos++;
    if (c.length >= 16) puntos++;
    if (/[^A-Za-z0-9]/.test(c) || (/[a-z]/.test(c) && /[A-Z]/.test(c))) puntos++;
    const nivel = Math.min(4, puntos);
    return { nivel, texto: ['', 'Aceptable', 'Buena', 'Muy buena', 'Excelente'][nivel] };
}
