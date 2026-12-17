// OFICINA VIRTUAL · EL MARCO DE LAS PÁGINAS PÚBLICAS · 20-10-2026
// Encabezado con el logo de «Oficinas Tributarias Simple Pyme», pie con los
// datos de la empresa y el chatbot flotante, visible en todas las páginas y en
// todos los pasos. Colores del logo: verde #1fa34a y gris oscuro #2f3a40.
// Funciona primero en el celular.
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import logo from '@/lib/ov/logo-oficinas-tributarias.png';
import { ovPublico } from '@/services/ovApi';
import { CONTENIDO_POR_DEFECTO } from '@/lib/ovContenido';
import { PRECIO_NETO, PRECIO_IVA, PRECIO_TOTAL, EQUIVALENTE_MENSUAL, PASOS_VISIBLES, PLANES_OV } from '@/lib/ovSolicitud';
import ChatOficinaVirtual from './ChatOficinaVirtual';

export const VERDE = '#1fa34a';

// Una sola lectura por carga de página: la landing, el pago y el chat la comparten.
let cache = null;
export function useContenidoOv() {
  const [estado, setEstado] = useState(() => cache || {
    contenido: CONTENIDO_POR_DEFECTO,
    precio: { neto: PRECIO_NETO, iva: PRECIO_IVA, total: PRECIO_TOTAL, mensual: EQUIVALENTE_MENSUAL },
    // Los tres plazos (12-11-2026). Los del servidor mandan; estos son los mismos.
    planes: PLANES_OV,
    cargado: false,
  });
  useEffect(() => {
    if (cache) return;
    let vivo = true;
    ovPublico.contenido()
      .then((d) => { cache = { contenido: d.contenido, precio: d.precio, planes: d.planes?.length ? d.planes : PLANES_OV, modoPrueba: Boolean(d.modoPrueba), whatsappVentas: d.whatsappVentas || null, cargado: true }; if (vivo) setEstado(cache); })
      .catch(() => { if (vivo) setEstado((e) => ({ ...e, cargado: true })); });
    return () => { vivo = false; };
  }, []);
  return estado;
}

export const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;

