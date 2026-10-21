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
import { MapPin, Building2, Mail, FileCheck2, XCircle, ChevronDown, CreditCard, FileText, PenLine, CheckCircle2, ShieldCheck } from 'lucide-react';
import OvMarco, { useContenidoOv, pesos, BOTON } from './OvMarco';
import { ovPublico } from '@/services/ovApi';
import { capturarOrigen, sesionVisita, visitaRegistrada, marcarVisita } from './sesionOv';

const ICONOS = [Building2, Mail, FileCheck2];
const COMO = [
  { icono: CreditCard, titulo: 'Pagas en línea', texto: 'Con tarjeta o transferencia, por Flow.' },
  { icono: FileText, titulo: 'Completas tus datos', texto: 'Razón social, RUT, representante y giro.' },
  { icono: CheckCircle2, titulo: 'Revisas el contrato', texto: 'Lo ves antes de aceptarlo y lo puedes corregir.' },
  { icono: PenLine, titulo: 'Firmas por MiGrup', texto: 'Firma electrónica, incluida en el precio.' },
];

export default function LandingOficinaVirtual() {
  const { contenido: c, precio } = useContenidoOv();

  useEffect(() => {
    const utm = capturarOrigen();
    if (!visitaRegistrada()) ovPublico.visita(sesionVisita(), utm).then(marcarVisita).catch(() => {});
  }, []);

  const direccion = `${c.direccion}, ${c.comuna}`;
  const mapa = `https://www.google.com/maps?q=${encodeURIComponent(`${c.direccion}, Providencia, Chile`)}&output=embed`;

  return (
    <OvMarco>
      {/* Encabezado con el precio */}
      <section className="relative overflow-hidden bg-gradient-to-b from-[#e9f6ee] via-[#f4faf6] to-[#f6f7f5]">
        <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[#1fa34a]/10 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -left-20 bottom-0 h-56 w-56 rounded-full bg-[#1fa34a]/5 blur-3xl" />
        <div className="relative mx-auto grid max-w-5xl gap-8 px-4 pb-10 pt-8 sm:pb-14 sm:pt-12 md:grid-cols-[1.15fr_1fr] md:items-center">
          <div>
            <p className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-[#1fa34a]/20 bg-white/80 px-3 py-1 text-[13px] font-medium text-[#188a3e]">
              <MapPin size={14} /> {c.direccion}, Providencia
            </p>
            <h1 className="text-[32px] font-bold leading-[1.1] tracking-tight text-[#2f3a40] sm:text-[44px]">{c.encabezado}</h1>
            <p className="mt-3 max-w-xl text-[16px] leading-relaxed text-slate-600 sm:text-[17px]">{c.subtitulo}</p>

            <div className="mt-5 rounded-2xl border border-[#1fa34a]/25 bg-white p-4 shadow-[0_8px_30px_-12px_rgba(31,163,74,0.35)] sm:p-5">
              <div className="flex flex-wrap items-end gap-x-2 gap-y-1">
                <span className="text-[34px] font-bold leading-none text-[#1fa34a] sm:text-[40px]">{pesos(precio.neto)}</span>
                <span className="pb-1 text-[16px] font-medium text-[#2f3a40]">+ IVA al año</span>
              </div>
              <p className="mt-1.5 text-[13px] text-slate-500">
                Equivale a {pesos(precio.mensual)} + IVA al mes · un solo pago de {pesos(precio.total)} por 12 meses
              </p>
              <ul className="mt-3 grid gap-1.5 text-[14px] text-[#2f3a40] sm:grid-cols-2">
                {['Domicilio tributario ante el SII', 'Recepción de correspondencia', 'Contrato y firma en línea', 'Sin renovación automática'].map((t) => (
                  <li key={t} className="flex items-center gap-2"><CheckCircle2 size={16} className="shrink-0 text-[#1fa34a]" /> {t}</li>
                ))}
              </ul>
              <Link to="/oficina-virtual/contratar" className={`${BOTON} mt-4 w-full sm:w-auto`}>Contratar ahora</Link>
            </div>
            <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-slate-500">
              <span className="inline-flex items-center gap-1"><ShieldCheck size={14} className="text-[#1fa34a]" /> Pago seguro con Flow</span>
              <span className="inline-flex items-center gap-1"><PenLine size={14} className="text-[#1fa34a]" /> Firma electrónica incluida</span>
            </p>
          </div>
          <div className="overflow-hidden rounded-2xl border border-white bg-white shadow-xl shadow-slate-900/5 ring-1 ring-slate-200">
            <div className="h-64 bg-slate-100 sm:h-80">
              <iframe title={`Mapa: ${direccion}`} src={mapa} className="h-full w-full border-0" loading="lazy" referrerPolicy="no-referrer" />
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
              <p className="text-[24px] font-bold">{pesos(precio.total)} <span className="text-[15px] font-normal text-white/80">al año con IVA</span></p>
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
        <p className="text-[18px] font-semibold text-[#2f3a40]">Tu domicilio tributario en Providencia por {pesos(precio.neto)} + IVA al año</p>
        <Link to="/oficina-virtual/contratar" className={`${BOTON} mt-4`}>Contratar ahora</Link>
      </section>
    </OvMarco>
  );
}
