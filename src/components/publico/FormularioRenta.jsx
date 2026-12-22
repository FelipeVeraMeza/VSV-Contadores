// EL FORMULARIO DE OPERACIÓN RENTA QUE LLENA EL CLIENTE · 04-12-2026
// Pública (simple-pyme.cl/octopus/formulario-renta): el cliente entra con el RUT
// de su empresa, sin cuenta. Lo que la oficina ya tiene llega tapado y se puede
// dejar igual. Reglas: src/lib/rentaFormulario.js; servidor: rentaFormulario.controllers.js
//
// 09-12-2026: corregir un envío pide un código que llega al correo que ya
// tenemos; lo escrito se guarda como borrador en este navegador (sin claves);
// «lo abrió» se anota cuando el cliente empieza a escribir.
//
// 16-12-2026: LA PRIMERA PREGUNTA ES EL AÑO. Elige uno o varios (renta del año
// pasado hacia atrás) y llena UN formulario por año, uno tras otro. El cliente
// del CRM solo marca los años que pagó; la externa, cualquiera.
import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CheckCircle2, ChevronDown, Info, Loader2 } from 'lucide-react';
import { API_BASE_URL } from '../../../config.js';
import ChatRenta from './ChatRenta';
import { cleanRut, formatRut, validateRut } from '@/lib/rut';
import {
  BANCOS, MAX_ARRIENDOS, MAX_INGRESOS, MAX_SOCIOS, TIPOS_CUENTA, TIPOS_INGRESO, ayudaRenta, leerMonto, validarCuenta, validarRenta,
} from '@/lib/rentaFormulario';
import { REGIMENES, TIPOS_CONTABILIDAD, claveLegible, leerClaveAcceso, validarExterna } from '@/lib/rentaServicio';

const CAMPO = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-[16px] text-slate-900 outline-none placeholder:text-slate-400 focus:border-[#199b4d] focus:ring-2 focus:ring-[#199b4d]/20';
const BOTON = 'inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#199b4d] px-5 py-3 text-[15px] font-semibold text-white hover:bg-[#158240] disabled:opacity-50';
const TARJETA = 'rounded-2xl border border-[#e8e2d6] bg-white p-5';
const ENLACE = 'text-[14px] text-slate-600 underline underline-offset-2';
const FALTAN = 'Faltan datos por completar. Los marcamos en rojo.';
const VACIO = {
  correo: '', claveEmpresa: '', rutRepresentante: '', claveRepresentante: '', repEsSocio: true, cantidadSocios: 1, socios: [{}],
  // formato 2 (10-12-2026): los otros ingresos van dentro de cada socio.
  formato: 2, participaOtras: null, trabajadores: '', remuneraciones: '',
  pagaHonorarios: null,
  pagaArriendo: null, arriendos: [], gastosNoFacturados: '',
  // Datos bancarios de la empresa (21-12-2026): ahí llega la devolución de la renta.
  banco: '', tipoCuenta: '', numeroCuenta: '',
  // Solo las externas (RUT que no está en el CRM).
  razonSocial: '', contabilidadSimplePyme: null, fechaInicioActividades: '', tipoContabilidad: '', tieneBalance: null,
  regimenTributario: '', detallePendientes: '',
};
const hoy = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });

// EL BORRADOR · en este navegador, por RUT y año. NUNCA las claves: un
// computador compartido no puede quedar con la clave del SII de nadie.
const llaveBorrador = (rut, anio) => `renta-borrador:${cleanRut(rut)}:${anio}`;
const sinClaves = (f) => ({
  ...f, claveEmpresa: '', claveRepresentante: '', socios: (f.socios || []).map(({ clave: _, ...s }) => s),
});
const leerBorrador = (rut, anio) => {
  try {
    const b = JSON.parse(localStorage.getItem(llaveBorrador(rut, anio)) || 'null');
    if (!b || typeof b !== 'object' || !Array.isArray(b.socios)) return null;
    if (!Array.isArray(b.arriendos)) {
      b.arriendos = b.pagaArriendo ? [{ monto: b.arriendo || '', rol: b.rolPropiedad || '', rutPropietario: b.rutPropietario || '' }] : [];
    }
    return { ...VACIO, ...sinClaves(b) };
  } catch { return null; }
};
const guardarBorrador = (rut, anio, f) => {
  try { localStorage.setItem(llaveBorrador(rut, anio), JSON.stringify(sinClaves(f))); } catch { /* sin almacenamiento: sigue sin borrador */ }
};
const borrarBorrador = (rut, anio) => {
  try { localStorage.removeItem(llaveBorrador(rut, anio)); } catch { /* nada que borrar */ }
};
// Al pasar al año siguiente sigue lo que no cambia de un año a otro; las cifras, no.
const paraOtroAnio = (f) => ({
  ...VACIO,
  correo: f.correo, rutRepresentante: f.rutRepresentante, repEsSocio: f.repEsSocio, cantidadSocios: f.cantidadSocios,
  socios: (f.socios || []).map((s) => ({ rut: s.rut || '' })),
  razonSocial: f.razonSocial, contabilidadSimplePyme: f.contabilidadSimplePyme, fechaInicioActividades: f.fechaInicioActividades,
  tipoContabilidad: f.tipoContabilidad, regimenTributario: f.regimenTributario,
  banco: f.banco, tipoCuenta: f.tipoCuenta, numeroCuenta: f.numeroCuenta,
});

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
      codigoInvalido: d.codigoInvalido, pideClave: d.pideClave, claveInvalida: d.claveInvalida,
      yaTiene: d.yaTiene, anios: d.anios, envios: d.envios, otroAnio: d.otroAnio,
    });
  }
  return d;
};

