// CERRAR LA SESIÓN DEL SII DE VERDAD · 29-09-2026
//
// Los robots cerraban con `misiir.sii.cl/.../cgi_misii_logout`, que solo cierra
// el portal «Mi SII»: la AUTENTICACIÓN (el ingreso con RUT y clave) quedaba viva.
// El robot masivo entra una vez cada 3 facturas, así que a las ~57 facturas había
// ~20 sesiones abiertas y el SII dejó de aceptar el ingreso con:
//   «Usted ha superado el máximo de sesiones autenticadas en el sitio web del SII,
//    sin haber cerrado ninguna de estas sesiones» (código 01.01.116.500.720.27)
// y el lote de septiembre se detuvo en la 58 de 101.
//
// El «Cerrar Sesión» del propio SII (homer.sii.cl, imprimeCerrarSesion) apunta a
// autTermino.cgi del servidor de autenticación. Ese es el que se usa primero;
// el de Mi SII queda de complemento.
export const SII_LOGOUT_AUTENTICACION = 'https://zeusr.sii.cl/cgi_AUT2000/autTermino.cgi';
export const SII_LOGOUT_MI_SII = 'https://misiir.sii.cl/cgi_misii/siu/cgi_misii_logout';

// Devuelve true si el servidor de autenticación respondió al cierre. Nunca lanza:
// quien cierra está saliendo, y un error aquí no debe tapar el error de verdad.
export async function cerrarSesionSii(page, { timeout = 10000 } = {}) {
    if (!page || page.isClosed?.()) return false;
    let cerrada = false;
    try {
        await page.goto(SII_LOGOUT_AUTENTICACION, { waitUntil: 'domcontentloaded', timeout });
        cerrada = true;
    } catch { /* se intenta igual el de Mi SII */ }
    try {
        await page.goto(SII_LOGOUT_MI_SII, { waitUntil: 'domcontentloaded', timeout: Math.min(timeout, 5000) });
    } catch { /* complemento: si falla, no importa */ }
    return cerrada;
}

// El SII rechaza el ingreso porque hay demasiadas sesiones abiertas. Reintentar
// solo abre más: hay que parar y esperar a que venzan.
export const SII_MAXIMO_SESIONES = /m[aá]ximo de sesiones autenticadas|01\.01\.116\.500\.720\.27/i;
export const esMaximoSesionesSii = (texto) => SII_MAXIMO_SESIONES.test(String(texto || ''));
