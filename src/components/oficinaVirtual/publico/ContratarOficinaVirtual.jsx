// OFICINA VIRTUAL · PASO 2: PERSONALIZA Y PAGA · 20-10-2026 / 12-11-2026
// El pago va ANTES de los datos (Matías, 20-10-2026). Flow necesita un correo,
// así que el paso pide el correo junto al resumen. El monto lo calcula el
// servidor con el plan elegido. Si el navegador ya tenía una solicitud sin
// pagar con ese correo y ese plan, se reutiliza (RF-06).
//
// 12-11-2026 («Personaliza tu contratación», maqueta de Matías):
//   · el plazo se elige acá (anual, 3 o 5 años); llega preelegido desde la
//     landing con ?plan=…;
//   · los servicios extra (creación de empresa, contabilidad, página web,
//     registro de marca) se marcan para COTIZAR: no suman al pago de Flow.
//     Ver src/lib/ovServiciosExtra.js.
import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Lock, Loader2, AlertTriangle, ArrowLeft, ArrowRight, CalendarDays, Check, ChevronDown, Rocket, Calculator, Monitor, Info, Star, Clock, Landmark } from 'lucide-react';
import OvMarco, { useContenidoOv, pesos, BOTON, BOTON_SECUNDARIO, CAMPO, Pasos } from './OvMarco';
import { ovPublico } from '@/services/ovApi';
import { validarCorreo } from '@/lib/ovSolicitud';
import { SERVICIOS_EXTRA, precioExtra } from '@/lib/ovServiciosExtra';
import { eventoMeta, pixelActivo } from '@/lib/metaPixel';
import {
  capturarOrigen, origenGuardado, tokenGuardado, correoGuardado, guardarSolicitud, sesionVisita, esEquipo,
  pasoContratarRegistrado, marcarPasoContratar,
} from './sesionOv';

const INCLUYE = [
  'Dirección tributaria válida ante el SII',
  'Dirección para solicitar tu patente municipal',
  'Recepción de correspondencia',
  'Contrato de subarriendo con firma electrónica (FEA)',
];

const Registrada = ({ size = 22, className = '' }) => (
  <span className={`flex items-center justify-center rounded-full border-[2.5px] border-current font-bold leading-none ${className}`}
    style={{ width: size, height: size, fontSize: size * 0.55 }} aria-hidden>R</span>
);
const ICONOS = { rocket: Rocket, calculator: Calculator, monitor: Monitor, registered: Registrada, landmark: Landmark };

