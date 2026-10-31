// ============================================================================
// VOZ DEL ASISTENTE · oír, hablar y conversar sin manos
// ----------------------------------------------------------------------------
//   OÍR      MediaRecorder graba → el panel lo manda a /asistente/transcribir
//            (Whisper en Groq, vía VSV AI) → el texto entra como pregunta.
//            Corta SOLO cuando uno deja de hablar: no hay que pulsar ■.
//   HABLAR   speechSynthesis del navegador lee la respuesta. Gratis, sin red y
//            sin gastar cuota de Groq.
//   CONVERSAR Con el modo conversación, al terminar de hablar vuelve a
//            escuchar: se le contesta como a una persona, sin tocar nada.
//   DESPERTAR «Oye VSV» abre el panel y empieza a escuchar (useOyeVsv).
//
// Por qué no SpeechRecognition del navegador para OÍR la pregunta: solo existe
// en Chrome y Edge, y manda el audio a Google. Con Whisper funciona igual en
// todos los navegadores. SpeechRecognition se usa solo para la palabra de
// activación, que es opcional y se avisa.
// ============================================================================
import { useCallback, useEffect, useRef, useState } from 'react';

// Un minuto alcanza para cualquier pregunta; más que eso es el micrófono
// olvidado abierto.
const MAX_GRABACION_MS = 60_000;
// Cuánto silencio, DESPUÉS de haber hablado, cierra la grabación. Menos de un
// segundo corta a la gente que piensa entre frases; más de dos se siente lento.
const SILENCIO_PARA_CORTAR_MS = 1_400;
// Si en este tiempo no se dijo nada, no había nadie: se descarta sin mandar.
const ESPERA_SIN_VOZ_MS = 7_000;
const CLAVE_SILENCIO = 'vsvai.vozSilenciada';
const CLAVE_CONVERSACION = 'vsvai.modoConversacion';
const CLAVE_DESPERTAR = 'vsvai.oyeVsv';

// El primero que el navegador soporte. Chrome y Firefox graban webm/opus;
// Safari solo mp4.
const FORMATOS = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];

const leer = (clave) => { try { return localStorage.getItem(clave) === '1'; } catch { return false; } };
const guardar = (clave, v) => { try { localStorage.setItem(clave, v ? '1' : '0'); } catch { /* modo privado */ } };

export const vozSoportada = () =>
  typeof window !== 'undefined' &&
  !!navigator.mediaDevices?.getUserMedia &&
  typeof window.MediaRecorder !== 'undefined';

const hablarSoportado = () => typeof window !== 'undefined' && 'speechSynthesis' in window;
const Reconocedor = () => (typeof window !== 'undefined'
  ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null);
