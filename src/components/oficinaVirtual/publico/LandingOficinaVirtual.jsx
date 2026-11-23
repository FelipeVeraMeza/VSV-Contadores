// OFICINA VIRTUAL · LA LANDING · 20-10-2026
// ----------------------------------------------------------------------------
// A donde llegan los anuncios de Meta y Google. Una sola acción: «Contratar
// ahora». Todo el texto sale de `ov_contenido` (editable desde el módulo, sin
// desplegar: RF-03); el precio lo pone el sistema. Sin fecha límite de
// promoción: el precio es para siempre (Matías, 20-10-2026).
// Al entrar se guarda el origen de la visita (UTM, gclid, fbclid) para la
// solicitud que se cree después (RF-01) y se cuenta la visita para el embudo.
// Mientras no lleguen las fotos de la oficina, va el mapa.
// ============================================================================
import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { MapPin, Building2, Mail, FileCheck2, XCircle, ChevronDown, CreditCard, FileText, PenLine, CheckCircle2, ShieldCheck, CalendarDays, ArrowRight, ExternalLink, Check } from 'lucide-react';
import OvMarco, { useContenidoOv, pesos, BOTON } from './OvMarco';
import { ovPublico } from '@/services/ovApi';
import { capturarOrigen, sesionVisita, visitaRegistrada, marcarVisita, esEquipo } from './sesionOv';

const ICONOS = [Building2, Mail, FileCheck2];
const COMO = [
  { icono: CreditCard, titulo: 'Pagas en línea', texto: 'Con tarjeta o transferencia, por Flow.' },
  { icono: FileText, titulo: 'Completas tus datos', texto: 'Razón social, RUT, representante y giro.' },
  { icono: CheckCircle2, titulo: 'Revisas el contrato', texto: 'Lo ves antes de aceptarlo y lo puedes corregir.' },
  { icono: PenLine, titulo: 'Firmas por MiGrup', texto: 'Firma electrónica, incluida en el precio.' },
];

// Lo que incluye, en la columna derecha. La patente: la dirección sirve para
// SOLICITARLA; la aprobación la decide el municipio (no se promete).
const INCLUYE = [
  'Dirección tributaria válida ante el SII',
  'Dirección para solicitar tu patente municipal',
  'Recepción de correspondencia',
  'Contrato de subarriendo con firma electrónica incluida',
];

/**
 * Un plan: plazo, precio + IVA, el ahorro frente al anual y cuánto equivale.
 * El de 5 años dice «$2.000 + IVA al mes»: es la cifra de los anuncios.
 */
