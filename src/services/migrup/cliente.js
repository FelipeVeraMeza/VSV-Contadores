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
// No es un tope de MiGrup (su página no revisa el largo): es lo más largo que ya
// hay en la cuenta. Hasta el 22-12-2026 acá decía 20. Ver ovNombreArchivo.js.
const LARGO_MAX_NOMBRE_DOC = 87;
const MODO_SECUENCIAL = 1;

// 05-11-2026, leído en el código de la página de MiGrup (chunk del panel):
//   · justo antes de ProcesoFirmaDocumentos la página le RESTA 8 a firmaPosY
//     («v.firmaPosY>=8&&(v.firmaPosY-=8)»). Las posiciones que Matías revisó
//     salen de la pantalla, así que el robot hace lo mismo: si no, el sello
//     quedaría 8 pt más arriba de lo que él vio;
//   · la respuesta del envío NO trae el id: trae `documentos[]` con `nombre` y
//     `base64` (el PDF ya firmado por Matías). El id se busca después en
//     Dashboard/ListadoDocumentosConFiltros por el nombre del documento;
//   · estados del documento (estadoDocumentoId): 1 Rechazado, 2 Por firmar,
//     3 Por firmar otros, 4 Finalizado, 6 Cancelado. GetFile devuelve
//     `{ base64, nombre }`.
const AJUSTE_Y_DE_LA_PAGINA = 8;
export const ESTADO_MIGRUP = Object.freeze({ RECHAZADO: 1, POR_FIRMAR: 2, POR_FIRMAR_OTROS: 3, FINALIZADO: 4, CANCELADO: 6 });
const yParaMigrup = (y) => (y >= AJUSTE_Y_DE_LA_PAGINA ? y - AJUSTE_Y_DE_LA_PAGINA : y);

const filtroDocumentos = (usuarioId, nombreDocumento = '') => ({
  pageNumber: 1, pageSize: 1000, idUsuario: usuarioId, nombreDocumento, solicitante: '',
  fechaCreacionDesde: null, fechaCreacionHasta: null, estadoId: 0,
});
const normalDoc = (d) => ({
  id: d.idDocumento == null ? null : String(d.idDocumento),
  nombre: d.nombre ?? null,
  estadoId: Number(d.estadoDocumentoId),
  estado: d.estadoDocumento ?? null,
  firmantes: d.nroFirmantes ?? null,
  firmas: d.nroFirmasActual ?? null,
  fecha: d.fechaCreacion ?? null,
});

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

// 17-11-2026: el 14-11 MiGrup respondió codigo 200 y el documento nunca apareció
// en la cuenta, y no quedó nada para saber por qué. Desde ahora se guarda un
// RESUMEN de la respuesta del envío: los campos que trae y sus mensajes, nunca el
// PDF (base64) ni nada de las claves. Solo se dice si vino el PDF firmado por
// Matías, que es la señal de que su firma pasó.
const TEXTOS_RESPUESTA = ['mensaje', 'message', 'msg', 'error', 'errores', 'detalle', 'descripcion', 'estado', 'status'];
export function resumenRespuesta(r) {
  const texto = (o) => TEXTOS_RESPUESTA.filter((k) => o?.[k] != null && o[k] !== '')
    .map((k) => `${k}=${typeof o[k] === 'object' ? JSON.stringify(o[k]) : String(o[k])}`.slice(0, 200));
  const docs = Array.isArray(r?.documentos) ? r.documentos : [];
  const d = docs[0] || null;
  const b64 = String(d?.base64 || '').replace(/^data:application\/pdf;base64,/, '');
  const conPdf = b64.length >= 8 && Buffer.from(b64.slice(0, 8), 'base64').subarray(0, 5).toString('latin1') === '%PDF-';
  return [
    `codigo=${r?.codigo ?? '—'}`,
    `campos=[${Object.keys(r || {}).join(',')}]`,
    ...texto(r),
    `documentos=${docs.length}`,
    ...(d ? [`doc.campos=[${Object.keys(d).join(',')}]`, `doc.nombre=${d.nombre ?? '—'}`, `pdfFirmadoPorMatias=${conPdf ? 'sí' : 'no'}`, ...texto(d).map((t) => `doc.${t}`)] : []),
  ].join(' · ').slice(0, 900);
}

