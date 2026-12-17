// OFICINA VIRTUAL · PASO 2: ELIGE EL PLAZO Y PAGA · 20-10-2026 / 12-11-2026 / 17-12-2026
// El pago va ANTES de los datos (Matías, 20-10-2026). Flow necesita un correo,
// así que el paso pide el correo junto al resumen. El monto lo calcula el
// servidor con el plan elegido. Si el navegador ya tenía una solicitud sin
// pagar con ese correo y ese plan, se reutiliza (RF-06).
//
// 12-11-2026: el plazo se elige acá (anual, 3 o 5 años); llega preelegido
// desde la landing con ?plan=….
//
// 17-12-2026 (Felipe): sin «¿Necesitas algo más para tu empresa?» (los
// servicios extra para cotizar): la página vende SOLO la oficina virtual.
// El servidor sigue aceptando extras (src/lib/ovServiciosExtra.js), pero esta
// página ya no los manda. Se piden el nombre, el correo Y el WhatsApp, los
// tres obligatorios (el nombre para saber a quién le escribimos, Felipe): el WhatsApp es para el seguimiento si no termina de pagar
// (src/services/ov/seguimiento.js). Diseño de checkout: plazo, qué incluye y
// cómo sigue a la izquierda; el resumen con el pago, fijo a la derecha.
import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Lock, Loader2, AlertTriangle, ArrowLeft, ArrowRight, Check, MapPin, FileText, Mail, PenLine, ShieldCheck, RotateCcw,
} from 'lucide-react';
import OvMarco, { useContenidoOv, pesos, BOTON, BOTON_SECUNDARIO, CAMPO, Pasos, IconoWhatsapp } from './OvMarco';
import { ovPublico } from '@/services/ovApi';
import { validarCorreo, normalizarTelefono } from '@/lib/ovSolicitud';
import { eventoMeta, pixelActivo } from '@/lib/metaPixel';
import {
  capturarOrigen, origenGuardado, tokenGuardado, correoGuardado, guardarSolicitud, sesionVisita, esEquipo,
  pasoContratarRegistrado, marcarPasoContratar,
} from './sesionOv';

const INCLUYE = [
  { icono: FileText, titulo: 'Contrato de oficina virtual', texto: 'Por el plazo que elijas, a nombre de tu empresa.' },
  { icono: MapPin, titulo: 'Dirección tributaria', texto: 'Válida ante el SII para tu inicio de actividades o cambio de domicilio.' },
  { icono: Mail, titulo: 'Recepción de cartas', texto: 'Recibimos tus cartas y te avisamos cuando llega algo.' },
  { icono: PenLine, titulo: 'Firma online', texto: 'Firmas el contrato en línea con firma electrónica, sin ir a ninguna parte.' },
];

const PASOS_SIGUIENTES = [
  ['Pagas con Flow', 'Débito, crédito o transferencia, en un sitio seguro.'],
  ['Completas tus datos', 'Razón social, RUT, representante y giro. Unos minutos.'],
  ['Firmas en línea', 'Revisas el contrato, lo firmas y te llega por correo.'],
];

const TARJETA = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6';
const TITULO_SECCION = 'text-[18px] font-bold text-[#2f3a40]';

