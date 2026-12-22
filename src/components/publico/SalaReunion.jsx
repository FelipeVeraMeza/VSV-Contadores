// ============================================================================
// LA SALA DE LA REUNIÓN · /reunion/:token · 16-12-2026
// ----------------------------------------------------------------------------
// Lo que abre el cliente desde la confirmación (WhatsApp, correo o la landing
// /agendar). Antes le llegaba el enlace pelado del servidor de video: sin la
// marca, sin la hora y sin forma de cambiarla. Acá ve, con la marca de Simple
// Pyme:
//   · cuándo es y con quién, con la cuenta regresiva;
//   · «Agregar a mi calendario» y «Cambiar hora» (las horas libres reales de
//     quien lo atiende, las mismas reglas que /agendar);
//   · 10 minutos antes, el botón para entrar: el video se abre AQUÍ adentro
//     (SalaJitsi, el mismo componente del sistema) y a quien atiende le llega
//     el aviso «ya está en la sala».
//
// El token del enlace lo firma el servidor (utils/salaPublica.js): no hay
// sesión. La sala de video no viaja hasta que la sala abre.
// ============================================================================
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CalendarDays, Check, Clock, Loader2, RefreshCw, Video, X } from 'lucide-react';
import logo from '@/lib/ov/logo-oficinas-tributarias.png';
import SalaJitsi from '@/components/reuniones/SalaJitsi';
import { salaPublica, enlaceCalendario } from '@/services/agendaApi';

const BOTON = 'inline-flex items-center justify-center gap-2 rounded-lg bg-[#15803f] px-5 py-3 text-[15px] font-semibold text-white shadow-sm transition-colors hover:bg-[#126535] disabled:opacity-50 disabled:pointer-events-none';
const BOTON_2 = 'inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-[14px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50';

const mayus = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);
const dos = (n) => String(n).padStart(2, '0');

// «2 días 3 h», «1 h 05 min», «04:59». Lo que falta, como se lee de un vistazo.
function faltaTexto(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d >= 1) return `${d} ${d === 1 ? 'día' : 'días'}${h ? ` ${h} h` : ''}`;
  if (h >= 1) return `${h} h ${dos(m)} min`;
  return `${dos(m)}:${dos(s % 60)}`;
}

function Cabecera() {
  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-2.5">
        <img src={logo} alt="Oficinas Tributarias Simple Pyme" className="h-9 w-auto sm:h-10" />
      </div>
    </header>
  );
}

