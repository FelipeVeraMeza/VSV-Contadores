// EL CLIENTE DE MIGRUP · 04-11-2026
// ----------------------------------------------------------------------------
// MiGrup (migrup.cl, de ecert) no tiene documentación pública: las rutas salieron
// del código de su página el 28-10-2026 y PUEDEN CAMBIAR SIN AVISO. Por eso cada
// respuesta se revisa y, si no trae lo esperado, se lanza: el contrato queda en la
// tarea manual en vez de adivinar.
//
// `antesDeEnviar` dice si un error puede reintentarse. Hasta ProcesoFirmaDocumentos
// no existe ningún documento. Desde que esa llamada sale no se sabe: Matías pudo
// haber firmado aunque la respuesta se pierda, y otro intento firmaría dos veces.
//
// TLS: Node rechaza el certificado de migrup.cl (cadena incompleta) y el navegador
// lo acepta, así que las llamadas salen desde una página de Chromium, igual que el
// robot del SII. Nunca NODE_TLS_REJECT_UNAUTHORIZED=0.
//
// Las claves no se escriben en logs ni en errores: los mensajes solo llevan la ruta
// y el código de respuesta.

const INICIO = 'https://www.migrup.cl/';
const API = 'https://www.migrup.cl/ApiGatewayGrup/api/';
const MAX_PDF_BYTES = 10 * 1024 * 1024;
const LARGO_MAX_NOMBRE_DOC = 20;
const MODO_SECUENCIAL = 1;

export class ErrorMigrup extends Error {
  constructor(mensaje, { antesDeEnviar = true } = {}) {
    super(mensaje);
    this.antesDeEnviar = antesDeEnviar;
  }
}

const separarRun = (run) => {
  const [cuerpo, dv] = String(run || '').replace(/\./g, '').toUpperCase().split('-');
  if (!cuerpo || !dv) throw new ErrorMigrup('MIGRUP_RUN debe venir con guion y dígito verificador.');
  return { RutUsuario: cuerpo, DVUsuario: dv };
};

/**
 * Las llamadas a MiGrup.
 * @param llamar  (ruta, cuerpo, token) => respuesta JSON. Inyectable en las pruebas.
 */
