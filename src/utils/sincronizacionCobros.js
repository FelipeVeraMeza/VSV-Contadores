// ============================================================================
// SINCRONIZACIÓN AUTOMÁTICA DE COBROS · que una nota de crédito se note sola
// ----------------------------------------------------------------------------
// EL PEDIDO
// «Se hizo una nota de crédito de Calderón SPA, está pendiente de pago, entonces
// no debería salir vencida. Si se hace una nota de crédito debería quedar
// anulada, como en el SII: esa factura en el SII queda bien, pero en la página
// no.»
//
// EL DIAGNÓSTICO (09-09-2026)
// La lógica para anular por nota de crédito YA EXISTÍA y está bien escrita
// (`sincronizarAnulaciones`, en cobros.controllers.js). El problema es que solo
// corría cuando alguien apretaba un botón: dos endpoints la llamaban, y nada
// más. Si nadie los usa, la nota de crédito no se entera nunca.
//
// Medido ese día: TRES cobros con nota de crédito emitida seguían sin anular,
// por $150.000 que el sistema creía cobrables y no lo eran. El de Calderón
// —factura 1472, nota 127 del 08-09— llevaba un día así y salía como vencido.
//
// Es el mismo patrón que las reuniones que no se cerraban solas: buen código
// que nadie ejecuta.
//
// POR QUÉ UN BARRIDO Y NO UN DISPARADOR AL EMITIR LA NOTA
// Las notas de crédito no siempre nacen acá: se emiten en el facturador y
// llegan a `documentos_emitidos` por sincronización con el SII. No hay un
// momento del código donde «se crea una nota» que sirva de gancho fiable. Un
// barrido periódico las agarra vengan de donde vengan.
//
// LA FUNCIÓN QUE SE LLAMA ES LA MISMA QUE USA EL BOTÓN. No se duplica la
// lógica: si mañana cambia la regla de anulación, cambia en un solo lugar y
// tanto el botón como el barrido la respetan.
// ============================================================================
import { sincronizarAnulaciones } from '../controllers/cobros.controllers.js';

// Cada media hora. Una nota de crédito no es urgente al minuto —lo que importa
// es que no pasen días—, y el barrido recorre todos los cobros de todas las
// organizaciones: no conviene hacerlo cada cinco minutos.
const CADA_MS = 30 * 60 * 1000;

let temporizador = null;

/**
 * Arranca el barrido. Se llama una vez, desde el arranque del servidor.
 *
 * La primera pasada es inmediata a propósito: lo que quedó sin aplicar mientras
 * el servidor estuvo abajo se corrige al arrancar, no media hora después.
 *
 * Va sin `organizacionId`: el barrido es del sistema, no de una sesión, así que
 * cubre todas las organizaciones. La función acepta null justamente para eso.
 */
export function iniciarSincronizacionCobros() {
    if (temporizador) return;

    const pasada = async () => {
        try {
            const anulados = await sincronizarAnulaciones(null);
            if (anulados) {
                console.log(`🧾 ${anulados} cobro(s) actualizados por nota de crédito.`);
            }
        } catch (e) {
            // Que falle no puede tumbar el servidor: es mantenimiento, no parte
            // de ninguna petición.
            console.error('⚠️  No se pudieron sincronizar las notas de crédito:', e.message);
        }
    };

    pasada();
    temporizador = setInterval(pasada, CADA_MS);
    temporizador.unref?.();
}

export function detenerSincronizacionCobros() {
    if (temporizador) { clearInterval(temporizador); temporizador = null; }
}