export const despertarSoportado = () => !!Reconocedor();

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
    .replace(/[*_`#>•·]+/g, ' ')              // markdown y viñetas
    .replace(/^\s*-\s+/gm, '')                // guiones de lista
    .replace(/\bF(\d{2})\b/g, 'F $1')         // «F29» → «efe 29»
    .replace(/\bRUT\b/g, 'rut')               // se deletrearía R-U-T
    .replace(/\bIVA\b/g, 'iva')
    .replace(/\bVSV\b/g, 'uve ese uve')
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

/**
 * Escucha el volumen del micrófono para saber cuándo uno empezó y terminó de
 * hablar. El umbral se calibra con el ruido de los primeros instantes: una
 * oficina con aire acondicionado no es una pieza en silencio.
 */
function vigilarSilencio(flujo, { alHablar, alCallar, alNoHablar }) {
  const Contexto = window.AudioContext || window.webkitAudioContext;
  if (!Contexto) return () => {};
  const contexto = new Contexto();
  const fuente = contexto.createMediaStreamSource(flujo);
  const analizador = contexto.createAnalyser();
  analizador.fftSize = 1024;
  fuente.connect(analizador);
  const muestras = new Float32Array(analizador.fftSize);

  const inicio = performance.now();
  let piso = 0.01, calibradas = 0, hablo = false, ultimaVoz = 0;
  const reloj = setInterval(() => {
    analizador.getFloatTimeDomainData(muestras);
    let suma = 0;
    for (let i = 0; i < muestras.length; i++) suma += muestras[i] * muestras[i];
    const nivel = Math.sqrt(suma / muestras.length);
    const ahora = performance.now();

    if (ahora - inicio < 300) {               // calibrar con el ruido de fondo
      piso = (piso * calibradas + nivel) / (calibradas + 1);
      calibradas += 1;
      return;
    }
    const umbral = Math.max(0.015, piso * 3);
    if (nivel > umbral) {
      if (!hablo) { hablo = true; alHablar?.(); }
      ultimaVoz = ahora;
    } else if (hablo && ahora - ultimaVoz > SILENCIO_PARA_CORTAR_MS) {
      alCallar?.();
    } else if (!hablo && ahora - inicio > ESPERA_SIN_VOZ_MS) {
      alNoHablar?.();
    }
  }, 80);

  return () => {
    clearInterval(reloj);
    try { fuente.disconnect(); } catch { /* ya cerrado */ }
    contexto.close?.().catch(() => {});
  };
}

export function useVoz({ onAudio, onSinVoz }) {
  const [grabando, setGrabando] = useState(false);
  const [escuchandoVoz, setEscuchandoVoz] = useState(false);  // ya detectó que hablas
  const [hablando, setHablando] = useState(false);
  const [silenciada, setSilenciada] = useState(() => leer(CLAVE_SILENCIO));
  const [conversacion, setConversacion] = useState(() => leer(CLAVE_CONVERSACION));

  const grabadorRef = useRef(null);
  const flujoRef = useRef(null);
  const trozosRef = useRef([]);
  const topeRef = useRef(null);
  const vigiaRef = useRef(null);
  const cancelarRef = useRef(false);
  const onAudioRef = useRef(onAudio);
  const onSinVozRef = useRef(onSinVoz);
  onAudioRef.current = onAudio;
  onSinVozRef.current = onSinVoz;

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
    vigiaRef.current?.();
    vigiaRef.current = null;
    // Sin esto el indicador rojo del navegador queda encendido después de
    // grabar, y la gente cree que se la sigue escuchando.
    flujoRef.current?.getTracks().forEach(t => t.stop());
    flujoRef.current = null;
  };

  const callar = useCallback(() => {
    if (hablarSoportado()) window.speechSynthesis.cancel();
    setHablando(false);
  }, []);

  const terminar = useCallback(() => {
    const g = grabadorRef.current;
    if (g && g.state === 'recording') g.stop();
  }, []);

  const cancelar = useCallback(() => {
    cancelarRef.current = true;
    terminar();
  }, [terminar]);

  const empezar = useCallback(async () => {
    if (grabadorRef.current) return;
    callar();  // si está hablando y uno lo interrumpe, se calla — como una persona
    let flujo;
    try {
      flujo = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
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
    let sinVoz = false;

    grabador.ondataavailable = (e) => { if (e.data?.size) trozosRef.current.push(e.data); };
    grabador.onstop = async () => {
      soltarMicrofono();
      grabadorRef.current = null;
      setGrabando(false);
      setEscuchandoVoz(false);
      if (sinVoz) { onSinVozRef.current?.(); return; }
      if (cancelarRef.current || !trozosRef.current.length) return;
      const tipo = grabador.mimeType || formato || 'audio/webm';
      const blob = new Blob(trozosRef.current, { type: tipo });
      try {
        onAudioRef.current?.({ audioBase64: await aBase64(blob), formato: tipo });
      } catch (error) {
        onAudioRef.current?.({ error });
      }
    };

    grabador.start(250);
    setGrabando(true);
    vigiaRef.current = vigilarSilencio(flujo, {
      alHablar: () => setEscuchandoVoz(true),
      alCallar: () => grabador.state === 'recording' && grabador.stop(),
      // Nadie habló: no se manda nada (Whisper inventaría una frase) y, si
      // estaba en modo conversación, se entiende que la conversación terminó.
      alNoHablar: () => { sinVoz = true; cancelarRef.current = true; if (grabador.state === 'recording') grabador.stop(); },
    });
    topeRef.current = setTimeout(() => grabador.state === 'recording' && grabador.stop(), MAX_GRABACION_MS);
  }, [callar]);

  /** Lee en voz alta. `alTerminar` corre cuando termina de hablar (no si se
   *  le interrumpe): es lo que encadena el modo conversación. */
  const hablar = useCallback((texto, { alTerminar } = {}) => {
    if (silenciada || !hablarSoportado()) { alTerminar?.(); return; }
    const limpio = textoParaHablar(texto);
    if (!limpio) { alTerminar?.(); return; }
    window.speechSynthesis.cancel();
    const frase = new SpeechSynthesisUtterance(limpio);
    const voz = elegirVozEspanol();
    if (voz) frase.voice = voz;
    frase.lang = voz?.lang || 'es-CL';
    frase.rate = 1.05;
    frase.onstart = () => setHablando(true);
    frase.onend = () => { setHablando(false); alTerminar?.(); };
    frase.onerror = () => setHablando(false);
    window.speechSynthesis.speak(frase);
  }, [silenciada]);

  const alternarSilencio = useCallback(() => {
    setSilenciada(s => {
      const nuevo = !s;
      guardar(CLAVE_SILENCIO, nuevo);
      if (nuevo && hablarSoportado()) window.speechSynthesis.cancel();
      return nuevo;
    });
  }, []);

  const alternarConversacion = useCallback(() => {
    setConversacion(c => { guardar(CLAVE_CONVERSACION, !c); return !c; });
  }, []);

  // Al salir: micrófono apagado y voz callada.
  useEffect(() => () => {
    cancelarRef.current = true;
    if (grabadorRef.current?.state === 'recording') grabadorRef.current.stop();
    soltarMicrofono();
    if (hablarSoportado()) window.speechSynthesis.cancel();
  }, []);

  return {
    soportada: vozSoportada(),
    puedeHablar: hablarSoportado(),
    grabando, escuchandoVoz, hablando, silenciada, conversacion,
    empezar, terminar, cancelar, hablar, callar, alternarSilencio, alternarConversacion,
  };
}

// ============================================================================
// «OYE VSV» · la palabra de activación
// ----------------------------------------------------------------------------
// Opcional y apagada por omisión. Usa el reconocimiento de voz del navegador
// (Chrome y Edge), que procesa el audio en servidores de Google: por eso se
// avisa al activarla, y por eso se PAUSA mientras se graba una pregunta,
// mientras el asistente habla o con la pestaña en segundo plano.
//
// Solo se busca la frase; lo que se diga después se graba y se transcribe con
// Whisper como cualquier pregunta.
// ============================================================================
const FRASE_DESPERTAR = /\b(oye|hey|ey|ei|oe|hola|ok|okey)[\s,]+(v\s?s\s?v|vsv|bsb|uve\s?ese\s?uve|ve\s?ese\s?ve|be\s?ese\s?be|vs\s?v|v\s?eses?\s?v)\b/i;

export const esFraseDeDespertar = (texto) =>
  FRASE_DESPERTAR.test(String(texto || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[.]/g, ''));

export function useOyeVsv({ pausado, onDespertar }) {
  const [activo, setActivo] = useState(() => leer(CLAVE_DESPERTAR) && despertarSoportado());
  const [error, setError] = useState(null);
  // Con la pestaña en segundo plano no se escucha: nadie le habla a una
  // pestaña que no está mirando, y el micrófono no debe quedar abierto.
  const visible = useVisible();
  const onDespertarRef = useRef(onDespertar);
  onDespertarRef.current = onDespertar;

  const alternar = useCallback(() => {
    setError(null);
    setActivo(a => { guardar(CLAVE_DESPERTAR, !a); return !a; });
  }, []);

  useEffect(() => {
    const R = Reconocedor();
    if (!activo || pausado || !visible || !R) return;

    let vivo = true;
    const rec = new R();
    rec.lang = 'es-CL';
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (esFraseDeDespertar(e.results[i][0]?.transcript)) {
          vivo = false;
          try { rec.abort(); } catch { /* ya parado */ }
          onDespertarRef.current?.();
          return;
        }
      }
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        vivo = false;
        setError('El navegador no dejó usar el micrófono para «Oye VSV».');
        setActivo(false);
        guardar(CLAVE_DESPERTAR, false);
      }
    };
    // Chrome corta el reconocimiento solo cada tanto (silencio largo, red):
    // se vuelve a encender mientras siga activo.
    rec.onend = () => { if (vivo) setTimeout(() => { if (vivo) try { rec.start(); } catch { /* en curso */ } }, 400); };
    try { rec.start(); } catch { /* ya iniciado */ }

    return () => {
      vivo = false;
      try { rec.abort(); } catch { /* ya parado */ }
    };
  }, [activo, pausado, visible]);

  return { soportado: despertarSoportado(), activo, alternar, error };
}

function useVisible() {
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
  useEffect(() => {
    const f = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, []);
  return visible;
}