// Tras el envío, MiGrup puede tardar en listar el documento: se busca varias veces.
export const BUSQUEDAS_DEL_ID = 3;
export const ESPERA_BUSQUEDA_MS = 4000;
const dormir = (ms) => new Promise((r) => { setTimeout(r, ms); });

/**
 * Las llamadas a MiGrup.
 * @param llamar   (ruta, cuerpo, token) => respuesta JSON. Inyectable en las pruebas.
 * @param esperar  (ms) => promesa; las pruebas pasan una que no espera.
 */
export function clienteMigrup({ llamar, esperar = dormir }) {
  let token = null;
  let usuarioId = null;
  const pedir = (ruta, cuerpo) => llamar(ruta, cuerpo, token);

  const api = {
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
      if (String(nombre || '').length > LARGO_MAX_NOMBRE_DOC) throw new ErrorMigrup(`MiGrup no acepta el nombre «${nombre}»: máximo ${LARGO_MAX_NOMBRE_DOC} caracteres.`);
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
              { usuarioId, contactoId: null, firmaOrden: 1, firmaPagina: pagina, firmaPosX: simplePyme.x, firmaPosY: yParaMigrup(simplePyme.y) },
              { usuarioId: null, contactoId, firmaOrden: 2, firmaPagina: pagina, firmaPosX: cliente.x, firmaPosY: yParaMigrup(cliente.y) },
            ],
          }],
          // 05-11-2026, Felipe: «Enviar documento(s) por correo electrónico»
          // marcado, con copia a Matías («Enviar a mí») y a los firmantes
          // («Enviar a participantes del flujo») cuando termina el flujo.
          enviarCopiaAMi: true,
          enviarCopiaAFirmantes: true,
          listaCorreosEnvioCopia: '',
        });
      } catch (e) {
        throw new ErrorMigrup(e.message, { antesDeEnviar: false });
      }
      const resumen = resumenRespuesta(r);
      if (r?.codigo !== 200) throw new ErrorMigrup(`MiGrup respondió ${r?.codigo ?? 'sin código'} al enviar a firma (${resumen}).`, { antesDeEnviar: false });
      const d = Array.isArray(r.documentos) ? r.documentos[0] : null;
      let id = d?.idDocumento ?? d?.doctoId ?? d?.documentoId ?? d?.id ?? null;
      // La página no recibe el id (ver arriba): se busca por el nombre, varias
      // veces. Nunca se lanza desde acá: el documento pudo haber salido. Si no
      // aparece, quien llama decide (firmaMigrup.js lo manda a revisar).
      for (let i = 0; id === null && i < BUSQUEDAS_DEL_ID; i++) {
        if (i > 0) await esperar(ESPERA_BUSQUEDA_MS);
        try { id = (await api.buscarDocumento(nombre))?.id ?? null; } catch { id = null; }
      }
      return { id: id === null ? null : String(id), resumen };
    },

    /** Todos los documentos de la cuenta, por id. */
    async documentos() {
      const r = await pedir('Dashboard/ListadoDocumentosConFiltros', filtroDocumentos(usuarioId));
      if (!Array.isArray(r?.paginatedList)) throw new ErrorMigrup('MiGrup cambió la lista de documentos (no trae «paginatedList»).');
      return new Map(r.paginatedList.map(normalDoc).filter((d) => d.id).map((d) => [d.id, d]));
    },

    /**
     * El documento más nuevo con ese nombre exacto, o null. Si el filtro de
     * MiGrup no lo trae, se mira la lista completa antes de decir que no está:
     * darlo por perdido es arriesgar un segundo contrato firmado.
     */
    async buscarDocumento(nombre) {
      const igual = (x) => String(x || '').normalize('NFC');
      const con = async (filtro) => {
        const r = await pedir('Dashboard/ListadoDocumentosConFiltros', filtroDocumentos(usuarioId, filtro));
        if (!Array.isArray(r?.paginatedList)) throw new ErrorMigrup('MiGrup cambió la lista de documentos (no trae «paginatedList»).');
        return r.paginatedList.map(normalDoc).filter((d) => d.id && igual(d.nombre) === igual(nombre));
      };
      let mismos = await con(nombre);
      if (!mismos.length) mismos = await con('');
      mismos.sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
      return mismos[0] || null;
    },

    /**
     * ANULAR UN DOCUMENTO (16-12-2026). La misma llamada del botón «Cancelar»
     * del panel de MiGrup (leída en su código ese día): `{ idDocumento,
     * idUsuario, mantenerDoc }`, con el usuario como texto, igual que la página.
     * `mantenerDoc: true` = el interruptor en «Mantener documento»: queda en la
     * cuenta como «Cancelado», y así se puede comprobar. La respuesta no trae
     * nada que sirva: quien llama vuelve a listar y mira el estado.
     */
    async anular(idDocumento) {
      if (!usuarioId) throw new ErrorMigrup('Falta entrar a MiGrup antes de anular.');
      const id = String(idDocumento ?? '').trim();
      if (!id) throw new ErrorMigrup('Falta el documento que se quiere anular.');
      await pedir('ProcesoFirma/CancelarSolicitud', {
        idDocumento: /^\d+$/.test(id) ? Number(id) : id,
        idUsuario: String(usuarioId),
        mantenerDoc: true,
      });
    },

    /** El PDF del documento tal como está en MiGrup (firmado, si ya terminó). */
    async descargar(idDocumento) {
      const r = await pedir('Dashboard/GetFile', { idDocumento });
      const b64 = String(r?.base64 || '').replace(/^data:application\/pdf;base64,/, '');
      const pdf = Buffer.from(b64, 'base64');
      if (pdf.length < 5 || pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new ErrorMigrup('MiGrup no devolvió un PDF al descargar el documento.');
      return pdf;
    },
  };
  return api;
}

