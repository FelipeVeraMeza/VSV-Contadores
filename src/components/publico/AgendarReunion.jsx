// ============================================================================
// LANDING /agendar · «Conversemos 30 minutos sobre tu empresa» · 16-12-2026
// ----------------------------------------------------------------------------
// A donde llega quien viene de WhatsApp, Instagram, un anuncio o la web: elige
// de qué quiere hablar, una hora libre de verdad (la agenda de Octopus) y deja
// su nombre y celular. Se crea su prospecto y la videollamada, y le llega la
// confirmación con el enlace por WhatsApp y correo.
//
// Diseño: la marca de la oficina virtual (verde #1fa34a, gris #2f3a40, fondo
// #f6f7f5, el mismo logo). Primero el celular: de ahí llega casi todo. Los tres
// pasos se ven en la misma página: nadie se pierde entre pantallas.
// ============================================================================
import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Check, Clock, Loader2, MessageCircle, ShieldCheck, Video } from 'lucide-react';
import logo from '@/lib/ov/logo-oficinas-tributarias.png';
import { agendaPublica } from '@/services/agendaApi';

const BOTON = 'inline-flex items-center justify-center gap-2 rounded-lg bg-[#1fa34a] px-5 py-3 text-[15px] font-semibold text-white shadow-sm transition-colors hover:bg-[#188a3e] disabled:opacity-50 disabled:pointer-events-none';
const CAMPO = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-[15px] text-slate-900 outline-none placeholder:text-slate-400 focus:border-[#1fa34a] focus:ring-2 focus:ring-[#1fa34a]/20';

// +56 9 8765 4321 mientras escribe.
const formatoCelular = (v) => {
  const d = String(v || '').replace(/\D/g, '').replace(/^56/, '').slice(0, 9);
  return [d.slice(0, 1), d.slice(1, 5), d.slice(5, 9)].filter(Boolean).join(' ');
};

// Enlace para agregarla al calendario de Google (sin pedir permisos a nada).
const enlaceCalendario = ({ iniciaAt, duracionMin = 30, enlace }) => {
  const f = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const a = new Date(iniciaAt);
  const b = new Date(a.getTime() + duracionMin * 60000);
  const q = new URLSearchParams({
    action: 'TEMPLATE', text: 'Videollamada con Simple Pyme', dates: `${f(a)}/${f(b)}`,
    details: `Entra a la reunión desde este enlace: ${enlace}`, location: enlace,
  });
  return `https://calendar.google.com/calendar/render?${q}`;
};

function Paso({ n, titulo, listo, children }) {
  return (
    <section className="border-t border-slate-100 pt-5 first:border-t-0 first:pt-0">
      <h2 className="mb-3 flex items-center gap-2.5 text-[16px] font-semibold text-[#2f3a40]">
        <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-bold ${listo ? 'bg-[#1fa34a] text-white' : 'border-2 border-[#1fa34a] text-[#1fa34a]'}`}>
          {listo ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : n}
        </span>
        {titulo}
      </h2>
      {children}
    </section>
  );
}

export default function AgendarReunion() {
  const [agenda, setAgenda] = useState(null);       // { servicios, dias, conQuien, whatsapp }
  const [errorCarga, setErrorCarga] = useState(null);
  const [servicio, setServicio] = useState(null);
  const [dia, setDia] = useState(null);
  const [hora, setHora] = useState(null);
  const [datos, setDatos] = useState({ nombre: '', telefono: '', correo: '', mensaje: '', sitio: '' });
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState(null);
  const [listo, setListo] = useState(null);         // respuesta de la reserva

  const cargar = () => {
    setErrorCarga(null);
    agendaPublica.horarios()
      .then((d) => { setAgenda(d); setDia((x) => (x && d.dias.some((y) => y.dia === x) ? x : d.dias[0]?.dia || null)); })
      .catch((e) => setErrorCarga(e.message));
  };
  useEffect(() => {
    const previo = document.title;
    document.title = 'Agenda una videollamada · Simple Pyme';
    cargar();
    return () => { document.title = previo; };
  }, []);

  const diaElegido = useMemo(() => agenda?.dias.find((d) => d.dia === dia) || null, [agenda, dia]);
  const wa = agenda?.whatsapp
    ? `https://wa.me/${agenda.whatsapp}?text=${encodeURIComponent('Hola, quiero información sobre sus servicios.')}`
    : null;
  const resumen = diaElegido && hora ? `${diaElegido.nombre}, ${diaElegido.fecha} a las ${hora}` : null;
  const puedeEnviar = servicio && dia && hora && datos.nombre.trim().length >= 3
    && String(datos.telefono).replace(/\D/g, '').length === 9 && !enviando;

  const enviar = async (e) => {
    e.preventDefault();
    if (!puedeEnviar) return;
    setEnviando(true);
    setError(null);
    try {
      const r = await agendaPublica.reservar({ ...datos, servicio, iniciaAt: `${dia} ${hora}` });
      setListo({ ...r.reunion, aviso: r.aviso, nombre: datos.nombre.trim().split(' ')[0] });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setError(err.message);
      if (err.status === 409) { setHora(null); cargar(); }   // la hora se ocupó: grilla al día
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f6f7f5] text-[#2f3a40] flex flex-col">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-2.5">
          <img src={logo} alt="Oficinas Tributarias Simple Pyme" className="h-9 w-auto sm:h-10" />
          {wa && (
            <a href={wa} target="_blank" rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1fa34a] px-3 py-2 text-[13px] font-semibold text-[#1fa34a] hover:bg-[#1fa34a]/5">
              <MessageCircle className="h-4 w-4" /> <span className="hidden sm:inline">Escríbenos por</span> WhatsApp
            </a>
          )}
        </div>
      </header>

      <main className="flex-1">
        {/* minmax(0,…) y min-w-0: sin eso la fila de días (que se desliza de
            lado) ensanchaba toda la página en el celular. */}
        <div className="mx-auto grid max-w-5xl grid-cols-[minmax(0,1fr)] gap-8 px-4 py-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,460px)] lg:gap-12 lg:py-14">
          {/* --- Lo que se ofrece --- */}
          <div className="min-w-0 lg:pt-4">
            <p className="text-[13px] font-semibold uppercase tracking-wide text-[#1fa34a]">Videollamada sin costo</p>
            <h1 className="mt-2 text-[30px] font-bold leading-tight text-[#2f3a40] sm:text-[38px]">
              Conversemos 30 minutos sobre tu empresa
            </h1>
            <p className="mt-4 max-w-xl text-[16px] leading-relaxed text-slate-600">
              Te atiende alguien del equipo contable. Revisamos tu caso y sales con claro qué necesitas,
              qué plan te sirve y cuánto cuesta.
            </p>
            <ul className="mt-6 space-y-3 text-[15px]">
              {[
                [ShieldCheck, 'Más de 200 empresas llevan su contabilidad con nosotros.'],
                [CalendarDays, 'Eliges la hora: lunes a viernes, de 9:30 a 17:00.'],
                [Video, 'Desde el celular o el computador, sin instalar nada.'],
              ].map(([Icono, texto]) => (
                <li key={texto} className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#1fa34a]/10">
                    <Icono className="h-4 w-4 text-[#1fa34a]" />
                  </span>
                  <span className="text-slate-700">{texto}</span>
                </li>
              ))}
            </ul>
            <div className="mt-8 hidden rounded-xl border border-slate-200 bg-white p-5 text-[14px] text-slate-600 lg:block">
              <p className="font-semibold text-[#2f3a40]">¿Prefieres escribir?</p>
              <p className="mt-1">Te respondemos por WhatsApp y, si quieres, agendamos desde ahí.</p>
              {wa && <a href={wa} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-1.5 font-semibold text-[#1fa34a] hover:underline"><MessageCircle className="h-4 w-4" /> Abrir WhatsApp</a>}
            </div>
          </div>

          {/* --- La reserva --- */}
          <div className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            {listo ? (
              <div className="py-4 text-center" role="status">
                <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#1fa34a]">
                  <Check className="h-7 w-7 text-white" strokeWidth={3} />
                </span>
                <h2 className="mt-4 text-[22px] font-bold">¡Listo, {listo.nombre}!</h2>
                <p className="mt-2 text-[15px] text-slate-600">
                  Tu videollamada quedó para el <strong className="text-[#2f3a40]">{listo.cuando}</strong> ({listo.duracionMin} minutos)
                  {listo.conQuien ? <> con {listo.conQuien}</> : null}.
                </p>
                <p className="mt-2 text-[14px] text-slate-500">
                  {listo.aviso?.whatsapp || listo.aviso?.correo
                    ? `Te mandamos el enlace por ${[listo.aviso.whatsapp && 'WhatsApp', listo.aviso.correo && 'correo'].filter(Boolean).join(' y ')}.`
                    : 'Guarda este enlace: es el que usarás a esa hora.'}
                </p>
                <div className="mt-6 flex flex-col gap-2.5">
                  <a href={listo.enlace} target="_blank" rel="noopener noreferrer" className={BOTON}>
                    <Video className="h-4 w-4" /> Enlace de la reunión
                  </a>
                  <a href={enlaceCalendario(listo)} target="_blank" rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 px-4 py-2.5 text-[14px] font-medium text-slate-700 hover:bg-slate-50">
                    <CalendarDays className="h-4 w-4" /> Agregar a mi calendario
                  </a>
                </div>
                <p className="mt-5 text-[13px] text-slate-500">¿No puedes a esa hora? Responde el WhatsApp y la cambiamos.</p>
              </div>
            ) : errorCarga ? (
              <div className="py-8 text-center">
                <p className="text-[15px] text-slate-600">{errorCarga}</p>
                <button type="button" onClick={cargar} className={`${BOTON} mt-4`}>Reintentar</button>
              </div>
            ) : !agenda ? (
              <div className="flex justify-center py-16"><Loader2 className="h-7 w-7 animate-spin text-[#1fa34a]" /></div>
            ) : (
              <form onSubmit={enviar} className="space-y-5" noValidate>
                <Paso n={1} titulo="¿De qué quieres hablar?" listo={!!servicio}>
                  <div className="grid gap-2" role="radiogroup" aria-label="Servicio">
                    {agenda.servicios.map((s) => (
                      <button key={s.id} type="button" role="radio" aria-checked={servicio === s.id} onClick={() => setServicio(s.id)}
                        className={`rounded-lg border px-3.5 py-2.5 text-left transition-colors ${servicio === s.id ? 'border-[#1fa34a] bg-[#1fa34a]/5 ring-1 ring-[#1fa34a]' : 'border-slate-200 hover:border-slate-300'}`}>
                        <span className="block text-[15px] font-semibold">{s.nombre}</span>
                        <span className="block text-[13px] leading-snug text-slate-500">{s.resumen}</span>
                      </button>
                    ))}
                  </div>
                </Paso>

                <Paso n={2} titulo="Elige día y hora" listo={!!hora}>
                  {agenda.dias.length === 0 ? (
                    <p className="rounded-lg bg-amber-50 px-3 py-2.5 text-[14px] text-amber-900">
                      No quedan horas libres esta semana. {wa ? 'Escríbenos por WhatsApp y te buscamos un espacio.' : 'Vuelve a intentarlo mañana.'}
                    </p>
                  ) : (
                    <>
                      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-2" role="tablist" aria-label="Día">
                        {agenda.dias.map((d) => (
                          <button key={d.dia} type="button" role="tab" aria-selected={dia === d.dia}
                            onClick={() => { setDia(d.dia); setHora(null); }}
                            className={`shrink-0 rounded-lg border px-3 py-2 text-center transition-colors ${dia === d.dia ? 'border-[#1fa34a] bg-[#1fa34a] text-white' : 'border-slate-200 bg-white hover:border-slate-300'}`}>
                            <span className="block text-[13px] font-semibold">{d.nombre}</span>
                            <span className={`block text-[12px] ${dia === d.dia ? 'text-white/85' : 'text-slate-500'}`}>{d.fecha}</span>
                          </button>
                        ))}
                      </div>
                      <div className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-5" role="radiogroup" aria-label="Hora">
                        {(diaElegido?.horas || []).map((h) => (
                          <button key={h} type="button" role="radio" aria-checked={hora === h} onClick={() => setHora(h)}
                            className={`rounded-lg border py-2 text-[14px] font-medium tabular-nums transition-colors ${hora === h ? 'border-[#1fa34a] bg-[#1fa34a] text-white' : 'border-slate-200 hover:border-[#1fa34a] hover:text-[#1fa34a]'}`}>
                            {h}
                          </button>
                        ))}
                      </div>
                      <p className="mt-2 flex items-center gap-1.5 text-[13px] text-slate-500">
                        <Clock className="h-3.5 w-3.5" /> 30 minutos, hora de Chile{agenda.conQuien ? ` · te atiende ${agenda.conQuien}` : ''}
                      </p>
                    </>
                  )}
                </Paso>

                <Paso n={3} titulo="Tus datos" listo={false}>
                  <div className="space-y-3">
                    <label className="block">
                      <span className="mb-1 block text-[13px] font-medium text-slate-600">Nombre y apellido</span>
                      <input className={CAMPO} autoComplete="name" value={datos.nombre} maxLength={100}
                        onChange={(e) => setDatos({ ...datos, nombre: e.target.value })} placeholder="Juana Pérez" />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[13px] font-medium text-slate-600">Celular (WhatsApp)</span>
                      <div className="flex">
                        <span className="flex items-center rounded-l-lg border border-r-0 border-slate-300 bg-slate-50 px-3 text-[15px] text-slate-500">+56</span>
                        <input className={`${CAMPO} rounded-l-none`} inputMode="tel" autoComplete="tel-national" placeholder="9 8765 4321"
                          value={formatoCelular(datos.telefono)} onChange={(e) => setDatos({ ...datos, telefono: e.target.value.replace(/\D/g, '').slice(0, 9) })} />
                      </div>
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[13px] font-medium text-slate-600">Correo <span className="font-normal text-slate-400">(opcional)</span></span>
                      <input className={CAMPO} type="email" inputMode="email" autoComplete="email" value={datos.correo} maxLength={120}
                        onChange={(e) => setDatos({ ...datos, correo: e.target.value })} placeholder="juana@correo.cl" />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[13px] font-medium text-slate-600">Cuéntanos en una línea <span className="font-normal text-slate-400">(opcional)</span></span>
                      <textarea className={`${CAMPO} min-h-[70px] resize-y`} value={datos.mensaje} maxLength={500}
                        onChange={(e) => setDatos({ ...datos, mensaje: e.target.value })} placeholder="Ej.: tengo una SpA y quiero cambiarme de contador" />
                    </label>
                    {/* Trampa para robots: una persona no ve ni llena este campo. */}
                    <input type="text" name="sitio" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden"
                      value={datos.sitio} onChange={(e) => setDatos({ ...datos, sitio: e.target.value })} />
                  </div>
                </Paso>

                {error && <p className="rounded-lg bg-red-50 px-3 py-2.5 text-[14px] text-red-800" role="alert">{error}</p>}
                <div>
                  <button type="submit" className={`${BOTON} w-full`} disabled={!puedeEnviar}>
                    {enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Video className="h-4 w-4" />}
                    {resumen ? `Agendar · ${resumen}` : 'Agendar videollamada'}
                  </button>
                  <p className="mt-2 text-center text-[12px] text-slate-500">
                    Usamos tus datos solo para coordinar esta reunión y responder tu consulta.
                  </p>
                </div>
              </form>
            )}
          </div>
        </div>

        {/* Preguntas que frenan a alguien antes de agendar. */}
        <div className="mx-auto max-w-5xl px-4 pb-12">
          <div className="grid gap-4 sm:grid-cols-3">
            {[
              ['¿Tiene costo?', 'No. La primera conversación es sin costo y sin compromiso.'],
              ['¿Quién me atiende?', 'Alguien del equipo contable de Simple Pyme, que conoce cada servicio y sus precios.'],
              ['¿Y si no puedo a esa hora?', 'Responde el WhatsApp de confirmación y la cambiamos.'],
            ].map(([p, r]) => (
              <div key={p} className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-[15px] font-semibold">{p}</p>
                <p className="mt-1 text-[14px] text-slate-600">{r}</p>
              </div>
            ))}
          </div>
        </div>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto max-w-5xl px-4 py-6 text-[13px] text-slate-500">
          <p className="font-medium text-slate-700">Simple Pyme · VOLLAIRE &amp; OLIVOS SIMPLE PYME LTDA</p>
          <p>Padre Mariano 103, oficina 201, Providencia</p>
        </div>
      </footer>
    </div>
  );
}