/** Una opción de un servicio (Plan GO, Landing page…). */
function Opcion({ servicio, opcion: o, elegida, onElegir }) {
  const id = `ov-extra-${servicio.id}-${o.id}`;
  return (
    <label htmlFor={id} className={`relative flex cursor-pointer gap-3 rounded-xl border bg-white p-3 transition-colors ${elegida ? 'border-[#1fa34a] ring-1 ring-[#1fa34a]' : 'border-slate-200 hover:border-slate-300'}`}>
      <input id={id} type="radio" name={`ov-extra-${servicio.id}`} checked={elegida} onChange={onElegir} className="mt-1 h-4 w-4 shrink-0 accent-[#1fa34a]" />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-[15px] font-semibold text-[#2f3a40]">{o.nombre}</span>
          {o.recomendado && <span className="inline-flex items-center gap-1 rounded-full bg-[#1fa34a] px-2 py-0.5 text-[11px] font-semibold text-white"><Star size={10} fill="currentColor" /> Recomendado</span>}
        </span>
        <span className="mt-0.5 block text-[13px] text-slate-500">
          <b className="text-[17px] text-[#1fa34a]">{o.desde ? 'Desde ' : ''}{pesos(o.precio)}</b> + IVA{o.mensual ? ' mensual' : ''}
          {o.plazo && <span className="ml-2 inline-flex items-center gap-1 text-[12px]"><Clock size={12} /> {o.plazo}</span>}
        </span>
        {o.destacado && <span className="mt-1.5 block rounded-lg bg-[#1fa34a]/10 px-2 py-1 text-[12.5px] font-semibold text-[#188a3e]">{o.destacado}</span>}
        {o.detalle?.length > 0 && (
          <span className="mt-1.5 block space-y-0.5">
            {o.detalle.map((d) => <span key={d} className="flex gap-1.5 text-[12.5px] text-slate-600"><Check size={14} strokeWidth={3} className="mt-0.5 shrink-0 text-[#1fa34a]" /> {d}</span>)}
          </span>
        )}
        {o.aviso && <span className="mt-1.5 flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-[12px] text-slate-600"><Info size={12} /> {o.aviso}</span>}
      </span>
    </label>
  );
}

/** Un servicio extra: casilla, y al marcarla sus opciones. */
function ServicioExtra({ servicio: s, pedido, onCambiar }) {
  const Icono = ICONOS[s.icono] || Info;
  const marcado = Boolean(pedido);
  const alternar = () => onCambiar(marcado ? null : { servicio: s.id, opcion: s.opciones.length ? (s.opciones.find((o) => o.recomendado) || s.opciones[0]).id : null });
  return (
    <li className={`rounded-2xl border bg-white shadow-sm transition-colors ${marcado ? 'border-[#1fa34a] bg-[#f6fbf8]' : 'border-slate-200'}`}>
      <div className="flex items-center gap-3 p-3 sm:p-4">
        <input id={`ov-servicio-${s.id}`} type="checkbox" checked={marcado} onChange={alternar} className="h-5 w-5 shrink-0 accent-[#1fa34a]" />
        <label htmlFor={`ov-servicio-${s.id}`} className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
          <span className="hidden h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#1fa34a]/10 text-[#1fa34a] sm:flex"><Icono size={22} /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] font-bold text-[#2f3a40]">{s.nombre}</span>
            <span className="block text-[13px] leading-snug text-slate-500">{s.descripcion}</span>
          </span>
          <span className="shrink-0 text-right">
            {s.desde && <span className="block text-[11px] text-slate-500">Desde</span>}
            <span className="text-[18px] font-bold text-[#1fa34a]">{pesos(s.precio)}</span><span className="text-[12px] text-[#2f3a40]"> + IVA</span>
            {s.mensual && <span className="block text-[11px] text-slate-500">mensual</span>}
          </span>
          <ChevronDown size={18} className={`hidden shrink-0 text-slate-400 transition-transform sm:block ${marcado ? 'rotate-180' : ''}`} aria-hidden />
        </label>
      </div>
      {marcado && (s.opciones.length > 0 || s.nota) && (
        <div className="border-t border-[#1fa34a]/15 px-3 pb-3 pt-3 sm:px-4">
          {s.opciones.length > 0 && (
            <div className={`grid gap-2 ${s.opciones.length === 3 && s.id === 'contabilidad' ? 'md:grid-cols-3' : ''}`}>
              {s.opciones.map((o) => (
                <Opcion key={o.id} servicio={s} opcion={o} elegida={pedido.opcion === o.id} onElegir={() => onCambiar({ servicio: s.id, opcion: o.id })} />
              ))}
            </div>
          )}
          {s.nota && <p className="mt-2 flex gap-1.5 text-[12.5px] text-slate-500"><Info size={14} className="mt-0.5 shrink-0" /> {s.nota}</p>}
        </div>
      )}
    </li>
  );
}

export default function ContratarOficinaVirtual() {
  const { planes, modoPrueba } = useContenidoOv();
  const [params, setParams] = useSearchParams();
  const plan = useMemo(() => planes.find((p) => p.id === params.get('plan')) || planes[0], [planes, params]);
  const [extras, setExtras] = useState([]);
  const [correo, setCorreo] = useState(() => correoGuardado() || '');
  const [error, setError] = useState('');
  const [yaExiste, setYaExiste] = useState(false);
  const [enviando, setEnviando] = useState(false);

  // Embudo (20-11-2026): esta visita llegó al paso «Contratar». Una vez por
  // sesión del navegador; si entró directo acá, la visita se crea ahora.
  useEffect(() => {
    const utm = origenGuardado() || capturarOrigen();
    if (!pasoContratarRegistrado()) ovPublico.visitaContratar(sesionVisita(), utm, esEquipo()).then(marcarPasoContratar).catch(() => {});
  }, []);

  const elegirPlan = (id) => {
    const p = new URLSearchParams(params); p.set('plan', id);
    setParams(p, { replace: true });
  };
  const cambiarExtra = (servicioId, valor) => setExtras((xs) => {
    const otros = xs.filter((x) => x.servicio !== servicioId);
    return valor ? [...otros, valor] : otros;
  });
  const pedidos = SERVICIOS_EXTRA.filter((s) => extras.some((x) => x.servicio === s.id)).map((s) => {
    const x = extras.find((y) => y.servicio === s.id);
    const o = s.opciones.find((op) => op.id === x.opcion);
    return { clave: s.id, texto: o ? `${s.nombre} · ${o.nombre}` : s.nombre, precio: precioExtra(o || s) };
  });

  const pagar = async (otra = false) => {
    const email = validarCorreo(correo);
    if (!email) { setError('Escribe un correo válido: ahí te llega el comprobante y el contrato.'); return; }
    setError(''); setYaExiste(false); setEnviando(true);
    const previo = tokenGuardado();
    try {
      const r = await ovPublico.crear({
        correo: email, plan: plan.id, extras, utm: origenGuardado() || {}, tokenPrevio: correoGuardado() === email ? previo : null, otra,
        equipo: esEquipo(),
      });
      guardarSolicitud(r.token, email);
      // Meta: empezó a pagar. Un respiro para que el evento salga antes de irse a Flow.
      if (pixelActivo() && !modoPrueba) {
        eventoMeta('InitiateCheckout', { currency: 'CLP', content_name: 'Oficina virtual', content_ids: [plan.id], num_items: 1 });
        await new Promise((ok) => setTimeout(ok, 400));
      }
      window.location.assign(r.urlPago);
    } catch (e) {
      setEnviando(false);
      if (e.datos?.token) guardarSolicitud(e.datos.token, email);
      if (e.status === 409 && e.datos?.yaExiste) { setYaExiste(true); setError(e.message); return; }
      setError(e.message || 'No pudimos iniciar el pago. Intenta de nuevo.');
    }
  };

  return (
    <OvMarco mostrarContratar={false}>
      <div className="mx-auto max-w-6xl px-4 py-6 sm:py-8">
        <div className="flex justify-center"><Pasos actual="pago" /></div>
        <Link to="/oficina-virtual" className="mt-5 inline-flex items-center gap-1.5 text-[15px] font-semibold text-[#1fa34a] hover:underline"><ArrowLeft size={18} /> Volver</Link>
        <h1 className="mt-2 text-[26px] font-bold leading-tight text-[#2f3a40] sm:text-[32px]">Personaliza tu contratación</h1>
        <p className="mt-1 text-[14px] text-slate-600 sm:text-[15px]">Estás contratando Oficina Virtual. Puedes agregar uno o más servicios adicionales.</p>

        <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_380px] lg:items-start">
          <div className="min-w-0 space-y-7">
            <section aria-labelledby="ov-plazo">
              <h2 id="ov-plazo" className="text-[17px] font-bold text-[#2f3a40]">Elige el plazo de tu oficina virtual</h2>
              <div className="mt-3 grid gap-2.5 sm:grid-cols-3" role="radiogroup" aria-labelledby="ov-plazo">
                {planes.map((p) => {
                  const activo = p.id === plan.id;
                  return (
                    <button key={p.id} type="button" role="radio" aria-checked={activo} onClick={() => elegirPlan(p.id)}
                      className={`relative rounded-2xl border bg-white p-3.5 text-left transition-colors ${activo ? 'border-[#1fa34a] ring-2 ring-[#1fa34a]/30' : 'border-slate-200 hover:border-slate-300'}`}>
                      {p.ahorro > 0 && <span className="absolute right-2.5 top-2.5 rounded-full bg-[#1fa34a] px-2 py-0.5 text-[11px] font-semibold text-white">Ahorra {p.ahorro}%</span>}
                      <span className="flex items-center gap-2 text-[16px] font-bold text-[#2f3a40]">
                        <span className={`flex h-4 w-4 items-center justify-center rounded-full border-2 ${activo ? 'border-[#1fa34a]' : 'border-slate-300'}`}>{activo && <span className="h-2 w-2 rounded-full bg-[#1fa34a]" />}</span>
                        {p.nombre}
                      </span>
                      <span className="mt-1.5 block"><b className="text-[22px] text-[#1fa34a]">{pesos(p.neto)}</b> <span className="text-[13px] text-[#2f3a40]">+ IVA</span></span>
                      <span className="block text-[12.5px] text-slate-500">
                        {p.meses === 12 ? 'Un solo pago por 12 meses' : p.meses === 60 ? `Equivale a ${pesos(p.mensual)} + IVA al mes` : `Equivale a ${pesos(p.porAno)} + IVA por año`}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            <section aria-labelledby="ov-extras">
              <h2 id="ov-extras" className="text-[17px] font-bold text-[#2f3a40]">¿Necesitas algo más para tu empresa?</h2>
              <p className="mt-1 flex gap-1.5 text-[13px] text-slate-500"><Info size={15} className="mt-0.5 shrink-0" /> Lo que marques te lo cotizamos por correo: no se cobra en este pago.</p>
              <ul className="mt-3 space-y-2.5">
                {SERVICIOS_EXTRA.map((s) => (
                  <ServicioExtra key={s.id} servicio={s} pedido={extras.find((x) => x.servicio === s.id) || null} onCambiar={(v) => cambiarExtra(s.id, v)} />
                ))}
              </ul>
            </section>
          </div>

          <aside className="rounded-2xl border border-[#1fa34a]/25 bg-white shadow-[0_10px_40px_-18px_rgba(31,163,74,0.45)] lg:sticky lg:top-20">
            <div className="flex items-center gap-3 rounded-t-2xl bg-gradient-to-r from-[#eef8f2] to-white p-5">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#1fa34a]/10"><CalendarDays size={26} className="text-[#1fa34a]" /></span>
              <div>
                <p className="text-[13px] text-slate-500">Tu plan seleccionado</p>
                <p className="text-[21px] font-bold leading-tight text-[#2f3a40]">Oficina Virtual – {plan.nombre}</p>
              </div>
            </div>
            <div className="px-5 pb-5">
              <ul className="mt-1 space-y-1.5">
                {INCLUYE.map((t) => <li key={t} className="flex gap-2 text-[13.5px] text-[#2f3a40]"><Check size={17} strokeWidth={3} className="mt-0.5 shrink-0 text-[#1fa34a]" /> {t}</li>)}
              </ul>

              {/* «Hoy pagas» es SOLO la oficina virtual (13-11-2026): con extras
                  marcados, «Total a pagar $45.000» arriba de ellos se leía como
                  un total que no los sumaba («no coinciden los montos», Felipe).
                  Lo marcado va aparte, debajo, y dice que no se suma. */}
              <div className="mt-4 border-t border-slate-200 pt-4 text-center">
                <p className="text-[15px] text-[#2f3a40]">{pedidos.length > 0 ? 'Hoy pagas solo la oficina virtual' : 'Total a pagar'}</p>
                <p className="mt-0.5"><span className="text-[38px] font-bold leading-none text-[#1fa34a]">{pesos(plan.neto)}</span> <span className="text-[17px] font-semibold text-[#2f3a40]">+ IVA</span></p>
                <p className="mt-1 text-[13px] text-slate-500">({plan.meses === 12 ? 'pago anual' : `pago único por ${plan.plazo}`}) · IVA {pesos(plan.iva)} · total {pesos(plan.total)}</p>
              </div>

              {pedidos.length > 0 && (
                <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-slate-50/60 p-3">
                  <p className="text-[12px] font-semibold uppercase tracking-wide text-slate-500">Te lo cotizamos por correo</p>
                  <p className="text-[12px] text-slate-500">No se suma a este pago: lo contratas aparte si te acomoda.</p>
                  <ul className="mt-1.5 space-y-1">
                    {pedidos.map((x) => <li key={x.clave} className="flex justify-between gap-2 text-[13px] text-[#2f3a40]"><span>{x.texto}</span><span className="shrink-0 text-right text-slate-500">{x.precio}</span></li>)}
                  </ul>
                </div>
              )}

              <form className="mt-4" onSubmit={(e) => { e.preventDefault(); pagar(false); }} noValidate>
                <label htmlFor="ov-correo" className="block text-[14px] font-medium text-[#2f3a40]">Tu correo</label>
                <input id="ov-correo" type="email" inputMode="email" autoComplete="email" value={correo} onChange={(e) => setCorreo(e.target.value)}
                  placeholder="nombre@empresa.cl" className={`${CAMPO} mt-1.5`} aria-invalid={Boolean(error)} aria-describedby="ov-correo-ayuda" />
                <p id="ov-correo-ayuda" className="mt-1 text-[12px] text-slate-500">Ahí te llegan el comprobante de Flow, el enlace para seguir y el contrato.</p>
                {error && (
                  <p className="mt-3 flex gap-2 rounded-lg bg-amber-50 px-3 py-2 text-[13px] text-amber-900" role="alert">
                    <AlertTriangle size={16} className="mt-0.5 shrink-0" /> <span>{error}</span>
                  </p>
                )}
                {yaExiste ? (
                  <div className="mt-4 flex flex-col gap-2">
                    <p className="text-[13px] text-slate-600">¿Es para otra empresa?</p>
                    <button type="button" onClick={() => pagar(true)} disabled={enviando} className={BOTON_SECUNDARIO}>Contratar otra oficina virtual con este correo</button>
                  </div>
                ) : (
                  <button type="submit" disabled={enviando} className={`${BOTON} mt-4 w-full py-3.5 text-[17px]`}>
                    {enviando ? <Loader2 size={18} className="animate-spin" /> : <Lock size={16} />}
                    {modoPrueba ? 'Continuar sin pagar (modo prueba)' : <>Pagar ahora <ArrowRight size={18} /></>}
                  </button>
                )}
              </form>
              <p className="mt-3 text-[12px] leading-relaxed text-slate-500">
                Pagas {pesos(plan.total)} con Flow. Después completas tus datos y revisas el contrato antes de firmarlo. Si decides no seguir, puedes pedir la devolución antes de firmar.
              </p>
            </div>
          </aside>
        </div>
      </div>
    </OvMarco>
  );
}
