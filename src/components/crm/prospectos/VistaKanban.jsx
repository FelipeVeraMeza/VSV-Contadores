// VISTA KANBAN · 08-12-2026 (#39)
// Una columna por etapa abierta y dos destinos al final: Ganado (pide crear la
// empresa) y Perdido (pide el motivo). Arrastrar mueve la etapa y queda en el
// historial; nada se gana o se pierde sin su formulario.
import React, { useState } from 'react';
import { Trophy, XCircle } from 'lucide-react';
import { ETAPAS_ABIERTAS, necesidadVisible, temperatura } from '@/lib/embudoProspectos';
import { Avatar, TempChip, pesos, fechaCorta } from './piezas';

export default function VistaKanban({ personas, hoy, onMover, onGanar, onPerder, onAbrir }) {
  const [arrastrando, setArrastrando] = useState(null);
  const [sobre, setSobre] = useState(null);
  const columnas = ETAPAS_ABIERTAS.map((e) => ({ etapa: e, items: personas.filter((p) => p.etapa === e) }));

  const soltar = (destino) => {
    const p = personas.find((x) => x.id === arrastrando);
    setArrastrando(null); setSobre(null);
    if (!p || p.etapa === destino) return;
    if (destino === 'Ganado') return onGanar(p);
    if (destino === 'Perdido') return onPerder(p);
    onMover(p, destino);
  };
  const zona = (k) => ({
    onDragOver: (e) => { e.preventDefault(); setSobre(k); },
    onDragLeave: () => setSobre((s) => (s === k ? null : s)),
    onDrop: (e) => { e.preventDefault(); soltar(k); },
  });

  return (
    <div className="flex-1 min-h-0 flex gap-3 overflow-x-auto pb-2">
      {columnas.map(({ etapa, items }) => (
        <section key={etapa} {...zona(etapa)} aria-label={etapa}
          className={`w-72 shrink-0 flex flex-col rounded-xl border bg-[#fbf8f3] ${sobre === etapa ? 'border-[#199b4d] ring-2 ring-[#199b4d]/20' : 'border-[#efe8dd]'}`}>
          <header className="px-3 py-2 border-b border-[#efe8dd] flex items-baseline gap-2">
            <h3 className="text-[13px] font-semibold text-slate-800">{etapa}</h3>
            <span className="text-[12px] text-slate-500 tabular-nums">{items.length}</span>
            {items.some((p) => p.valorEstimado) && (
              <span className="ml-auto text-[12px] text-slate-600 tabular-nums">{pesos(items.reduce((s, p) => s + (Number(p.valorEstimado) || 0), 0))}</span>
            )}
          </header>
          <div className="flex-1 overflow-y-auto p-2 space-y-2">
            {items.map((p) => (
              <article key={p.id} draggable onDragStart={() => setArrastrando(p.id)} onDragEnd={() => { setArrastrando(null); setSobre(null); }}
                onClick={() => onAbrir(p)}
                className={`bg-white rounded-lg border border-[#efe8dd] p-2.5 cursor-grab active:cursor-grabbing hover:border-slate-300 ${arrastrando === p.id ? 'opacity-50' : ''}`}>
                <div className="flex items-center gap-2">
                  <Avatar nombre={p.nombreCompleto} clave={p.id} tam={26} />
                  <p className="text-[13px] font-medium text-slate-900 truncate flex-1">{p.nombreCompleto || '(sin nombre)'}</p>
                  <TempChip t={temperatura({ ultimaRespuestaAt: p.ultimaRespuestaAt, etapa: p.etapa, creadoAt: p.createdAt }, hoy)} conTexto={false} />
                </div>
                <p className="text-[12px] text-slate-600 mt-1 line-clamp-2">{necesidadVisible(p) || (p.servicios || []).join(', ') || <span className="text-amber-700">Falta qué necesita</span>}</p>
                <div className="mt-1.5 flex items-center gap-2 text-[11px] text-slate-500">
                  {p.proximoContacto && <span>Contactar {fechaCorta(p.proximoContacto)}</span>}
                  {p.valorEstimado ? <span className="ml-auto tabular-nums text-slate-700">{pesos(p.valorEstimado)}</span> : null}
                </div>
              </article>
            ))}
            {!items.length && <p className="text-[12px] text-slate-400 text-center py-6">Arrastra aquí</p>}
          </div>
        </section>
      ))}
      <div className="w-44 shrink-0 flex flex-col gap-3 self-start sticky top-0">
        {[['Ganado', Trophy, 'border-emerald-300 bg-emerald-50 text-emerald-800', 'Crea su empresa'], ['Perdido', XCircle, 'border-rose-200 bg-rose-50 text-rose-700', 'Pide el motivo']].map(([k, I, c, ayuda]) => (
          <div key={k} {...zona(k)} className={`h-36 rounded-xl border-2 border-dashed flex flex-col items-center justify-center gap-1 text-center px-2 ${c} ${sobre === k ? 'ring-2 ring-offset-1' : ''}`}>
            <I size={18} /><span className="text-[13px] font-semibold">{k}</span><span className="text-[11px] opacity-80">{ayuda}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
