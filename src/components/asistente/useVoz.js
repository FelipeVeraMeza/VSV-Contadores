// ============================================================================
// VOZ DEL ASISTENTE · grabar y hablar
// ----------------------------------------------------------------------------
// Dos mitades que no se tocan:
//
//   OÍR    MediaRecorder graba → el panel lo manda a /asistente/transcribir
//          (Whisper en Groq, vía VSV AI) → el texto entra como pregunta.
//   HABLAR speechSynthesis del navegador lee la respuesta. Gratis, sin red y
//          sin gastar cuota de Groq.
//
// Por qué no SpeechRecognition del navegador para oír: solo existe en Chrome y
// Edge, y manda el audio a Google. Con Whisper funciona igual en todos los
// navegadores y el audio va por los mismos servidores que el resto de VSV PRO.
// ============================================================================
import { useCallback, useEffect, useRef, useState } from 'react';

// Un minuto alcanza para cualquier pregunta; más que eso es el micrófono
// olvidado abierto.
const MAX_GRABACION_MS = 60_000;
const CLAVE_SILENCIO = 'vsvai.vozSilenciada';

// El primero que el navegador soporte. Chrome y Firefox graban webm/opus;
// Safari solo mp4.
const FORMATOS = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];

export const vozSoportada = () =>
  typeof window !== 'undefined' &&
  !!navigator.mediaDevices?.getUserMedia &&
  typeof window.MediaRecorder !== 'undefined';

const hablarSoportado = () => typeof window !== 'undefined' && 'speechSynthesis' in window;

function elegirFormato() {
  return FORMATOS.find(f => window.MediaRecorder.isTypeSupported?.(f)) || '';
}

function aBase64(blob) {
  return new Promise((resolver, rechazar) => {
    const lector = new FileReader();
    lector.onload = () => resolver(String(lector.result).split(',')[1] || '');
    lector.onerror = () => rechazar(new Error('No se pudo leer la grabación.'));
    lector.readAsDataURL(blob);
  });
}

