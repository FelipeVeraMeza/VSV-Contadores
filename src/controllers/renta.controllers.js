// ============================================================================
// OPERACIÓN RENTA · SIN IMPLEMENTAR
// ----------------------------------------------------------------------------
// ESTE MÓDULO NO ESTÁ CONSTRUIDO. Estas rutas responden 501 a propósito.
//
// LO QUE HABÍA ANTES (hasta el 10-09-2026)
// Cinco endpoints que devolvían 200 con números escritos a mano, IGNORANDO el
// `empresaId` que se les pasaba. La misma respuesta para cualquier cliente:
//
//     cumplimiento     "Al día"
//     regimen          "Propyme General (14 D3)"
//     rliFinal         $89.500.000
//     totalAPagar      $3.250.000
//     socios           "Socio Principal", RUT 12.345.678-9
//     alerts           "Balance Cuadrado · No se detectan diferencias"
//
// POR QUÉ SE QUITÓ
// Un módulo vacío no engaña a nadie. Uno que AFIRMA que la empresa está al día,
// que el balance cuadra y que debe pagar $3.250.000 sí: alguien puede decidir
// mirando eso. Es el peor tipo de error, porque no se ve —la pantalla funciona,
// los números son verosímiles, y nadie sospecha de un dato que se ve bien.
//
// Con 0 consultas a la base, ninguna de esas afirmaciones podía ser cierta más
// que por casualidad.
//
// POR QUÉ 501 Y NO 404
// 404 dice «esto no existe» y quien lo lea buscará el error en otra parte.
// 501 «Not Implemented» dice la verdad: la ruta existe, el módulo está previsto,
// y todavía no se construyó. El frontend puede distinguir ese caso y mostrar
// «en desarrollo» en vez de un error.
//
// CUANDO SE CONSTRUYA
// Cada una de estas funciones tiene que salir de la base: los datos están en
// `comprobantes`, `documentos_emitidos` y `documentos_recibidos`. Mientras eso
// no exista, es mejor no mostrar nada que mostrar algo inventado.
// ============================================================================

const NO_IMPLEMENTADO = {
    success: false,
    implementado: false,
    message: 'El módulo de Operación Renta todavía no está construido. ' +
             'Los datos que mostraba antes eran de ejemplo y se retiraron para ' +
             'que nadie tomara decisiones con ellos.',
};

const sinImplementar = (_req, res) => res.status(501).json(NO_IMPLEMENTADO);

export const getRentaMetrics      = sinImplementar;
export const getAnalisisRenta     = sinImplementar;
export const getCalculoImpuestos  = sinImplementar;
export const getAnalisisSocios    = sinImplementar;
export const getDeclaracionesRenta = sinImplementar;
