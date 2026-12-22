// ============================================================================
// SOLICITUD DE CONTRATO DE TRABAJO · 16-12-2026 · /formulario-contrato
// ----------------------------------------------------------------------------
// Reemplaza el Google Form. Cuatro pasos: la empresa → los trabajadores →
// revisar TODO (previsualización con el total a pagar) → enviado.
// Las reglas viven en src/lib/contratosTrabajo.js (las mismas que usa el
// servidor). El borrador se guarda en el navegador, SIN la Clave Única.
// ============================================================================
import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ChevronDown, Copy, Loader2, Plus, Trash2, Pencil } from 'lucide-react';
import { API_BASE_URL } from '../../../config.js';
import { formatRut } from '@/lib/rut';
import {
  AFPS, AFP_PRIMERA_VEZ, SALUD, ESTADOS_CIVILES, TIPOS_CONTRATO, GRATIFICACIONES, TIPOS_SUELDO, DIAS, TRABAJADOR_VACIO,
  DATOS_TRANSFERENCIA, JORNADA_MAXIMA, totalContratos, conIva, PRECIO_CONTRATO_NETO, pesos, validarTrabajador, validarEmpresa,
  nombreTrabajador, jornadaEnTexto, nombreTipoContrato, nombreGratificacion, nombreEstadoCivil, rutValido,
} from '@/lib/contratosTrabajo';

