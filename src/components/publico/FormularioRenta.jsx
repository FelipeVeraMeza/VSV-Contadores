// EL FORMULARIO DE OPERACIÓN RENTA QUE LLENA EL CLIENTE · 04-12-2026
// Pública (simple-pyme.cl/octopus/formulario-renta): el cliente entra con el RUT
// de su empresa, sin cuenta. Lo que la oficina ya tiene llega tapado y se puede
// dejar igual. Reglas: src/lib/rentaFormulario.js; servidor: rentaFormulario.controllers.js
import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { API_BASE_URL } from '../../../config.js';
import { formatRut, validateRut } from '@/lib/rut';
import { MAX_SOCIOS, leerMonto, validarRenta } from '@/lib/rentaFormulario';
import { REGIMENES, TIPOS_CONTABILIDAD, validarExterna } from '@/lib/rentaServicio';

const CAMPO = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-[16px] text-slate-900 outline-none placeholder:text-slate-400 focus:border-[#199b4d] focus:ring-2 focus:ring-[#199b4d]/20';
const BOTON = 'inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#199b4d] px-5 py-3 text-[15px] font-semibold text-white hover:bg-[#158240] disabled:opacity-50';
const TARJETA = 'rounded-2xl border border-[#e8e2d6] bg-white p-5';
const ENLACE = 'text-[14px] text-slate-600 underline underline-offset-2';
const FALTAN = 'Faltan datos por completar. Los marcamos en rojo.';
const VACIO = {
  correo: '', claveEmpresa: '', rutRepresentante: '', claveRepresentante: '', cantidadSocios: 1, socios: [{}],
  participaOtras: null, otrosIngresos: null, detalleOtrosIngresos: '', trabajadores: '', remuneraciones: '',
  pagaArriendo: null, arriendo: '', rolPropiedad: '', rutPropietario: '', gastosNoFacturados: '',
  // Solo las externas (RUT que no está en el CRM).
  razonSocial: '', contabilidadSimplePyme: null, fechaInicioActividades: '', tipoContabilidad: '', tieneBalance: null,
  regimenTributario: '', detallePendientes: '',
};
const hoy = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });

const llamar = async (ruta, cuerpo) => {
  let r;
  try {
    r = await fetch(`${API_BASE_URL}/renta/publico${ruta}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo),
    });
  } catch { throw new Error('No hay conexión. Revisa tu internet e intenta de nuevo.'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    throw Object.assign(new Error(d.message || 'Algo falló. Intenta de nuevo.'), {
      yaEnviado: d.yaEnviado, errores: d.errores, externa: d.externa, anio: d.anio, enviadoAt: d.enviadoAt, esCliente: d.esCliente,
    });
  }
  return d;
};

const conPuntos = (v) => { const n = leerMonto(String(v).replace(/\D/g, '')); return n === null ? '' : n.toLocaleString('es-CL'); };
const fecha = (v) => new Date(v).toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' });

const Campo = ({ id, label, ayuda, error, children }) => (
  <div data-error={error ? '' : undefined}>
    <label htmlFor={id} className="mb-1 block text-[14px] font-medium text-slate-800">{label}</label>
    {ayuda && <p className="mb-1.5 text-[13px] text-slate-500">{ayuda}</p>}
    {children}
    {error && <p className="mt-1 text-[13px] text-red-600" role="alert">{error}</p>}
  </div>
);

// Un dato que la oficina ya tiene: se muestra confirmado y solo se edita si el
// cliente pide cambiarlo. «Dejar como estaba» borra lo escrito.
const Conocido = ({ label, valor, abierto, onCambiar, onDejar, children }) => (abierto ? (
  <div className="space-y-1.5">
    {children}
    <button type="button" onClick={onDejar} className={ENLACE}>Dejar como estaba</button>
  </div>
) : (
  <div className="flex items-center gap-3 rounded-xl border border-[#199b4d]/25 bg-[#199b4d]/5 px-3 py-2.5">
    <CheckCircle2 size={20} className="shrink-0 text-[#199b4d]" aria-hidden />
    <div className="min-w-0 flex-1">
      <p className="text-[13px] text-slate-600">{label}</p>
      <p className="break-words text-[15px] font-medium text-slate-900">{valor}</p>
    </div>
    <button type="button" onClick={onCambiar} aria-label={`Cambiar ${label.toLowerCase()}`}
      className="shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[13px] font-medium text-slate-700 hover:bg-slate-50">Cambiar</button>
  </div>
));

const Seccion = ({ titulo, children }) => (
  <section className={`space-y-4 ${TARJETA}`}>
    <h2 className="text-[17px] font-semibold text-slate-900">{titulo}</h2>
    {children}
  </section>
);

export default function FormularioRenta() {
  const [params] = useSearchParams();
  const [rut, setRut] = useState(() => formatRut(params.get('rut') || ''));
  const [empresa, setEmpresa] = useState(null);
  // Un RUT que no está en el CRM: el mismo link muestra el formulario largo.
  const [externa, setExterna] = useState(null);
  const [corregir, setCorregir] = useState(false);
  const [f, setF] = useState(VACIO);
  const [errores, setErrores] = useState({});
  const [aviso, setAviso] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [listo, setListo] = useState(false);
  const [cambiando, setCambiando] = useState({});

  useEffect(() => {
    const previo = document.title;
    document.title = 'Operación Renta · Simple Pyme';
    return () => { document.title = previo; };
  }, []);

  const buscar = async (ev) => {
    ev.preventDefault();
    if (!validateRut(rut)) { setAviso('Revisa el RUT: el dígito verificador no calza.'); return; }
    setAviso(''); setOcupado(true);
    try {
      setEmpresa(await llamar('/empresa', { rut }));
    } catch (e) {
      if (e.externa) setExterna({ anio: e.anio, enviadoAt: e.enviadoAt });
      else setAviso(e.message);
    } finally { setOcupado(false); }
  };

  const otraEmpresa = () => { setEmpresa(null); setExterna(null); setF(VACIO); setErrores({}); setAviso(''); setCorregir(false); setListo(false); setRut(''); setCambiando({}); };

  const mostrarErrores = (e) => {
    setErrores(e);
    setAviso(FALTAN);
    setTimeout(() => document.querySelector('[data-error]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
  };

  const enviar = async (ev) => {
    ev.preventDefault();
    const r = externa
      ? validarExterna(f, hoy())
      : validarRenta(f, { tieneCorreo: Boolean(empresa.correo), tieneRutRep: Boolean(empresa.rutRepresentante) });
    if (Object.keys(r.errores).length) { mostrarErrores(r.errores); return; }
    setErrores({}); setAviso(''); setOcupado(true);
    try {
      await llamar(externa ? '/enviar-externa' : '/enviar', { rut, respuestas: f, corregir });
      setListo(true);
      window.scrollTo(0, 0);
    } catch (e) {
      if (e.yaEnviado && externa) setExterna({ ...externa, enviadoAt: new Date().toISOString() });
      else if (e.yaEnviado) setEmpresa({ ...empresa, enviadoAt: new Date().toISOString() });
      else if (e.esCliente) { otraEmpresa(); setAviso(e.message); }
      else if (e.errores) mostrarErrores(e.errores);
      else setAviso(e.message);
    } finally { setOcupado(false); }
  };

  // Al corregir un campo se le quita el aviso rojo: no espera al próximo envío.
  const limpiar = (campo) => setErrores((e) => { if (!e[campo]) return e; const { [campo]: _, ...resto } = e; return resto; });
  const poner = (campo, valor) => { limpiar(campo); setF((x) => ({ ...x, [campo]: valor })); };
  const ponerSocio = (i, campo, valor) => {
    limpiar(campo === 'rut' ? `rutSocio${i + 1}` : `${campo}${i + 1}`);
    setF((x) => ({ ...x, socios: x.socios.map((s, n) => (n === i ? { ...s, [campo]: valor } : s)) }));
  };
  const ponerCantidad = (n) => setF((x) => ({ ...x, cantidadSocios: n, socios: Array.from({ length: n }, (_, i) => x.socios[i] || {}) }));

  // Funciones y no componentes: un componente definido acá adentro se volvería a
  // montar con cada tecla y el campo perdería el foco.
  const texto = (campo, label, extra = {}, ayuda = null) => (
    <Campo id={campo} label={label} ayuda={ayuda} error={errores[campo]}>
      <input id={campo} value={f[campo]} onChange={(e) => poner(campo, e.target.value)} autoComplete="off" maxLength={200} className={CAMPO} {...extra} />
    </Campo>
  );
  const monto = (campo, label, ayuda = null) => texto(campo, label, {
    inputMode: 'numeric', placeholder: '$0', onChange: (e) => poner(campo, conPuntos(e.target.value)),
  }, ayuda);
  const siNo = (campo, label) => (
    <Campo id={`${campo}-si`} label={label} error={errores[campo]}>
      <div className="flex gap-2">
        {[[true, 'Sí'], [false, 'No']].map(([v, t]) => (
          <button key={t} id={`${campo}-${v ? 'si' : 'no'}`} type="button" aria-pressed={f[campo] === v} onClick={() => poner(campo, v)}
            className={`flex-1 rounded-lg border px-4 py-2.5 text-[15px] ${f[campo] === v ? 'border-[#199b4d] bg-[#199b4d]/10 font-semibold text-[#158240]' : 'border-slate-300 bg-white text-slate-700'}`}>{t}</button>
        ))}
      </div>
    </Campo>
  );

  const abierta = empresa || externa;
  const anioComercial = abierta ? abierta.anio - 1 : null;
  const enviadoAt = empresa?.enviadoAt || externa?.enviadoAt || null;
  const opciones = (campo, label, lista) => (
    <Campo id={campo} label={label} error={errores[campo]}>
      <select id={campo} value={f[campo]} onChange={(e) => poner(campo, e.target.value)} className={CAMPO}>
        <option value="">Elige una opción</option>
        {lista.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </Campo>
  );
  const clave = { type: 'password', autoComplete: 'new-password', maxLength: 100 };
  const sinClave = 'Si no la tienes a mano, déjala en blanco.';
  // [campo, título, lo que ya tenemos (o nada), campo para cambiarlo, campo si falta]
  const datosEmpresa = empresa ? [
    ['correo', 'Correo electrónico', empresa.correo,
      texto('correo', 'Correo electrónico nuevo', { type: 'email', autoFocus: true }),
      texto('correo', 'Correo electrónico', { type: 'email', placeholder: 'nombre@empresa.cl' })],
    ['claveEmpresa', 'Clave SII de la empresa', empresa.tieneClaveEmpresa && 'Registrada',
      texto('claveEmpresa', 'Clave SII nueva de la empresa', { ...clave, autoFocus: true }),
      texto('claveEmpresa', 'Clave SII de la empresa', clave, sinClave)],
    ['rutRepresentante', 'RUT del representante legal', empresa.rutRepresentante,
      texto('rutRepresentante', 'RUT del nuevo representante legal', { maxLength: 14, autoFocus: true }),
      texto('rutRepresentante', 'RUT del representante legal', { maxLength: 14, placeholder: '12.345.678-5' })],
    ['claveRepresentante', 'Clave SII del representante legal', empresa.tieneClaveRep && 'Registrada',
      texto('claveRepresentante', 'Clave SII nueva del representante legal', { ...clave, autoFocus: true }),
      texto('claveRepresentante', 'Clave SII del representante legal', clave, sinClave)],
  ] : [];
  const yaTenemos = datosEmpresa.filter((d) => d[2]);
  const faltan = datosEmpresa.filter((d) => !d[2]);

  return (
    <div className="min-h-screen bg-[#f7f5f0] px-4 py-8 text-slate-900">
      <main className="mx-auto w-full max-w-xl space-y-5">
        <header>
          <p className="text-[14px] font-semibold text-[#158240]">Simple Pyme</p>
          <h1 className="text-2xl font-semibold">Operación Renta{abierta ? ` ${anioComercial}` : ''}</h1>
        </header>

        {!abierta && (
          <form onSubmit={buscar} noValidate className={`space-y-4 ${TARJETA}`}>
            <Campo id="rut" label="RUT de la empresa" error={aviso}>
              <input id="rut" value={rut} onChange={(e) => setRut(e.target.value)} onBlur={() => validateRut(rut) && setRut(formatRut(rut))}
                placeholder="76.123.456-7" autoComplete="off" maxLength={14} className={CAMPO} />
            </Campo>
            <button type="submit" disabled={ocupado} className={BOTON}>{ocupado && <Loader2 size={17} className="animate-spin" />} Continuar</button>
          </form>
        )}

        {empresa && (
          <div className={`flex items-start justify-between gap-3 ${TARJETA}`}>
            <div className="min-w-0">
              <p className="text-[17px] font-semibold">{empresa.razonSocial}</p>
              <p className="text-[14px] text-slate-500">{formatRut(rut)}{empresa.giro ? ` · ${empresa.giro}` : ''}</p>
            </div>
            {!listo && <button type="button" onClick={otraEmpresa} className={`shrink-0 ${ENLACE}`}>No es mi empresa</button>}
          </div>
        )}

        {externa && (
          <div className={`flex items-start justify-between gap-3 ${TARJETA}`}>
            <div className="min-w-0">
              <p className="text-[17px] font-semibold">Empresa nueva</p>
              <p className="text-[14px] text-slate-500">{formatRut(rut)}</p>
              {!listo && <p className="mt-1 text-[14px] text-slate-600">Este RUT no está entre nuestros clientes. Completa el formulario y te contactamos para hacer tu renta.</p>}
            </div>
            {!listo && <button type="button" onClick={otraEmpresa} className={`shrink-0 ${ENLACE}`}>Cambiar RUT</button>}
          </div>
        )}

        {listo && (
          <div className={`text-center ${TARJETA}`} role="status">
            <CheckCircle2 className="mx-auto mb-3 mt-3 h-12 w-12 text-[#199b4d]" />
            <h2 className="text-xl font-semibold">Recibimos tus respuestas</h2>
            <p className="mt-2 text-[15px] text-slate-600">
              {externa ? 'Te contactaremos para coordinar tu Operación Renta.' : 'Si nos falta algo para tu declaración, te escribiremos.'}
            </p>
            <button type="button" onClick={otraEmpresa} className={`my-5 ${ENLACE}`}>Responder por otra empresa</button>
          </div>
        )}

        {enviadoAt && !corregir && !listo && (
          <div className={`space-y-4 ${TARJETA}`}>
            <div>
              <h2 className="text-[17px] font-semibold">Este formulario ya fue enviado</h2>
              <p className="mt-1 text-[15px] text-slate-600">Lo recibimos el {fecha(enviadoAt)}. No necesitas hacer nada más.</p>
            </div>
            <button type="button" onClick={() => setCorregir(true)} className={ENLACE}>Corregir y enviar de nuevo</button>
          </div>
        )}

        {abierta && !listo && (!enviadoAt || corregir) && (
          <form onSubmit={enviar} noValidate className="space-y-5">
            <p className="text-[15px] text-slate-600">Responde con los totales de enero a diciembre de {anioComercial}.</p>

            {externa && (
              <Seccion titulo="Tu empresa">
                {texto('razonSocial', 'Razón social', { placeholder: 'Mi Empresa SpA', autoFocus: true })}
                {texto('correo', 'Correo electrónico', { type: 'email', placeholder: 'nombre@empresa.cl' })}
                {texto('claveEmpresa', 'Clave SII de la empresa', clave, sinClave)}
                {texto('rutRepresentante', 'RUT del representante legal', { maxLength: 14, placeholder: '12.345.678-5' })}
                {texto('claveRepresentante', 'Clave SII del representante legal', clave, sinClave)}
                {siNo('contabilidadSimplePyme', '¿Llevamos tu contabilidad en Simple Pyme?')}
                {texto('fechaInicioActividades', 'Fecha de inicio de actividades', { type: 'date', max: hoy() })}
                {opciones('tipoContabilidad', 'Tipo de contabilidad', TIPOS_CONTABILIDAD)}
                {siNo('tieneBalance', '¿Tiene balance del año?')}
                {opciones('regimenTributario', 'Régimen tributario', REGIMENES)}
                <Campo id="detallePendientes" label="Pendientes, convenios o multas con el SII" ayuda="Si no tiene, déjalo en blanco.">
                  <textarea id="detallePendientes" rows={3} maxLength={2000} value={f.detallePendientes}
                    onChange={(e) => poner('detallePendientes', e.target.value)} placeholder="Ej.: convenio de pago de IVA de 2025" className={CAMPO} />
                </Campo>
              </Seccion>
            )}

            {empresa && <Seccion titulo="Datos de la empresa">
              {yaTenemos.length > 0 && <p className="text-[14px] text-slate-600">Esto ya lo tenemos. Cambia solo lo que no esté al día.</p>}
              {yaTenemos.map(([campo, label, valor, editor]) => (
                <Conocido key={campo} label={label} valor={valor} abierto={Boolean(cambiando[campo] || errores[campo])}
                  onCambiar={() => setCambiando((c) => ({ ...c, [campo]: true }))}
                  onDejar={() => { poner(campo, ''); setCambiando((c) => ({ ...c, [campo]: false })); }}>
                  {editor}
                </Conocido>
              ))}
              {faltan.length > 0 && yaTenemos.length > 0 && <p className="pt-2 text-[14px] font-medium text-slate-800">Nos falta</p>}
              {faltan.map(([campo, , , , editor]) => <React.Fragment key={campo}>{editor}</React.Fragment>)}
            </Seccion>}

            <Seccion titulo="Socios">
              <Campo id="cantidadSocios" label="Cantidad de socios" error={errores.cantidadSocios}>
                <select id="cantidadSocios" value={f.cantidadSocios} onChange={(e) => ponerCantidad(Number(e.target.value))} className={CAMPO}>
                  {Array.from({ length: MAX_SOCIOS }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
                </select>
              </Campo>
              {f.socios.map((s, i) => {
                const n = i + 1;
                return (
                  <div key={n} role="group" aria-label={`Socio ${n}`} className="space-y-3 rounded-xl bg-[#f7f5f0] p-4">
                    <p className="text-[14px] font-semibold">Socio {n}{i === 0 ? ' (representante legal)' : ''}</p>
                    {i > 0 && (
                      <div className="grid gap-3 sm:grid-cols-2">
                        <Campo id={`rutSocio${n}`} label="RUT" error={errores[`rutSocio${n}`]}>
                          <input id={`rutSocio${n}`} value={s.rut || ''} onChange={(e) => ponerSocio(i, 'rut', e.target.value)} autoComplete="off" maxLength={14} className={CAMPO} />
                        </Campo>
                        <Campo id={`claveSocio${n}`} label="Clave SII">
                          <input id={`claveSocio${n}`} value={s.clave || ''} onChange={(e) => ponerSocio(i, 'clave', e.target.value)} {...clave} className={CAMPO} />
                        </Campo>
                      </div>
                    )}
                    <Campo id={`retiros${n}`} label={`Total de retiros en ${anioComercial}`} error={errores[`retiros${n}`]}>
                      <input id={`retiros${n}`} value={s.retiros || ''} onChange={(e) => ponerSocio(i, 'retiros', conPuntos(e.target.value))}
                        inputMode="numeric" placeholder="$0" autoComplete="off" className={CAMPO} />
                    </Campo>
                  </div>
                );
              })}
              {siNo('participaOtras', '¿Algún socio participa en otras empresas?')}
              {siNo('otrosIngresos', '¿Los socios tienen otros ingresos?')}
              {f.otrosIngresos && (
                <Campo id="detalleOtrosIngresos" label="¿Qué socio y cuánto recibió en el año?" error={errores.detalleOtrosIngresos}>
                  <textarea id="detalleOtrosIngresos" rows={3} maxLength={1000} value={f.detalleOtrosIngresos}
                    onChange={(e) => poner('detalleOtrosIngresos', e.target.value)} placeholder="Ana Soto, sueldo, $9.600.000" className={CAMPO} />
                </Campo>
              )}
            </Seccion>

            <Seccion titulo="Gastos del año">
              {texto('trabajadores', 'Cantidad de trabajadores', { inputMode: 'numeric', placeholder: '0', maxLength: 5 })}
              {Number(f.trabajadores) > 0 && monto('remuneraciones', 'Total pagado en remuneraciones')}
              {siNo('pagaArriendo', '¿La empresa paga arriendo?')}
              {f.pagaArriendo && <>
                {monto('arriendo', 'Total pagado en arriendo')}
                {texto('rolPropiedad', 'ROL de la propiedad', { placeholder: '1234-56', maxLength: 40 })}
                {texto('rutPropietario', 'RUT del propietario', { maxLength: 14 })}
              </>}
              {monto('gastosNoFacturados', 'Gastos sin factura', 'Gastos de la empresa que pagaste sin recibir factura. Si no hubo, pon 0.')}
            </Seccion>

            {aviso && (aviso !== FALTAN || Object.keys(errores).length > 0) && <p className="text-[14px] text-red-600" role="alert">{aviso}</p>}
            <button type="submit" disabled={ocupado} className={BOTON}>{ocupado && <Loader2 size={17} className="animate-spin" />} Enviar respuestas</button>
          </form>
        )}
      </main>
    </div>
  );
}
