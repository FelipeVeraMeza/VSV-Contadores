// OFICINA VIRTUAL · LA LANDING · 20-10-2026 / rediseño 17-12-2026
// ----------------------------------------------------------------------------
// A donde llegan los anuncios de Meta y Google. Todo el texto sale de
// `ov_contenido` (editable desde el módulo, sin desplegar: RF-03); el precio lo
// pone el sistema. Sin fecha límite de promoción: el precio es para siempre
// (Matías, 20-10-2026). Al entrar se guarda el origen de la visita (UTM,
// gclid, fbclid) para la solicitud que se cree después (RF-01) y se cuenta la
// visita para el embudo. Mientras no lleguen las fotos de la oficina, va el mapa.
//
// REDISEÑO 17-12-2026 (Felipe: «mejorar la página como diseñador, que se vea
// bonito» y «un botón para mandar un mensaje a WhatsApp»):
//   · dos acciones en todas las secciones clave: «Contratar ahora» y
//     «Escríbenos por WhatsApp» (al número de ventas, con el mensaje que hace
//     que la IA atienda ese chat: src/lib/ovSeguimiento.js);
//   · los tres plazos como tabla de precios, lado a lado, con el total con IVA;
//   · lo que incluye y lo que NO incluye juntos (honestidad antes de pagar);
//   · cómo funciona como línea de pasos; preguntas con WhatsApp al lado;
//   · cierre con las dos acciones. Primero el celular.
// ============================================================================
import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  MapPin, Building2, Mail, FileCheck2, XCircle, ChevronDown, CreditCard, FileText, PenLine, CheckCircle2, ShieldCheck,
  ArrowRight, ExternalLink, Check, TrainFront, Landmark,
} from 'lucide-react';
import OvMarco, { useContenidoOv, pesos, BOTON, IconoWhatsapp } from './OvMarco';
import { ovPublico } from '@/services/ovApi';
import { capturarOrigen, sesionVisita, visitaRegistrada, marcarVisita, esEquipo } from './sesionOv';

const ICONOS = [Building2, Mail, FileCheck2];
const COMO = [
  { icono: CreditCard, titulo: 'Pagas en línea', texto: 'Con tarjeta o transferencia, por Flow.' },
  { icono: FileText, titulo: 'Completas tus datos', texto: 'Razón social, RUT, representante y giro.' },
  { icono: CheckCircle2, titulo: 'Revisas el contrato', texto: 'Lo ves antes de aceptarlo y lo puedes corregir.' },
  { icono: PenLine, titulo: 'Firmas por MiGrup', texto: 'Firma electrónica, incluida en el precio.' },
];

// Lo que incluye cada plan (Felipe, 17-12-2026): contrato, dirección
// tributaria, recepción de cartas y firma online. Igual que en «Contrata».
const INCLUYE = [
  'Contrato de oficina virtual',
  'Dirección tributaria válida ante el SII',
  'Recepción de cartas',
  'Firma online del contrato',
];

const ANCHO = 'mx-auto max-w-6xl px-4';
const TITULO = 'text-[26px] font-bold leading-tight tracking-tight text-[#2f3a40] sm:text-[32px]';
const ANTETITULO = 'text-[13px] font-semibold uppercase tracking-[0.08em] text-[#15803f]';
const BOTON_WHATSAPP = 'inline-flex items-center justify-center gap-2 rounded-lg border-2 border-[#25d366] bg-white px-5 py-3 text-[15px] font-semibold text-[#128c4a] shadow-sm transition-colors hover:bg-[#25d366] hover:text-white';

/** El botón de WhatsApp de ventas. Sin número configurado no se muestra. */
function BotonWhatsapp({ href, className = '', texto = 'Escríbenos por WhatsApp' }) {
  if (!href) return null;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={`${BOTON_WHATSAPP} ${className}`}>
      <IconoWhatsapp size={20} /> {texto}
    </a>
  );
}