// Lo que se ve bien escrito pero suena mal leído en voz alta.
export function textoParaHablar(texto) {
  return String(texto || '')
    .replace(/[*_`#>]+/g, '')                 // markdown
    .replace(/\bF(\d{2})\b/g, 'F $1')         // «F29» → «efe 29», no «fe-veintinueve»
    .replace(/\bRUT\b/g, 'rut')               // se deletrearía R-U-T
    .replace(/\bIVA\b/g, 'iva')
    .replace(/\s+/g, ' ')
    .trim();
}

// La voz más chilena que haya; si no, cualquier español; si no, la del sistema.
function elegirVozEspanol() {
  const voces = window.speechSynthesis.getVoices();
  const de = (prefijo) => voces.filter(v => v.lang?.toLowerCase().startsWith(prefijo));
  const candidatas = [...de('es-cl'), ...de('es-419'), ...de('es-us'), ...de('es-mx'), ...de('es')];
  // Las voces «naturales» o de Google suenan mucho menos robóticas.
  return candidatas.find(v => /natural|google|online/i.test(v.name)) || candidatas[0] || null;
}

export function useVoz({ onAudio }) {
  const [grabando, setGrabando] = useState(false);
  const [hablando, setHablando] = useState(false);
  const [silenciada, setSilenciada] = useState(() => {
    try { return localStorage.getItem(CLAVE_SILENCIO) === '1'; } catch { return false; }
  });

  const grabadorRef = useRef(null);
  const flujoRef = useRef(null);
  const trozosRef = useRef([]);
  const topeRef = useRef(null);
  const cancelarRef = useRef(false);
  const onAudioRef = useRef(onAudio);
  onAudioRef.current = onAudio;

  // Las voces cargan en segundo plano: la primera llamada a getVoices() suele
  // volver vacía. Pedirlas al montar hace que estén listas al responder.
  useEffect(() => {
    if (!hablarSoportado()) return;
    window.speechSynthesis.getVoices();
    const alCargar = () => window.speechSynthesis.getVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', alCargar);
    return () => window.speechSynthesis.removeEventListener?.('voiceschanged', alCargar);
  }, []);

  const soltarMicrofono = () => {
    clearTimeout(topeRef.current);
    // Sin esto el indicador rojo del navegador queda encendido después de
    // grabar, y la gente cree que se la sigue escuchando.
    flujoRef.current?.getTracks().forEach(t => t.stop());
    flujoRef.current = null;
  };

  const callar = useCallback(() => {
    if (hablarSoportado()) window.speechSynthesis.cancel();
    setHablando(false);
  }, []);

  const empezar = useCallback(async () => {
    if (grabadorRef.current) return;
    callar();  // si está hablando y uno lo interrumpe, se calla — como una persona
    let flujo;
    try {
      flujo = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
    } catch (error) {
      throw new Error(error?.name === 'NotAllowedError'
        ? 'Necesito permiso para usar el micrófono. Actívalo en el candado de la barra de direcciones.'
        : 'No encontré un micrófono disponible.');
    }

    const formato = elegirFormato();
    const grabador = new MediaRecorder(flujo, formato ? { mimeType: formato } : undefined);
    flujoRef.current = flujo;
    grabadorRef.current = grabador;
    trozosRef.current = [];
    cancelarRef.current = false;

    grabador.ondataavailable = (e) => { if (e.data?.size) trozosRef.current.push(e.data); };
    grabador.onstop = async () => {
      soltarMicrofono();
      grabadorRef.current = null;
      setGrabando(false);
      if (cancelarRef.current || !trozosRef.current.length) return;
      const tipo = grabador.mimeType || formato || 'audio/webm';
      const blob = new Blob(trozosRef.current, { type: tipo });
      try {
        onAudioRef.current?.({ audioBase64: await aBase64(blob), formato: tipo });
      } catch (error) {
        onAudioRef.current?.({ error });
      }
    };

    grabador.start();
    setGrabando(true);
    topeRef.current = setTimeout(() => grabador.state === 'recording' && grabador.stop(), MAX_GRABACION_MS);
  }, [callar]);

  const terminar = useCallback(() => {
    const g = grabadorRef.current;
    if (g && g.state === 'recording') g.stop();
  }, []);

  const cancelar = useCallback(() => {
    cancelarRef.current = true;
    terminar();
  }, [terminar]);

  const hablar = useCallback((texto) => {
    if (silenciada || !hablarSoportado()) return;
    const limpio = textoParaHablar(texto);
    if (!limpio) return;
    window.speechSynthesis.cancel();
    const frase = new SpeechSynthesisUtterance(limpio);
    const voz = elegirVozEspanol();
    if (voz) frase.voice = voz;
    frase.lang = voz?.lang || 'es-CL';
    frase.rate = 1.05;
    frase.onstart = () => setHablando(true);
    frase.onend = frase.onerror = () => setHablando(false);
    window.speechSynthesis.speak(frase);
  }, [silenciada]);

  const alternarSilencio = useCallback(() => {
    setSilenciada(s => {
      const nuevo = !s;
      try { localStorage.setItem(CLAVE_SILENCIO, nuevo ? '1' : '0'); } catch { /* modo privado */ }
      if (nuevo && hablarSoportado()) window.speechSynthesis.cancel();
      return nuevo;
    });
  }, []);

  // Al cerrar el panel o salir: micrófono apagado y voz callada.
  useEffect(() => () => {
    cancelarRef.current = true;
    if (grabadorRef.current?.state === 'recording') grabadorRef.current.stop();
    soltarMicrofono();
    if (hablarSoportado()) window.speechSynthesis.cancel();
  }, []);

  return {
    soportada: vozSoportada(),
    puedeHablar: hablarSoportado(),
    grabando, hablando, silenciada,
    empezar, terminar, cancelar, hablar, callar, alternarSilencio,
  };
}
