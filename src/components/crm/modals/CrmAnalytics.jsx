// src/components/crm/modals/CrmAnalytics.jsx
//
// MÉTRICAS DEL CRM · rehecha 16-12-2026
//
// Felipe: «no tan colorido, que se vea más limpio y ordenado». Y al auditarla
// aparecieron números que no cuadraban con la lista de Clientes:
//   · «Deuda estimada» y «Top deuda» sumaban `impuestoPagar`, que es el
//     impuesto del CLIENTE al SII, no lo que le debe a la oficina.
//   · «Críticos», «Al día» y «F29 pendientes» usaban reglas propias (el F29 sin
//     período: un «declarado» de octubre contaba como al día en diciembre).
//   · El «Flujo de caja» eran datos inventados: el servidor nunca manda
//     `cashFlow` y la pantalla caía siempre en el respaldo de ejemplo.
// Ahora todo sale de las MISMAS reglas que la lista (cartera Activos, deuda
// vencida con IVA de cobro_mensual, estadoF29 con período) y cada cifra lleva a
// la lista ya filtrada. Sin gráficos inventados.
import React, { useMemo } from 'react';
import { ChevronRight } from 'lucide-react';
import { estadoF29, periodoF29QueToca, nombreMesF29 } from '@/lib/f29Periodo';

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const fmt = (n) => `$${Math.round(num(n)).toLocaleString('es-CL')}`;
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);
const frase = (s) => { const t = String(s || '').trim().toLowerCase(); return t ? t[0].toUpperCase() + t.slice(1) : ''; };

const BORDE = 'border-[#e8e0d2]';

// ── Piezas (las mismas del Panel comercial) ────────────────────────────────
const Seccion = ({ children }) => (
  <div className="flex items-center gap-3 pt-5 pb-1 first:pt-0">
    <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500 whitespace-nowrap">{children}</h2>
    <div className="flex-1 h-px bg-[#e8e0d2]" />
  </div>
);

const Tarjeta = ({ titulo, accion, children, className = '' }) => (
  <div className={`bg-white border ${BORDE} rounded-xl flex flex-col min-w-0 ${className}`}>
    <div className="flex items-center justify-between gap-2 px-5 h-11 border-b border-[#f0eae0] shrink-0">
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.07em] text-slate-600 truncate">{titulo}</h3>
      {accion}
    </div>
    <div className="px-5 py-4 flex-1">{children}</div>
  </div>
);

// Cifra principal. Si tiene a dónde llevar, es un botón: ver los clientes que
// suman ese número es lo primero que uno quiere después de leerlo.
const Kpi = ({ label, value, sub, alerta, aviso, onClick }) => {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`group bg-white border ${BORDE} rounded-xl px-4 sm:px-5 py-4 flex flex-col min-w-0 text-left
        ${onClick ? 'hover:border-[#d9cfbe] hover:shadow-sm transition-all' : ''}`}
    >
      <span className="flex items-center justify-between gap-2 text-[11px] font-medium uppercase tracking-[0.07em] text-slate-500">
        <span className="truncate">{label}</span>
        {onClick && <ChevronRight size={14} className="shrink-0 text-slate-300 group-hover:text-slate-500 transition-colors" />}
      </span>
      <span className={`mt-2 text-[20px] sm:text-[27px] leading-none font-semibold tabular-nums tracking-[-0.02em] truncate
        ${alerta ? 'text-red-700' : aviso ? 'text-amber-700' : 'text-slate-900'}`}>{value}</span>
      {sub && <span className="text-[12px] text-slate-500 mt-2 truncate">{sub}</span>}
    </Tag>
  );
};

// Fila con barra: etiqueta, barra proporcional, cantidad y porcentaje.
const Barra = ({ label, valor, total, color = '#94a3b8', detalle, onClick, title }) => {
  const Tag = onClick ? 'button' : 'div';
  const ancho = total > 0 ? Math.max(valor > 0 ? 2 : 0, (valor / total) * 100) : 0;
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      title={title}
      className={`-mx-2 w-[calc(100%+1rem)] px-2 grid grid-cols-[minmax(0,8.5rem)_minmax(0,1fr)_2.5rem_2.75rem] sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_2.5rem_2.75rem] items-center gap-3 py-1.5 text-left rounded-md
        ${onClick ? 'hover:bg-[#faf8f5] transition-colors' : ''}`}
    >
      <span className="min-w-0">
        <span className="block truncate text-[13px] text-slate-700" title={typeof label === 'string' ? label : undefined}>{label}</span>
        {detalle && <span className="block truncate text-[12px] text-slate-500">{detalle}</span>}
      </span>
      <span className="h-1.5 bg-[#f0eae0] rounded-full overflow-hidden">
        <span className="block h-full rounded-full" style={{ width: `${ancho}%`, backgroundColor: color }} />
      </span>
      <span className="text-right text-[13px] font-medium tabular-nums text-slate-900">{valor}</span>
      <span className="text-right text-[12px] tabular-nums text-slate-500">{pct(valor, total)}%</span>
    </Tag>
  );
};

