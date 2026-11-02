// ============================================================================
// PANEL DEL ASISTENTE · VSV AI
// ----------------------------------------------------------------------------
// Va montado en MainPage, que es la ruta padre de todos los módulos y NO se
// desmonta al navegar. Esa es la razón de estar acá y no dentro de una pantalla:
// se puede preguntar algo, irse a Contabilidad y volver con la conversación
// intacta —el mismo motivo por el que LlamadaProvider vive ahí.
//
// POR QUÉ EMPUJA EN VEZ DE TAPAR
// En escritorio el panel corre el contenido hacia la izquierda en vez de
// superponerse. Consultar el asistente casi siempre es para contrastar con lo
// que hay en pantalla —«¿cuánto cobramos en agosto?» mirando el dashboard—, y un
// panel que tapa obliga a cerrarlo para comparar.
//
// En móvil no hay ancho para eso, así que ahí sí se superpone.
// ============================================================================
//
// LO QUE LO HACE CONVERSAR (31-10-2026)
//   · Habla primero: al abrirlo por primera vez en el día, da el resumen.
//   · Hace cosas: crea tareas, agenda reuniones y anota en fichas — siempre con
//     una tarjeta que se confirma (o diciéndole «sí»).
//   · Se le habla sin manos: corta solo al dejar de hablar, y en modo
//     conversación vuelve a escuchar después de responder.
//   · «Oye VSV» lo abre desde cualquier pantalla (opcional, Chrome y Edge).
// ============================================================================
import React, { useState, useRef, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Sparkles, X, ArrowUp, Trash2, AlertCircle, PanelRightClose, Mic, Square,
  Volume2, VolumeX, Loader2, Check, Ban, Sun, MessagesSquare, Ear, Brain, Undo2,
  Minus, Maximize2, Minimize2, PanelRight, PictureInPicture2, GripHorizontal,
} from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import {
  preguntar, olvidarConversacion, estadoAsistente, transcribir,
  confirmarAccion, cancelarAccion, resumenDelDia, olvidarConocimiento, mensajeLegible,
} from '@/services/asistenteService';
import { useVoz, useOyeVsv } from './useVoz';
import LoQueSe from './LoQueSe';

const ANCHO = 400;
const SUGERENCIAS = [
  '¿Quién me debe?',
  '¿Qué reuniones tengo hoy?',
  '¿Qué tareas están vencidas?',
];
const SUGERENCIAS_ACCIONES = [
  'Créale una tarea a … para mañana',
  'Agenda una reunión mañana a las 10',
];

// Los montos vienen redactados por el modelo dentro del texto. Se resaltan para
// que la cifra se encuentre de un vistazo sin tener que leer el párrafo entero.
const RESALTAR_MONTOS = /(\$[\d.,]+)/g;

// Respuestas a una tarjeta pendiente, dichas o escritas. Cortas a propósito:
// «no, mejor el jueves» NO es cancelar a secas — es una corrección, y va al
// modelo para que arme otra tarjeta.
const ES_SI = /^(s[ií]+|dale|ya|ok(ey)?|confirm[aoe]?|conf[ií]rm(a|alo|ala)|hazlo|h[aá]galo|de una|perfecto|correcto|claro|por favor|adelante|cr[eé]ala|agr[eé]gala|ag[eé]ndala|gu[aá]rdala)[\s.!,]*(por favor|gracias)?[\s.!]*$/i;
const ES_NO = /^(no+|cancela(lo|la|r)?|mejor no|d[eé]jalo|olv[ií]dalo|nada)[\s.!,]*(gracias)?[\s.!]*$/i;

const hoyLocal = () => new Date().toLocaleDateString('sv-SE'); // AAAA-MM-DD

// Un «tin» corto al despertar con «Oye VSV»: avisa que ya está escuchando sin
// usar la voz, que se grabaría junto con la pregunta.
function tin() {
  try {
    const C = window.AudioContext || window.webkitAudioContext;
    const ctx = new C();
    const osc = ctx.createOscillator();
    const gan = ctx.createGain();
    osc.frequency.value = 880;
    gan.gain.setValueAtTime(0.08, ctx.currentTime);
    gan.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.18);
    osc.connect(gan).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.2);
    setTimeout(() => ctx.close(), 400);
  } catch { /* sin audio, sin tin */ }
}