/**
 * Un plazo en la tabla de precios. El de 5 años dice «$2.000 + IVA al mes»:
 * es la cifra de los anuncios. El de menor precio por año va destacado.
 */
function TarjetaPlan({ plan: p, destacado }) {
  const equivale = p.meses === 12 ? 'Un solo pago por 12 meses'
    : p.meses === 60 ? <>Equivale a <b className="text-[#2f3a40]">{pesos(p.mensual)} + IVA</b> al mes</>
      : <>Equivale a <b className="text-[#2f3a40]">{pesos(p.porAno)} + IVA</b> por año</>;
  return (
    <li className={`relative flex flex-col rounded-2xl bg-white p-6 transition-shadow ${destacado
      ? 'border-2 border-[#1fa34a] shadow-[0_24px_60px_-28px_rgba(31,163,74,0.65)] lg:-mt-3 lg:pb-9'
      : 'border border-slate-200 shadow-sm hover:shadow-md'}`}>
      {destacado && (
        <span className="absolute -top-3.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#15803f] px-3.5 py-1 text-[12px] font-bold uppercase tracking-wide text-white shadow">
          Mejor precio
        </span>
      )}
      <div className="flex items-center justify-between gap-2">
        <p className="text-[18px] font-bold text-[#2f3a40]">{p.nombre}</p>
        {p.ahorro > 0 && <span className="rounded-full bg-[#1fa34a]/10 px-2.5 py-0.5 text-[12px] font-semibold text-[#15803f]">Ahorra {p.ahorro}%</span>}
      </div>
      <p className="text-[13px] text-slate-500">{p.meses === 12 ? '12 meses' : `${p.plazoLargo}`}</p>
      <p className="mt-5 leading-none">
        <span className="text-[40px] font-bold tracking-tight text-[#2f3a40]">{pesos(p.neto)}</span>
        <span className="ml-1.5 text-[15px] font-medium text-slate-500">+ IVA</span>
      </p>
      <p className="mt-2 text-[13.5px] text-slate-500">{equivale}</p>
      <p className="mt-0.5 text-[12.5px] text-slate-400">Total {pesos(p.total)} con IVA, un solo pago</p>
      <ul className="mt-5 space-y-2.5 border-t border-slate-100 pt-5">
        {INCLUYE.map((t) => (
          <li key={t} className="flex gap-2.5 text-[14px] leading-snug text-[#2f3a40]">
            <Check size={17} strokeWidth={3} className="mt-0.5 shrink-0 text-[#15803f]" /> <span>{t}</span>
          </li>
        ))}
      </ul>
      <Link to={`/oficina-virtual/contratar?plan=${p.id}`} aria-label={`Contratar el plan ${p.nombre.toLowerCase()}`}
        className={`mt-6 ${destacado ? `${BOTON} w-full py-3.5` : 'inline-flex w-full items-center justify-center gap-2 rounded-lg border-2 border-[#1fa34a] px-5 py-3 text-[15px] font-semibold text-[#15803f] transition-colors hover:bg-[#126535] hover:text-white'}`}>
        Contratar {p.nombre.toLowerCase()} <ArrowRight size={18} />
      </Link>
    </li>
  );
}

