// ===============================================================
// ¿QUÉ ARCHIVO TRAE UN MENSAJE DE WHATSAPP? · 28-09-2026
// Va aparte del bot, sin dependencias, para poder probarlo sin levantar
// sockets ni conexiones (importar el bot deja procesos vivos).
// ===============================================================

// ¿Trae un archivo? Devuelve qué es y cómo mostrarlo, o null si es texto.
// WhatsApp envuelve algunos mensajes (temporales, «ver una vez», documento con
// texto): se desenvuelven antes de mirar.
const numero = (v) => (v && typeof v === 'object' && v.toNumber ? v.toNumber() : Number(v) || 0)
export function mediaDe(msg) {
  let m = msg?.message
  if (!m) return null
  m = m.ephemeralMessage?.message || m.viewOnceMessage?.message || m.viewOnceMessageV2?.message ||
      m.documentWithCaptionMessage?.message || m
  if (m.imageMessage) {
    const x = m.imageMessage
    return { tipo: 'imagen', etiqueta: 'Foto', mime: x.mimetype || 'image/jpeg', nombre: 'foto.jpg', texto: x.caption || null, tamano: numero(x.fileLength), guardar: true }
  }
  if (m.documentMessage) {
    const x = m.documentMessage
    return { tipo: 'documento', etiqueta: 'Documento', mime: x.mimetype || 'application/octet-stream', nombre: x.fileName || x.title || 'documento', texto: x.caption || null, tamano: numero(x.fileLength), guardar: true }
  }
  if (m.audioMessage) {
    const x = m.audioMessage
    return { tipo: 'audio', etiqueta: x.ptt ? 'Nota de voz' : 'Audio', mime: x.mimetype || 'audio/ogg', nombre: 'audio.ogg', texto: null, tamano: numero(x.fileLength), guardar: true }
  }
  if (m.videoMessage) {
    const x = m.videoMessage
    return { tipo: 'video', etiqueta: 'Video', mime: x.mimetype || 'video/mp4', nombre: 'video.mp4', texto: x.caption || null, tamano: numero(x.fileLength), guardar: false }
  }
  if (m.stickerMessage) return { tipo: 'sticker', etiqueta: 'Sticker', guardar: false, sinFila: false }
  return null
}