const conPuntos = (v) => { const n = leerMonto(String(v).replace(/\D/g, '')); return n === null ? '' : n.toLocaleString('es-CL'); };
const fecha = (v) => new Date(v).toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' });

// LA BURBUJA DE CADA PREGUNTA · 10-12-2026: el ícono ⓘ, al pasar el cursor (o
// tocarlo en el celular), abre una burbuja con qué es, qué poner y un ejemplo.
// El piquito apunta al ícono. Textos: AYUDA_RENTA (lib/rentaFormulario.js).
const Campo = ({ id, label, ayuda, error, children }) => {
  const h = ayudaRenta(id);
  const [encima, setEncima] = useState(false);
  const [fija, setFija] = useState(false);
  const icono = useRef(null);
  const abierta = Boolean(h) && (encima || fija);
  const piquito = (icono.current?.offsetLeft || 0) + 6;
  return (
    <div data-error={error ? '' : undefined} className="relative">
      <div className="mb-1 flex items-center gap-1.5">
        <label htmlFor={id} className="text-[14px] font-medium text-slate-800">{label}</label>
        {h && (
          <button ref={icono} type="button" aria-label={`Ayuda: ${label}`} aria-expanded={abierta}
            onMouseEnter={() => setEncima(true)} onMouseLeave={() => setEncima(false)}
            onClick={() => setFija((v) => !v)} onBlur={() => { setFija(false); setEncima(false); }}
            className="-m-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-slate-400 hover:text-[#199b4d] focus:text-[#199b4d] focus:outline-none">
            <Info size={17} aria-hidden />
          </button>
        )}
      </div>
      {abierta && (
        <div role="tooltip" className="absolute left-0 right-0 z-30 mt-1 max-w-md rounded-xl border border-[#199b4d]/30 bg-[#f3faf5] p-3 text-[13px] leading-snug text-slate-700 shadow-lg">
          <span aria-hidden className="absolute -top-[6px] h-3 w-3 rotate-45 border-l border-t border-[#199b4d]/30 bg-[#f3faf5]" style={{ left: piquito }} />
          <p><span className="font-semibold text-slate-900">Qué es:</span> {h.que}</p>
          <p className="mt-1.5"><span className="font-semibold text-slate-900">Qué poner:</span> {h.poner}</p>
          {h.ejemplo && <p className="mt-1.5 text-slate-500">Ejemplo: {h.ejemplo}</p>}
        </div>
      )}
      {ayuda && <p className="mb-1.5 text-[13px] text-slate-500">{ayuda}</p>}
      {children}
      {error && <p className="mt-1 text-[13px] text-red-600" role="alert">{error}</p>}
    </div>
  );
};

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