function TarjetaAccion({ propuesta, onConfirmar, onCancelar, ocupado }) {
  const pendiente = propuesta.estado === 'pendiente';
  return (
    <div className="max-w-[92%] overflow-hidden rounded-xl border border-[#199b4d]/30 bg-white">
      <div className="border-b border-[#efe8dd] bg-[#199b4d]/5 px-3.5 py-2">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-[#199b4d]">{propuesta.titulo}</p>
      </div>
      <dl className="space-y-1 px-3.5 py-2.5">
        {propuesta.campos.map((c) => (
          <div key={c.etiqueta} className="flex gap-3 text-[12.5px]">
            <dt className="w-[5.5rem] shrink-0 text-slate-400">{c.etiqueta}</dt>
            <dd className="text-slate-700">{c.valor}</dd>
          </div>
        ))}
      </dl>
      {pendiente ? (
        <div className="flex justify-end gap-2 border-t border-[#efe8dd] px-3 py-2">
          <button onClick={onCancelar} disabled={ocupado}
            className="rounded-lg px-3 py-1.5 text-[12px] text-slate-500 hover:bg-slate-100 disabled:opacity-40">
            Cancelar
          </button>
          <button onClick={onConfirmar} disabled={ocupado}
            className="flex items-center gap-1.5 rounded-lg bg-[#199b4d] px-3 py-1.5 text-[12px] font-medium text-white
                       hover:bg-[#158a43] disabled:opacity-50">
            {ocupado ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
            Confirmar
          </button>
        </div>
      ) : (
        <div className={`flex items-center gap-1.5 border-t border-[#efe8dd] px-3.5 py-2 text-[12px]
                         ${propuesta.estado === 'hecha' ? 'text-[#199b4d]' : 'text-slate-500'}`}>
          {propuesta.estado === 'hecha' ? <Check className="h-3.5 w-3.5" /> : <Ban className="h-3.5 w-3.5" />}
          {propuesta.resultado || (propuesta.estado === 'cancelada' ? 'Cancelado.' : '')}
        </div>
      )}
    </div>
  );
}

// Lo que acaba de aprender, con la salida a mano: enseñar algo mal entendido
// tiene que deshacerse con un clic, no buscándolo después.
function Aprendido({ nota, onOlvidar }) {
  const [estado, setEstado] = useState('vivo'); // vivo | olvidando | olvidado | error
  const olvidar = async () => {
    setEstado('olvidando');
    try { await onOlvidar(nota.id); setEstado('olvidado'); } catch { setEstado('error'); }
  };
  return (
    <div className="flex w-fit items-center gap-2 rounded-full border border-violet-200 bg-violet-50 px-2.5 py-1 text-[11px] text-violet-700">
      <Brain className="h-3 w-3" />
      {estado === 'olvidado' ? 'Olvidado' : nota.alcance === 'personal' ? 'Aprendido, solo para ti' : 'Aprendido para el equipo'}
      {estado !== 'olvidado' && nota.id && (
        <button onClick={olvidar} disabled={estado === 'olvidando'}
          className="flex items-center gap-0.5 text-violet-500 underline-offset-2 hover:underline disabled:opacity-50">
          <Undo2 className="h-3 w-3" /> {estado === 'error' ? 'Reintentar' : 'Olvidar'}
        </button>
      )}
    </div>
  );
}

function Mensaje({ mensaje, onConfirmar, onCancelar, ocupado, onOlvidar }) {
  const esUsuario = mensaje.rol === 'usuario';

  if (mensaje.error) {
    return (
      <div data-mensaje="error" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5">
        <AlertCircle className="h-4 w-4 shrink-0 text-red-500 mt-0.5" />
        <p className="text-[13px] leading-relaxed text-red-700">{mensaje.texto}</p>
      </div>
    );
  }

  if (esUsuario) {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-2xl rounded-br-md bg-[#199b4d] px-3.5 py-2 text-[13px] leading-relaxed text-white">
          {mensaje.porVoz && <Mic className="mr-1 inline h-3 w-3 opacity-70" />}
          {mensaje.texto}
        </div>
      </div>
    );
  }

  const partes = mensaje.texto.split(RESALTAR_MONTOS);
  return (
    <div className="space-y-1.5">
      <div data-mensaje="asistente" className={`max-w-[92%] rounded-2xl rounded-bl-md border px-3.5 py-2.5 text-[13px] leading-relaxed text-slate-700
                       ${mensaje.resumen ? 'border-amber-200 bg-amber-50/60' : 'border-[#efe8dd] bg-white'}`}>
        {mensaje.resumen && (
          <p className="mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-amber-600">
            <Sun className="h-3 w-3" /> Tu día
          </p>
        )}
        <span className="whitespace-pre-line">
          {partes.map((parte, i) =>
            RESALTAR_MONTOS.test(parte)
              ? <strong key={i} className="font-semibold tabular-nums text-slate-900">{parte}</strong>
              : <span key={i}>{parte}</span>
          )}
        </span>
      </div>
      {mensaje.propuesta && (
        <TarjetaAccion propuesta={mensaje.propuesta} ocupado={ocupado}
          onConfirmar={() => onConfirmar(mensaje.propuesta.id)}
          onCancelar={() => onCancelar(mensaje.propuesta.id)} />
      )}
      {mensaje.aprendizaje && <Aprendido nota={mensaje.aprendizaje} onOlvidar={onOlvidar} />}
      {mensaje.herramienta && !mensaje.propuesta && !mensaje.aprendizaje && (
        // Se muestra de dónde salió el dato. En un sistema que responde con
        // cifras del negocio, poder rastrear el origen es parte de la respuesta.
        <p className="pl-1 text-[10px] uppercase tracking-wider text-slate-400">
          {mensaje.herramienta.replace(/_/g, ' ')}
          {mensaje.ms ? ` · ${(mensaje.ms / 1000).toFixed(1)}s` : ''}
        </p>
      )}
    </div>
  );
}

function Escribiendo({ etiqueta }) {
  return (
    <div data-escribiendo className="flex w-fit items-center gap-2 rounded-2xl rounded-bl-md border border-[#efe8dd] bg-white px-3.5 py-3">
      <div className="flex gap-1">
        {[0, 1, 2].map(i => (
          <motion.span
            key={i}
            className="h-1.5 w-1.5 rounded-full bg-slate-300"
            animate={{ opacity: [0.3, 1, 0.3] }}
            transition={{ duration: 1.2, repeat: Infinity, delay: i * 0.2 }}
          />
        ))}
      </div>
      {etiqueta && <span className="text-[11px] text-slate-400">{etiqueta}</span>}
    </div>
  );
}

function Interruptor({ activo, onClick, icono: Icono, children, title }) {
  return (
    <button onClick={onClick} title={title}
      className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] transition-colors
                  ${activo
                    ? 'border-[#199b4d]/40 bg-[#199b4d]/10 text-[#167a3e]'
                    : 'border-[#efe8dd] bg-white text-slate-500 hover:text-slate-700'}`}>
      <Icono className="h-3 w-3" />
      {children}
    </button>
  );
}

// ── MODOS DE LA VENTANA (01-11-2026) ───────────────────────────────────────
// Antes el asistente era un panel que se abría con un botón del encabezado:
// para usarlo había que ir a buscarlo. Ahora está SIEMPRE en pantalla:
//   minimizado → una burbuja en la esquina, que avisa cuando hay respuesta
//   flotante   → ventana sobre el contenido, se arrastra desde el encabezado
//   acoplado   → panel al costado que le hace espacio al contenido (el de antes)
//   grande     → ventana amplia, para respuestas largas o redactar
export const MODOS = ['minimizado', 'flotante', 'acoplado', 'grande'];
const ANCHO_FLOTANTE = 400;
const ALTO_FLOTANTE = 620;
const MARGEN = 16;
const CLAVE_POSICION = 'vsvai.posicion';

function useEsMovil() {
  const consulta = '(max-width: 1023px)';
  const [movil, setMovil] = useState(() => typeof window !== 'undefined' && window.matchMedia?.(consulta).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(consulta);
    if (!mq) return;
    const f = (e) => setMovil(e.matches);
    mq.addEventListener?.('change', f);
    return () => mq.removeEventListener?.('change', f);
  }, []);
  return movil;
}

// La ventana flotante se arrastra desde el encabezado y recuerda dónde quedó.
// Se guarda la distancia a la esquina inferior derecha, no la posición
// absoluta: así sigue en «su» esquina aunque la pantalla cambie de tamaño.
function usePosicion() {
  const [pos, setPos] = useState(() => {
    try { return JSON.parse(localStorage.getItem(CLAVE_POSICION)) || { derecha: MARGEN, abajo: MARGEN }; }
    catch { return { derecha: MARGEN, abajo: MARGEN }; }
  });
  const arrastre = useRef(null);

  const acotar = useCallback(({ derecha, abajo }) => ({
    derecha: Math.min(Math.max(derecha, 8), Math.max(8, window.innerWidth - ANCHO_FLOTANTE - 8)),
    abajo: Math.min(Math.max(abajo, 8), Math.max(8, window.innerHeight - 120)),
  }), []);

  const alPresionar = useCallback((e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    arrastre.current = { x: e.clientX, y: e.clientY, inicio: pos };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }, [pos]);
  const alMover = useCallback((e) => {
    const a = arrastre.current;
    if (!a) return;
    setPos(acotar({ derecha: a.inicio.derecha - (e.clientX - a.x), abajo: a.inicio.abajo - (e.clientY - a.y) }));
  }, [acotar]);
  const alSoltar = useCallback(() => {
    if (!arrastre.current) return;
    arrastre.current = null;
    setPos(p => { try { localStorage.setItem(CLAVE_POSICION, JSON.stringify(p)); } catch { /* */ } return p; });
  }, []);

  useEffect(() => {
    const f = () => setPos(p => acotar(p));
    window.addEventListener('resize', f);
    return () => window.removeEventListener('resize', f);
  }, [acotar]);

  return { pos, manejadores: { onPointerDown: alPresionar, onPointerMove: alMover, onPointerUp: alSoltar, onPointerCancel: alSoltar } };
}

// La burbuja: el asistente minimizado. No es un botón escondido en el
// encabezado: está en la esquina, a la vista, y cuenta lo que pasa — escucha
// (rojo), habla (verde que late), o llegó una respuesta (contador y una vista
// previa de la respuesta que se va sola).
function Burbuja({ onAbrir, noLeidos, vistaPrevia, onCerrarVista, grabando, hablando, pensando }) {
  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col items-end gap-2 sm:bottom-6 sm:right-6">
      <AnimatePresence>
        {vistaPrevia && (
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6 }}
            className="relative max-w-[300px] cursor-pointer rounded-2xl rounded-br-md border border-[#efe8dd] bg-white
                       px-3.5 py-2.5 text-[12.5px] leading-relaxed text-slate-700 shadow-lg"
            onClick={onAbrir}
          >
            <button onClick={(e) => { e.stopPropagation(); onCerrarVista(); }} title="Ocultar"
              className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full border border-[#efe8dd] bg-white text-slate-400 hover:text-slate-600">
              <X className="h-3 w-3" />
            </button>
            <p className="mb-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#199b4d]">VSV AI</p>
            <p className="line-clamp-3">{vistaPrevia}</p>
          </motion.div>
        )}
      </AnimatePresence>
      <motion.button
        onClick={onAbrir}
        title="Abrir VSV AI"
        initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
        whileHover={{ scale: 1.06 }} whileTap={{ scale: 0.95 }}
        className={`relative flex h-14 w-14 items-center justify-center rounded-full text-white shadow-xl
                    ${grabando ? 'bg-red-500' : 'bg-gradient-to-br from-[#1fb25a] to-[#137a3c]'}`}
      >
        {(grabando || hablando || pensando) && (
          <motion.span className={`absolute inset-0 rounded-full ${grabando ? 'bg-red-500' : 'bg-[#199b4d]'}`}
            animate={{ scale: [1, 1.45], opacity: [0.45, 0] }} transition={{ duration: 1.3, repeat: Infinity }} />
        )}
        {grabando ? <Mic className="relative h-6 w-6" /> : <Sparkles className="relative h-6 w-6" />}
        {noLeidos > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full
                           border-2 border-white bg-amber-500 px-1 text-[10px] font-bold">
            {noLeidos > 9 ? '9+' : noLeidos}
          </span>
        )}
      </motion.button>
    </div>
  );
}

export default function PanelAsistente({ modo = 'flotante', onModo }) {
  const abierto = modo !== 'minimizado';
  const onCerrar = () => onModo?.('minimizado');
  const onAbrir = () => onModo?.('abrir');
  const { user, selectedCompany } = useAuth();
  const [mensajes, setMensajes] = useState([]);
  const [borrador, setBorrador] = useState('');
  const [pensando, setPensando] = useState(false);
  const [estado, setEstado] = useState({ revisando: true });
  const [transcribiendo, setTranscribiendo] = useState(false);
  const [resolviendo, setResolviendo] = useState(false);
  const [preparandoResumen, setPreparandoResumen] = useState(false);
  const [vista, setVista] = useState('chat'); // chat | saber
  const [noLeidos, setNoLeidos] = useState(0);
  const [vistaPrevia, setVistaPrevia] = useState(null);
  const esMovil = useEsMovil();
  const { pos, manejadores } = usePosicion();

  const disponible = estado.revisando || estado.disponible;

  const finRef = useRef(null);
  const entradaRef = useRef(null);
  const abortRef = useRef(null);
  const vozRef = useRef(null);
  const abiertoRef = useRef(abierto);
  abiertoRef.current = abierto;
  const mensajesRef = useRef(mensajes);
  mensajesRef.current = mensajes;
  const despertarPendienteRef = useRef(false);
  // Un id por sesión de navegador: identifica el hilo en el servidor.
  const conversacionId = useRef(`web-${Date.now().toString(36)}`).current;
  const credenciales = { sessionId: user?.sessionId, empresaId: selectedCompany?.id };

  const agregar = (m) => setMensajes(lista => [...lista, m]);
  // Todo error que llega al chat pasa por acá: un corte de red se dice en
  // palabras, nunca «Failed to fetch».
  const avisarError = (texto) => agregar({ rol: 'asistente', texto: mensajeLegible({ message: texto }), error: true });

  useEffect(() => {
    finRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [mensajes, pensando, transcribiendo]);

  // Lo que llega con la ventana minimizada no se pierde: suma al contador de
  // la burbuja y se asoma unos segundos como vista previa.
  const cuantosRef = useRef(0);
  useEffect(() => {
    const nuevos = mensajes.slice(cuantosRef.current);
    cuantosRef.current = mensajes.length;
    if (abierto) return;
    const delAsistente = nuevos.filter(m => m.rol === 'asistente' && !m.error);
    if (!delAsistente.length) return;
    setNoLeidos(n => n + delAsistente.length);
    setVistaPrevia(delAsistente[delAsistente.length - 1].texto);
  }, [mensajes, abierto]);
  useEffect(() => {
    if (!vistaPrevia) return;
    const t = setTimeout(() => setVistaPrevia(null), 9000);
    return () => clearTimeout(t);
  }, [vistaPrevia]);
  useEffect(() => { if (abierto) { setNoLeidos(0); setVistaPrevia(null); } }, [abierto]);

  useEffect(() => {
    if (abierto) setTimeout(() => entradaRef.current?.focus(), 250);
  }, [abierto]);

  // Escape cierra, como cualquier panel. Se registra solo mientras está abierto
  // para no interferir con los modales del resto de la aplicación.
  useEffect(() => {
    if (!abierto) return;
    const alPulsar = (e) => {
      if (e.key !== 'Escape') return;
      // Con el micrófono abierto o hablando, Escape para eso y nada más.
      if (vozRef.current?.grabando) vozRef.current.cancelar();
      else if (vozRef.current?.hablando) vozRef.current.callar();
      else onCerrar();
    };
    window.addEventListener('keydown', alPulsar);
    return () => window.removeEventListener('keydown', alPulsar);
  }, [abierto, onCerrar]);

  // Si el panel se desmonta con una consulta en vuelo, se corta.
  useEffect(() => () => abortRef.current?.abort(), []);

  // Se consulta el estado al montar y al abrir, ANTES de dejar escribir. Sin
  // esto el panel acepta la pregunta, la manda, y recién ahí avisa que no está
  // configurado. Al montar, además, para saber si «Oye VSV» puede funcionar
  // con el panel cerrado.
  useEffect(() => {
    if (!user?.sessionId) return;
    let vigente = true;
    if (abierto) setEstado(e => ({ ...e, revisando: !('disponible' in e) }));
    estadoAsistente({ sessionId: user?.sessionId }).then(r => {
      if (vigente) setEstado({ revisando: false, ...r });
    });
    return () => { vigente = false; };
  }, [abierto, user?.sessionId]);

  // ── voz ────────────────────────────────────────────────────────────────────
  // Después de hablar, en modo conversación, vuelve a escuchar. Solo si el
  // panel sigue abierto: cerrar el panel corta la conversación.
  const seguirConversando = useCallback(() => {
    const v = vozRef.current;
    if (!v?.conversacion || !abiertoRef.current) return;
    v.empezar().catch(e => avisarError(e.message));
  }, []);

  const decir = useCallback((texto, porVoz) => {
    if (porVoz) vozRef.current?.hablar(texto, { alTerminar: seguirConversando });
  }, [seguirConversando]);

  // ── acciones ───────────────────────────────────────────────────────────────
  // La última tarjeta, si sigue esperando respuesta.
  const propuestaPendiente = () => {
    const p = [...mensajesRef.current].reverse().find(m => m.propuesta)?.propuesta;
    return p?.estado === 'pendiente' ? p : null;
  };

  const actualizarPropuesta = (p) => setMensajes(lista => lista.map(m =>
    m.propuesta?.id === p.id ? { ...m, propuesta: p } : m));

  // `enChat`: se resolvió diciendo «sí» o «no» en la conversación. Entonces la
  // respuesta va también como mensaje, debajo de lo que dijo la persona; con
  // los botones basta con que la tarjeta cambie.
  const resolver = useCallback(async (id, que, { porVoz = false, enChat = false } = {}) => {
    setResolviendo(true);
    try {
      const fn = que === 'confirmar' ? confirmarAccion : cancelarAccion;
      const r = await fn(id, credenciales);
      if (r?.propuesta) actualizarPropuesta(r.propuesta);
      if (enChat && r?.respuesta) agregar({ rol: 'asistente', texto: r.respuesta });
      if (porVoz && r?.respuesta) decir(r.respuesta, true);
    } catch (e) {
      avisarError(e.message);
      // Vencida o perdida: la tarjeta deja de ofrecer botones que no sirven.
      setMensajes(lista => lista.map(m => m.propuesta?.id === id
        ? { ...m, propuesta: { ...m.propuesta, estado: 'cancelada', resultado: 'Ya no está disponible.' } } : m));
    } finally {
      setResolviendo(false);
    }
  }, [credenciales.sessionId, credenciales.empresaId, decir]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── enviar ─────────────────────────────────────────────────────────────────
  // `porVoz`: si la pregunta se dijo en voz alta, la respuesta también se dice.
  // Si se escribió, se lee en silencio: nadie quiere que la oficina entera oiga
  // la deuda de un cliente porque escribió una pregunta.
  const enviar = useCallback(async (texto, { porVoz = false } = {}) => {
    const pregunta = (texto ?? borrador).trim();
    if (!pregunta || pensando) return;

    agregar({ rol: 'usuario', texto: pregunta, porVoz });
    setBorrador('');

    // Con una tarjeta esperando, «sí» la confirma y «no» la cancela. Cualquier
    // otra cosa la deja de lado y va al modelo como corrección («mejor el
    // jueves»), que arma una tarjeta nueva.
    const pendiente = propuestaPendiente();
    if (pendiente) {
      if (ES_SI.test(pregunta)) { await resolver(pendiente.id, 'confirmar', { porVoz, enChat: true }); return; }
      if (ES_NO.test(pregunta)) { await resolver(pendiente.id, 'cancelar', { porVoz, enChat: true }); return; }
      cancelarAccion(pendiente.id, credenciales).then(r => r?.propuesta && actualizarPropuesta(
        { ...r.propuesta, resultado: 'Reemplazada por tu corrección.' })).catch(() => {});
    }

    setPensando(true);
    abortRef.current = new AbortController();
    try {
      const r = await preguntar({
        mensaje: pregunta,
        conversacionId,
        modo: porVoz ? 'voz' : 'texto',
        ...credenciales,
        signal: abortRef.current.signal,
      });
      agregar({
        rol: 'asistente', texto: r.respuesta,
        herramienta: r.herramienta, ms: r.ms, propuesta: r.propuesta || null,
        aprendizaje: r.aprendizaje || null,
      });
      decir(r.respuesta, porVoz);
    } catch (error) {
      avisarError(error.message);
    } finally {
      setPensando(false);
    }
  }, [borrador, pensando, conversacionId, credenciales.sessionId, credenciales.empresaId, resolver, decir]); // eslint-disable-line react-hooks/exhaustive-deps

  // El audio grabado se transcribe y entra como pregunta. Se envía directo, sin
  // pasar por la caja de texto: hablarle y tener que apretar «enviar» después
  // le quita todo el sentido.
  const alTenerAudio = useCallback(async ({ audioBase64, formato, error }) => {
    if (error) { avisarError(error.message); return; }
    setTranscribiendo(true);
    try {
      const { texto } = await transcribir({ audioBase64, formato, ...credenciales });
      if (!texto?.trim()) {
        agregar({ rol: 'asistente', texto: 'No te entendí bien. ¿Me lo repites?' });
        decir('No te entendí bien. ¿Me lo repites?', true);
        return;
      }
      setTranscribiendo(false);
      await enviar(texto, { porVoz: true });
    } catch (e) {
      avisarError(e.message);
    } finally {
      setTranscribiendo(false);
    }
  }, [enviar, decir, credenciales.sessionId, credenciales.empresaId]); // eslint-disable-line react-hooks/exhaustive-deps

  const voz = useVoz({ onAudio: alTenerAudio });
  // Las funciones de arriba se definen antes que `voz`; la referencia les da
  // acceso sin meterlo en sus dependencias.
  vozRef.current = voz;
  const conVoz = voz.soportada && estado.voz === true;
  const conAcciones = estado.acciones === true;
  const conAprendizaje = estado.aprendizaje === true;

  const alPulsarMicrofono = async () => {
    if (voz.grabando) { voz.terminar(); return; }
    try {
      await voz.empezar();
    } catch (e) {
      avisarError(e.message);
    }
  };

  // ── «Oye VSV» ─────────────────────────────────────────────────────────────
  const despertar = useOyeVsv({
    // Se pausa mientras otra cosa usa el micrófono o los parlantes: si no, el
    // reconocedor oiría al propio asistente hablando.
    pausado: !conVoz || voz.grabando || voz.hablando || pensando || transcribiendo,
    onDespertar: () => {
      tin();
      if (abiertoRef.current) { voz.empezar().catch(e => avisarError(e.message)); return; }
      despertarPendienteRef.current = true;
      onAbrir?.();
    },
  });

  // Cerrar el panel apaga el micrófono y calla la voz. Abrirlo con «Oye VSV»
  // empieza a escuchar en cuanto el panel está a la vista.
  useEffect(() => {
    if (!abierto) { voz.cancelar(); voz.callar(); return; }
    if (despertarPendienteRef.current) {
      despertarPendienteRef.current = false;
      setTimeout(() => vozRef.current?.empezar().catch(e => avisarError(e.message)), 350);
    }
  }, [abierto]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── resumen del día ───────────────────────────────────────────────────────
  // Una vez por día y por usuario, al abrir el panel con la conversación vacía:
  // el asistente saluda y cuenta lo importante sin que nadie pregunte.
  const pedirResumen = useCallback(async ({ hablado = false } = {}) => {
    setPreparandoResumen(true);
    try {
      const r = await resumenDelDia({ conversacionId, modo: hablado ? 'voz' : 'texto', ...credenciales });
      agregar({ rol: 'asistente', texto: r.respuesta, resumen: true });
      decir(r.respuesta, hablado);
    } catch (e) {
      avisarError(e.message);
    } finally {
      setPreparandoResumen(false);
    }
  }, [conversacionId, credenciales.sessionId, credenciales.empresaId, decir]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!abierto || estado.revisando || !estado.disponible || mensajes.length) return;
    const clave = `vsvai.resumen.${user?.id || user?.usuarioId || 'yo'}`;
    try { if (localStorage.getItem(clave) === hoyLocal()) return; localStorage.setItem(clave, hoyLocal()); } catch { /* */ }
    // Si lo despertaron con la voz o está en modo conversación, el resumen
    // también se dice. Si lo abrieron con un clic, se lee en silencio.
    pedirResumen({ hablado: voz.conversacion && !voz.silenciada });
  }, [abierto, estado.revisando, estado.disponible]); // eslint-disable-line react-hooks/exhaustive-deps

  const limpiar = () => {
    voz.callar();
    setMensajes([]);
    olvidarConversacion({ conversacionId, sessionId: user?.sessionId });
  };

  const alTeclear = (e) => {
    // Enter envía, Shift+Enter salta de línea. Es lo que espera cualquiera que
    // haya usado un chat.
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      enviar();
    }
  };

  const ocupado = pensando || transcribiendo || preparandoResumen;
  const etiquetaEspera = transcribiendo ? 'Transcribiendo…' : preparandoResumen ? 'Revisando tu día…' : null;

  // ── la ventana según el modo ─────────────────────────────────────────────
  // En móvil no hay lugar para flotar: cualquier modo abierto ocupa la pantalla.
  const forma = esMovil ? 'movil' : modo;
  const contenedor = {
    acoplado: 'relative h-full border-l border-[#efe8dd] bg-[#faf9f7]',
    flotante: 'fixed z-50 rounded-2xl border border-[#e6ded1] bg-[#faf9f7] shadow-2xl overflow-hidden',
    grande: 'fixed inset-x-0 z-50 mx-auto rounded-2xl border border-[#e6ded1] bg-[#faf9f7] shadow-2xl overflow-hidden',
    movil: 'fixed inset-0 z-50 bg-[#faf9f7]',
  }[forma];
  const estiloContenedor = forma === 'flotante'
    ? { right: pos.derecha, bottom: pos.abajo, width: ANCHO_FLOTANTE,
        height: `min(${ALTO_FLOTANTE}px, calc(100vh - ${pos.abajo + MARGEN}px))` }
    : forma === 'grande' ? { top: '6vh', width: 'min(920px, 94vw)', height: '88vh' }
    : forma === 'acoplado' ? { width: ANCHO } : undefined;
  const animacion = forma === 'acoplado'
    ? { initial: { width: 0, opacity: 0 }, animate: { width: ANCHO, opacity: 1 }, exit: { width: 0, opacity: 0 } }
    : { initial: { opacity: 0, y: 24, scale: 0.97 }, animate: { opacity: 1, y: 0, scale: 1 }, exit: { opacity: 0, y: 24, scale: 0.97 } };

  const BotonVentana = ({ onClick, title, icono: Icono, activo }) => (
    <button onClick={onClick} title={title}
      className={`hidden h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-slate-100 lg:flex
                  ${activo ? 'text-[#199b4d]' : 'text-slate-400 hover:text-slate-600'}`}>
      <Icono className="h-4 w-4" />
    </button>
  );

  return (
    <>
    <AnimatePresence>
      {!abierto && (
        <Burbuja onAbrir={onAbrir} noLeidos={noLeidos} vistaPrevia={vistaPrevia}
          onCerrarVista={() => setVistaPrevia(null)}
          grabando={voz.grabando} hablando={voz.hablando} pensando={ocupado} />
      )}
    </AnimatePresence>
    <AnimatePresence>
      {abierto && (
        <>
          {/* «Grande» oscurece levemente el fondo: es para concentrarse en la
              respuesta. Flotante y acoplado, no: son para trabajar al lado. */}
          {forma === 'grande' && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              onClick={() => onModo?.('flotante')}
              className="fixed inset-0 z-40 bg-slate-900/25 backdrop-blur-[2px]" />
          )}

          <motion.aside
            {...animacion}
            transition={{ type: 'spring', stiffness: 340, damping: 32 }}
            className={`flex flex-col ${contenedor}`}
            style={estiloContenedor}
          >
            <div className="flex h-full w-full flex-col" style={forma === 'acoplado' ? { width: ANCHO } : undefined}>

              <header
                {...(forma === 'flotante' ? manejadores : {})}
                className={`flex select-none items-center justify-between border-b border-[#efe8dd] bg-white px-4 py-3
                            ${forma === 'flotante' ? 'cursor-grab active:cursor-grabbing' : ''}`}>
                <div className="flex items-center gap-2">
                  <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#199b4d]">
                    <Sparkles className="h-4 w-4 text-white" />
                  </div>
                  <div className="leading-tight">
                    <p className="text-[13px] font-semibold text-slate-800">VSV AI</p>
                    <p className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-slate-400">
                      {voz.grabando ? <span className="text-red-500">Escuchando…</span>
                        : voz.hablando ? <span className="text-[#199b4d]">Hablando…</span>
                        : ocupado ? 'Pensando…' : 'Asistente interno'}
                      {forma === 'flotante' && <GripHorizontal className="h-3 w-3 text-slate-300" />}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-0.5">
                  {conAprendizaje && (
                    <button onClick={() => setVista(v => v === 'saber' ? 'chat' : 'saber')} title="Lo que sé"
                      className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-slate-100
                                  ${vista === 'saber' ? 'text-violet-600' : 'text-slate-400 hover:text-slate-600'}`}>
                      <Brain className="h-4 w-4" />
                    </button>
                  )}
                  {mensajes.length > 0 && (
                    <button onClick={limpiar} title="Borrar conversación"
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                  <span className="mx-0.5 hidden h-5 w-px bg-[#efe8dd] lg:block" />
                  <BotonVentana onClick={() => onModo?.(modo === 'acoplado' ? 'flotante' : 'acoplado')}
                    title={modo === 'acoplado' ? 'Soltar como ventana flotante' : 'Acoplar al costado'}
                    icono={modo === 'acoplado' ? PictureInPicture2 : PanelRight} />
                  <BotonVentana onClick={() => onModo?.(modo === 'grande' ? 'flotante' : 'grande')}
                    title={modo === 'grande' ? 'Achicar' : 'Agrandar'}
                    icono={modo === 'grande' ? Minimize2 : Maximize2} />
                  <button onClick={onCerrar} title="Minimizar"
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600">
                    <Minus className="hidden h-4 w-4 lg:block" />
                    <X className="h-4 w-4 lg:hidden" />
                  </button>
                </div>
              </header>

              {/* LA VOZ, A LA VISTA. Tres interruptores y no un menú: son
                  decisiones que se toman según dónde está uno sentado (en la
                  oficina con gente, sola en la casa) y se cambian seguido. */}
              {conVoz && (
                <div className="flex flex-wrap items-center gap-1.5 border-b border-[#efe8dd] bg-white/60 px-4 py-2">
                  {voz.puedeHablar && (
                    <Interruptor activo={!voz.silenciada} onClick={voz.alternarSilencio}
                      icono={voz.silenciada ? VolumeX : Volume2}
                      title="Si te respondo en voz alta cuando me hablas">
                      Respondo hablando
                    </Interruptor>
                  )}
                  <Interruptor activo={voz.conversacion} onClick={voz.alternarConversacion} icono={MessagesSquare}
                    title="Después de responder vuelvo a escucharte, sin tocar el micrófono. Si no dices nada, me quedo callado.">
                    Conversación
                  </Interruptor>
                  {despertar.soportado && (
                    <Interruptor activo={despertar.activo} onClick={despertar.alternar} icono={Ear}
                      title="Di «Oye VSV» desde cualquier pantalla para llamarme. Usa el reconocimiento de voz del navegador (procesado por Google) solo para detectar la frase; se pausa en segundo plano.">
                      «Oye VSV»
                    </Interruptor>
                  )}
                  {(voz.hablando) && (
                    <button onClick={voz.callar} className="ml-auto text-[11px] text-slate-400 hover:text-slate-600">
                      Callar
                    </button>
                  )}
                </div>
              )}
              {despertar.error && (
                <p className="border-b border-amber-200/70 bg-amber-50 px-4 py-2 text-[11px] text-amber-800">{despertar.error}</p>
              )}

              {/* Cuando el asistente no está disponible se avisa ACÁ, antes de
                  la caja de escritura y en tono informativo. Antes el aviso
                  aparecía como respuesta a la pregunta —o sea, después de
                  escribirla— y con aspecto de error del usuario. */}
              {!estado.revisando && !estado.disponible && (
                <div className="flex items-start gap-2 border-b border-amber-200/70 bg-amber-50 px-4 py-3">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                  <p className="text-[12px] leading-relaxed text-amber-800">
                    {estado.motivo === 'sin_configurar'
                      ? 'El asistente todavía no está habilitado en este ambiente.'
                      : estado.motivo === 'modelo_caido'
                        ? 'El asistente está conectado pero el modelo no responde. Vuelve a intentar en un rato.'
                        : 'No se pudo conectar con el asistente. Vuelve a intentar en un rato.'}
                    {' '}Puedes seguir usando el resto de VSV PRO con normalidad.
                  </p>
                </div>
              )}

              {/* El contenido se ancla abajo con `mt-auto` en el envoltorio, no
                  con `justify-end` en el contenedor: justify-end sobre un área
                  con scroll corta los mensajes de arriba y no deja subir. Así el
                  hueco queda arriba cuando hay poco, y hay scroll normal cuando
                  la conversación crece. */}
              {vista === 'saber' ? (
                <LoQueSe credenciales={credenciales} onVolver={() => setVista('chat')} />
              ) : (<>
              <div className="custom-scrollbar flex flex-1 flex-col overflow-y-auto p-4">
                <div className="mt-auto space-y-3">
                {mensajes.length === 0 && !ocupado && (
                  <div>
                    <p className="text-[13px] leading-relaxed text-slate-700">
                      Hola{user?.nombre ? `, ${String(user.nombre).split(' ')[0]}` : ''}. ¿En qué te ayudo?
                    </p>
                    <p className="mt-1 text-[13px] leading-relaxed text-slate-500">
                      Pregúntame por cobros, clientes, tareas, reuniones, contabilidad,
                      facturas, F29, Previred, sueldos, bancos o auditoría
                      {conAcciones ? ', o pídeme que cree una tarea o agende una reunión' : ''}.
                      {conAprendizaje ? ' Y si me enseñas algo, lo recuerdo.' : ''}
                      {conVoz ? ' También puedes hablarme.' : ''}
                    </p>
                    <div className="mt-5 space-y-1.5">
                      <button onClick={() => pedirResumen()} disabled={!disponible}
                        className="flex w-full items-center gap-2 rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2 text-left text-[13px]
                                   text-amber-800 transition-colors hover:border-amber-300 disabled:cursor-not-allowed disabled:opacity-40">
                        <Sun className="h-3.5 w-3.5" /> ¿Cómo viene mi día?
                      </button>
                      {conAprendizaje && (
                        <button onClick={() => enviar('Aprendamos algo nuevo')} disabled={!disponible}
                          className="flex w-full items-center gap-2 rounded-lg border border-violet-200 bg-violet-50/60 px-3 py-2 text-left text-[13px]
                                     text-violet-800 transition-colors hover:border-violet-300 disabled:cursor-not-allowed disabled:opacity-40">
                          <Brain className="h-3.5 w-3.5" /> Aprendamos algo nuevo
                        </button>
                      )}
                      {conAcciones && SUGERENCIAS_ACCIONES.map(s => (
                        <button key={s} onClick={() => { setBorrador(s.replace(' … ', ' ')); entradaRef.current?.focus(); }}
                          disabled={!disponible}
                          className="block w-full rounded-lg border border-dashed border-[#efe8dd] bg-white px-3 py-2 text-left text-[13px]
                                     text-slate-500 transition-colors hover:border-[#199b4d]/40 hover:text-slate-900
                                     disabled:cursor-not-allowed disabled:opacity-40">
                          {s}
                        </button>
                      ))}
                      {SUGERENCIAS.map(s => (
                        <button key={s} onClick={() => enviar(s)} disabled={!disponible}
                          className="block w-full rounded-lg border border-[#efe8dd] bg-white px-3 py-2 text-left text-[13px]
                                     text-slate-600 transition-colors hover:border-[#199b4d]/40 hover:text-slate-900
                                     disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-[#efe8dd]">
                          {s}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {mensajes.map((m, i) => (
                  <Mensaje key={i} mensaje={m} ocupado={resolviendo}
                    onOlvidar={(id) => olvidarConocimiento(id, credenciales)}
                    onConfirmar={(id) => resolver(id, 'confirmar')}
                    onCancelar={(id) => resolver(id, 'cancelar')} />
                ))}
                {ocupado && <Escribiendo etiqueta={etiquetaEspera} />}
                <div ref={finRef} />
                </div>
              </div>

              <div className="border-t border-[#efe8dd] bg-white p-3">
                <div className="flex items-end gap-2 rounded-xl border border-[#efe8dd] bg-[#faf9f7] px-3 py-2
                                focus-within:border-[#199b4d]/50 focus-within:bg-white transition-colors">
                  <textarea
                    ref={entradaRef}
                    rows={1}
                    value={borrador}
                    onChange={(e) => {
                      setBorrador(e.target.value);
                      // Crece con el texto hasta un tope; sin esto una pregunta
                      // larga se lee por una rendija de una línea.
                      e.target.style.height = 'auto';
                      e.target.style.height = `${Math.min(e.target.scrollHeight, 120)}px`;
                    }}
                    onKeyDown={alTeclear}
                    placeholder={voz.grabando ? (voz.escuchandoVoz ? 'Te escucho… corto cuando termines' : 'Habla cuando quieras…')
                      : transcribiendo ? 'Transcribiendo…'
                      : disponible ? (conVoz ? 'Escribe o pulsa el micrófono…' : 'Pregunta algo…')
                      : 'No disponible por ahora'}
                    disabled={ocupado || voz.grabando || !disponible}
                    className="max-h-[120px] flex-1 resize-none bg-transparent text-[13px] leading-relaxed
                               text-slate-700 placeholder:text-slate-400 focus:outline-none disabled:opacity-50"
                  />
                  {conVoz && !borrador.trim() && (
                    <button
                      onClick={alPulsarMicrofono}
                      disabled={ocupado || !disponible}
                      title={voz.grabando ? 'Terminar y enviar' : 'Hablar'}
                      className={`relative flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors
                                  disabled:opacity-25 ${voz.grabando
                                    ? 'bg-red-500 text-white'
                                    : 'text-slate-500 hover:bg-slate-100 hover:text-[#199b4d]'}`}
                    >
                      {voz.grabando && (
                        <motion.span className="absolute inset-0 rounded-lg bg-red-500"
                          animate={{ scale: [1, voz.escuchandoVoz ? 1.6 : 1.3], opacity: [0.5, 0] }}
                          transition={{ duration: 1.1, repeat: Infinity }} />
                      )}
                      {transcribiendo
                        ? <Loader2 className="h-4 w-4 animate-spin" />
                        : voz.grabando
                          ? <Square className="relative h-3.5 w-3.5 fill-current" />
                          : <Mic className="h-4 w-4" />}
                    </button>
                  )}
                  <button
                    onClick={() => enviar()}
                    disabled={!borrador.trim() || ocupado || !disponible}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#199b4d] text-white
                               transition-opacity disabled:opacity-25"
                  >
                    <ArrowUp className="h-4 w-4" />
                  </button>
                </div>
                <p className="mt-1.5 px-1 text-[10px] text-slate-400">
                  {conAcciones
                    ? 'Antes de crear o agendar algo, te muestro qué voy a hacer y lo confirmas.'
                    : 'Solo consulta. No modifica nada.'}
                </p>
              </div>
              </>)}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
    </>
  );
}
