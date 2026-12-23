// OFICINA VIRTUAL · CÓMO SE LLAMA EL ARCHIVO DEL CONTRATO · 02-12-2026
// ----------------------------------------------------------------------------
// Pedido del equipo: «cuando necesito descargar el doc me cuesta mucho
// encontrarlo en MiGrup». El documento se llamaba solo con el código
// («OV-2026-0594.pdf») y en la lista de MiGrup no había cómo saber de quién era.
//
// Ahora todo archivo del contrato lleva el nombre del cliente:
//   · en MiGrup:            «OFV-TRANSPORTES MPC SPA 0594.pdf» (nombreOfvMigrup)
//   · descargas y adjuntos: «TRANSPORTES MPC SPA - Contrato oficina virtual
//                            OV-2026-0594 (firmado).pdf»
//
// El cliente va PRIMERO para que la lista ordenada por nombre los agrupe por
// cliente. El número del contrato se mantiene: dos contratos del mismo cliente
// (una renovación) no pueden llamarse igual, porque el robot busca el documento
// recién subido a MiGrup por su nombre exacto.
//
// Archivo puro: lo usan el servidor y la pantalla.
// ============================================================================

// Solo para RECONOCER los documentos subidos entre el 02 y el 04-12-2026
// («TRANSP MPC 0594.pdf»). Los nuevos llevan la razón social completa.
export const LARGO_MAX_NOMBRE_MIGRUP = 20;

/** El nombre con que se reconoce al cliente: la razón social, o el nombre si es persona natural. */
export function nombreDelCliente({ tipoCliente, razonSocial, repNombre } = {}) {
  const persona = String(tipoCliente || '').toLowerCase() === 'persona';
  return String((persona ? repNombre : razonSocial) || razonSocial || repNombre || '').replace(/\s+/g, ' ').trim();
}

/** Lo mismo, desde una fila de ov_solicitud. */
export const nombreDelClienteFila = (s = {}) =>
  nombreDelCliente({ tipoCliente: s.tipo_cliente, razonSocial: s.razon_social, repNombre: s.rep_nombre });

