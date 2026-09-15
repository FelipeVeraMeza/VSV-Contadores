// src/lib/nombrePersona.js
//
// Partir un nombre escrito de corrido en las tres columnas que guarda la base:
// `nombre`, `segundo_nombre` y `apellidos`.
//
// POR QUÉ EXISTE
// El alta de prospectos pedía tres casillas separadas antes de llegar siquiera
// al teléfono. Pedido de Felipe (08-09-2026): «lo primero que hay que poner es
// el nombre en solo un campo, teléfono y mail». Pero la base sigue guardando
// las tres columnas por separado y la detección de duplicados las usa así
// (`nombre && apellidos`), o sea que meter todo en `nombre` apagaría el aviso
// de duplicados por nombre.
//
// LA REGLA
// Convención chilena: los DOS ÚLTIMOS trozos son los apellidos (paterno y
// materno). No es infalible —«Ana de la Fuente» o alguien con tres nombres
// quedan mal repartidos—, y por eso quien lo escribe VE cómo quedó y puede
// corregirlo en las casillas separadas. Adivinar está bien; adivinar en
// silencio, no.
//
// Vive acá y no dentro del modal para que la suite pueda importarla: node:test
// no parsea JSX.

/**
 * @param {string} texto  nombre escrito de corrido
 * @returns {{nombre: string, segundoNombre: string, apellidos: string}}
 */
export const partirNombre = (texto) => {
    const t = String(texto || '').trim().replace(/\s+/g, ' ');
    if (!t) return { nombre: '', segundoNombre: '', apellidos: '' };

    const p = t.split(' ');
    // Un solo trozo: es un nombre de pila. No se inventa un apellido.
    if (p.length === 1) return { nombre: p[0], segundoNombre: '', apellidos: '' };
    // Dos: nombre y un apellido. Suponer que el segundo es "segundo nombre"
    // dejaría a la persona sin apellido, que es el dato con el que se busca.
    if (p.length === 2) return { nombre: p[0], segundoNombre: '', apellidos: p[1] };
    // Tres o más: los dos últimos son los apellidos y lo del medio —haya uno o
    // haya tres— es el segundo nombre.
    return {
        nombre: p[0],
        segundoNombre: p.slice(1, -2).join(' '),
        apellidos: p.slice(-2).join(' '),
    };
};

export default partirNombre;