export const BOTON = 'inline-flex items-center justify-center gap-2 rounded-lg bg-[#1fa34a] px-5 py-3 text-[15px] font-semibold text-white shadow-sm transition-colors hover:bg-[#188a3e] disabled:opacity-50 disabled:pointer-events-none';
export const BOTON_SECUNDARIO = 'inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-[14px] font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50';
export const CAMPO = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-[15px] text-slate-900 outline-none placeholder:text-slate-400 focus:border-[#1fa34a] focus:ring-2 focus:ring-[#1fa34a]/20';

/** El logo de WhatsApp (el ícono de la marca, que lucide no trae). */
export const IconoWhatsapp = ({ size = 22 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
    <path d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.64.07-.3-.15-1.25-.46-2.39-1.47-.88-.79-1.48-1.76-1.65-2.06-.17-.3-.02-.46.13-.6.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.61-.92-2.21-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.21 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.63.71.22 1.36.19 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.13-.27-.2-.57-.35M12.05 21.5h-.01a9.4 9.4 0 0 1-4.8-1.31l-.34-.2-3.57.93.95-3.48-.22-.36a9.43 9.43 0 0 1-1.44-5.02c0-5.2 4.24-9.44 9.45-9.44a9.4 9.4 0 0 1 6.68 2.77 9.38 9.38 0 0 1 2.76 6.68c0 5.21-4.24 9.44-9.45 9.44m8.04-17.48A11.3 11.3 0 0 0 12.04.7C5.78.7.68 5.8.68 12.06c0 2 .52 3.96 1.52 5.68L.59 23.6l6-1.57a11.3 11.3 0 0 0 5.44 1.39h.01c6.26 0 11.36-5.1 11.36-11.36 0-3.03-1.18-5.88-3.33-8.03" />
  </svg>
);

export default function OvMarco({ children, token = null, mostrarContratar = true }) {
  const { contenido, modoPrueba, whatsappVentas } = useContenidoOv();
  useEffect(() => {
    const previo = document.title;
    document.title = 'Oficina virtual en Providencia · Simple Pyme';
    return () => { document.title = previo; };
  }, []);
  return (
    <div className="min-h-screen bg-[#f6f7f5] text-[#2f3a40] flex flex-col">
      {/* Modo prueba (OV_MODO_PRUEBA=1 en el servidor): nadie paga, y se nota. */}
      {modoPrueba && (
        <div className="bg-amber-400 px-4 py-1.5 text-center text-[13px] font-medium text-amber-950" role="status">
          Modo prueba: el pago se omite, no se cobra nada y no se emite factura.
        </div>
      )}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-2.5">
          <Link to="/oficina-virtual" aria-label="Simple Pyme · inicio" className="shrink-0">
            <img src={logo} alt="Oficinas Tributarias Simple Pyme" className="h-9 w-auto sm:h-10" />
          </Link>
          {mostrarContratar && (
            <Link to="/oficina-virtual/contratar" className="rounded-lg bg-[#1fa34a] px-3 py-2 text-[13px] font-semibold text-white hover:bg-[#188a3e] sm:px-4">
              Contratar ahora
            </Link>
          )}
        </div>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t border-slate-200 bg-white">
        {/* pb-36 en el celular: los botones del chat y de WhatsApp no tapan el pie. */}
        <div className="mx-auto max-w-6xl px-4 pb-36 pt-6 text-[13px] text-slate-500 sm:pb-6">
          <p className="font-medium text-slate-700">Simple Pyme · VOLLAIRE &amp; OLIVOS SIMPLE PYME LTDA</p>
          <p>{contenido.direccion}, {contenido.comuna}</p>
          <p>
            {contenido.soporteCorreo && <a className="underline-offset-2 hover:underline" href={`mailto:${contenido.soporteCorreo}`}>{contenido.soporteCorreo}</a>}
            {contenido.soporteWhatsapp && <span> · WhatsApp {contenido.soporteWhatsapp}</span>}
          </p>
        </div>
      </footer>
      {/* WhatsApp de la empresa (17-12-2026): sobre el botón del chat. Lleva al
          +56 9 2013 4015 con un mensaje ya escrito (ver ovSeguimiento.js). */}
      {whatsappVentas && (
        <a href={whatsappVentas} target="_blank" rel="noopener noreferrer" aria-label="Escríbenos por WhatsApp"
          className="fixed bottom-[76px] right-4 z-40 flex h-12 w-12 items-center justify-center rounded-full bg-[#25d366] text-white shadow-lg transition-transform hover:scale-105 sm:bottom-20 sm:h-auto sm:w-auto sm:gap-2 sm:px-4 sm:py-3">
          <IconoWhatsapp size={24} />
          <span className="hidden text-[14px] font-semibold sm:inline">WhatsApp</span>
        </a>
      )}
      <ChatOficinaVirtual token={token} saludo={contenido.chat?.saludo} preguntas={contenido.preguntas || []} />
    </div>
  );
}

/** Pago → Datos → Contrato → Firma. */
export function Pasos({ actual }) {
  const orden = PASOS_VISIBLES.map((p) => p.id);
  const i = actual === 'entregado' ? orden.length : Math.max(0, orden.indexOf(actual));
  return (
    <ol className="flex items-center gap-1.5 text-[12px] sm:text-[13px]" aria-label="Pasos de la contratación">
      {PASOS_VISIBLES.map((p, n) => {
        const hecho = n < i; const activo = n === i;
        return (
          <li key={p.id} className="flex items-center gap-1.5">
            <span className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold ${
              hecho ? 'bg-[#1fa34a] text-white' : activo ? 'border-2 border-[#1fa34a] text-[#1fa34a] bg-white' : 'border border-slate-300 text-slate-400 bg-white'}`}
              aria-current={activo ? 'step' : undefined}>{hecho ? '✓' : n + 1}</span>
            <span className={activo ? 'font-semibold text-[#2f3a40]' : hecho ? 'text-[#2f3a40]' : 'text-slate-400'}>{p.nombre}</span>
            {n < PASOS_VISIBLES.length - 1 && <span className="mx-0.5 h-px w-3 bg-slate-300 sm:w-6" aria-hidden />}
          </li>
        );
      })}
    </ol>
  );
}