/** Un plazo para elegir. */
function Plazo({ plan: p, activo, mejorPrecio, onElegir }) {
  const detalle = p.meses === 12 ? 'Un solo pago por 12 meses'
    : p.meses === 60 ? `Equivale a ${pesos(p.mensual)} + IVA al mes` : `Equivale a ${pesos(p.porAno)} + IVA por año`;
  return (
    <button type="button" role="radio" aria-checked={activo} onClick={onElegir}
      className={`flex w-full items-center gap-3 rounded-xl border-2 bg-white px-4 py-3.5 text-left transition-all sm:gap-4 ${activo
        ? 'border-[#1fa34a] bg-[#f3faf5] shadow-[0_8px_24px_-16px_rgba(31,163,74,0.8)]'
        : 'border-slate-200 hover:border-[#1fa34a]/50'}`}>
      <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${activo ? 'border-[#1fa34a] bg-[#1fa34a]' : 'border-slate-300'}`}>
        {activo && <Check size={12} strokeWidth={4} className="text-white" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-[16px] font-bold text-[#2f3a40]">{p.nombre}</span>
          {p.ahorro > 0 && <span className="rounded-full bg-[#1fa34a]/10 px-2 py-0.5 text-[12px] font-semibold text-[#188a3e]">Ahorra {p.ahorro}%</span>}
          {mejorPrecio && <span className="rounded-full bg-[#1fa34a] px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white">Mejor precio</span>}
        </span>
        <span className="mt-0.5 block text-[13px] text-slate-500">{detalle}</span>
      </span>
      <span className="shrink-0 text-right leading-none">
        <span className="block text-[22px] font-bold tracking-tight text-[#2f3a40] sm:text-[24px]">{pesos(p.neto)}</span>
        <span className="mt-1 block text-[12px] text-slate-500">+ IVA</span>
      </span>
    </button>
  );
}

export default function ContratarOficinaVirtual() {
  const { planes, modoPrueba, whatsappVentas, contenido } = useContenidoOv();
  const [params, setParams] = useSearchParams();
  const plan = useMemo(() => planes.find((p) => p.id === params.get('plan')) || planes[0], [planes, params]);
  const masBarato = useMemo(() => planes.reduce((a, b) => (b.porAno < a.porAno ? b : a), planes[0])?.id, [planes]);
  const [nombre, setNombre] = useState(() => { try { return localStorage.getItem('ov_nombre') || ''; } catch { return ''; } });
  const [correo, setCorreo] = useState(() => correoGuardado() || '');
  // WhatsApp (17-12-2026, Felipe): para escribirle si no termina de pagar.
  const [whatsapp, setWhatsapp] = useState(() => { try { return localStorage.getItem('ov_whatsapp') || ''; } catch { return ''; } });
  const [error, setError] = useState('');
  const [campoMalo, setCampoMalo] = useState(null);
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

  const pagar = async (otra = false) => {
    const nom = nombre.replace(/\s+/g, ' ').trim();
    if (nom.length < 2 || !/\p{L}/u.test(nom)) { setCampoMalo('nombre'); setError('Escribe tu nombre, para saber a quién le escribimos.'); return; }
    const email = validarCorreo(correo);
    if (!email) { setCampoMalo('correo'); setError('Escribe un correo válido: ahí te llegan el comprobante y el contrato.'); return; }
    const wa = normalizarTelefono(whatsapp);
    if (!wa) { setCampoMalo('whatsapp'); setError('Escribe tu número de WhatsApp, por ejemplo 9 1234 5678.'); return; }
    setError(''); setCampoMalo(null); setYaExiste(false); setEnviando(true);
    try { localStorage.setItem('ov_whatsapp', whatsapp); localStorage.setItem('ov_nombre', nom); } catch { /* sin almacenamiento, da igual */ }
    const previo = tokenGuardado();
    try {
      const r = await ovPublico.crear({
        nombre: nom, correo: email, whatsapp: wa, plan: plan.id, utm: origenGuardado() || {}, tokenPrevio: correoGuardado() === email ? previo : null, otra,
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
      <div className="bg-gradient-to-b from-[#eaf6ee] via-[#f6f7f5] to-[#f6f7f5]">
        <div className="mx-auto max-w-6xl px-4 pb-10 pt-6 sm:pt-8">
          <div className="flex justify-center"><Pasos actual="pago" /></div>
          <Link to="/oficina-virtual" className="mt-6 inline-flex items-center gap-1.5 text-[14px] font-semibold text-slate-600 hover:text-[#1fa34a]">
            <ArrowLeft size={17} /> Volver
          </Link>
          <h1 className="mt-2 text-[28px] font-bold leading-tight tracking-tight text-[#2f3a40] sm:text-[36px]">Contrata tu oficina virtual</h1>
          <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-slate-600 sm:text-[16px]">
            Tu dirección tributaria en {contenido?.direccion ? `${contenido.direccion}, Providencia` : 'Providencia'}. Eliges el plazo, pagas y firmas el contrato en línea.
          </p>

          {/* En el celular: plazo → pago → qué incluye → cómo sigue (el pago no
              queda al fondo). En el escritorio el resumen va fijo a la derecha. */}
          <div className="mt-7 grid gap-6 lg:grid-cols-[1fr_400px] lg:items-start">
              <section aria-labelledby="ov-plazo" className={`${TARJETA} min-w-0 lg:col-start-1`}>
                <h2 id="ov-plazo" className={TITULO_SECCION}>Elige el plazo</h2>
                <p className="mt-1 text-[14px] text-slate-500">Un solo pago por todo el período. Mientras más largo, menos pagas por año.</p>
                <div className="mt-4 space-y-3" role="radiogroup" aria-labelledby="ov-plazo">
                  {planes.map((p) => (
                    <Plazo key={p.id} plan={p} activo={p.id === plan.id} mejorPrecio={p.id === masBarato && planes.length > 1} onElegir={() => elegirPlan(p.id)} />
                  ))}
                </div>
              </section>

            <aside className="min-w-0 overflow-hidden rounded-2xl lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:self-start border border-[#1fa34a]/30 bg-white shadow-[0_16px_48px_-20px_rgba(31,163,74,0.5)] lg:sticky lg:top-20">
              <div className="border-b border-slate-100 bg-[#2f3a40] px-6 py-4 text-white">
                <p className="text-[13px] text-white/70">Tu resumen</p>
                <p className="text-[20px] font-bold leading-tight">Oficina virtual · {plan.nombre}</p>
              </div>
              <div className="px-6 pb-6 pt-5">
                <dl className="space-y-1.5 text-[14px]">
                  <div className="flex justify-between text-slate-600"><dt>Oficina virtual ({plan.plazoLargo})</dt><dd>{pesos(plan.neto)}</dd></div>
                  <div className="flex justify-between text-slate-600"><dt>IVA (19%)</dt><dd>{pesos(plan.iva)}</dd></div>
                  <div className="flex items-baseline justify-between border-t border-slate-200 pt-3">
                    <dt className="text-[15px] font-semibold text-[#2f3a40]">Total a pagar</dt>
                    <dd className="text-[30px] font-bold leading-none tracking-tight text-[#1fa34a]">{pesos(plan.total)}</dd>
                  </div>
                  <p className="text-right text-[12px] text-slate-500">{plan.meses === 12 ? 'Pago anual' : `Pago único por ${plan.plazo}`}, IVA incluido</p>
                </dl>

                <form className="mt-5 space-y-4" onSubmit={(e) => { e.preventDefault(); pagar(false); }} noValidate>
                  <div>
                    <label htmlFor="ov-nombre" className="block text-[14px] font-semibold text-[#2f3a40]">Tu nombre</label>
                    <input id="ov-nombre" type="text" autoComplete="name" value={nombre} maxLength={120}
                      onChange={(e) => { setNombre(e.target.value); if (campoMalo === 'nombre') { setCampoMalo(null); setError(''); } }}
                      placeholder="Nombre y apellido" className={`${CAMPO} mt-1.5 ${campoMalo === 'nombre' ? 'border-amber-500' : ''}`}
                      aria-invalid={campoMalo === 'nombre'} />
                  </div>
                  <div>
                    <label htmlFor="ov-correo" className="block text-[14px] font-semibold text-[#2f3a40]">Tu correo</label>
                    <input id="ov-correo" type="email" inputMode="email" autoComplete="email" value={correo}
                      onChange={(e) => { setCorreo(e.target.value); if (campoMalo === 'correo') { setCampoMalo(null); setError(''); } }}
                      placeholder="nombre@empresa.cl" className={`${CAMPO} mt-1.5 ${campoMalo === 'correo' ? 'border-amber-500' : ''}`}
                      aria-invalid={campoMalo === 'correo'} aria-describedby="ov-correo-ayuda" />
                    <p id="ov-correo-ayuda" className="mt-1 text-[12px] text-slate-500">Ahí te llegan el comprobante, el enlace para seguir y el contrato.</p>
                  </div>
                  <div>
                    <label htmlFor="ov-whatsapp" className="block text-[14px] font-semibold text-[#2f3a40]">Tu número de WhatsApp</label>
                    <div className="relative mt-1.5">
                      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-[15px] text-slate-500">+56</span>
                      <input id="ov-whatsapp" type="tel" inputMode="tel" autoComplete="tel-national" value={whatsapp}
                        onChange={(e) => { setWhatsapp(e.target.value); if (campoMalo === 'whatsapp') { setCampoMalo(null); setError(''); } }}
                        placeholder="9 1234 5678" style={{ paddingLeft: 48 }} className={`${CAMPO} ${campoMalo === 'whatsapp' ? 'border-amber-500' : ''}`}
                        aria-invalid={campoMalo === 'whatsapp'} aria-describedby="ov-whatsapp-ayuda" />
                    </div>
                    <p id="ov-whatsapp-ayuda" className="mt-1 text-[12px] text-slate-500">Te escribimos solo por tu oficina virtual, por ejemplo si tienes un problema con el pago.</p>
                  </div>
                  {error && (
                    <p className="flex gap-2 rounded-lg bg-amber-50 px-3 py-2 text-[13px] text-amber-900" role="alert">
                      <AlertTriangle size={16} className="mt-0.5 shrink-0" /> <span>{error}</span>
                    </p>
                  )}
                  {yaExiste ? (
                    <div className="flex flex-col gap-2">
                      <p className="text-[13px] text-slate-600">¿Es para otra empresa?</p>
                      <button type="button" onClick={() => pagar(true)} disabled={enviando} className={BOTON_SECUNDARIO}>Contratar otra oficina virtual con este correo</button>
                    </div>
                  ) : (
                    <button type="submit" disabled={enviando} className={`${BOTON} w-full py-4 text-[17px]`}>
                      {enviando ? <Loader2 size={18} className="animate-spin" /> : <Lock size={16} />}
                      {modoPrueba ? 'Continuar sin pagar (modo prueba)' : <>Pagar {pesos(plan.total)} <ArrowRight size={18} /></>}
                    </button>
                  )}
                </form>

                <ul className="mt-4 space-y-2 text-[13px] text-slate-600">
                  <li className="flex gap-2"><ShieldCheck size={17} className="mt-px shrink-0 text-[#1fa34a]" /> Pago seguro con Flow.</li>
                  <li className="flex gap-2"><RotateCcw size={17} className="mt-px shrink-0 text-[#1fa34a]" /> Si decides no seguir, pides la devolución antes de firmar.</li>
                </ul>

                {whatsappVentas && (
                  <a href={whatsappVentas} target="_blank" rel="noopener noreferrer"
                    className="mt-5 flex items-center justify-center gap-2 rounded-lg border border-[#25d366]/40 bg-[#25d366]/10 px-4 py-2.5 text-[14px] font-semibold text-[#128c4a] transition-colors hover:bg-[#25d366]/20">
                    <IconoWhatsapp size={18} /> ¿Dudas? Escríbenos por WhatsApp
                  </a>
                )}
              </div>
            </aside>

              <section aria-labelledby="ov-incluye" className={`${TARJETA} min-w-0 lg:col-start-1`}>
                <h2 id="ov-incluye" className={TITULO_SECCION}>Qué incluye</h2>
                <ul className="mt-4 grid gap-4 sm:grid-cols-2">
                  {INCLUYE.map(({ icono: Icono, titulo, texto }) => (
                    <li key={titulo} className="flex gap-3">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1fa34a]/10 text-[#1fa34a]"><Icono size={20} /></span>
                      <span>
                        <span className="block text-[15px] font-semibold text-[#2f3a40]">{titulo}</span>
                        <span className="block text-[13.5px] leading-snug text-slate-500">{texto}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>

              <section aria-labelledby="ov-sigue" className={`${TARJETA} min-w-0 lg:col-start-1`}>
                <h2 id="ov-sigue" className={TITULO_SECCION}>Cómo sigue</h2>
                <ol className="mt-4 grid gap-4 sm:grid-cols-3">
                  {PASOS_SIGUIENTES.map(([titulo, texto], i) => (
                    <li key={titulo} className="flex gap-3 sm:flex-col sm:gap-2">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#2f3a40] text-[14px] font-bold text-white">{i + 1}</span>
                      <span>
                        <span className="block text-[15px] font-semibold text-[#2f3a40]">{titulo}</span>
                        <span className="block text-[13.5px] leading-snug text-slate-500">{texto}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              </section>
          </div>
        </div>
      </div>
    </OvMarco>
  );
}