function TarjetaPlan({ plan: p }) {
  const largo = p.meses > 12;
  const equivale = p.meses === 60
    ? <>Equivale a <b className="text-[#1fa34a]">{pesos(p.mensual)}</b> + IVA al mes</>
    : <>Equivale a <b className="text-[#1fa34a]">{pesos(p.porAno)}</b> + IVA por año</>;
  return (
    <li className={`flex flex-col gap-3 rounded-2xl border p-4 shadow-[0_6px_24px_-14px_rgba(15,23,42,0.35)] sm:flex-row sm:items-center sm:gap-4 ${largo ? 'border-[#1fa34a]/30 bg-gradient-to-r from-[#f1faf4] to-white' : 'border-slate-200 bg-white'}`}>
      <div className="flex items-center gap-3 sm:w-40 sm:shrink-0">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#1fa34a]/10"><CalendarDays size={22} className="text-[#1fa34a]" /></span>
        <div>
          <p className="text-[19px] font-bold leading-tight text-[#2f3a40]">{p.nombre}</p>
          <p className="text-[13px] text-slate-500">{largo ? `(${p.plazoLargo})` : p.plazo}</p>
        </div>
      </div>
      <div className="min-w-0 flex-1 sm:border-l sm:border-slate-200 sm:pl-4">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-[28px] font-bold leading-none text-[#1fa34a]">{pesos(p.neto)}</span>
          <span className="text-[14px] font-medium text-[#2f3a40]">+ IVA</span>
          {p.ahorro > 0 && <span className="rounded-full bg-[#1fa34a] px-2 py-0.5 text-[12px] font-semibold text-white">Ahorra {p.ahorro}%</span>}
        </div>
        <p className="mt-1.5 inline-block rounded-full bg-slate-100 px-2.5 py-0.5 text-[12.5px] text-[#2f3a40]">
          {largo ? equivale : <>Un solo pago por 12 meses</>}
        </p>
      </div>
      <Link to={`/oficina-virtual/contratar?plan=${p.id}`} className={`${BOTON} shrink-0 sm:w-36`} aria-label={`Contratar el plan ${p.nombre.toLowerCase()}`}>Contratar</Link>
    </li>
  );
}

export default function LandingOficinaVirtual() {
  const { contenido: c, planes } = useContenidoOv();

  useEffect(() => {
    const utm = capturarOrigen();
    if (!visitaRegistrada()) ovPublico.visita(sesionVisita(), utm, esEquipo()).then(marcarVisita).catch(() => {});
  }, []);

  const direccion = `${c.direccion}, ${c.comuna}`;
  const mapa = `https://www.google.com/maps?q=${encodeURIComponent(`${c.direccion}, Providencia, Chile`)}&output=embed`;
  const enlaceMaps = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${c.direccion}, Providencia, Chile`)}`;
  const desde = planes.reduce((m, p) => (p.mensual < m.mensual ? p : m), planes[0]);

  return (
    <OvMarco>
      {/* Encabezado: los tres planes (12-11-2026) y el mapa */}
      <section className="relative overflow-hidden bg-gradient-to-b from-[#e9f6ee] via-[#f4faf6] to-[#f6f7f5]">
        <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[#1fa34a]/10 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -left-20 bottom-0 h-56 w-56 rounded-full bg-[#1fa34a]/5 blur-3xl" />
        <div className="relative mx-auto grid max-w-6xl gap-8 px-4 pb-10 pt-8 sm:pb-14 sm:pt-12 lg:grid-cols-[1.35fr_1fr]">
          <div className="min-w-0">
            <p className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-[#1fa34a]/20 bg-white/80 px-3 py-1 text-[13px] font-medium text-[#188a3e]">
              <MapPin size={14} /> {c.direccion}, Providencia
            </p>
            <h1 className="text-[32px] font-bold leading-[1.1] tracking-tight text-[#2f3a40] sm:text-[44px]">{c.encabezado}</h1>
            <p className="mt-3 max-w-xl text-[16px] leading-relaxed text-slate-600 sm:text-[17px]">{c.subtitulo}</p>

            <ul className="mt-6 space-y-3" aria-label="Planes de oficina virtual">
              {planes.map((p) => <TarjetaPlan key={p.id} plan={p} />)}
            </ul>

            <div className="mt-6 flex flex-col items-center gap-3">
              <Link to={`/oficina-virtual/contratar?plan=${planes[0]?.id || 'anual'}`} className={`${BOTON} w-full max-w-sm py-3.5 text-[17px] sm:text-[18px]`}>
                Contratar ahora <ArrowRight size={20} />
              </Link>
              <p className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[13px] text-slate-500">
                <span className="inline-flex items-center gap-1"><ShieldCheck size={15} className="text-[#1fa34a]" /> Pago seguro con Flow</span>
                <span className="inline-flex items-center gap-1"><PenLine size={15} className="text-[#1fa34a]" /> Firma electrónica incluida</span>
              </p>
            </div>
          </div>

          <div className="flex min-w-0 flex-col gap-4">
            <div className="overflow-hidden rounded-2xl border border-white bg-white shadow-xl shadow-slate-900/5 ring-1 ring-slate-200">
              <div className="relative h-56 bg-slate-100 sm:h-64">
                <iframe title={`Mapa: ${direccion}`} src={mapa} className="h-full w-full border-0" loading="lazy" referrerPolicy="no-referrer" />
                <a href={enlaceMaps} target="_blank" rel="noopener noreferrer"
                  className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1.5 text-[13px] font-medium text-[#1a73e8] shadow-md hover:underline">
                  Abrir en Maps <ExternalLink size={13} />
                </a>
              </div>
              <div className="flex items-start gap-2.5 px-4 py-3 text-[14px]">
                <MapPin size={18} className="mt-0.5 shrink-0 text-[#1fa34a]" />
                <div>
                  <p className="font-medium text-[#2f3a40]">{direccion}</p>
                  {c.metro && <p className="text-slate-500">Metro: {c.metro}</p>}
                  {c.oficinaSii && <p className="text-slate-500">Oficina del SII: {c.oficinaSii}</p>}
                </div>
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-[20px] font-bold text-[#2f3a40]">Incluye:</h2>
              <ul className="mt-3 space-y-2.5">
                {INCLUYE.map((t) => (
                  <li key={t} className="flex gap-2.5 text-[14px] leading-snug text-[#2f3a40]">
                    <Check size={18} strokeWidth={3} className="mt-0.5 shrink-0 text-[#1fa34a]" /> <span>{t}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* Qué incluye */}
      <section className="mx-auto max-w-5xl px-4 py-10">
        <h2 className="text-[22px] font-bold text-[#2f3a40]">Qué incluye</h2>
        <div className="mt-5 grid gap-4 sm:grid-cols-3">
          {(c.prestaciones || []).map((p, i) => {
            const Icono = ICONOS[i % ICONOS.length];
            return (
              <div key={i} className="rounded-2xl border border-slate-200 bg-white p-5 transition-shadow hover:shadow-md">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#1fa34a]/10"><Icono size={20} className="text-[#1fa34a]" /></span>
                <h3 className="mt-3 text-[16px] font-semibold text-[#2f3a40]">{p.titulo}</h3>
                <p className="mt-1 text-[14px] leading-relaxed text-slate-600">{p.texto}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Lo que no incluye */}
      <section className="mx-auto max-w-5xl px-4 pb-10">
        <div className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
          <h2 className="text-[18px] font-bold text-[#2f3a40]">Lo que no incluye</h2>
          <ul className="mt-3 space-y-2">
            {(c.exclusiones || []).map((x, i) => (
              <li key={i} className="flex gap-2 text-[14px] leading-relaxed text-slate-600">
                <XCircle size={17} className="mt-0.5 shrink-0 text-slate-400" /> <span>{x}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Precio frente al mercado (sin nombrar a nadie) */}
      {c.comparacion?.activo && c.comparacion?.texto && (
        <section className="mx-auto max-w-5xl px-4 pb-10">
          <div className="flex flex-col gap-2 rounded-xl bg-[#2f3a40] p-5 text-white sm:flex-row sm:items-center sm:justify-between sm:p-6">
            <div>
              <p className="text-[13px] text-white/70">Nuestro precio</p>
              <p className="text-[24px] font-bold">{pesos(planes[0].total)} <span className="text-[15px] font-normal text-white/80">al año con IVA</span></p>
            </div>
            <p className="max-w-md text-[14px] text-white/80">{c.comparacion.texto}</p>
          </div>
        </section>
      )}

      {/* Cómo funciona */}
      <section className="bg-white">
        <div className="mx-auto max-w-5xl px-4 py-10">
          <h2 className="text-[22px] font-bold text-[#2f3a40]">Cómo funciona</h2>
          <ol className="mt-5 grid gap-4 sm:grid-cols-4">
            {COMO.map((p, i) => (
              <li key={i} className="rounded-xl border border-slate-200 p-4">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#1fa34a] text-[13px] font-semibold text-white">{i + 1}</span>
                <h3 className="mt-3 text-[15px] font-semibold text-[#2f3a40]">{p.titulo}</h3>
                <p className="mt-1 text-[14px] text-slate-600">{p.texto}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Preguntas frecuentes */}
      <section className="mx-auto max-w-3xl px-4 py-10">
        <h2 className="text-[22px] font-bold text-[#2f3a40]">Preguntas frecuentes</h2>
        <div className="mt-4 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
          {(c.preguntas || []).map((q, i) => (
            <details key={i} className="group px-4 py-3">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-[15px] font-medium text-[#2f3a40]">
                {q.p} <ChevronDown size={18} className="shrink-0 text-slate-400 transition-transform group-open:rotate-180" />
              </summary>
              <p className="mt-2 text-[14px] leading-relaxed text-slate-600">{q.r}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-5xl px-4 pb-16 text-center">
        <p className="text-[18px] font-semibold text-[#2f3a40]">Tu domicilio tributario en Providencia desde {pesos(desde.mensual)} + IVA al mes</p>
        <p className="mt-1 text-[14px] text-slate-500">Plan de {desde.plazo}: {pesos(desde.neto)} + IVA, un solo pago. También anual por {pesos(planes[0].neto)} + IVA.</p>
        <Link to={`/oficina-virtual/contratar?plan=${planes[0].id}`} className={`${BOTON} mt-4`}>Contratar ahora</Link>
      </section>
    </OvMarco>
  );
}
