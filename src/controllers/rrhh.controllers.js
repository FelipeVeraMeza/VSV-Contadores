// ============================================================================
// RRHH · LO QUE QUEDÓ DE UNA MAQUETA
// ----------------------------------------------------------------------------
// OJO CON EL NOMBRE DEL ARCHIVO: el módulo de RRHH SÍ FUNCIONA, pero no vive
// acá. Lo real está en:
//
//     remuneraciones.controllers.js   métricas, trabajadores, parámetros,
//                                     liquidaciones, centralización
//     asistencia.controllers.js       asistencia
//
// Este archivo era una maqueta anterior. De sus ocho funciones, SEIS no estaban
// montadas en ninguna ruta —código muerto— y las dos que sí lo estaban
// devolvían datos inventados.
//
// LO QUE DEVOLVÍA `getEmployees` (hasta el 10-09-2026)
//
//     Carlos Pérez      12.345.678-9   Analista Contable
//     Ana María Silva   15.987.654-3   Desarrollador Senior
//
// PERSONAS QUE NO EXISTEN, CON RUT. Y siempre las mismas, para cualquier
// empresa: el `empresaId` se recibía y se ignoraba.
//
// POR QUÉ ESTO ERA PEOR QUE UN NÚMERO INVENTADO
// El mismo módulo se contradecía consigo mismo. Medido el 10-09-2026 contra la
// base real:
//
//     /rrhh/metrics      (el de verdad)  ->  0 empleados, $0 de masa salarial
//     /rrhh/empleados    (este)          ->  Carlos Pérez, Ana María Silva
//
// Una pantalla decía que no hay nadie contratado y la otra listaba dos
// personas con nombre y RUT. Cualquiera de las dos que se creyera, era la
// equivocada.
//
// POR QUÉ 501 Y NO BORRAR EL ARCHIVO
// Las rutas siguen registradas y el frontend las llama. Un 404 lo leería como
// un error de red o de permisos; 501 «Not Implemented» dice lo que pasa de
// verdad —la funcionalidad no está construida— y la pantalla puede mostrar
// «en desarrollo» en vez de una lista vacía que parezca un fallo.
//
// CUANDO SE CONSTRUYA
// La lista de trabajadores real ya existe: `GET /rrhh/trabajadores`, que lee
// `rem_trabajador`. Lo más probable es que estas dos rutas sobren y haya que
// apuntar la pantalla a las que sí funcionan, en vez de rellenar estas.
// ============================================================================

const NO_IMPLEMENTADO = {
    success: false,
    implementado: false,
    message: 'Esta parte de RRHH todavía no está construida. Los datos que ' +
             'mostraba antes eran de ejemplo y se retiraron. La lista real de ' +
             'trabajadores está en el módulo de Remuneraciones.',
};

const sinImplementar = (_req, res) => res.status(501).json(NO_IMPLEMENTADO);

export const getEmployees = sinImplementar;
export const getDocuments = sinImplementar;
