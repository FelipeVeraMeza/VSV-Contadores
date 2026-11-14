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
      .then((d) => { cache = { contenido: d.contenido, precio: d.precio, planes: d.planes?.length ? d.planes : PLANES_OV, modoPrueba: Boolean(d.modoPrueba), cargado: true }; if (vivo) setEstado(cache); })
      .catch(() => { if (vivo) setEstado((e) => ({ ...e, cargado: true })); });
    return () => { vivo = false; };
  }, []);
  return estado;
}

export const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;

export const BOTON = 'inline-flex items-center justify-center gap-2 rounded-lg bg-[#1fa34a] px-5 py-3 text-[15px] font-semibold text-white shadow-sm transition-colors hover:bg-[#188a3e] disabled:opacity-50 disabled:pointer-events-none';
export const BOTON_SECUNDARIO = 'inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-[14px] font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50';
export const CAMPO = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-[15px] text-slate-900 outline-none placeholder:text-slate-400 focus:border-[#1fa34a] focus:ring-2 focus:ring-[#1fa34a]/20';

export default function OvMarco({ children, token = null, mostrarContratar = true }) {
  const { contenido, modoPrueba } = useContenidoOv();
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
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-2.5">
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
        {/* pb-20 en el celular: el botón del chat no tapa el pie. */}
        <div className="mx-auto max-w-5xl px-4 pb-20 pt-6 text-[13px] text-slate-500 sm:pb-6">
          <p className="font-medium text-slate-700">Simple Pyme · VOLLAIRE &amp; OLIVOS SIMPLE PYME LTDA</p>
          <p>{contenido.direccion}, {contenido.comuna}</p>
          <p>
            {contenido.soporteCorreo && <a className="underline-offset-2 hover:underline" href={`mailto:${contenido.soporteCorreo}`}>{contenido.soporteCorreo}</a>}
            {contenido.soporteWhatsapp && <span> · WhatsApp {contenido.soporteWhatsapp}</span>}
          </p>
        </div>
      </footer>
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