/**
 * La sesión real: un Chromium oculto con una página de migrup.cl. Solo la usa el
 * robot cuando MIGRUP_AUTOMATICO=1; las pruebas pasan un MiGrup de mentira.
 */
export async function abrirSesionMigrup() {
  // Se carga recién acá: con el robot apagado, el servidor ni lo importa.
  const { default: puppeteer } = await import('puppeteer');
  // MIGRUP_VER=1 abre la ventana a la vista, para mirar el robot en vivo en un
  // equipo local (05-11-2026). En Railway no hay pantalla: nunca se define ahí.
  const ver = process.env.MIGRUP_VER === '1';
  const browser = await puppeteer.launch({
    headless: !ver, defaultViewport: ver ? null : undefined,
    args: ['--no-sandbox', '--disable-setuid-sandbox', ...(ver ? ['--start-maximized'] : [])],
  });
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
      // Con lo que contestó MiGrup (11-12-2026): tres envíos seguidos quedaron
      // en «MiGrup respondió 500» a secas y no había cómo saber por qué.
      if (r.status < 200 || r.status >= 300) {
        const dijo = String(r.texto || '').replace(/\s+/g, ' ').trim().slice(0, 300);
        throw new ErrorMigrup(`MiGrup respondió ${r.status} en ${ruta}.${dijo ? ` Dijo: «${dijo}»` : ''}`);
      }
      try { return JSON.parse(r.texto); } catch { throw new ErrorMigrup(`MiGrup no respondió JSON en ${ruta}.`); }
    };
    return { cliente: clienteMigrup({ llamar }), cerrar: () => browser.close().catch(() => {}) };
  } catch (e) {
    await browser.close().catch(() => {});
    throw e;
  }
}