const Vacio = ({ children }) => (
  <p className="py-8 text-center text-[13px] text-slate-500">{children}</p>
);

// Verde = en regla, rojo = vencido, ámbar = pendiente; el resto en gris.
const COLOR = { ok: '#199b4d', error: '#b91c1c', aviso: '#d97706', neutro: '#94a3b8', plan: '#64748b' };

/**
 * @param clients   la cartera ACTIVA, ya filtrada por CRM.jsx (misma pestaña que «Activos»)
 * @param esMoroso  la regla de la lista: factura emitida, vencida y sin pagar
 * @param onVerLista abre Clientes con un filtro: { estado?, plan?, buscar? }
 */
const CrmAnalytics = ({ clients = [], esMoroso = () => false, onVerLista }) => {
  const periodo = periodoF29QueToca();
  const mesF29 = nombreMesF29(periodo);

  const m = useMemo(() => {
    const lista = clients || [];
    const total = lista.length;
    const deudaDe = (c) => num(c.faltaVencida ?? c.deudaVencida);

    // Cobro: tres grupos que no se pisan. «Sin deuda vencida» (la cifra de
    // arriba y el filtro «Sin vencidos» de la lista) = Al día + Sin factura.
    const morosos = lista.filter(esMoroso);
    const sinFactura = lista.filter((c) => !esMoroso(c) && String(c.pagoServicio || '').toUpperCase() === 'SERVICIO SUSPENDIDO');
    const alDia = total - morosos.length - sinFactura.length;
    const deudaVencida = morosos.reduce((s, c) => s + deudaDe(c), 0);

    // F29 del mes que toca, con período (un «declarado» viejo es pendiente).
    const f29 = {};
    lista.forEach((c) => { const e = estadoF29(c).estado || 'PENDIENTE'; f29[e] = (f29[e] || 0) + 1; });
    const orden = ['DECLARADO', 'PENDIENTE', 'NO DECLARAR'];
    const f29Filas = Object.entries(f29)
      .sort(([a], [b]) => (orden.indexOf(a) + 1 || 99) - (orden.indexOf(b) + 1 || 99))
      .map(([estado, valor]) => ({ estado, valor }));

    // Planes: cuántos clientes y cuánto suman al mes (neto).
    const porPlan = {};
    lista.forEach((c) => {
      const plan = String(c.plan || c.plan_nombre || 'Sin plan').trim() || 'Sin plan';
      porPlan[plan] = porPlan[plan] || { plan, clientes: 0, honorarios: 0 };
      porPlan[plan].clientes += 1;
      porPlan[plan].honorarios += num(c.precioMensual);
    });
    const planes = Object.values(porPlan).sort((a, b) => b.clientes - a.clientes || b.honorarios - a.honorarios);
    const honorarios = planes.reduce((s, p) => s + p.honorarios, 0);

    const deudores = morosos
      .map((c) => ({ id: c.id, nombre: c.razonSocial || c.razon_social || 'Sin nombre', monto: deudaDe(c), meses: num(c.mesesVencidos) }))
      .filter((d) => d.monto > 0)
      .sort((a, b) => b.monto - a.monto)
      .slice(0, 8);

    return {
      total, alDia, morosos: morosos.length, sinFactura: sinFactura.length, deudaVencida,
      f29Filas, f29Pendientes: f29.PENDIENTE || 0, planes, honorarios, deudores,
    };
  }, [clients, esMoroso]);

  const ver = onVerLista || null;
  const colorF29 = (e) => (e === 'DECLARADO' ? COLOR.ok : e === 'PENDIENTE' ? COLOR.aviso : COLOR.neutro);

  if (!m.total) {
    return (
      <div className={`bg-white border ${BORDE} rounded-xl`}>
        <Vacio>No hay clientes activos para medir todavía.</Vacio>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto custom-scrollbar pb-8">
      <Seccion>Cartera activa</Seccion>
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <Kpi label="Clientes activos" value={m.total} sub={`${m.total - m.morosos} sin deuda vencida`} onClick={ver ? () => ver({}) : undefined} />
        <Kpi label="Honorarios al mes" value={fmt(m.honorarios)} sub="Neto, suma de la cartera" />
        <Kpi
          label="Deuda vencida" value={fmt(m.deudaVencida)} alerta={m.deudaVencida > 0}
          sub={m.morosos ? `${m.morosos} cliente${m.morosos === 1 ? '' : 's'} · con IVA` : 'Nadie tiene facturas vencidas'}
          onClick={ver && m.morosos ? () => ver({ estado: 'Críticos' }) : undefined}
        />
        <Kpi
          label={`F29 de ${mesF29}`} value={m.f29Pendientes} aviso={m.f29Pendientes > 0}
          sub={m.f29Pendientes ? `pendiente${m.f29Pendientes === 1 ? '' : 's'} de ${m.total}` : 'Todos declarados'}
          onClick={ver && m.f29Pendientes ? () => ver({ estado: 'F29 Pendientes' }) : undefined}
        />
      </div>

      <Seccion>Cobranza y cumplimiento</Seccion>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <Tarjeta titulo="Estado de cobro" accion={<span className="text-[12px] text-slate-500">{m.total} clientes</span>}>
          <Barra label="Al día" valor={m.alDia} total={m.total} color={COLOR.ok} title="Sin deuda vencida y con factura el mes pasado" />
          <Barra
            label="Con deuda vencida" valor={m.morosos} total={m.total} color={COLOR.error}
            detalle={m.morosos ? `${fmt(m.deudaVencida)} con IVA` : null}
            onClick={ver && m.morosos ? () => ver({ estado: 'Críticos' }) : undefined}
          />
          <Barra
            label="Sin factura" detalle="el mes pasado" valor={m.sinFactura} total={m.total} color={COLOR.aviso}
            title="No se le emitió factura el mes pasado y no es cliente nuevo"
          />
        </Tarjeta>

        <Tarjeta titulo={`F29 de ${mesF29}`} accion={<span className="text-[12px] text-slate-500">Se declara este mes</span>}>
          {m.f29Filas.map((f) => (
            <Barra
              key={f.estado} label={frase(f.estado)} valor={f.valor} total={m.total} color={colorF29(f.estado)}
              onClick={ver && f.estado === 'PENDIENTE' && f.valor ? () => ver({ estado: 'F29 Pendientes' }) : undefined}
            />
          ))}
        </Tarjeta>
      </div>

      <Seccion>Planes y deudores</Seccion>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <Tarjeta titulo="Clientes por plan" accion={<span className="text-[12px] text-slate-500">Honorarios netos al mes</span>}>
          {m.planes.map((p) => (
            <Barra
              key={p.plan} label={p.plan} valor={p.clientes} total={m.total} color={COLOR.plan}
              detalle={p.honorarios > 0 ? fmt(p.honorarios) : 'Sin honorario'}
              onClick={ver && p.plan !== 'Sin plan' ? () => ver({ plan: p.plan }) : undefined}
            />
          ))}
        </Tarjeta>

        <Tarjeta titulo="Mayor deuda vencida" accion={<span className="text-[12px] text-slate-500">Con IVA</span>}>
          {m.deudores.length === 0 ? (
            <Vacio>Ningún cliente activo tiene facturas vencidas.</Vacio>
          ) : (
            <ul className="divide-y divide-[#f0eae0] -my-1.5">
              {m.deudores.map((d) => {
                const Tag = ver ? 'button' : 'div';
                return (
                  <li key={d.id ?? d.nombre}>
                    <Tag
                      type={ver ? 'button' : undefined}
                      onClick={ver ? () => ver({ estado: 'Críticos', buscar: d.nombre }) : undefined}
                      className={`-mx-2 w-[calc(100%+1rem)] px-2 flex items-center justify-between gap-3 py-2.5 text-left rounded-md ${ver ? 'hover:bg-[#faf8f5] transition-colors' : ''}`}
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-[13px] text-slate-800" title={d.nombre}>{d.nombre}</span>
                        {d.meses > 0 && <span className="block text-[12px] text-slate-500">{d.meses} factura{d.meses === 1 ? '' : 's'} vencida{d.meses === 1 ? '' : 's'}</span>}
                      </span>
                      <span className="shrink-0 text-[13px] font-semibold tabular-nums text-red-700">{fmt(d.monto)}</span>
                    </Tag>
                  </li>
                );
              })}
            </ul>
          )}
        </Tarjeta>
      </div>
    </div>
  );
};

export default CrmAnalytics;