// SOLO FALTA LA CUENTA · 21-12-2026: respondió antes de que la preguntáramos.
// Se agrega a lo que ya envió; no llena el formulario de nuevo.
const CompletarCuenta = ({ onGuardar }) => {
  const [c, setC] = useState({ banco: '', tipoCuenta: '', numeroCuenta: '' });
  const [errores, setErrores] = useState({});
  const [aviso, setAviso] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const poner = (campo) => (e) => {
    const { value } = e.target;
    setC((x) => ({ ...x, [campo]: value }));
    setErrores(({ [campo]: _, ...resto }) => resto);
  };
  const guardar = async (ev) => {
    ev.preventDefault();
    const r = validarCuenta(c);
    if (Object.keys(r.errores).length) { setErrores(r.errores); return; }
    setAviso(''); setOcupado(true);
    try { await onGuardar(r.datosBancarios); } catch (e) {
      if (e.errores) setErrores(e.errores); else setAviso(e.message);
      setOcupado(false);
    }
  };
  const lista = (campo, label, opciones) => (
    <Campo id={campo} label={label} error={errores[campo]}>
      <select id={campo} value={c[campo]} onChange={poner(campo)} className={CAMPO}>
        <option value="">Elige una opción</option>
        {opciones.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </Campo>
  );
  return (
    <form onSubmit={guardar} noValidate className="space-y-4">
      {lista('banco', 'Banco', BANCOS)}
      {lista('tipoCuenta', 'Tipo de cuenta', TIPOS_CUENTA)}
      <Campo id="numeroCuenta" label="Número de cuenta" error={errores.numeroCuenta}>
        <input id="numeroCuenta" value={c.numeroCuenta} onChange={poner('numeroCuenta')} inputMode="numeric" autoComplete="off" placeholder="12345678" maxLength={30} className={CAMPO} />
      </Campo>
      {aviso && <p className="text-[14px] text-red-600" role="alert">{aviso}</p>}
      <button type="submit" disabled={ocupado} className={BOTON}>{ocupado && <Loader2 size={17} className="animate-spin" />} Guardar la cuenta</button>
    </form>
  );
};

// LOS AÑOS QUE DECLARA · 16-12-2026: lista desplegable, uno o varios. Cada año
// marcado se llena y se envía aparte. Los no pagados (clientes del CRM) no se marcan.
const SelectorAnios = ({ todos, permitidos, envios, valor, onChange }) => {
  const [abierto, setAbierto] = useState(false);
  const caja = useRef(null);
  useEffect(() => {
    if (!abierto) return undefined;
    const fuera = (ev) => { if (!caja.current?.contains(ev.target)) setAbierto(false); };
    document.addEventListener('mousedown', fuera);
    return () => document.removeEventListener('mousedown', fuera);
  }, [abierto]);
  const alternar = (a) => onChange(valor.includes(a) ? valor.filter((x) => x !== a) : [...valor, a].sort((x, y) => y - x));
  return (
    <div ref={caja} className="relative">
      <button id="anioTributario" type="button" aria-haspopup="listbox" aria-expanded={abierto} onClick={() => setAbierto((v) => !v)}
        className={`${CAMPO} flex items-center justify-between text-left`}>
        <span className={valor.length ? '' : 'text-slate-400'}>
          {valor.length ? valor.map((a) => `Renta ${a - 1}`).join(', ') : 'Elige uno o más años'}
        </span>
        <ChevronDown size={18} className={`shrink-0 text-slate-500 transition-transform ${abierto ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {abierto && (
        <ul role="listbox" aria-multiselectable="true" className="absolute left-0 right-0 z-30 mt-1 max-h-72 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
          {todos.map((a) => {
            const puede = permitidos.includes(a);
            const marcado = valor.includes(a);
            return (
              <li key={a} role="option" aria-selected={marcado} aria-disabled={!puede}>
                <label className={`flex items-center gap-3 px-3 py-2.5 text-[15px] ${puede ? 'cursor-pointer hover:bg-slate-50' : 'cursor-not-allowed text-slate-400'}`}>
                  <input type="checkbox" checked={marcado} disabled={!puede} onChange={() => alternar(a)} className="h-4 w-4 accent-[#199b4d]" />
                  <span className="flex-1">Renta {a - 1} <span className="text-[13px] text-slate-500">· año tributario {a}</span></span>
                  {!puede && <span className="text-[12px]">No contratado</span>}
                  {puede && envios?.[a] && <span className="text-[12px] text-[#158240]">Enviado</span>}
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};

const Seccion = ({ titulo, children }) => (
  <section className={`space-y-4 ${TARJETA}`}>
    <h2 className="text-[17px] font-semibold text-slate-900">{titulo}</h2>
    {children}
  </section>
);

export default function FormularioRenta() {
  const [params, setParams] = useSearchParams();
  const [rut, setRut] = useState(() => formatRut(params.get('rut') || ''));
  // LA CLAVE DE ACCESO (10-12-2026): viene en el link del correo y entra
  // directo; si se sale, la escribe junto al RUT. Sin clave no se entra (16-12-2026).
  const [acceso, setAcceso] = useState(() => claveLegible(params.get('clave') || ''));
  const [pideClave, setPideClave] = useState(false);
  // «¿No tienes tu clave?» (21-12-2026): { ok, texto } después de pedirla.
  const [claveEnviada, setClaveEnviada] = useState(null);
  const [pidiendoClave, setPidiendoClave] = useState(false);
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
  // Corregir un envío: { correo (tapado), codigo, error } desde que se pidió el código.
  const [verif, setVerif] = useState(null);
  const [recuperado, setRecuperado] = useState(false);
  // Los años marcados (tributarios, de mayor a menor). abierta.anio es el que se está llenando.
  const [seleccion, setSeleccion] = useState([]);
  const [hecho, setHecho] = useState('');
  // ¿Ya escribió algo? Recién ahí se anota «lo empezó» y se guarda el borrador.
  const tocado = useRef(false);

  useEffect(() => {
    const previo = document.title;
    document.title = 'Operación Renta · Simple Pyme';
    return () => { document.title = previo; };
  }, []);

  const abierta = empresa || externa;
  const setAbierta = externa ? setExterna : setEmpresa;
  useEffect(() => {
    if (abierta?.anio && !listo && tocado.current) guardarBorrador(rut, abierta.anio, f);
  }, [f]); // eslint-disable-line react-hooks/exhaustive-deps

  const recuperar = (anio) => {
    const b = leerBorrador(rut, anio);
    if (b) { setF(b); setRecuperado(true); }
  };

  const buscar = async (ev) => {
    ev?.preventDefault();
    if (!validateRut(rut)) { setAviso('Revisa el RUT: el dígito verificador no calza.'); return; }
    setAviso(''); setOcupado(true);
    try {
      const d = await llamar('/empresa', { rut, clave: leerClaveAcceso(acceso) || undefined });
      // Parte marcado el año de su clave; puede sumar los otros que pagó.
      const anios = d.anios?.length ? d.anios : [d.anio];
      recuperar(d.anio);
      setSeleccion([d.anio]);
      setEmpresa({ ...d, anios, aniosTodos: d.aniosTodos?.length ? d.aniosTodos : anios, envios: d.envios || {} });
    } catch (e) {
      if (e.externa) {
        setSeleccion([]);
        setExterna({ anio: null, enviadoAt: null, anios: e.anios || [], aniosTodos: e.anios || [], envios: e.envios || {} });
      }
      else if (e.pideClave) { setPideClave(true); setAviso(e.message); }
      else setAviso(e.message);
    } finally { setOcupado(false); }
  };

  // Pasa a llenar otro año: su borrador si lo hay; si no, lo que no cambia entre años.
  const irAnio = (anio, envios = abierta.envios) => {
    if (anio === abierta.anio) return;
    setAviso(''); setErrores({}); setCorregir(false); setVerif(null); setCambiando({}); tocado.current = false;
    const b = anio ? leerBorrador(rut, anio) : null;
    setF(b || (anio ? paraOtroAnio(f) : f)); setRecuperado(Boolean(b));
    setAbierta((x) => ({ ...x, anio, envios, enviadoAt: (anio && envios?.[anio]) || null }));
  };

  // La primera pregunta: qué años declara. Sigue con el que estaba, si sigue marcado.
  const elegirAnios = (lista) => {
    limpiar('anioTributario'); setHecho('');
    setSeleccion(lista);
    if (lista.includes(abierta.anio)) return;
    irAnio(lista.find((a) => !abierta.envios?.[a]) || lista[0] || null);
  };

  // Llegó con el link del correo (RUT + clave): entra al tiro, sin escribir nada.
  const auto = useRef(false);
  useEffect(() => {
    if (auto.current) return;
    auto.current = true;
    // La clave no se queda en la barra ni en el historial (un computador compartido).
    if (params.has('clave')) {
      const sinClave = new URLSearchParams(params);
      sinClave.delete('clave');
      setParams(sinClave, { replace: true });
    }
    if (validateRut(rut) && leerClaveAcceso(acceso).length === 8) buscar();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Se la mandamos al correo de la ficha del CRM (nunca a uno que escriba acá).
  const pedirClave = async () => {
    if (!validateRut(rut)) { setAviso('Revisa el RUT: el dígito verificador no calza.'); return; }
    setPidiendoClave(true); setClaveEnviada(null);
    try {
      const d = await llamar('/clave', { rut });
      setClaveEnviada({ ok: true, texto: `Te mandamos la clave a ${d.correo}. Revisa tu correo (también el spam) y usa el botón del correo para entrar.` });
    } catch (e) {
      setClaveEnviada({ ok: false, texto: e.message });
    } finally { setPidiendoClave(false); }
  };

  const otraEmpresa = () => {
    setEmpresa(null); setExterna(null); setF(VACIO); setErrores({}); setAviso(''); setCorregir(false); setListo(false); setRut('');
    setCambiando({}); setVerif(null); setRecuperado(false); tocado.current = false;
    setAcceso(''); setPideClave(false); setSeleccion([]); setHecho(''); setClaveEnviada(null);
  };

  const empezarDeCero = () => {
    borrarBorrador(rut, abierta.anio); setF(VACIO); setErrores({}); setCambiando({}); setRecuperado(false);
  };

  // CORREGIR: el código va al correo que ya tenemos; sin él no se reemplaza nada.
  const pedirCodigo = async () => {
    setAviso(''); setOcupado(true);
    try {
      const d = await llamar('/codigo', { rut, ...(externa ? { anio: externa.anio } : {}) });
      setVerif({ correo: d.correo, codigo: '', error: '' });
    } catch (e) { setAviso(e.message); } finally { setOcupado(false); }
  };

  const verificarCodigo = async (ev) => {
    ev.preventDefault();
    if (!/^\d{6}$/.test(verif.codigo)) { setVerif((v) => ({ ...v, error: 'El código tiene 6 números.' })); return; }
    setOcupado(true);
    try {
      await llamar('/codigo/verificar', { rut, codigo: verif.codigo, ...(externa ? { anio: externa.anio } : {}) });
      setVerif((v) => ({ ...v, error: '' }));
      setCorregir(true);
    } catch (e) {
      setVerif((v) => ({ ...v, error: e.message }));
    } finally { setOcupado(false); }
  };

  // Agrega la cuenta al envío que ya hizo. Si ya la teníamos, deja de pedirla.
  const guardarCuenta = async (cuenta) => {
    const { anio } = abierta;
    try {
      await llamar('/cuenta', { rut, clave: leerClaveAcceso(acceso) || undefined, anio, cuenta });
      setHecho('Guardamos la cuenta bancaria de tu empresa. ¡Gracias!');
    } catch (e) {
      if (e.pideClave) { setEmpresa(null); setPideClave(true); setAviso(e.message); return; }
      if (!e.yaTiene) throw e;
      setHecho(e.message);
    }
    setEmpresa((x) => ({ ...x, faltaCuenta: (x.faltaCuenta || []).filter((a) => a !== anio) }));
  };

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
      // UN año por envío: el que se está llenando. El servidor revisa que esté pagado.
      await llamar(externa ? '/enviar-externa' : '/enviar', {
        rut, respuestas: f, corregir, clave: leerClaveAcceso(acceso) || undefined, ...(corregir && verif ? { codigo: verif.codigo } : {}),
        anio: abierta.anio,
      });
      borrarBorrador(rut, abierta.anio);
      // Lo que acaba de enviar ya trae la cuenta.
      setAbierta((x) => ({ ...x, faltaCuenta: (x.faltaCuenta || []).filter((n) => n !== abierta.anio) }));
      const envios = { ...abierta.envios, [abierta.anio]: new Date().toISOString() };
      const siguiente = seleccion.find((a) => !envios[a]);
      if (siguiente) {
        irAnio(siguiente, envios);
        setHecho(`Recibimos la Renta ${abierta.anio - 1}. Ahora completa la Renta ${siguiente - 1}.`);
      } else {
        setAbierta((x) => ({ ...x, envios }));
        setListo(true);
      }
      window.scrollTo(0, 0);
    } catch (e) {
      if (e.codigoInvalido) {
        // Se le venció mientras llenaba: lo escrito sigue (también en el borrador).
        setCorregir(false); setVerif(null); setAviso(e.message); window.scrollTo(0, 0);
      } else if (e.pideClave) {
        // La clave dejó de servir (la cambiaron, o se bloqueó): vuelve a pedirla. El borrador queda.
        setEmpresa(null); setCorregir(false); setPideClave(true); setAviso(e.message); window.scrollTo(0, 0);
      } else if (e.yaEnviado) {
        const ahora = new Date().toISOString();
        setAbierta((x) => ({ ...x, enviadoAt: ahora, envios: { ...x.envios, [x.anio]: ahora } }));
      }
      else if (e.esCliente) { otraEmpresa(); setAviso(e.message); }
      else if (e.errores) mostrarErrores(e.errores);
      else setAviso(e.message);
    } finally { setOcupado(false); }
  };

  // Al corregir un campo se le quita el aviso rojo: no espera al próximo envío.
  const limpiar = (campo) => setErrores((e) => { if (!e[campo]) return e; const { [campo]: _, ...resto } = e; return resto; });
  // La primera vez que escribe algo: «lo empezó» (solo clientes del CRM; sin esperar la respuesta).
  const tocar = () => {
    if (tocado.current) return;
    tocado.current = true;
    if (empresa) {
      fetch(`${API_BASE_URL}/renta/publico/abrio`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rut, clave: leerClaveAcceso(acceso) || undefined, anio: empresa.anio }),
      }).catch(() => {});
    }
  };
  const poner = (campo, valor) => { tocar(); limpiar(campo); setF((x) => ({ ...x, [campo]: valor })); };
  const ponerSocio = (i, campo, valor) => {
    tocar();
    limpiar(campo === 'rut' ? `rutSocio${i + 1}` : `${campo}${i + 1}`);
    setF((x) => ({ ...x, socios: x.socios.map((s, n) => (n === i ? { ...s, [campo]: valor } : s)) }));
  };
  // Otros ingresos del socio i: Sí abre la primera fila; No las deja (no se mandan).
  const ponerOtrosIngresos = (i, v) => {
    tocar(); limpiar(`otrosIngresosSocio${i + 1}`); limpiar(`ingresosSocio${i + 1}`);
    setF((x) => ({ ...x, socios: x.socios.map((s, n) => (n === i
      ? { ...s, otrosIngresos: v, ingresos: v && !s.ingresos?.length ? [{ tipo: '', monto: '' }] : s.ingresos }
      : s)) }));
  };
  const ponerIngreso = (i, j, campo, valor) => {
    tocar(); limpiar(`${campo === 'tipo' ? 'tipoIngreso' : 'montoIngreso'}${i + 1}_${j + 1}`);
    setF((x) => ({ ...x, socios: x.socios.map((s, n) => (n === i
      ? { ...s, ingresos: (s.ingresos || []).map((g, k) => (k === j ? { ...g, [campo]: valor } : g)) }
      : s)) }));
  };
  const agregarIngreso = (i) => {
    tocar(); limpiar(`ingresosSocio${i + 1}`);
    setF((x) => ({ ...x, socios: x.socios.map((s, n) => (n === i ? { ...s, ingresos: [...(s.ingresos || []), { tipo: '', monto: '' }] } : s)) }));
  };
  const quitarIngreso = (i, j) => {
    tocar();
    setF((x) => ({ ...x, socios: x.socios.map((s, n) => (n === i ? { ...s, ingresos: (s.ingresos || []).filter((_, k) => k !== j) } : s)) }));
  };
  // Varios arriendos: Sí abre el primero; cada uno con su total, ROL y propietario.
  const ponerPagaArriendo = (v) => {
    tocar(); limpiar('pagaArriendo'); limpiar('arriendos');
    setF((x) => ({ ...x, pagaArriendo: v, arriendos: v && !x.arriendos?.length ? [{ monto: '', rol: '', rutPropietario: '' }] : x.arriendos }));
  };
  const ponerArriendo = (j, campo, valor) => {
    tocar(); limpiar(`${{ monto: 'arriendo', rol: 'rolPropiedad', rutPropietario: 'rutPropietario' }[campo]}${j + 1}`);
    setF((x) => ({ ...x, arriendos: x.arriendos.map((a, k) => (k === j ? { ...a, [campo]: valor } : a)) }));
  };
  const agregarArriendo = () => { tocar(); limpiar('arriendos'); setF((x) => ({ ...x, arriendos: [...x.arriendos, { monto: '', rol: '', rutPropietario: '' }] })); };
  const quitarArriendo = (j) => { tocar(); setF((x) => ({ ...x, arriendos: x.arriendos.filter((_, k) => k !== j) })); };
  const ponerCantidad = (n) => { tocar(); setF((x) => ({ ...x, cantidadSocios: n, socios: Array.from({ length: n }, (_, i) => x.socios[i] || {}) })); };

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

  const anioComercial = abierta?.anio ? abierta.anio - 1 : null;
  const enviadoAt = empresa?.enviadoAt || externa?.enviadoAt || null;
  const faltaCuenta = Boolean(empresa?.faltaCuenta?.includes(empresa.anio));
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
  // Las claves NO van acá: la página no dice si la ficha las tiene (09-12-2026).
  const datosEmpresa = empresa ? [
    ['correo', 'Correo electrónico', empresa.correo,
      texto('correo', 'Correo electrónico nuevo', { type: 'email', autoFocus: true }),
      texto('correo', 'Correo electrónico', { type: 'email', placeholder: 'nombre@empresa.cl' })],
    ['rutRepresentante', 'RUT del representante legal', empresa.rutRepresentante,
      texto('rutRepresentante', 'RUT del nuevo representante legal', { maxLength: 14, autoFocus: true }),
      texto('rutRepresentante', 'RUT del representante legal', { maxLength: 14, placeholder: '12.345.678-5' })],
  ] : [];
  const repEsSocio = f.repEsSocio !== false;
  const yaTenemos = datosEmpresa.filter((d) => d[2]);
  const faltan = datosEmpresa.filter((d) => !d[2]);

  return (
    <div className="min-h-screen bg-[#f7f5f0] px-4 py-8 text-slate-900">
      <main className="mx-auto w-full max-w-xl space-y-5">
        <header>
          <p className="text-[14px] font-semibold text-[#158240]">Simple Pyme</p>
          <h1 className="text-2xl font-semibold">Operación Renta{anioComercial ? ` ${anioComercial}` : ''}</h1>
          {anioComercial && (
            <p className="mt-1 text-[15px] text-slate-600">
              Año tributario {abierta.anio} · período comercial enero a diciembre de {anioComercial}
            </p>
          )}
        </header>

        {!abierta && (
          <form onSubmit={buscar} noValidate className={`space-y-4 ${TARJETA}`}>
            <Campo id="rut" label="RUT de la empresa" error={pideClave ? '' : aviso}>
              <input id="rut" value={rut} onChange={(e) => { setRut(e.target.value); setPideClave(false); }} onBlur={() => validateRut(rut) && setRut(formatRut(rut))}
                placeholder="76.123.456-7" autoComplete="off" maxLength={14} className={CAMPO} />
            </Campo>
            {pideClave && (
              <Campo id="clave" label="Clave de acceso" ayuda="Viene en el correo que te mandamos cuando pagaste: 8 letras y números." error={aviso}>
                <input id="clave" value={acceso} autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={9} placeholder="ABCD-2345"
                  onChange={(e) => { setAcceso(claveLegible(e.target.value)); setAviso(''); }} className={`${CAMPO} uppercase tracking-widest`} />
              </Campo>
            )}
            {pideClave && (
              <div className="space-y-2">
                <button type="button" onClick={pedirClave} disabled={pidiendoClave} className={ENLACE}>
                  {pidiendoClave ? 'Mandando…' : '¿No tienes tu clave? Te la mandamos al correo'}
                </button>
                {claveEnviada && (
                  <p className={`rounded-lg px-3 py-2 text-[14px] ${claveEnviada.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`}>{claveEnviada.texto}</p>
                )}
              </div>
            )}
            <button type="submit" disabled={ocupado} className={BOTON}>{ocupado && <Loader2 size={17} className="animate-spin" />} Continuar</button>
          </form>
        )}

        {empresa && (
          <div className={`flex items-start justify-between gap-3 ${TARJETA}`}>
            <div className="min-w-0">
              <p className="text-[17px] font-semibold">{empresa.razonSocial}</p>
              <p className="text-[14px] text-slate-500">{formatRut(rut)}</p>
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

        {/* LA PRIMERA PREGUNTA · 16-12-2026: uno o varios años; un formulario por año. */}
        {abierta && !listo && (
          <div className={`space-y-3 ${TARJETA}`}>
            <Campo id="anioTributario" label="¿Qué año de renta quieres declarar?" error={errores.anioTributario}
              ayuda={empresa
                ? 'Puedes marcar más de uno: llenarás un formulario por cada año. Los años que no contrataste salen bloqueados.'
                : 'Puedes marcar más de uno: llenarás un formulario por cada año.'}>
              <SelectorAnios todos={abierta.aniosTodos} permitidos={abierta.anios} envios={abierta.envios} valor={seleccion} onChange={elegirAnios} />
            </Campo>
            {seleccion.length > 1 && (
              <div className="flex flex-wrap gap-2" role="tablist" aria-label="Año que estás llenando">
                {seleccion.map((a) => (
                  <button key={a} type="button" role="tab" aria-selected={a === abierta.anio} onClick={() => { setHecho(''); irAnio(a); }}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[14px] ${a === abierta.anio ? 'border-[#199b4d] bg-[#199b4d]/10 font-semibold text-[#158240]' : 'border-slate-300 bg-white text-slate-700'}`}>
                    {abierta.envios?.[a] && <CheckCircle2 size={15} aria-hidden />} Renta {a - 1}
                  </button>
                ))}
              </div>
            )}
            {hecho && <p className="rounded-xl border border-[#199b4d]/25 bg-[#199b4d]/5 px-3 py-2 text-[14px] text-[#158240]" role="status">{hecho}</p>}
          </div>
        )}

        {listo && (
          <div className={`text-center ${TARJETA}`} role="status">
            <CheckCircle2 className="mx-auto mb-3 mt-3 h-12 w-12 text-[#199b4d]" />
            <h2 className="text-xl font-semibold">Recibimos tus respuestas</h2>
            {seleccion.length > 1 && <p className="mt-1 text-[15px] text-slate-600">{seleccion.map((a) => `Renta ${a - 1}`).join(', ')}</p>}
            <p className="mt-2 text-[15px] text-slate-600">
              {externa ? 'Te contactaremos para coordinar tu Operación Renta.' : 'Si nos falta algo para tu declaración, te escribiremos.'}
            </p>
            <button type="button" onClick={otraEmpresa} className={`my-5 ${ENLACE}`}>Responder por otra empresa</button>
          </div>
        )}

        {abierta?.anio && enviadoAt && !corregir && !listo && (
          <div className={`space-y-4 ${TARJETA}`}>
            <div>
              <h2 className="text-[17px] font-semibold">{faltaCuenta ? 'Solo nos falta la cuenta bancaria' : 'Este formulario ya fue enviado'}</h2>
              <p className="mt-1 text-[15px] text-slate-600">
                {faltaCuenta ? <>Recibimos tus respuestas el {fecha(enviadoAt)}. Agrega la cuenta <strong>de la empresa</strong> (a su nombre y con su RUT): si tu renta tiene devolución de impuestos, la plata se deposita ahí.</>
                  : <>Lo recibimos el {fecha(enviadoAt)}. No necesitas hacer nada más.</>}
              </p>
            </div>
            {faltaCuenta && <CompletarCuenta key={abierta.anio} onGuardar={guardarCuenta} />}
            {empresa?.conClave ? (
              // Entró con su clave de acceso: corrige directo, sin código.
              <button type="button" onClick={() => setCorregir(true)} className={`${ENLACE} inline-flex items-center gap-1.5`}>Corregir y enviar de nuevo</button>
            ) : !verif ? (
              <div className="space-y-2">
                <p className="text-[14px] text-slate-600">Para corregirlo te mandamos un código al correo que tenemos registrado.</p>
                <button type="button" onClick={pedirCodigo} disabled={ocupado} className={`${ENLACE} inline-flex items-center gap-1.5`}>
                  {ocupado && <Loader2 size={14} className="animate-spin" />} Corregir y enviar de nuevo
                </button>
              </div>
            ) : (
              <form onSubmit={verificarCodigo} noValidate className="space-y-3">
                <Campo id="codigo" label="Código de verificación" ayuda={`Te lo mandamos a ${verif.correo}. Revisa también la carpeta de spam.`} error={verif.error}>
                  <input id="codigo" value={verif.codigo} autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="123456"
                    onChange={(e) => setVerif((v) => ({ ...v, codigo: e.target.value.replace(/\D/g, ''), error: '' }))} className={CAMPO} />
                </Campo>
                <button type="submit" disabled={ocupado} className={BOTON}>{ocupado && <Loader2 size={17} className="animate-spin" />} Seguir</button>
                <button type="button" onClick={pedirCodigo} disabled={ocupado} className={ENLACE}>Mandar otro código</button>
              </form>
            )}
            {aviso && <p className="text-[14px] text-red-600" role="alert">{aviso}</p>}
          </div>
        )}

        {abierta?.anio && !listo && (!enviadoAt || corregir) && (
          <form onSubmit={enviar} noValidate className="space-y-5">
            {recuperado && (
              <div className="flex items-start justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-[14px] text-sky-900" role="status">
                <p>Recuperamos lo que habías escrito en este equipo. Las claves no se guardan: escríbelas de nuevo si corresponde.</p>
                <button type="button" onClick={empezarDeCero} className="shrink-0 text-[14px] underline underline-offset-2">Empezar de cero</button>
              </div>
            )}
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
              <div className="space-y-4 border-t border-slate-100 pt-4">
                <p className="text-[14px] text-slate-600">Claves del SII: escríbelas solo si cambiaron o si nunca nos las diste. Si no, déjalas en blanco.</p>
                {texto('claveEmpresa', 'Clave SII de la empresa', clave)}
                {texto('claveRepresentante', 'Clave SII del representante legal', clave)}
              </div>
            </Seccion>}

            <Seccion titulo="Socios">
              <Campo id="cantidadSocios" label="Cantidad de socios" error={errores.cantidadSocios}>
                <select id="cantidadSocios" value={f.cantidadSocios} onChange={(e) => ponerCantidad(Number(e.target.value))} className={CAMPO}>
                  {Array.from({ length: MAX_SOCIOS }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
                </select>
              </Campo>
              {siNo('repEsSocio', '¿El representante legal es socio de la empresa?')}
              {f.socios.map((s, i) => {
                const n = i + 1;
                return (
                  <div key={n} role="group" aria-label={`Socio ${n}`} className="space-y-3 rounded-xl bg-[#f7f5f0] p-4">
                    <p className="text-[14px] font-semibold">Socio {n}{i === 0 && repEsSocio ? ' (representante legal)' : ''}</p>
                    {(i > 0 || !repEsSocio) && (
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
                    <Campo id={`otrosIngresosSocio${n}-si`} label={`¿Tuvo otros ingresos en ${anioComercial}?`} error={errores[`otrosIngresosSocio${n}`] || errores[`ingresosSocio${n}`]}>
                      <div className="flex gap-2">
                        {[[true, 'Sí'], [false, 'No']].map(([v, t]) => (
                          <button key={t} id={`otrosIngresosSocio${n}-${v ? 'si' : 'no'}`} type="button" aria-pressed={s.otrosIngresos === v} onClick={() => ponerOtrosIngresos(i, v)}
                            className={`flex-1 rounded-lg border px-4 py-2.5 text-[15px] ${s.otrosIngresos === v ? 'border-[#199b4d] bg-[#199b4d]/10 font-semibold text-[#158240]' : 'border-slate-300 bg-white text-slate-700'}`}>{t}</button>
                        ))}
                      </div>
                    </Campo>
                    {s.otrosIngresos && (
                      <div className="space-y-3">
                        {(s.ingresos || []).map((g, j) => (
                          <div key={j} role="group" aria-label={`Ingreso ${j + 1} del socio ${n}`} className="rounded-lg border border-slate-200 bg-white p-3">
                            <div className="grid gap-3 sm:grid-cols-2">
                              <Campo id={`tipoIngreso${n}_${j + 1}`} label="De qué es" error={errores[`tipoIngreso${n}_${j + 1}`]}>
                                <select id={`tipoIngreso${n}_${j + 1}`} value={g.tipo || ''} onChange={(e) => ponerIngreso(i, j, 'tipo', e.target.value)} className={CAMPO}>
                                  <option value="">Elige una opción</option>
                                  {TIPOS_INGRESO.map((t) => <option key={t} value={t}>{t}</option>)}
                                </select>
                              </Campo>
                              <Campo id={`montoIngreso${n}_${j + 1}`} label={`Total en ${anioComercial}`} error={errores[`montoIngreso${n}_${j + 1}`]}>
                                <input id={`montoIngreso${n}_${j + 1}`} value={g.monto || ''} onChange={(e) => ponerIngreso(i, j, 'monto', conPuntos(e.target.value))}
                                  inputMode="numeric" placeholder="$0" autoComplete="off" className={CAMPO} />
                              </Campo>
                            </div>
                            {(s.ingresos || []).length > 1 && (
                              <button type="button" onClick={() => quitarIngreso(i, j)} className={`mt-2 ${ENLACE}`}>Quitar este ingreso</button>
                            )}
                          </div>
                        ))}
                        {(s.ingresos || []).length < MAX_INGRESOS && (
                          <button type="button" onClick={() => agregarIngreso(i)} className="text-[14px] font-medium text-[#158240] underline underline-offset-2">+ Agregar otro ingreso</button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
              {siNo('participaOtras', '¿Algún socio participa en otras empresas?')}
            </Seccion>

            <Seccion titulo="Gastos del año">
              {texto('trabajadores', 'Trabajadores con contrato', { inputMode: 'numeric', placeholder: '0', maxLength: 5 })}
              {Number(f.trabajadores) > 0 && monto('remuneraciones', 'Total pagado en remuneraciones')}
              {siNo('pagaHonorarios', '¿Pagaste boletas de honorarios?')}
              <Campo id="pagaArriendo-si" label="¿La empresa paga arriendo?" error={errores.pagaArriendo || errores.arriendos}>
                <div className="flex gap-2">
                  {[[true, 'Sí'], [false, 'No']].map(([v, t]) => (
                    <button key={t} id={`pagaArriendo-${v ? 'si' : 'no'}`} type="button" aria-pressed={f.pagaArriendo === v} onClick={() => ponerPagaArriendo(v)}
                      className={`flex-1 rounded-lg border px-4 py-2.5 text-[15px] ${f.pagaArriendo === v ? 'border-[#199b4d] bg-[#199b4d]/10 font-semibold text-[#158240]' : 'border-slate-300 bg-white text-slate-700'}`}>{t}</button>
                  ))}
                </div>
              </Campo>
              {f.pagaArriendo && (
                <div className="space-y-3">
                  {f.arriendos.map((a, j) => {
                    const n = j + 1;
                    return (
                      <div key={j} role="group" aria-label={`Arriendo ${n}`} className="space-y-3 rounded-xl bg-[#f7f5f0] p-4">
                        {f.arriendos.length > 1 && <p className="text-[14px] font-semibold">Propiedad {n}</p>}
                        <Campo id={`arriendo${n}`} label={`Total pagado en ${anioComercial}`} error={errores[`arriendo${n}`]}>
                          <input id={`arriendo${n}`} value={a.monto || ''} onChange={(e) => ponerArriendo(j, 'monto', conPuntos(e.target.value))}
                            inputMode="numeric" placeholder="$0" autoComplete="off" className={CAMPO} />
                        </Campo>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <Campo id={`rolPropiedad${n}`} label="ROL de la propiedad" error={errores[`rolPropiedad${n}`]}>
                            <input id={`rolPropiedad${n}`} value={a.rol || ''} onChange={(e) => ponerArriendo(j, 'rol', e.target.value)}
                              placeholder="1234-56" maxLength={40} autoComplete="off" className={CAMPO} />
                          </Campo>
                          <Campo id={`rutPropietario${n}`} label="RUT del propietario" error={errores[`rutPropietario${n}`]}>
                            <input id={`rutPropietario${n}`} value={a.rutPropietario || ''} onChange={(e) => ponerArriendo(j, 'rutPropietario', e.target.value)}
                              placeholder="12.345.678-5" maxLength={14} autoComplete="off" className={CAMPO} />
                          </Campo>
                        </div>
                        {f.arriendos.length > 1 && (
                          <button type="button" onClick={() => quitarArriendo(j)} className={ENLACE}>Quitar este arriendo</button>
                        )}
                      </div>
                    );
                  })}
                  {f.arriendos.length < MAX_ARRIENDOS && (
                    <button type="button" onClick={agregarArriendo} className="text-[14px] font-medium text-[#158240] underline underline-offset-2">+ Agregar otro arriendo</button>
                  )}
                </div>
              )}
              {monto('gastosNoFacturados', 'Gastos sin factura', 'Gastos de la empresa que pagaste sin recibir factura. Si no hubo, pon 0.')}
            </Seccion>

            <Seccion titulo="Cuenta de la empresa para la devolución de impuestos">
              <p className="text-[14px] leading-relaxed text-slate-600">
                Si tu renta tiene devolución de impuestos, la plata se transfiere a esta cuenta. Tiene que ser <strong>de la empresa</strong> (a su nombre y con su RUT), no la personal de un socio.
              </p>
              {opciones('banco', 'Banco', BANCOS)}
              {opciones('tipoCuenta', 'Tipo de cuenta', TIPOS_CUENTA)}
              {texto('numeroCuenta', 'Número de cuenta', { inputMode: 'numeric', placeholder: '12345678', maxLength: 30 })}
            </Seccion>

            {aviso && (aviso !== FALTAN || Object.keys(errores).length > 0) && <p className="text-[14px] text-red-600" role="alert">{aviso}</p>}
            <button type="submit" disabled={ocupado} className={BOTON}>{ocupado && <Loader2 size={17} className="animate-spin" />} Enviar respuestas</button>
          </form>
        )}
        {/* Espacio para que el botón del asistente no tape «Enviar respuestas». */}
        <div className="h-16" aria-hidden />
      </main>
      <ChatRenta anio={abierta?.anio || null} />
    </div>
  );
}
