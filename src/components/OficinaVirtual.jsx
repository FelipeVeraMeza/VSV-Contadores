// =====================================================================
// OFICINA VIRTUAL · MÓDULO INTERNO · 20-10-2026
// ---------------------------------------------------------------------
// La venta online de la oficina virtual, del lado de Simple Pyme. Cinco
// sub-páginas en el menú lateral (?sub=): solicitudes, embudo, contenido
// de la landing, anexos del correo final y conversaciones del chatbot.
// Cuelga del permiso del CRM (el servidor exige lo mismo en /api/ov).
// =====================================================================
import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import SolicitudesOv from '@/components/oficinaVirtual/admin/SolicitudesOv';
import EmbudoOv from '@/components/oficinaVirtual/admin/EmbudoOv';
import ContenidoOv from '@/components/oficinaVirtual/admin/ContenidoOv';
import AnexosOv from '@/components/oficinaVirtual/admin/AnexosOv';
import ChatsOv from '@/components/oficinaVirtual/admin/ChatsOv';
import ContratosOv from '@/components/oficinaVirtual/admin/ContratosOv';
import { rutaApp } from '@/lib/rutaApp';

const SUBS = {
  solicitudes: { titulo: 'Solicitudes', sub: 'Cada venta online, del pago a la firma', C: SolicitudesOv },
  contratos: { titulo: 'Contratos', sub: 'Arma o renueva el contrato de un cliente, con la vista del contrato en vivo', C: ContratosOv, sinLanding: true },
  embudo: { titulo: 'Embudo', sub: 'Visitas, pagos y firmas por campaña y por semana', C: EmbudoOv },
  contenido: { titulo: 'Contenido de la landing', sub: 'Textos, preguntas frecuentes y respuestas del chatbot', C: ContenidoOv },
  anexos: { titulo: 'Anexos', sub: 'Los PDF que acompañan el contrato firmado', C: AnexosOv },
  chatbot: { titulo: 'Chatbot', sub: 'Lo que se preguntó en el chat de la web', C: ChatsOv },
};

export default function OficinaVirtual() {
  const [params] = useSearchParams();
  const info = SUBS[params.get('sub')] || SUBS.solicitudes;
  const { C } = info;
  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex flex-shrink-0 flex-wrap items-baseline justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-[20px] md:text-[22px] font-semibold tracking-[-0.01em] text-slate-900">Oficina virtual · {info.titulo}</h1>
          <p className="text-[12px] text-slate-500">{info.sub}</p>
        </div>
        {!info.sinLanding && <a href={rutaApp('/oficina-virtual')} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[12px] text-slate-500 hover:text-slate-800">Abrir la landing <ExternalLink size={11} /></a>}
      </div>
      <div className="min-h-0 flex-1"><C /></div>
    </div>
  );
}
