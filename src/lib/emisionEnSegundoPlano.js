// =====================================================================
// LA FACTURA SE EMITE EN SEGUNDO PLANO · 11-12-2026
// ---------------------------------------------------------------------
// Antes, al emitir una factura, el cuadro se tapaba entero con «Emitiendo la
// factura… No cierres esta ventana» y había que quedarse mirando hasta minuto
// y medio. Matías (11-12): «debería indicar una barra en la sección de atrás
// que va haciendo, para poder cambiar la página», y «falta un botón de
// cancelar».
//
// Por eso la emisión vive ACÁ y no dentro del cuadro: el cuadro le pasa los
// datos y se cierra; esto hace la petición, pregunta el avance y guarda el
// resultado. La barra (BarraEmisionEnCurso) lo muestra en cualquier página.
// Cambiar de página dentro de Octopus no corta nada. Recargar o cerrar la
// pestaña sí deja la pantalla sin la respuesta (el robot sigue en el servidor),
// así que se pide confirmación antes.
//
// Una sola factura a la vez: el robot del SII no admite dos con la misma cuenta.
// =====================================================================
import * as apiDTE from "@/services/apiDTE.js";
import { falloDeConexion, textoFalloEmision } from "@/lib/falloEmision";

// fase: 'emitiendo' | 'lista' | 'error' | 'cancelada'  (null = no hay nada)
let estado = null;
const oyentes = new Set();

const publicar = (cambios) => {
  estado = cambios === null ? null : { ...(estado || {}), ...cambios };
  oyentes.forEach((f) => f());
};

export const suscribirEmision = (f) => { oyentes.add(f); return () => oyentes.delete(f); };
export const leerEmision = () => estado;
export const hayEmisionEnCurso = () => estado?.fase === 'emitiendo';

const avisarAntesDeSalir = (e) => { e.preventDefault(); e.returnValue = ''; };

/**
 * Lanza la emisión y vuelve al tiro. `etiqueta` es la razón social (para la
 * barra) y `conPago` dice si se pidió marcarla pagada (para el resultado).
 * Devuelve false si ya hay otra en curso.
 */
export function emitirEnSegundoPlano({ payload, etiqueta, conPago }) {
  if (hayEmisionEnCurso()) return false;

  publicar(null);
  publicar({
    fase: 'emitiendo', etiqueta, conPago: !!conPago, iniciado: Date.now(),
    avance: { numero: 0, total: 12, paso: 'Preparando…' },
    cancelando: false, resultado: null, error: null,
  });
  window.addEventListener('beforeunload', avisarAntesDeSalir);

  const consulta = setInterval(async () => {
    try {
      const r = await apiDTE.getProgresoManual();
      const d = await r.json();
      if (estado?.fase === 'emitiendo' && d && typeof d.numero === 'number') publicar({ avance: d });
    } catch { /* si no responde, queda el último paso conocido */ }
  }, 1500);

  (async () => {
    try {
      let res;
      try { res = await apiDTE.emitirManual(payload); } catch { throw falloDeConexion(); }
      const data = await res.json().catch(() => null);
      if (data?.cancelada) {
        publicar({ fase: 'cancelada', error: data.error });
      } else if (!res.ok || data?.ok === false) {
        throw new Error(textoFalloEmision(res.status, data));
      } else {
        publicar({
          fase: 'lista',
          resultado: {
            folio: data.folio,
            // `conciliada` (11-12-2026): quedó ligada al abono de la cartola.
            pago: conPago ? { pagada: data.pagada === true, conciliada: data.conciliada === true, aviso: data.avisoPago || null } : null,
            plan: data.plan || data.avisoPlan ? { ...(data.plan || {}), aviso: data.avisoPlan || data.plan?.aviso || null } : null,
          },
        });
      }
    } catch (err) {
      publicar({ fase: 'error', error: err.message });
    } finally {
      clearInterval(consulta);
      window.removeEventListener('beforeunload', avisarAntesDeSalir);
    }
  })();

  return true;
}

/** Pide cancelar. Devuelve el mensaje del servidor (o lanza con el motivo). */
export async function cancelarEmision() {
  if (!hayEmisionEnCurso()) return;
  publicar({ cancelando: true });
  const res = await apiDTE.cancelarManual();
  const d = await res.json().catch(() => ({}));
  if (!res.ok) {
    publicar({ cancelando: false });
    throw new Error(d.message || `No se pudo cancelar (HTTP ${res.status}).`);
  }
  return d.message;
}

/** Cierra el aviso final (lista, error o cancelada). */
export const cerrarAvisoEmision = () => { if (!hayEmisionEnCurso()) publicar(null); };