export default function LandingOficinaVirtual() {
  const { contenido: c, planes, whatsappVentas } = useContenidoOv();

  useEffect(() => {
    const utm = capturarOrigen();
    if (!visitaRegistrada()) ovPublico.visita(sesionVisita(), utm, esEquipo()).then(marcarVisita).catch(() => {});
  }, []);

  const direccion = `${c.direccion}, ${c.comuna}`;
  const mapa = `https://www.google.com/maps?q=${encodeURIComponent(`${c.direccion}, Providencia, Chile`)}&output=embed`;
  const enlaceMaps = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${c.direccion}, Providencia, Chile`)}`;
  const desde = planes.reduce((m, p) => (p.mensual < m.mensual ? p : m), planes[0]);
  const mejor = planes.reduce((m, p) => (p.porAno < m.porAno ? p : m), planes[0]);
  const anual = planes[0];

  return (
    <OvMarco>
      {/* 1 · Encabezado: la promesa, las dos acciones y dónde queda */}
      <section className="relative overflow-hidden bg-gradient-to-b from-[#e6f5eb] via-[#f2f9f4] to-[#f6f7f5]">
        <div aria-hidden className="pointer-events-none absolute -right-32 -top-32 h-96 w-96 rounded-full bg-[#1fa34a]/10 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -left-24 bottom-0 h-64 w-64 rounded-full bg-[#1fa34a]/5 blur-3xl" />
        <div className={`relative ${ANCHO} grid gap-10 pb-14 pt-10 sm:pt-14 lg:grid-cols-[1.15fr_1fr] lg:items-center lg:pb-20`}>
          <div className="min-w-0">
            <p className="inline-flex items-center gap-1.5 rounded-full border border-[#1fa34a]/20 bg-white/80 px-3 py-1 text-[13px] font-medium text-[#15803f] shadow-sm">
              <MapPin size={14} /> {c.direccion}, Providencia
            </p>
            <h1 className="mt-4 text-[36px] font-bold leading-[1.05] tracking-tight text-[#2f3a40] sm:text-[52px]">{c.encabezado}</h1>
            <p className="mt-4 max-w-xl text-[17px] leading-relaxed text-slate-600 sm:text-[18px]">{c.subtitulo}</p>

            <p className="mt-6 flex flex-wrap items-baseline gap-x-2">
              <span className="text-[15px] text-slate-500">Desde</span>
              <span className="text-[34px] font-bold leading-none tracking-tight text-[#15803f]">{pesos(desde.mensual)}</span>
              <span className="text-[15px] text-slate-600">+ IVA al mes</span>
              <span className="w-full text-[13px] text-slate-500 sm:w-auto">({desde.plazo} en un solo pago · anual {pesos(anual.neto)} + IVA)</span>
            </p>

            <div className="mt-6 flex flex-col gap-3 sm:flex-row">
              <Link to={`/oficina-virtual/contratar?plan=${anual?.id || 'anual'}`} className={`${BOTON} py-3.5 text-[17px] sm:px-7`}>
                Contratar ahora <ArrowRight size={20} />
              </Link>
              <a href="#planes" className="inline-flex items-center justify-center gap-2 rounded-lg px-4 py-3 text-[15px] font-semibold text-[#2f3a40] underline-offset-4 hover:underline sm:hidden">
                Ver los planes <ChevronDown size={18} />
              </a>
              <BotonWhatsapp href={whatsappVentas} className="py-3.5" />
            </div>
            <p className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[13.5px] text-slate-600">
              <span className="inline-flex items-center gap-1.5"><ShieldCheck size={16} className="text-[#15803f]" /> Pago seguro con Flow</span>
              <span className="inline-flex items-center gap-1.5"><PenLine size={16} className="text-[#15803f]" /> Firma electrónica incluida</span>
              <span className="inline-flex items-center gap-1.5"><FileCheck2 size={16} className="text-[#15803f]" /> Válida ante el SII</span>
            </p>
          </div>

          <div className="min-w-0">
            <div className="overflow-hidden rounded-3xl border border-white bg-white shadow-2xl shadow-slate-900/10 ring-1 ring-slate-200">
              <div className="relative h-60 bg-slate-100 sm:h-72">
                <iframe title={`Mapa: ${direccion}`} src={mapa} className="h-full w-full border-0" loading="lazy" referrerPolicy="no-referrer" />
                <a href={enlaceMaps} target="_blank" rel="noopener noreferrer"
                  className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1.5 text-[13px] font-medium text-[#1a73e8] shadow-md hover:underline">
                  Abrir en Maps <ExternalLink size={13} />
                </a>
              </div>
              <div className="space-y-2 px-5 py-4 text-[14px]">
                <p className="flex items-start gap-2.5 font-semibold text-[#2f3a40]"><MapPin size={18} className="mt-0.5 shrink-0 text-[#15803f]" /> {direccion}</p>
                {c.metro && <p className="flex items-start gap-2.5 text-slate-600"><TrainFront size={18} className="mt-0.5 shrink-0 text-slate-400" /> Metro {c.metro}</p>}
                {c.oficinaSii && <p className="flex items-start gap-2.5 text-slate-600"><Landmark size={18} className="mt-0.5 shrink-0 text-slate-400" /> Oficina del SII: {c.oficinaSii}</p>}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2 · Planes: tabla de precios */}
      <section id="planes" className="scroll-mt-20 py-14 sm:py-16">
        <div className={ANCHO}>
          <div className="mx-auto max-w-2xl text-center">
            <p className={ANTETITULO}>Planes</p>
            <h2 className={`mt-2 ${TITULO}`}>Un solo pago por el período que elijas</h2>
            <p className="mt-3 text-[16px] text-slate-600">Todos incluyen lo mismo. Mientras más largo el plazo, menos pagas por año.</p>
          </div>
          <ul className="mt-12 grid gap-6 lg:grid-cols-3 lg:items-start" aria-label="Planes de oficina virtual">
            {planes.map((p) => <TarjetaPlan key={p.id} plan={p} destacado={p.id === mejor?.id && planes.length > 1} />)}
          </ul>
        </div>
      </section>

      {/* 3 · Qué incluye y qué no: antes de pagar, claro */}
      <section className="bg-white py-14 sm:py-16">
        <div className={ANCHO}>
          <p className={ANTETITULO}>Qué recibes</p>
          <h2 className={`mt-2 ${TITULO}`}>Qué incluye</h2>
          <div className="mt-8 grid gap-5 sm:grid-cols-3">
            {(c.prestaciones || []).map((p, i) => {
              const Icono = ICONOS[i % ICONOS.length];
              return (
                <div key={i} className="rounded-2xl border border-slate-200 bg-[#f9fbf9] p-6">
                  <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#15803f] text-white shadow-sm"><Icono size={22} /></span>
                  <h3 className="mt-4 text-[17px] font-semibold text-[#2f3a40]">{p.titulo}</h3>
                  <p className="mt-1.5 text-[14.5px] leading-relaxed text-slate-600">{p.texto}</p>
                </div>
              );
            })}
          </div>

          {(c.exclusiones || []).length > 0 && (
            <div className="mt-8 rounded-2xl border border-slate-200 p-6 sm:p-7">
              <h3 className="text-[18px] font-bold text-[#2f3a40]">Lo que no incluye</h3>
              <p className="mt-1 text-[14px] text-slate-500">Para que contrates sabiendo exactamente qué es.</p>
              <ul className="mt-4 grid gap-x-8 gap-y-3 sm:grid-cols-2">
                {c.exclusiones.map((x, i) => (
                  <li key={i} className="flex gap-2.5 text-[14px] leading-relaxed text-slate-600">
                    <XCircle size={18} className="mt-0.5 shrink-0 text-slate-400" /> <span>{x}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </section>

      {/* 4 · Precio frente al mercado (sin nombrar a nadie) */}
      {c.comparacion?.activo && c.comparacion?.texto && (
        <section className="py-10">
          <div className={ANCHO}>
            <div className="flex flex-col gap-4 rounded-3xl bg-[#2f3a40] p-7 text-white sm:flex-row sm:items-center sm:justify-between sm:p-9">
              <div>
                <p className="text-[13px] font-semibold uppercase tracking-[0.08em] text-[#7fd69c]">Nuestro precio</p>
                <p className="mt-1 text-[32px] font-bold leading-none">{pesos(anual.total)} <span className="text-[16px] font-normal text-white/75">al año con IVA</span></p>
              </div>
              <p className="max-w-md text-[15px] leading-relaxed text-white/80">{c.comparacion.texto}</p>
            </div>
          </div>
        </section>
      )}

      {/* 5 · Cómo funciona: línea de pasos */}
      <section className="py-14 sm:py-16">
        <div className={ANCHO}>
          <div className="mx-auto max-w-2xl text-center">
            <p className={ANTETITULO}>Todo en línea</p>
            <h2 className={`mt-2 ${TITULO}`}>Cómo funciona</h2>
          </div>
          <ol className="relative mt-12 grid gap-8 sm:grid-cols-4 sm:gap-6">
            <span aria-hidden className="absolute left-[10%] right-[10%] top-7 hidden h-0.5 bg-[#1fa34a]/20 sm:block" />
            {COMO.map(({ icono: Icono, titulo, texto }, i) => (
              <li key={titulo} className="relative flex gap-4 sm:flex-col sm:items-center sm:text-center">
                <span className="relative flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-[#1fa34a]/20 bg-white text-[#15803f] shadow-sm">
                  <Icono size={24} />
                  <span className="absolute -right-2 -top-2 flex h-6 w-6 items-center justify-center rounded-full bg-[#15803f] text-[12px] font-bold text-white">{i + 1}</span>
                </span>
                <span>
                  <h3 className="text-[16px] font-semibold text-[#2f3a40] sm:mt-4">{titulo}</h3>
                  <p className="mt-1 text-[14px] text-slate-600">{texto}</p>
                </span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* 6 · Preguntas frecuentes, con WhatsApp al lado */}
      <section className="bg-white py-14 sm:py-16">
        <div className={`${ANCHO} grid gap-8 lg:grid-cols-[1fr_1.6fr]`}>
          <div>
            <p className={ANTETITULO}>Dudas</p>
            <h2 className={`mt-2 ${TITULO}`}>Preguntas frecuentes</h2>
            <p className="mt-3 text-[15px] text-slate-600">¿No encuentras tu respuesta? Escríbenos y te respondemos por WhatsApp.</p>
            <BotonWhatsapp href={whatsappVentas} className="mt-5" />
          </div>
          <div className="divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200">
            {(c.preguntas || []).map((q, i) => (
              <details key={i} className="group bg-white px-5 py-4 open:bg-[#f9fbf9]">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-[15.5px] font-semibold text-[#2f3a40]">
                  {q.p} <ChevronDown size={20} className="shrink-0 text-slate-400 transition-transform group-open:rotate-180 group-open:text-[#15803f]" />
                </summary>
                <p className="mt-2.5 text-[14.5px] leading-relaxed text-slate-600">{q.r}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* 7 · Cierre: las dos acciones */}
      <section className="py-14 sm:py-16">
        <div className={ANCHO}>
          <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#1fa34a] to-[#14783a] px-6 py-12 text-center text-white shadow-xl sm:px-12">
            <div aria-hidden className="pointer-events-none absolute -right-16 -top-16 h-64 w-64 rounded-full bg-white/10 blur-2xl" />
            <h2 className="relative text-[26px] font-bold leading-tight tracking-tight sm:text-[34px]">
              Tu domicilio tributario en Providencia desde {pesos(desde.mensual)} + IVA al mes
            </h2>
            <p className="relative mt-3 text-[15px] text-white/85">
              Plan de {desde.plazo}: {pesos(desde.neto)} + IVA, un solo pago. También anual por {pesos(anual.neto)} + IVA.
            </p>
            <div className="relative mt-7 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Link to={`/oficina-virtual/contratar?plan=${anual.id}`}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-white px-7 py-3.5 text-[17px] font-semibold text-[#14783a] shadow-sm transition-colors hover:bg-[#eaf6ee] sm:w-auto">
                Contratar ahora <ArrowRight size={20} />
              </Link>
              {whatsappVentas && (
                <a href={whatsappVentas} target="_blank" rel="noopener noreferrer"
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg border-2 border-white/70 px-6 py-3 text-[16px] font-semibold text-white transition-colors hover:bg-white/10 sm:w-auto">
                  <IconoWhatsapp size={20} /> Escríbenos por WhatsApp
                </a>
              )}
            </div>
          </div>
        </div>
      </section>
    </OvMarco>
  );
}
