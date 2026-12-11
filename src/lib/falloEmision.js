// QUÉ PASÓ CUANDO NO SE PUDO EMITIR · 27-10-2026
// «Error SII» a secas no decía nada. Si el servidor se cae a media emisión,
// Railway responde su propio JSON con `message` y sin `error`; si se corta la
// red ni siquiera hay respuesta. Esto arma un texto que dice qué pasó, si se
// reintentó solo y qué hacer. Lo usan los modales de factura, exenta y notas.

const REVISAR = 'Antes de volver a intentar, revisa en Cobro del Mes (o en el SII) si el documento alcanzó a emitirse.';

/** Para el `catch` de un fetch que no llegó a responder. */
export const falloDeConexion = () => new Error(`Se cortó la conexión con el servidor mientras se emitía. ${REVISAR}`);

/** El texto del error a partir de la respuesta (`data` puede ser null si no era JSON). */
export const textoFalloEmision = (status, data) => {
  // 401 = la sesión no venía o ya no sirve. En /api/dte lo responde
  // `requireSession` ANTES del controlador, así que el robot nunca partió y el
  // documento no se emitió: no hay nada que revisar en el SII. El caso típico
  // (11-12-2026, Matías): se cerró la sesión en otra pestaña, eso borra el
  // almacenamiento del navegador y esta pantalla, que seguía abierta, mandó la
  // petición sin sesión. Antes caía en el texto de abajo, que hablaba de un
  // reinicio a media emisión y asustaba sin motivo.
  if (status === 401) {
    return 'Tu sesión se cerró (por ejemplo, al cerrar sesión en otra pestaña) y el servidor rechazó la petición '
      + 'antes de llegar al SII: la factura NO se emitió. Recarga la página (F5), vuelve a entrar y emítela de nuevo.';
  }
  if (!data?.error) {
    return `El servidor no respondió bien (HTTP ${status}${data?.message ? `: ${data.message}` : ''}). `
      + `Puede haberse reiniciado a media emisión. ${REVISAR}`;
  }
  const intentos = data.intentos > 1 ? ` Se intentó ${data.intentos} veces de forma automática.` : '';
  const enviado = data.enviadoAlSii
    ? ' OJO: el robot ya había enviado el documento al SII cuando falló, así que NO se reintentó para no duplicarlo. Revisa en el SII si quedó emitido antes de volver a emitirlo.'
    : '';
  return `${data.paso ? `En el paso «${data.paso}»: ` : ''}${data.error}${intentos}${enviado}`;
};

/** Lee la respuesta de una emisión: devuelve los datos si salió bien, o lanza con el motivo. */
export const leerRespuestaEmision = async (res) => {
  const data = await res.json().catch(() => null);
  if (!res.ok || data?.ok === false) throw new Error(textoFalloEmision(res.status, data));
  return data;
};
