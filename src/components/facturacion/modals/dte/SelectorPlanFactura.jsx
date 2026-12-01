import React, { useMemo } from 'react';
import { decidirPlan, textoDecision, planesQueCuentan } from '@/lib/planDeFactura';

// «PLAN / CONCEPTO» DE LA FACTURA ÚNICA · 23-10-2026
// Los planes del catálogo en vez de un texto libre. Si la empresa ya tiene un
// plan, sale elegido. Si se elige otro, hay que decir si se SUMA, REEMPLAZA o
// es SOLO ESTA FACTURA. «Otro concepto» queda para un cobro puntual.
// La regla vive en src/lib/planDeFactura.js (la misma que valida el servidor).

export const OTRO_CONCEPTO = '__otro__';

const OPCIONES_ACCION = [
  { valor: 'adicional', titulo: 'Agregar como servicio adicional', detalle: 'Se suma al plan que tiene; el cobro del mes incluye los dos.' },
  { valor: 'cambiar', titulo: 'Cambiar de plan', detalle: 'Reemplaza al actual desde el mes del servicio. Queda en el historial.' },
  { valor: 'puntual', titulo: 'Solo esta factura', detalle: 'Cobro puntual: la ficha de la empresa no cambia.' },
];

const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;

export default function SelectorPlanFactura({
  planes = [], planesEmpresa = [], planId, onPlan, accion, onAccion, concepto, onConcepto, esNueva = false,
}) {
  const vigentes = useMemo(() => planesQueCuentan(planesEmpresa), [planesEmpresa]);
  const elegido = planes.find((p) => p.id === planId) || null;
  const libre = planId === OTRO_CONCEPTO;
  const decision = decidirPlan({
    planesActuales: vigentes, planId: libre ? null : planId, accion, concepto: libre ? concepto : '',
  });
  const actualTexto = vigentes.map((p) => p.nombre).join(' + ');

  return (
    <div className="space-y-2">
      <label className="block text-[11px] font-medium text-slate-600">
        Plan / concepto
        {vigentes.length > 0 && <span className="font-normal text-slate-400"> · tiene {actualTexto}</span>}
        {esNueva && <span className="font-normal text-slate-400"> · cliente nuevo: el plan que elijas queda en su ficha</span>}
      </label>
      {/* 01-12-2026 (FACTURADOR · Crear clientes desde la facturación): decir qué
          pasa con un cliente nuevo según se elija o no un plan. */}
      {esNueva && (
        <p className="text-[11px] leading-snug text-slate-500" data-testid="aviso-cliente-nuevo">
          {planId
            ? 'Al emitir se crea el cliente con este plan y el precio de la factura, y entra solo al Cobro del Mes.'
            : 'Sin plan, el cliente se crea igual pero no entra al cobro mensual: es una factura puntual.'}
        </p>
      )}
      <select value={planId || ''} onChange={(e) => onPlan(e.target.value || null)}
        className="w-full h-10 bg-white border border-slate-300 rounded-md px-2.5 text-[13px] text-slate-900 outline-none focus:border-slate-500">
        <option value="">Elige un plan…</option>
        {vigentes.length > 0 && (
          <optgroup label="Planes de esta empresa">
            {vigentes.map((p) => {
              const cat = planes.find((x) => x.id === p.planId);
              return <option key={`v-${p.planId}`} value={p.planId}>{p.nombre} · {clp(p.precioPactado ?? p.precio ?? cat?.precioBase)}{p.principal ? ' (principal)' : ''}</option>;
            })}
          </optgroup>
        )}
        <optgroup label="Catálogo">
          {planes.filter((p) => !vigentes.some((v) => v.planId === p.id)).map((p) => (
            <option key={p.id} value={p.id}>{p.nombre} · {clp(p.precioBase)}{p.periodicidad && p.periodicidad !== 'mensual' ? ` · ${p.periodicidad}` : ''}</option>
          ))}
        </optgroup>
        <option value={OTRO_CONCEPTO}>Otro concepto (texto libre, cobro puntual)</option>
      </select>

      {libre && (
        <input value={concepto} onChange={(e) => onConcepto(e.target.value)} maxLength={120}
          placeholder="Ej.: Declaración de renta 2026"
          className="w-full h-10 bg-white border border-slate-300 rounded-md px-2.5 text-[13px] text-slate-900 outline-none focus:border-slate-500" />
      )}

      {decision.pregunta && (
        <div className="rounded-md border border-amber-200 bg-amber-50/70 p-2.5 space-y-1.5">
          <p className="text-[12px] text-amber-900">
            {actualTexto} → <strong className="font-semibold">{elegido?.nombre}</strong>: ¿qué pasa con su plan?
          </p>
          {OPCIONES_ACCION.map((o) => (
            <label key={o.valor} className="flex items-start gap-2 cursor-pointer">
              <input type="radio" name="accion-plan" className="mt-0.5" checked={accion === o.valor} onChange={() => onAccion(o.valor)} />
              <span className="text-[12px] text-slate-800">
                {o.titulo} <span className="text-slate-500">· {o.detalle}</span>
              </span>
            </label>
          ))}
        </div>
      )}
      {!decision.pregunta && accion && vigentes.length > 0 && elegido && !vigentes.some((v) => v.planId === elegido.id) && (
        <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5 space-y-1.5">
          {OPCIONES_ACCION.map((o) => (
            <label key={o.valor} className="flex items-start gap-2 cursor-pointer">
              <input type="radio" name="accion-plan" className="mt-0.5" checked={accion === o.valor} onChange={() => onAccion(o.valor)} />
              <span className="text-[12px] text-slate-800">{o.titulo} <span className="text-slate-500">· {o.detalle}</span></span>
            </label>
          ))}
        </div>
      )}
      {decision.ok && (
        <p className="text-[11px] text-slate-500">
          {textoDecision(decision.accion, { planNuevo: elegido?.nombre || '', planActual: actualTexto })}
        </p>
      )}
    </div>
  );
}