// Elegir otra hora: los días en una fila que se desliza y las horas en grilla,
// igual que en /agendar.
function CambiarHora({ token, actual, onListo, onCerrar }) {
  const [dias, setDias] = useState(null);
  const [error, setError] = useState(null);
  const [dia, setDia] = useState(null);
  const [hora, setHora] = useState(null);
  const [enviando, setEnviando] = useState(false);

  const cargar = useCallback(() => {
    setError(null);
    salaPublica.horarios(token)
      .then((d) => { setDias(d.dias); setDia((x) => (x && d.dias.some((y) => y.dia === x) ? x : d.dias[0]?.dia || null)); })
      .catch((e) => setError(e.message));
  }, [token]);
  useEffect(() => { cargar(); }, [cargar]);

  const elegido = dias?.find((d) => d.dia === dia) || null;

  const confirmar = async () => {
    if (!dia || !hora) return;
    setEnviando(true);
    setError(null);
    try {
      const r = await salaPublica.cambiar(token, `${dia} ${hora}`);
      onListo(r.reunion, r.aviso);
    } catch (e) {
      setError(e.message);
      if (e.status === 409) { setHora(null); cargar(); }
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="mt-6 rounded-xl border border-slate-200 bg-[#f6f7f5] p-4 text-left">
      <div className="mb-3 flex items-center justify-between">
        <p className="text-[15px] font-semibold text-[#2f3a40]">Elige la nueva hora</p>
        <button type="button" onClick={onCerrar} className="rounded p-1 text-slate-500 hover:bg-white" aria-label="Cerrar">
          <X className="h-4 w-4" />
        </button>
      </div>
      {!dias && !error && <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-[#15803f]" /></div>}
      {dias && !dias.length && <p className="py-4 text-[14px] text-slate-600">No quedan horas libres en los próximos días. Responde el WhatsApp y lo coordinamos.</p>}
      {dias?.length > 0 && (
        <>
          <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-2">
            {dias.map((d) => (
              <button key={d.dia} type="button" onClick={() => { setDia(d.dia); setHora(null); }}
                className={`shrink-0 rounded-lg border px-3 py-2 text-center transition-colors ${dia === d.dia ? 'border-[#1fa34a] bg-[#15803f] text-white' : 'border-slate-200 bg-white hover:border-slate-300'}`}>
                <span className="block text-[13px] font-semibold">{d.nombre}</span>
                <span className={`block text-[12px] ${dia === d.dia ? 'text-white/85' : 'text-slate-500'}`}>{d.fecha}</span>
              </button>
            ))}
          </div>
          <div className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-5">
            {elegido?.horas.map((h) => {
              const esLaActual = elegido.dia === actual.dia && h === actual.hora;
              return (
                <button key={h} type="button" disabled={esLaActual} onClick={() => setHora(h)}
                  title={esLaActual ? 'Tu hora actual' : undefined}
                  className={`rounded-lg border py-2 text-[14px] font-medium transition-colors disabled:cursor-not-allowed disabled:border-dashed disabled:text-slate-400 ${hora === h ? 'border-[#1fa34a] bg-[#15803f] text-white' : 'border-slate-200 bg-white hover:border-[#1fa34a]'}`}>
                  {h}
                </button>
              );
            })}
          </div>
        </>
      )}
      {error && (
        <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-[13px] text-red-700" role="alert">
          {error}{!dias && <button type="button" onClick={cargar} className="ml-2 font-semibold underline">Reintentar</button>}
        </p>
      )}
      {dias?.length > 0 && (
        <button type="button" onClick={confirmar} disabled={!hora || enviando} className={`${BOTON} mt-4 w-full`}>
          {enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
          {hora && elegido ? `Cambiar al ${elegido.nombre.toLowerCase()} ${elegido.fecha} a las ${hora}` : 'Elige una hora'}
        </button>
      )}
    </div>
  );
}

export default function SalaReunion() {
  const { token } = useParams();
  const [datos, setDatos] = useState(null);       // { reunion, video, desfase }
  const [error, setError] = useState(null);
  const [ahora, setAhora] = useState(() => Date.now());
  const [cambiando, setCambiando] = useState(false);
  const [aviso, setAviso] = useState(null);
  const [dentro, setDentro] = useState(false);
  const [salio, setSalio] = useState(false);
  const pidiendo = useRef(false);

  const cargar = useCallback(async () => {
    if (pidiendo.current) return;
    pidiendo.current = true;
    try {
      const d = await salaPublica.ver(token);
      // La cuenta regresiva va con la hora del SERVIDOR: un celular con la
      // hora corrida no puede abrir la sala antes ni dejarla cerrada.
      const desfase = d.ahora ? new Date(d.ahora).getTime() - Date.now() : 0;
      setDatos({ reunion: d.reunion, video: d.video, desfase });
      setError(null);
    } catch (e) {
      setError({ mensaje: e.message, status: e.status });
    } finally {
      pidiendo.current = false;
    }
  }, [token]);

  useEffect(() => {
    const previo = document.title;
    document.title = 'Tu videollamada · Simple Pyme';
    cargar();
    return () => { document.title = previo; };
  }, [cargar]);

  // El reloj, cada segundo. Y cada 5 minutos se vuelve a preguntar: si el
  // equipo movió o canceló la reunión, la página no queda mintiendo.
  useEffect(() => {
    const t = setInterval(() => setAhora(Date.now()), 1000);
    const r = setInterval(() => { if (!dentro) cargar(); }, 5 * 60 * 1000);
    return () => { clearInterval(t); clearInterval(r); };
  }, [cargar, dentro]);

  const reunion = datos?.reunion;
  const inicio = reunion?.iniciaAt ? new Date(reunion.iniciaAt).getTime() : null;
  const ahoraServidor = ahora + (datos?.desfase || 0);
  const falta = inicio ? inicio - ahoraServidor : 0;

  // Cuando llega el momento de abrir (10 minutos antes), se pide de nuevo la
  // reunión: recién ahí viene la sala de video. Si el servidor todavía dice
  // «antes» (segundos de diferencia), se vuelve a preguntar cada 20 segundos.
  const porAbrir = reunion?.momento === 'antes' && falta <= 10 * 60 * 1000;
  useEffect(() => {
    if (!porAbrir) return undefined;
    cargar();
    const t = setInterval(cargar, 20 * 1000);
    return () => clearInterval(t);
  }, [porAbrir, cargar]);

  const calendario = useMemo(() => (reunion?.iniciaAt
    ? enlaceCalendario({ iniciaAt: reunion.iniciaAt, duracionMin: reunion.duracionMin, enlace: window.location.href })
    : null), [reunion?.iniciaAt, reunion?.duracionMin]);

  const entrar = () => {
    setDentro(true);
    setSalio(false);
    salaPublica.entrar(token);
  };

  // --- Dentro de la videollamada: el video ocupa la pantalla ---
  if (dentro && datos?.video) {
    return (
      <div className="flex h-[100dvh] flex-col bg-slate-950">
        <div className="flex items-center justify-between gap-3 bg-white px-3 py-2">
          <img src={logo} alt="Simple Pyme" className="h-7 w-auto" />
          <span className="min-w-0 truncate text-[13px] font-medium text-slate-600">
            {reunion.conQuien ? `Con ${reunion.conQuien}` : 'Videollamada'} · {reunion.hora}
          </span>
        </div>
        <div className="min-h-0 flex-1">
          <SalaJitsi
            sala={datos.video.sala}
            dominio={datos.video.dominio}
            jwt={datos.video.jwt}
            titulo="Videollamada con Simple Pyme"
            nombreUsuario={reunion.nombre || 'Invitado'}
            onColgar={() => { setDentro(false); setSalio(true); }}
          />
        </div>
      </div>
    );
  }

  let cuerpo;
  if (error) {
    cuerpo = (
      <div className="py-6 text-center">
        <p className="text-[16px] font-semibold text-[#2f3a40]">{error.status === 404 ? 'Este enlace no es válido' : 'No se pudo cargar tu reunión'}</p>
        <p className="mt-2 text-[14px] text-slate-600">
          {error.status === 404 ? 'Pide que te reenvíen el enlace por WhatsApp, o agenda una hora nueva.' : error.mensaje}
        </p>
        {error.status === 404
          ? <Link to="/agendar" className={`${BOTON} mt-5`}>Agendar una videollamada</Link>
          : <button type="button" onClick={cargar} className={`${BOTON} mt-5`}><RefreshCw className="h-4 w-4" /> Reintentar</button>}
      </div>
    );
  } else if (!reunion) {
    cuerpo = <div className="flex justify-center py-16"><Loader2 className="h-7 w-7 animate-spin text-[#15803f]" /></div>;
  } else if (reunion.momento === 'cancelada' || reunion.momento === 'terminada') {
    const cancelada = reunion.momento === 'cancelada';
    cuerpo = (
      <div className="py-4 text-center">
        <p className="text-[13px] font-semibold uppercase tracking-wide text-slate-500">{cancelada ? 'Reunión cancelada' : 'Reunión terminada'}</p>
        <h1 className="mt-2 text-[22px] font-bold text-[#2f3a40]">
          {cancelada ? 'Esta videollamada se canceló' : 'Esta videollamada ya terminó'}
        </h1>
        {reunion.cuando && <p className={`mt-2 text-[15px] text-slate-500 ${cancelada ? 'line-through' : ''}`}>{mayus(reunion.cuando)}</p>}
        <p className="mt-4 text-[14px] text-slate-600">
          {cancelada ? '¿Quieres otra hora? Agéndala acá mismo.' : '¿Necesitas conversar de nuevo? Agenda otra videollamada.'}
        </p>
        <Link to="/agendar" className={`${BOTON} mt-5`}>
          <CalendarDays className="h-4 w-4" /> Agendar una videollamada
        </Link>
      </div>
    );
  } else {
    const abierta = reunion.momento === 'abierta' && datos.video;
    const yaEmpezo = falta <= 0;
    cuerpo = (
      <div className="text-center">
        <p className="text-[13px] font-semibold uppercase tracking-wide text-[#15803f]">
          {abierta ? (yaEmpezo ? 'La videollamada está en curso' : 'La sala está abierta') : 'Videollamada agendada'}
        </p>
        {reunion.nombre && <p className="mt-3 text-[15px] text-slate-600">Hola {reunion.nombre}, te esperamos el</p>}
        <h1 className="mt-1 text-[24px] font-bold leading-tight text-[#2f3a40] sm:text-[28px]">
          {mayus(reunion.cuando)}
        </h1>
        <p className="mt-2 inline-flex items-center gap-1 text-[14px] text-slate-600">
          <Clock className="h-4 w-4" /> {reunion.duracionMin} minutos, hora de Chile
        </p>
        {reunion.conQuien && <p className="mt-0.5 text-[14px] text-slate-600">Te atiende {reunion.conQuien}</p>}

        {aviso && (
          <p className="mx-auto mt-4 max-w-md rounded-lg bg-[#1fa34a]/10 px-3 py-2 text-[14px] text-[#17803a]" role="status">
            <Check className="mr-1 inline h-4 w-4" />{aviso}
          </p>
        )}

        {abierta ? (
          <div className="mt-6">
            {salio && <p className="mb-3 text-[14px] text-slate-600">Saliste de la videollamada. Si se cortó, vuelve a entrar.</p>}
            <button type="button" onClick={entrar} className={`${BOTON} w-full py-4 text-[16px] sm:w-auto sm:px-10`}>
              <Video className="h-5 w-5" /> {salio ? 'Volver a entrar' : 'Entrar a la videollamada'}
            </button>
            <p className="mt-3 text-[13px] text-slate-500">
              {yaEmpezo ? 'Ya empezó: entra cuando quieras.' : `Empieza en ${faltaTexto(falta)}. Puedes entrar desde ya y probar tu cámara.`}
            </p>
          </div>
        ) : (
          <>
            <div className="mx-auto mt-6 max-w-xs rounded-xl border border-slate-200 bg-[#f6f7f5] px-4 py-4">
              <p className="text-[12px] font-semibold uppercase tracking-wide text-slate-500">Falta</p>
              <p className="mt-1 text-[30px] font-bold tabular-nums text-[#2f3a40]" aria-live="off">{faltaTexto(falta)}</p>
              <p className="mt-1 text-[12px] text-slate-500">La sala se abre 10 minutos antes.</p>
            </div>
            {!cambiando && (
              <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
                {calendario && (
                  <a href={calendario} target="_blank" rel="noopener noreferrer" className={BOTON_2}>
                    <CalendarDays className="h-4 w-4" /> Agregar a mi calendario
                  </a>
                )}
                {reunion.puedeCambiar && (
                  <button type="button" onClick={() => { setCambiando(true); setAviso(null); }} className={BOTON_2}>
                    <RefreshCw className="h-4 w-4" /> Cambiar hora
                  </button>
                )}
              </div>
            )}
            {cambiando && (
              <CambiarHora
                token={token}
                actual={reunion}
                onCerrar={() => setCambiando(false)}
                onListo={(nueva, a) => {
                  setDatos((d) => ({ ...d, reunion: nueva, video: null }));
                  setCambiando(false);
                  setAviso(`Listo, la cambiamos para el ${nueva.cuando}.${a?.whatsapp || a?.correo ? ` Te lo confirmamos por ${[a.whatsapp && 'WhatsApp', a.correo && 'correo'].filter(Boolean).join(' y ')}.` : ''}`);
                }}
              />
            )}
          </>
        )}

        <ul className="mx-auto mt-8 max-w-md space-y-2 border-t border-slate-100 pt-5 text-left text-[13px] text-slate-600">
          <li className="flex gap-2"><Video className="mt-0.5 h-4 w-4 shrink-0 text-[#15803f]" /> Desde el celular o el computador, sin instalar nada. El navegador te pedirá permiso para la cámara y el micrófono.</li>
          <li className="flex gap-2"><CalendarDays className="mt-0.5 h-4 w-4 shrink-0 text-[#15803f]" /> Guarda este enlace: es el mismo para entrar y para cambiar la hora.</li>
        </ul>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#f6f7f5] text-[#2f3a40]">
      <Cabecera />
      <main className="flex-1 px-4 py-8 sm:py-14">
        <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-8">
          {cuerpo}
        </div>
      </main>
      <footer className="pb-6 text-center text-[12px] text-slate-400">Oficinas Tributarias Simple Pyme</footer>
    </div>
  );
}