export function clienteMigrup({ llamar }) {
  let token = null;
  let usuarioId = null;
  const pedir = (ruta, cuerpo) => llamar(ruta, cuerpo, token);

  return {
    /** Falla sin enviar nada si no vuelven el token y el usuario. */
    async entrar({ run, clave }) {
      const r = await pedir('Usuarios/UsuariosPorRutyClave', { ...separarRun(run), ClaveUsuario: clave });
      token = r?.token || r?.Token || r?.data?.token || null;
      usuarioId = r?.userLogged?.usuarioId || r?.usuario?.usuarioId || r?.usuarioId || r?.idUser || r?.data?.usuarioId || null;
      if (!token || !usuarioId) throw new ErrorMigrup('MiGrup no aceptó el login o cambió su respuesta (sin token o sin usuario).');
      return { usuarioId };
    },

    /** Busca por RUT antes de crear, para no duplicar el contacto. */
    async contactoDe({ nombres, paterno, materno, rut, digitoVerificador, email }) {
      const lista = await pedir('Contacto/ListarContactos', {
        pageNumber: 1, pageSize: 1000, idUsuario: usuarioId, nombre: '', apellidoPaterno: '', apellidoMaterno: '', rut: 0, rutDv: '', correo: '',
      });
      if (!Array.isArray(lista?.items)) throw new ErrorMigrup('MiGrup cambió la lista de contactos (no trae «items»).');
      const existente = lista.items.find((c) => String(c.contRut) === String(rut));
      if (existente?.contId) return { contactoId: existente.contId, creado: false };
      const r = await pedir('Contacto/CrearContacto', { idUsuario: usuarioId, nombres, paterno, materno, rut, digitoVerificador, email });
      const contactoId = r?.contId || r?.contactoId || r?.id || r?.data?.contId || null;
      if (contactoId) return { contactoId, creado: true };
      // Hay versiones que solo responden «ok»: se vuelve a buscar.
      const denuevo = await pedir('Contacto/ListarContactos', {
        pageNumber: 1, pageSize: 1000, idUsuario: usuarioId, nombre: '', apellidoPaterno: '', apellidoMaterno: '', rut: 0, rutDv: '', correo: '',
      });
      const creado = denuevo?.items?.find?.((c) => String(c.contRut) === String(rut));
      if (!creado?.contId) throw new ErrorMigrup('MiGrup no devolvió el contacto recién creado.');
      return { contactoId: creado.contId, creado: true };
    },

    /**
     * ENVÍA Y FIRMA con el certificado de Matías. Es la llamada que no se repite:
     * cualquier error desde acá lleva antesDeEnviar = false.
     */
    async enviarAFirma({ pdf, nombre, claveFirma, contactoId, simplePyme, cliente, pagina }) {
      if (!Buffer.isBuffer(pdf) || !pdf.length) throw new ErrorMigrup('Falta el PDF del contrato.');
      if (pdf.length > MAX_PDF_BYTES) throw new ErrorMigrup('El PDF pesa más de 10 MB: MiGrup no lo acepta.');
      if (String(nombre || '').length > LARGO_MAX_NOMBRE_DOC) throw new ErrorMigrup(`MiGrup no acepta el nombre «${nombre}»: máximo 20 caracteres.`);
      if (!usuarioId || !contactoId) throw new ErrorMigrup('Falta el usuario o el contacto para firmar.');
      if (!claveFirma) throw new ErrorMigrup('Falta la clave del certificado de firma.');
      let r;
      try {
        r = await pedir('ProcesoFirma/ProcesoFirmaDocumentos', {
          usuarioId,
          comentario: '',
          nroDocumentos: 1,
          texto: claveFirma,
          documentos: [{
            doctoBase64: pdf.toString('base64'),
            doctoNombre: nombre,
            modoFirma: MODO_SECUENCIAL,
            firmantes: [
              { usuarioId, contactoId: null, firmaOrden: 1, firmaPagina: pagina, firmaPosX: simplePyme.x, firmaPosY: simplePyme.y },
              { usuarioId: null, contactoId, firmaOrden: 2, firmaPagina: pagina, firmaPosX: cliente.x, firmaPosY: cliente.y },
            ],
          }],
          enviarCopiaAMi: false,
          enviarCopiaAFirmantes: false,
          listaCorreosEnvioCopia: '',
        });
      } catch (e) {
        throw new ErrorMigrup(e.message, { antesDeEnviar: false });
      }
      if (r?.codigo !== 200) throw new ErrorMigrup(`MiGrup respondió ${r?.codigo ?? 'sin código'} al enviar a firma.`, { antesDeEnviar: false });
      const d = Array.isArray(r.documentos) ? r.documentos[0] : null;
      // El nombre del campo se confirma con el envío de prueba autorizado.
      const id = d?.doctoId ?? d?.documentoId ?? d?.docId ?? d?.id ?? null;
      return { id: id === null ? null : String(id) };
    },
  };
}

/**
 * La sesión real: un Chromium oculto con una página de migrup.cl. Solo la usa el
 * robot cuando MIGRUP_AUTOMATICO=1; las pruebas pasan un MiGrup de mentira.
 */
export async function abrirSesionMigrup() {
  // Se carga recién acá: con el robot apagado, el servidor ni lo importa.
  const { default: puppeteer } = await import('puppeteer');
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
  try {
    const page = await browser.newPage();
    await page.goto(INICIO, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    const llamar = async (ruta, cuerpo, token) => {
      const r = await page.evaluate(async ({ url, cuerpo: c, token: t }) => {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) },
          body: JSON.stringify(c),
        });
        const texto = await res.text();
        return { status: res.status, texto };
      }, { url: `${API}${ruta}`, cuerpo, token });
      if (r.status < 200 || r.status >= 300) throw new ErrorMigrup(`MiGrup respondió ${r.status} en ${ruta}.`);
      try { return JSON.parse(r.texto); } catch { throw new ErrorMigrup(`MiGrup no respondió JSON en ${ruta}.`); }
    };
    return { cliente: clienteMigrup({ llamar }), cerrar: () => browser.close().catch(() => {}) };
  } catch (e) {
    await browser.close().catch(() => {});
    throw e;
  }
}