const CAMPO = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-[16px] text-slate-900 outline-none placeholder:text-slate-400 focus:border-[#199b4d] focus:ring-2 focus:ring-[#199b4d]/20';
const BOTON = 'inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#15803f] px-5 py-3 text-[15px] font-semibold text-white hover:bg-[#126535] disabled:opacity-50';
const SECUNDARIO = 'inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-[14px] font-medium text-slate-700 hover:bg-slate-50';
const TARJETA = 'rounded-2xl border border-[#e8e2d6] bg-white p-5';
const FALTAN = 'Faltan datos o hay algo por corregir. Lo marcamos en rojo.';
const BORRADOR = 'contrato-borrador-v1';

const llamar = async (ruta, cuerpo) => {
  let r;
  try {
    r = await fetch(`${API_BASE_URL}/contratos/publico${ruta}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
  } catch { throw new Error('No hay conexión. Revisa tu internet e intenta de nuevo.'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.message || 'Algo falló. Intenta de nuevo.'), { errores: d.errores });
  return d;
};
const hoy = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' });
const mesActual = () => hoy().slice(0, 7);
const conPuntos = (v) => { const n = Number(String(v ?? '').replace(/\D/g, '')); return String(v ?? '').replace(/\D/g, '') === '' ? '' : n.toLocaleString('es-CL'); };
const fechaLarga = (f) => (f ? new Date(`${f}T12:00:00`).toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' }) : '—');
const mesLargo = (m) => (m ? new Date(`${m}-15T12:00:00`).toLocaleDateString('es-CL', { month: 'long', year: 'numeric' }) : '—');

const Campo = ({ id, label, ayuda, error, children, opcional }) => (
  <div data-error={error ? '' : undefined}>
    <label htmlFor={id} className="mb-1 block text-[14px] font-medium text-slate-800">
      {label}{opcional && <span className="font-normal text-slate-400"> (opcional)</span>}
    </label>
    {ayuda && <p className="mb-1.5 text-[13px] text-slate-500">{ayuda}</p>}
    {children}
    {error && <p className="mt-1 text-[13px] text-red-600" role="alert">{error}</p>}
  </div>
);
const Select = ({ id, value, onChange, opciones, placeholder = 'Elige una opción' }) => (
  <div className="relative">
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={`${CAMPO} appearance-none pr-9 ${value ? '' : 'text-slate-400'}`}>
      <option value="">{placeholder}</option>
      {opciones.map((o) => (typeof o === 'string' ? <option key={o} value={o}>{o}</option> : <option key={o.id} value={o.id}>{o.label}</option>))}
    </select>
    <ChevronDown size={18} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden />
  </div>
);
const Fila = ({ k, v }) => (v || v === 0 ? (
  <div className="grid grid-cols-[minmax(0,40%)_1fr] gap-3 border-b border-slate-100 py-1.5 text-[14px] last:border-0">
    <dt className="text-slate-500">{k}</dt><dd className="whitespace-pre-line break-words text-slate-900">{v}</dd>
  </div>
) : null);
const irAlError = () => setTimeout(() => document.querySelector('[data-error]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);

// ---------------------------------------------------------------------------
// UN TRABAJADOR
// ---------------------------------------------------------------------------
function TarjetaTrabajador({ n, t, errores = {}, abierta, onAbrir, onCambio, onQuitar, onCopiarAnterior, puedeQuitar }) {
  const set = (campo) => (v) => onCambio({ ...t, [campo]: v?.target ? (v.target.type === 'checkbox' ? v.target.checked : v.target.value) : v });
  const id = (c) => `t${n}-${c}`;
  const honorarios = t.tipoContrato === 'honorarios';
  const max = JORNADA_MAXIMA(t.fechaInicio || hoy());
  const nombre = nombreTrabajador(t) || `Trabajador ${n + 1}`;
  const conError = Object.keys(errores).length > 0;
  const alternarDia = (d) => set('dias')(t.dias.includes(d) ? t.dias.filter((x) => x !== d) : DIAS.filter((x) => x === d || t.dias.includes(x)));

  return (
    <section className={`${TARJETA} ${conError ? 'border-red-300' : ''}`}>
      <button type="button" onClick={onAbrir} className="flex w-full items-center justify-between gap-3 text-left" aria-expanded={abierta}>
        <span>
          <span className="block text-[16px] font-semibold">{nombre}</span>
          <span className="text-[13px] text-slate-500">{t.cargo || 'Sin cargo todavía'}{conError ? ' · ' : ''}{conError && <span className="text-red-600">tiene datos por corregir</span>}</span>
        </span>
        <ChevronDown size={20} className={`shrink-0 text-slate-500 transition-transform ${abierta ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {abierta && (
        <div className="mt-4 space-y-5">
          {n > 0 && (
            <button type="button" onClick={onCopiarAnterior} className={`${SECUNDARIO} w-full`}>
              <Copy size={16} aria-hidden /> Usar las mismas condiciones del trabajador anterior (cargo, lugar, jornada, sueldo)
            </button>
          )}
          <fieldset className="space-y-3">
            <legend className="mb-1 text-[13px] font-semibold uppercase tracking-wide text-[#158240]">Datos personales</legend>
            <Campo id={id('nombres')} label="Nombres" error={errores.nombres}><input id={id('nombres')} className={CAMPO} value={t.nombres} onChange={set('nombres')} autoComplete="off" /></Campo>
            <div className="grid gap-3 sm:grid-cols-2">
              <Campo id={id('ap')} label="Primer apellido" error={errores.apellidoPaterno}><input id={id('ap')} className={CAMPO} value={t.apellidoPaterno} onChange={set('apellidoPaterno')} /></Campo>
              <Campo id={id('am')} label="Segundo apellido" opcional><input id={id('am')} className={CAMPO} value={t.apellidoMaterno} onChange={set('apellidoMaterno')} /></Campo>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Campo id={id('rut')} label="RUT" error={errores.rut}>
                <input id={id('rut')} className={CAMPO} value={t.rut} onChange={set('rut')} onBlur={() => rutValido(t.rut) && set('rut')(formatRut(t.rut))} placeholder="12.345.678-9" inputMode="text" />
              </Campo>
              <Campo id={id('nac')} label="Fecha de nacimiento" error={errores.fechaNacimiento}><input id={id('nac')} type="date" className={CAMPO} value={t.fechaNacimiento} onChange={set('fechaNacimiento')} max={hoy()} /></Campo>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Campo id={id('sexo')} label="Sexo" error={errores.sexo}><Select id={id('sexo')} value={t.sexo} onChange={set('sexo')} opciones={[{ id: 'F', label: 'Femenino' }, { id: 'M', label: 'Masculino' }]} /></Campo>
              <Campo id={id('civil')} label="Estado civil" error={errores.estadoCivil}><Select id={id('civil')} value={t.estadoCivil} onChange={set('estadoCivil')} opciones={ESTADOS_CIVILES} /></Campo>
            </div>
            <Campo id={id('nac2')} label="Nacionalidad" error={errores.nacionalidad}><input id={id('nac2')} className={CAMPO} value={t.nacionalidad} onChange={set('nacionalidad')} /></Campo>
            <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
              <Campo id={id('dir')} label="Domicilio (calle, número, depto.)" error={errores.direccion}><input id={id('dir')} className={CAMPO} value={t.direccion} onChange={set('direccion')} /></Campo>
              <Campo id={id('comuna')} label="Comuna" error={errores.comuna}><input id={id('comuna')} className={CAMPO} value={t.comuna} onChange={set('comuna')} /></Campo>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Campo id={id('correo')} label="Correo del trabajador" ayuda="El contrato lo lleva (Ley 21.327)." error={errores.correo}><input id={id('correo')} type="email" className={CAMPO} value={t.correo} onChange={set('correo')} /></Campo>
              <Campo id={id('tel')} label="Teléfono" opcional><input id={id('tel')} type="tel" className={CAMPO} value={t.telefono} onChange={set('telefono')} placeholder="+56 9 1234 5678" /></Campo>
            </div>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="mb-1 text-[13px] font-semibold uppercase tracking-wide text-[#158240]">El trabajo</legend>
            <Campo id={id('tipo')} label="Tipo de contrato" ayuda={TIPOS_CONTRATO.find((x) => x.id === t.tipoContrato)?.ayuda} error={errores.tipoContrato}>
              <Select id={id('tipo')} value={t.tipoContrato} onChange={set('tipoContrato')} opciones={TIPOS_CONTRATO} />
            </Campo>
            <div className="grid gap-3 sm:grid-cols-2">
              <Campo id={id('inicio')} label="Fecha de inicio" error={errores.fechaInicio}><input id={id('inicio')} type="date" className={CAMPO} value={t.fechaInicio} onChange={set('fechaInicio')} /></Campo>
              {t.tipoContrato === 'plazo_fijo' && (
                <Campo id={id('termino')} label="Fecha de término" error={errores.fechaTermino}><input id={id('termino')} type="date" className={CAMPO} value={t.fechaTermino} onChange={set('fechaTermino')} min={t.fechaInicio || undefined} /></Campo>
              )}
            </div>
            {t.tipoContrato === 'por_obra' && (
              <Campo id={id('obra')} label="¿Qué obra o faena?" error={errores.obra}><input id={id('obra')} className={CAMPO} value={t.obra} onChange={set('obra')} placeholder="Ej: remodelación casa calle Los Olmos 123" /></Campo>
            )}
            <Campo id={id('cargo')} label="Cargo" error={errores.cargo}><input id={id('cargo')} className={CAMPO} value={t.cargo} onChange={set('cargo')} placeholder="Ej: Vendedor, Maestro carpintero" /></Campo>
            <Campo id={id('funciones')} label="¿Qué hará? (funciones)" ayuda="En una o dos frases. Es una cláusula obligatoria del contrato." error={errores.funciones}>
              <textarea id={id('funciones')} rows={3} className={CAMPO} value={t.funciones} onChange={set('funciones')} placeholder="Ej: atención de público, venta y reposición de productos en el local." />
            </Campo>
            <Campo id={id('lugar')} label="¿Dónde trabajará?" ayuda="La dirección, o «en terreno» / «home office» con la zona." error={errores.lugarTrabajo}>
              <input id={id('lugar')} className={CAMPO} value={t.lugarTrabajo} onChange={set('lugarTrabajo')} />
            </Campo>
          </fieldset>

          {!honorarios && (
            <fieldset className="space-y-3">
              <legend className="mb-1 text-[13px] font-semibold uppercase tracking-wide text-[#158240]">Jornada</legend>
              <label className="flex items-start gap-3 text-[14px]">
                <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[#199b4d]" checked={t.art22} onChange={set('art22')} />
                <span>Sin horario fijo (Artículo 22: gerentes, trabajo en terreno sin supervisión, etc.)</span>
              </label>
              {!t.art22 && (
                <>
                  <Campo id={id('horas')} label="Horas a la semana" ayuda={`Máximo ${max} horas (Ley de 40 horas).`} error={errores.horasSemanales}>
                    <input id={id('horas')} type="number" min="1" max={max} step="0.5" inputMode="decimal" className={CAMPO} value={t.horasSemanales} onChange={set('horasSemanales')} />
                  </Campo>
                  <Campo id={id('dias')} label="Días que trabaja" error={errores.dias}>
                    <div className="flex flex-wrap gap-2">
                      {DIAS.map((d) => (
                        <button key={d} type="button" onClick={() => alternarDia(d)} aria-pressed={t.dias.includes(d)}
                          className={`rounded-full border px-3 py-1.5 text-[14px] ${t.dias.includes(d) ? 'border-[#199b4d] bg-[#15803f] text-white' : 'border-slate-300 bg-white text-slate-700'}`}>{d.slice(0, 3)}</button>
                      ))}
                    </div>
                  </Campo>
                </>
              )}
              <Campo id={id('horario')} label="Horario" opcional ayuda="Ej: 09:00 a 18:00 con 1 hora de colación; turnos rotativos; dos sábados al mes.">
                <input id={id('horario')} className={CAMPO} value={t.horario} onChange={set('horario')} />
              </Campo>
            </fieldset>
          )}

          <fieldset className="space-y-3">
            <legend className="mb-1 text-[13px] font-semibold uppercase tracking-wide text-[#158240]">{honorarios ? 'Pago' : 'Remuneración'}</legend>
            <div className="grid gap-3 sm:grid-cols-[3fr_2fr]">
              <Campo id={id('sueldo')} label={honorarios ? 'Monto bruto de la boleta' : 'Sueldo'} ayuda="En pesos, el monto completo: 539.000, no 539." error={errores.sueldo}>
                <div className="relative"><span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500">$</span>
                  <input id={id('sueldo')} inputMode="numeric" className={`${CAMPO} pl-7`} value={conPuntos(t.sueldo)} onChange={(e) => set('sueldo')(e.target.value.replace(/\D/g, ''))} /></div>
              </Campo>
              {!honorarios && (
                <Campo id={id('tsueldo')} label="Ese monto es"><Select id={id('tsueldo')} value={t.tipoSueldo} onChange={set('tipoSueldo')} opciones={TIPOS_SUELDO} placeholder="Bruto o líquido" /></Campo>
              )}
            </div>
            {!honorarios && (
              <>
                <Campo id={id('grat')} label="Gratificación" error={errores.gratificacion}><Select id={id('grat')} value={t.gratificacion} onChange={set('gratificacion')} opciones={GRATIFICACIONES} /></Campo>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Campo id={id('col')} label="Colación" opcional><input id={id('col')} inputMode="numeric" className={CAMPO} value={conPuntos(t.colacion)} onChange={(e) => set('colacion')(e.target.value.replace(/\D/g, ''))} placeholder="0" /></Campo>
                  <Campo id={id('mov')} label="Movilización" opcional><input id={id('mov')} inputMode="numeric" className={CAMPO} value={conPuntos(t.movilizacion)} onChange={(e) => set('movilizacion')(e.target.value.replace(/\D/g, ''))} placeholder="0" /></Campo>
                  <Campo id={id('quin')} label="Anticipo de quincena" opcional><input id={id('quin')} inputMode="numeric" className={CAMPO} value={conPuntos(t.quincena)} onChange={(e) => set('quincena')(e.target.value.replace(/\D/g, ''))} placeholder="0" /></Campo>
                </div>
                <Campo id={id('cotiza')} label="¿Desde qué mes empieza a cotizar?" error={errores.mesCotizacion}>
                  <input id={id('cotiza')} type="month" className={CAMPO} value={t.mesCotizacion} onChange={set('mesCotizacion')} />
                </Campo>
              </>
            )}
            <Campo id={id('bonos')} label="Bonos y comisiones" opcional ayuda="Cuáles, cuánto y cuándo se pagan.">
              <textarea id={id('bonos')} rows={2} className={CAMPO} value={t.bonos} onChange={set('bonos')} />
            </Campo>
            <Campo id={id('clausulas')} label="Otras cláusulas" opcional ayuda="Exclusividad, confidencialidad, uniforme, reajustes, etc.">
              <textarea id={id('clausulas')} rows={3} className={CAMPO} value={t.clausulas} onChange={set('clausulas')} />
            </Campo>
          </fieldset>

          {puedeQuitar && (
            <button type="button" onClick={onQuitar} className="inline-flex items-center gap-1.5 text-[14px] text-red-600 hover:underline">
              <Trash2 size={15} aria-hidden /> Quitar este trabajador
            </button>
          )}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// LA PREVISUALIZACIÓN DE UN TRABAJADOR
// ---------------------------------------------------------------------------
function ResumenTrabajador({ t, avisos }) {
  const v = validarTrabajador(t, { hoy: hoy() }).datos;
  const honorarios = v.tipoContrato === 'honorarios';
  return (
    <dl>
      <Fila k="RUT" v={formatRut(v.rut)} />
      <Fila k="Nacimiento" v={fechaLarga(v.fechaNacimiento)} />
      <Fila k="Sexo · estado civil" v={`${v.sexo === 'F' ? 'Femenino' : 'Masculino'} · ${nombreEstadoCivil(v.estadoCivil)}`} />
      <Fila k="Nacionalidad" v={v.nacionalidad} />
      <Fila k="Domicilio" v={`${v.direccion}, ${v.comuna}`} />
      <Fila k="Correo · teléfono" v={[v.correo, v.telefono].filter(Boolean).join(' · ')} />
      {!honorarios && <Fila k="Salud · AFP" v={`${v.salud} · ${v.afp}`} />}
      <Fila k="Contrato" v={`${nombreTipoContrato(v.tipoContrato)}${v.fechaTermino ? ` hasta el ${fechaLarga(v.fechaTermino)}` : ''}${v.obra ? `: ${v.obra}` : ''}`} />
      <Fila k="Inicio" v={fechaLarga(v.fechaInicio)} />
      <Fila k="Cargo" v={v.cargo} />
      <Fila k="Funciones" v={v.funciones} />
      <Fila k="Lugar de trabajo" v={v.lugarTrabajo} />
      <Fila k="Jornada" v={jornadaEnTexto(v)} />
      <Fila k={honorarios ? 'Monto' : 'Sueldo'} v={v.sueldo !== null ? `${pesos(v.sueldo)}${honorarios ? '' : ` ${v.tipoSueldo === 'liquido' ? 'líquido' : 'bruto'}`}` : null} />
      {!honorarios && <Fila k="Gratificación" v={nombreGratificacion(v.gratificacion)} />}
      {!honorarios && (v.colacion || v.movilizacion) ? <Fila k="Colación · movilización" v={`${pesos(v.colacion)} · ${pesos(v.movilizacion)}`} /> : null}
      {v.quincena ? <Fila k="Anticipo de quincena" v={pesos(v.quincena)} /> : null}
      <Fila k="Bonos y comisiones" v={v.bonos} />
      <Fila k="Otras cláusulas" v={v.clausulas} />
      {!honorarios && <Fila k="Cotiza desde" v={mesLargo(v.mesCotizacion)} />}
      {avisos?.length > 0 && (
        <div className="mt-2 rounded-lg bg-amber-50 p-3 text-[13px] text-amber-900">
          {avisos.map((a) => <p key={a}>⚠ {a}</p>)}
        </div>
      )}
    </dl>
  );
}

// ---------------------------------------------------------------------------
export default function FormularioContrato() {
  const [paso, setPaso] = useState('empresa'); // empresa → trabajadores → revisar → listo
  const [empresa, setEmpresa] = useState({ rut: '', razonSocial: '', contacto: '', correo: '', telefono: '', rutRepresentante: '', claveUnica: '', claveUnicaCambio: false });
  const [info, setInfo] = useState(null); // { conocida, razonSocial, claveUnica }
  const [trabajadores, setTrabajadores] = useState([{ ...TRABAJADOR_VACIO, mesCotizacion: mesActual() }]);
  const [abierta, setAbierta] = useState(0);
  const [errores, setErrores] = useState({ empresa: {}, trabajadores: [] });
  const [cargando, setCargando] = useState(false);
  const [mensaje, setMensaje] = useState('');
  const [confirmo, setConfirmo] = useState(false);
  const [sitio, setSitio] = useState(''); // trampa para robots
  const [listo, setListo] = useState(null);
  const [verClave, setVerClave] = useState(false);

  // El borrador: todo menos la Clave Única.
  useEffect(() => {
    try {
      const b = JSON.parse(localStorage.getItem(BORRADOR) || 'null');
      if (b?.empresa) setEmpresa((e) => ({ ...e, ...b.empresa, claveUnica: '', claveUnicaCambio: false }));
      if (Array.isArray(b?.trabajadores) && b.trabajadores.length) setTrabajadores(b.trabajadores.map((t) => ({ ...TRABAJADOR_VACIO, ...t })));
    } catch { /* sin borrador */ }
  }, []);
  useEffect(() => {
    if (paso === 'listo') return;
    const { claveUnica, claveUnicaCambio, ...sinClave } = empresa;
    try { localStorage.setItem(BORRADOR, JSON.stringify({ empresa: sinClave, trabajadores })); } catch { /* sin espacio */ }
  }, [empresa, trabajadores, paso]);
  useEffect(() => { window.scrollTo({ top: 0 }); }, [paso]);

  const setE = (campo) => (ev) => setEmpresa((e) => ({ ...e, [campo]: ev?.target ? (ev.target.type === 'checkbox' ? ev.target.checked : ev.target.value) : ev }));
  const validacion = useMemo(() => trabajadores.map((t) => validarTrabajador(t, { hoy: hoy() })), [trabajadores]);
  const total = totalContratos(trabajadores.length);

  const buscar = async (ev) => {
    ev.preventDefault();
    setMensaje('');
    if (!rutValido(empresa.rut)) { setErrores({ empresa: { rut: 'El RUT de la empresa no es válido.' }, trabajadores: [] }); return; }
    setCargando(true);
    try {
      const d = await llamar('/empresa', { rut: empresa.rut });
      setInfo(d);
      setEmpresa((e) => ({ ...e, rut: formatRut(e.rut) }));
      setErrores({ empresa: {}, trabajadores: [] });
    } catch (e) { setMensaje(e.message); } finally { setCargando(false); }
  };

  const seguirATrabajadores = (ev) => {
    ev.preventDefault();
    const v = validarEmpresa(empresa, { conocida: info?.conocida, claveUnica: info?.claveUnica });
    setErrores((x) => ({ ...x, empresa: v.errores }));
    if (!v.ok) { setMensaje(FALTAN); irAlError(); return; }
    setMensaje('');
    setPaso('trabajadores');
  };

  const revisar = () => {
    const errs = validacion.map((v) => v.errores);
    // El mismo RUT dos veces.
    const vistos = new Map();
    validacion.forEach((v, i) => {
      if (!rutValido(v.datos.rut)) return;
      if (vistos.has(v.datos.rut)) errs[i] = { ...errs[i], rut: `Este RUT ya está en el trabajador ${vistos.get(v.datos.rut) + 1}.` };
      else vistos.set(v.datos.rut, i);
    });
    setErrores((x) => ({ ...x, trabajadores: errs }));
    const primero = errs.findIndex((e) => Object.keys(e).length);
    if (primero >= 0) { setAbierta(primero); setMensaje(FALTAN); irAlError(); return; }
    setMensaje('');
    setConfirmo(false);
    setPaso('revisar');
  };

  const enviar = async () => {
    setCargando(true);
    setMensaje('');
    try {
      const d = await llamar('/enviar', { empresa, trabajadores, sitio });
      setListo(d);
      setPaso('listo');
      try { localStorage.removeItem(BORRADOR); } catch { /* nada */ }
    } catch (e) {
      if (e.errores) {
        setErrores({ empresa: e.errores.empresa || {}, trabajadores: e.errores.trabajadores || [] });
        if (Object.keys(e.errores.empresa || {}).length) setPaso('empresa');
        else { setPaso('trabajadores'); setAbierta(Math.max(0, (e.errores.trabajadores || []).findIndex((x) => Object.keys(x || {}).length))); }
        irAlError();
      }
      setMensaje(e.message);
    } finally { setCargando(false); }
  };

  const cambiarTrabajador = (i) => (t) => setTrabajadores((l) => l.map((x, j) => (j === i ? t : x)));
  const agregar = () => { setTrabajadores((l) => [...l, { ...TRABAJADOR_VACIO, mesCotizacion: mesActual() }]); setAbierta(trabajadores.length); };
  const copiarAnterior = (i) => () => {
    const a = trabajadores[i - 1];
    const campos = ['cargo', 'funciones', 'lugarTrabajo', 'tipoContrato', 'fechaInicio', 'fechaTermino', 'obra', 'art22', 'horasSemanales', 'dias', 'horario',
      'sueldo', 'tipoSueldo', 'gratificacion', 'colacion', 'movilizacion', 'quincena', 'bonos', 'clausulas', 'mesCotizacion'];
    setTrabajadores((l) => l.map((x, j) => (j === i ? { ...x, ...Object.fromEntries(campos.map((c) => [c, a[c]])) } : x)));
  };
  const quitar = (i) => () => { setTrabajadores((l) => l.filter((_, j) => j !== i)); setAbierta(Math.max(0, i - 1)); };

  const razon = info?.conocida ? info.razonSocial : empresa.razonSocial;
  const pidiendoClave = info && (info.claveUnica !== 'tenemos' || empresa.claveUnicaCambio);

  return (
    <div className="min-h-screen bg-[#f7f5f0] px-4 py-8 text-slate-900">
      <main className="mx-auto w-full max-w-xl space-y-5">
        <header>
          <p className="text-[14px] font-semibold text-[#158240]">Simple Pyme</p>
          <h1 className="text-2xl font-semibold">Solicitud de contrato de trabajo</h1>
          <p className="mt-1 text-[15px] text-slate-600">
            Nos das los datos, revisas todo antes de enviar y te mandamos el contrato listo. {pesos(PRECIO_CONTRATO_NETO)} + IVA ({pesos(conIva(PRECIO_CONTRATO_NETO))}) por trabajador.
          </p>
          {paso !== 'listo' && (
            <ol className="mt-4 flex gap-2 text-[13px]" aria-label="Pasos">
              {[['empresa', '1. Empresa'], ['trabajadores', '2. Trabajadores'], ['revisar', '3. Revisar y enviar']].map(([p, l]) => (
                <li key={p} className={`rounded-full px-3 py-1 ${paso === p ? 'bg-[#15803f] text-white' : 'bg-white text-slate-500'}`}>{l}</li>
              ))}
            </ol>
          )}
        </header>

        {mensaje && <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-[14px] text-red-700">{mensaje}</p>}

        {/* 1 · LA EMPRESA */}
        {paso === 'empresa' && !info && (
          <form onSubmit={buscar} noValidate className={`space-y-4 ${TARJETA}`}>
            <Campo id="rutEmpresa" label="RUT de la empresa" ayuda="Si eres persona natural con giro, tu RUT." error={errores.empresa?.rut}>
              <input id="rutEmpresa" className={CAMPO} value={empresa.rut} onChange={setE('rut')} placeholder="76.123.456-7" autoFocus />
            </Campo>
            <button type="submit" disabled={cargando} className={BOTON}>{cargando ? <Loader2 className="animate-spin" size={18} /> : null} Continuar</button>
          </form>
        )}
        {paso === 'empresa' && info && (
          <form onSubmit={seguirATrabajadores} noValidate className={`space-y-4 ${TARJETA}`}>
            <div className="flex items-start justify-between gap-3 rounded-lg bg-[#f3faf5] p-3">
              <div>
                <p className="text-[13px] text-slate-500">RUT {empresa.rut}</p>
                <p className="font-semibold">{info.conocida ? info.razonSocial : 'Empresa nueva para nosotros'}</p>
              </div>
              <button type="button" onClick={() => setInfo(null)} className="text-[14px] text-slate-600 underline">Cambiar</button>
            </div>
            {!info.conocida && (
              <Campo id="razon" label="Razón social" ayuda="O tu nombre, si eres persona natural." error={errores.empresa?.razonSocial}>
                <input id="razon" className={CAMPO} value={empresa.razonSocial} onChange={setE('razonSocial')} />
              </Campo>
            )}
            <Campo id="contacto" label="Tu nombre" error={errores.empresa?.contacto}><input id="contacto" className={CAMPO} value={empresa.contacto} onChange={setE('contacto')} autoComplete="name" /></Campo>
            <div className="grid gap-3 sm:grid-cols-2">
              <Campo id="correo" label="Tu correo" ayuda="Te avisamos ahí cuando esté listo." error={errores.empresa?.correo}><input id="correo" type="email" className={CAMPO} value={empresa.correo} onChange={setE('correo')} autoComplete="email" /></Campo>
              <Campo id="telefono" label="Tu teléfono" opcional><input id="telefono" type="tel" className={CAMPO} value={empresa.telefono} onChange={setE('telefono')} autoComplete="tel" /></Campo>
            </div>
            <Campo id="rutRep" label="RUT del representante legal" error={errores.empresa?.rutRepresentante}>
              <input id="rutRep" className={CAMPO} value={empresa.rutRepresentante} onChange={setE('rutRepresentante')} onBlur={() => rutValido(empresa.rutRepresentante) && setE('rutRepresentante')(formatRut(empresa.rutRepresentante))} placeholder="12.345.678-9" />
            </Campo>
            {info.claveUnica === 'tenemos' && (
              <div className="rounded-lg border border-slate-200 p-3">
                <p className="text-[14px] font-medium">Ya tenemos registrada la Clave Única del representante legal.</p>
                <label className="mt-2 flex items-center gap-3 text-[14px]">
                  <input type="checkbox" className="h-4 w-4 accent-[#199b4d]" checked={empresa.claveUnicaCambio} onChange={setE('claveUnicaCambio')} />
                  La cambió: quiero darles la nueva
                </label>
              </div>
            )}
            {pidiendoClave && (
              <Campo id="clave" label={info.claveUnica === 'tenemos' ? 'Clave Única nueva' : 'Clave Única del representante legal'}
                ayuda="La usamos solo para registrar el contrato en la Dirección del Trabajo. Se guarda cifrada y nadie del equipo la ve sin dejar registro." error={errores.empresa?.claveUnica}>
                <div className="relative">
                  <input id="clave" type={verClave ? 'text' : 'password'} autoComplete="off" className={`${CAMPO} pr-20`} value={empresa.claveUnica} onChange={setE('claveUnica')} />
                  <button type="button" onClick={() => setVerClave((v) => !v)} className="absolute right-2 top-1/2 -translate-y-1/2 px-2 text-[13px] text-slate-600 underline">{verClave ? 'Ocultar' : 'Mostrar'}</button>
                </div>
              </Campo>
            )}
            <button type="submit" className={BOTON}>Continuar con los trabajadores</button>
          </form>
        )}

        {/* 2 · LOS TRABAJADORES */}
        {paso === 'trabajadores' && (
          <>
            <p className="text-[15px] text-slate-600">Agrega uno o más trabajadores de <span className="font-semibold text-slate-900">{razon}</span>. Cada uno es un contrato.</p>
            {trabajadores.map((t, i) => (
              <TarjetaTrabajador key={i} n={i} t={t} errores={errores.trabajadores?.[i] || {}} abierta={abierta === i}
                onAbrir={() => setAbierta(abierta === i ? -1 : i)} onCambio={cambiarTrabajador(i)} onQuitar={quitar(i)}
                onCopiarAnterior={copiarAnterior(i)} puedeQuitar={trabajadores.length > 1} />
            ))}
            {trabajadores.length < 20 && (
              <button type="button" onClick={agregar} className={`${SECUNDARIO} w-full`}><Plus size={16} aria-hidden /> Agregar otro trabajador</button>
            )}
            <div className={`${TARJETA} space-y-3`}>
              <p className="flex justify-between text-[15px]"><span>{trabajadores.length} contrato(s) × {pesos(conIva(PRECIO_CONTRATO_NETO))}</span><span className="font-semibold">{pesos(total)}</span></p>
              <button type="button" onClick={revisar} className={BOTON}>Revisar todo antes de enviar</button>
              <button type="button" onClick={() => setPaso('empresa')} className="w-full text-[14px] text-slate-600 underline">Volver a los datos de la empresa</button>
            </div>
          </>
        )}

        {/* 3 · REVISAR (previsualización de todo) */}
        {paso === 'revisar' && (
          <>
            <section className={TARJETA}>
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-[16px] font-semibold">La empresa</h2>
                <button type="button" onClick={() => setPaso('empresa')} className="inline-flex items-center gap-1 text-[14px] text-slate-600 underline"><Pencil size={14} aria-hidden />Editar</button>
              </div>
              <dl>
                <Fila k="Razón social" v={razon} />
                <Fila k="RUT" v={empresa.rut} />
                <Fila k="Representante legal" v={formatRut(empresa.rutRepresentante)} />
                <Fila k="Clave Única" v={empresa.claveUnica ? 'La envías ahora (se guarda cifrada)' : 'Ya la tenemos'} />
                <Fila k="Contacto" v={[empresa.contacto, empresa.correo, empresa.telefono].filter(Boolean).join(' · ')} />
              </dl>
            </section>
            {trabajadores.map((t, i) => (
              <section key={i} className={TARJETA}>
                <div className="mb-2 flex items-center justify-between">
                  <h2 className="text-[16px] font-semibold">{nombreTrabajador(t)}</h2>
                  <button type="button" onClick={() => { setAbierta(i); setPaso('trabajadores'); }} className="inline-flex items-center gap-1 text-[14px] text-slate-600 underline"><Pencil size={14} aria-hidden />Editar</button>
                </div>
                <ResumenTrabajador t={t} avisos={validacion[i]?.avisos} />
              </section>
            ))}
            <section className={`${TARJETA} space-y-3`}>
              <h2 className="text-[16px] font-semibold">El pago</h2>
              <p className="flex justify-between text-[15px]"><span>{trabajadores.length} contrato(s) × {pesos(PRECIO_CONTRATO_NETO)} + IVA</span><span className="text-lg font-semibold">{pesos(total)}</span></p>
              <div className="rounded-lg bg-slate-50 p-3 text-[14px]">
                <p className="mb-1 font-medium">Transfiere {pesos(total)} a:</p>
                <p>{DATOS_TRANSFERENCIA.titular}</p>
                <p>RUT {DATOS_TRANSFERENCIA.rut} · {DATOS_TRANSFERENCIA.banco}</p>
                <p>{DATOS_TRANSFERENCIA.tipoCuenta} N° {DATOS_TRANSFERENCIA.numero}</p>
                <p className="mt-2 text-slate-600">Transfiere desde la cuenta de la empresa, o escribe su RUT en el comentario: así reconocemos tu pago solo.</p>
              </div>
              <label className="flex items-start gap-3 text-[14px]">
                <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[#199b4d]" checked={confirmo} onChange={(e) => setConfirmo(e.target.checked)} />
                <span>Revisé los datos y están correctos.</span>
              </label>
              <input type="text" name="sitio" value={sitio} onChange={(e) => setSitio(e.target.value)} tabIndex={-1} autoComplete="off" aria-hidden className="hidden" />
              <button type="button" disabled={!confirmo || cargando} onClick={enviar} className={BOTON}>
                {cargando ? <Loader2 className="animate-spin" size={18} /> : null} Enviar solicitud
              </button>
            </section>
          </>
        )}

        {/* 4 · LISTO */}
        {paso === 'listo' && listo && (
          <section className={`${TARJETA} space-y-4 text-center`}>
            <CheckCircle2 size={48} className="mx-auto text-[#15803f]" aria-hidden />
            <h2 className="text-xl font-semibold">¡Recibimos tu solicitud!</h2>
            <p className="text-[15px] text-slate-600">{listo.cantidad} contrato(s) para {listo.razonSocial}. Te escribimos a {empresa.correo} cuando estén listos.</p>
            <div className="rounded-lg bg-slate-50 p-4 text-left text-[14px]">
              <p className="mb-1 font-medium">Para empezar, transfiere {pesos(listo.total)} a:</p>
              <p>{DATOS_TRANSFERENCIA.titular}</p>
              <p>RUT {DATOS_TRANSFERENCIA.rut} · {DATOS_TRANSFERENCIA.banco}</p>
              <p>{DATOS_TRANSFERENCIA.tipoCuenta} N° {DATOS_TRANSFERENCIA.numero}</p>
            </div>
            <button type="button" className={SECUNDARIO} onClick={() => { setListo(null); setInfo(null); setTrabajadores([{ ...TRABAJADOR_VACIO, mesCotizacion: mesActual() }]); setPaso('empresa'); }}>
              Pedir otro contrato
            </button>
          </section>
        )}
      </main>
    </div>
  );
}