// Sin tildes ni signos: MiGrup busca por el nombre exacto y no se ha probado
// cómo trata «Ñ», «&» o el punto. Solo letras, números y espacios.
const plano = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toUpperCase().replace(/&/g, ' Y ').replace(/[^A-Z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

// La forma jurídica no distingue a nadie: se quita primero.
const FORMA_JURIDICA = new Set(['SPA', 'LTDA', 'LIMITADA', 'EIRL', 'SA', 'S', 'A', 'P', 'L', 'E', 'I', 'R', 'CIA', 'Y',
  'SOCIEDAD', 'ANONIMA', 'EMPRESA', 'INDIVIDUAL', 'DE', 'RESPONSABILIDAD']);
// Las palabras genéricas del comienzo («TRANSPORTES», «INVERSIONES»…) se
// abrevian antes de cortar lo que sí distingue al cliente.
const ABREVIATURAS = {
  TRANSPORTES: 'TRANSP', TRANSPORTE: 'TRANSP', INVERSIONES: 'INV', INVERSION: 'INV', COMERCIALIZADORA: 'COM',
  COMERCIAL: 'COM', CONSTRUCTORA: 'CONST', CONSTRUCCIONES: 'CONST', SERVICIOS: 'SERV', INGENIERIA: 'ING',
  ASESORIAS: 'ASES', ASESORIA: 'ASES', CONSULTORA: 'CONS', CONSULTORES: 'CONS', CONSULTORIA: 'CONS',
  DISTRIBUIDORA: 'DIST', IMPORTADORA: 'IMP', EXPORTADORA: 'EXP', INMOBILIARIA: 'INMOB', AGRICOLA: 'AGRIC',
  INDUSTRIAL: 'IND', INDUSTRIAS: 'IND', SOLUCIONES: 'SOL', TECNOLOGIA: 'TEC', TECNOLOGIAS: 'TEC',
  PRODUCCIONES: 'PROD', GASTRONOMICA: 'GASTR', GASTRONOMIA: 'GASTR', ASOCIACION: 'ASOC', CORPORACION: 'CORP',
  FUNDACION: 'FUND', COMPANIA: 'CIA', SOCIEDAD: 'SOC', EMPRESAS: 'EMP', INTERNACIONAL: 'INTL', CHILE: 'CL',
};

// Un nombre cortado no termina en «Y», «DE», «UN»…
const CONECTORES = new Set(['Y', 'E', 'DE', 'DEL', 'LA', 'LAS', 'LOS', 'EL', 'UN', 'UNA', 'EN', 'CON', 'PARA']);
const sinConectorFinal = (lista) => {
  const l = [...lista];
  while (l.length > 1 && CONECTORES.has(l[l.length - 1])) l.pop();
  return l;
};

/**
 * Las formas de escribir al cliente, de la más completa a la más corta. Se usa
 * la primera que cabe. Si no cabe ninguna, se corta la última.
 */
function candidatosCliente(cliente, persona) {
  const p = plano(cliente).split(' ').filter(Boolean);
  if (!p.length) return [];
  if (persona) {
    // «MARIA TERESA CASTRO NUNEZ» → «CASTRO NUNEZ M» / «CASTRO M»: se busca por apellido.
    if (p.length < 3) return [p.join(' ')];
    const [paterno, materno] = p.slice(-2);
    const inicial = p[0][0];
    return [`${paterno} ${materno} ${inicial}`, `${paterno} ${inicial}`, paterno];
  }
  // La forma jurídica, solo del FINAL: ahí va siempre («… SPA», «… S.P.A.»,
  // «… Y CIA LTDA»). En medio del nombre una «A» o una «R» sueltas son parte
  // de él («R&R»).
  const base = [...p];
  while (base.length > 1 && FORMA_JURIDICA.has(base[base.length - 1])) base.pop();
  const abreviado = base.map((w) => ABREVIATURAS[w] || w);
  // Lo genérico («TRANSP», «INV») se va antes que lo que distingue al cliente.
  const distintivo = base.filter((w) => !ABREVIATURAS[w]);
  const lista = [base, abreviado];
  if (distintivo.length && distintivo.length < base.length) lista.push(distintivo);
  // Y después, palabras del final.
  let resto = distintivo.length ? distintivo : abreviado;
  while (resto.length > 1) { resto = sinConectorFinal(resto.slice(0, -1)); lista.push(resto); }
  return lista.map((l) => sinConectorFinal(l).join(' '));
}

/** «OV-2026-0594» → «0594»; una prueba lleva «P» delante para no confundirla. */
function numeroCorto(codigo) {
  const c = String(codigo || '').trim();
  const num = (c.match(/(\d+)\s*$/) || [])[1] || c.replace(/[^A-Za-z0-9]/g, '').slice(-6);
  return /^PRUEBA-/i.test(c) ? `P${num}` : num;
}

/**
 * NOMBRE ANTIGUO del documento en MiGrup: cliente abreviado + número, en 20
 * caracteres como máximo con el «.pdf». Sin cliente queda como antes (el código).
 */
export function nombreDocumentoMigrup(codigo, cliente = '', { persona = false } = {}) {
  const ext = '.pdf';
  const max = LARGO_MAX_NOMBRE_MIGRUP;
  const soloCodigo = () => {
    const n = `${String(codigo || '').trim()}${ext}`;
    return n.length <= max ? n : n.slice(-max);
  };
  const num = numeroCorto(codigo);
  const candidatos = candidatosCliente(cliente, persona).filter(Boolean);
  if (!num || !candidatos.length) return soloCodigo();
  const cabe = max - ext.length - num.length - 1;
  if (cabe < 3) return soloCodigo();
  const nombre = candidatos.find((c) => c.length <= cabe) || candidatos[candidatos.length - 1].slice(0, cabe).trim();
  return `${nombre} ${num}${ext}`;
}

// ---------------------------------------------------------------------------
// «OFV-» + RAZÓN SOCIAL COMPLETA (22-12-2026). «En los contratos aún no coloca
// el nombre de la razón social, debe colocarlo completo» (Felipe). En MiGrup:
// «OFV-FERNANDO FERRUZOLA CONSTRUCCIONES SPA 2837.pdf».
//   · Entre el 16 y el 22-12 iba abreviada a 20 caracteres y salían nombres que
//     no decían nada («OFV-Y 3374.pdf»). Ese tope NO existe: viene de una frase
//     de ayuda en un mensaje de error de MiGrup, su página no lo revisa, y en la
//     cuenta 70 de 85 documentos lo pasan (hasta 87, con tildes, «&» y puntos).
//     El buscador de MiGrup los encuentra igual (comprobado ese día).
//   · se corta, por palabra entera, solo si pasa de lo ya visto en la cuenta;
//   · el número del contrato se queda: una renovación del mismo cliente no
//     puede llamarse igual que su contrato anterior, porque el robot busca por
//     el nombre exacto el documento recién subido;
//   · un contrato corregido lleva una letra (2.ª versión «2837B», 3.ª «2837C»).
// ---------------------------------------------------------------------------
export const PREFIJO_OFV = 'OFV-';
export const LARGO_MAX_OFV = 87;
const letraDeVersion = (v) => (Number(v) > 1 ? (Number(v) <= 26 ? String.fromCharCode(64 + Number(v)) : `-${Number(v)}`) : '');

// Solo los signos que ya hay en documentos de la cuenta; el resto, espacio.
const paraMigrup = (s) => String(s || '').normalize('NFC').toLocaleUpperCase('es-CL')
  .replace(/[^\p{L}\p{N} .,&()_-]+/gu, ' ').replace(/\s+/g, ' ').trim();

export function nombreOfvMigrup(codigo, cliente = '', { version = 1 } = {}) {
  const final = `${numeroCorto(codigo)}${letraDeVersion(version)}.pdf`;
  const cabe = LARGO_MAX_OFV - PREFIJO_OFV.length - 1 - final.length;
  let nombre = paraMigrup(cliente);
  if (nombre.length > cabe) {
    const corte = nombre.slice(0, cabe + 1);
    nombre = (corte.includes(' ') ? corte.slice(0, corte.lastIndexOf(' ')) : corte.slice(0, cabe)).trim();
  }
  return nombre ? `${PREFIJO_OFV}${nombre} ${final}` : `${PREFIJO_OFV}${final}`;
}

/** ¿Este nombre de MiGrup («OFV-… 2837.pdf», «OFV-… 2837B.pdf») es del contrato `codigo`? */
export function esNombreOfvDe(codigo, nombre) {
  const num = numeroCorto(codigo);
  if (!num) return false;
  const n = num.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${PREFIJO_OFV}(?:.+ )?${n}(?:[A-Z]|-\\d+)?\\.pdf$`).test(String(nombre || ''));
}

/** Nombre de archivo legible para descargas y adjuntos. `etapa`: «firmado», «aceptado», «borrador»… */
export function nombreArchivoContrato({ codigo, cliente, etapa } = {}) {
  const limpio = (s) => String(s || '').replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  const partes = [
    limpio(cliente),
    `Contrato oficina virtual ${limpio(codigo)}${etapa ? ` (${limpio(etapa)})` : ''}`,
  ].filter(Boolean);
  return `${partes.join(' - ')}.pdf`;
}

/**
 * La cabecera Content-Disposition con ese nombre. Las tildes y la Ñ van en
 * `filename*` (UTF-8): en `filename` a secas Node las manda como latin1 y el
 * navegador muestra caracteres rotos. `filename` queda de respaldo sin tildes.
 */
export function disposicionPdf(nombre, modo = 'inline') {
  const n = String(nombre || 'contrato.pdf').replace(/[\r\n]+/g, ' ');
  const ascii = n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '').replace(/["\\]/g, '');
  return `${modo}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(n)}`;
}
