// OFICINA VIRTUAL · LA SOLICITUD DEL CLIENTE · 20-10-2026
// ----------------------------------------------------------------------------
// Una sola página que muestra el paso según el estado (src/lib/ovSolicitud.js ·
// pasoDelCliente): pago → datos → contrato → firma → entregado. Si se recarga,
// vuelve al paso correcto: el estado lo dice el servidor, no la pantalla.
// El acceso es el token del enlace (va en la URL): la página no manda la URL
// como «referrer» a nadie.
// ============================================================================
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams, Link } from 'react-router-dom';
import { Loader2, CheckCircle2, Clock, XCircle, FileText, ExternalLink, AlertTriangle, ShieldCheck, Mail, RotateCcw } from 'lucide-react';
import OvMarco, { pesos, BOTON, BOTON_SECUNDARIO, CAMPO, Pasos } from './OvMarco';
import FormularioDatosOv from './FormularioDatosOv';
import LecturaContrato, { puedeLeerse } from './LecturaContrato';
import { ovPublico } from '@/services/ovApi';
import { nombreArchivoContrato, nombreDelCliente } from '@/lib/ovNombreArchivo';
import { fechaEnPalabras, validarDevolucion, TIPOS_CUENTA } from '@/lib/ovSolicitud';
import { guardarSolicitud, origenGuardado } from './sesionOv';
import { informarCompraMeta } from '@/lib/metaPixel';

const Tarjeta = ({ children }) => <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">{children}</div>;
const Aviso = ({ tono = 'amber', children }) => (
  <p className={`flex gap-2 rounded-lg px-3 py-2 text-[13px] ${tono === 'verde' ? 'bg-[#1fa34a]/10 text-[#145c2c]' : 'bg-amber-50 text-amber-900'}`} role="status">
    {tono === 'verde' ? <CheckCircle2 size={16} className="mt-0.5 shrink-0" /> : <AlertTriangle size={16} className="mt-0.5 shrink-0" />}<span>{children}</span>
  </p>
);

export default function SolicitudOficinaVirtual() {
  const { token } = useParams();
  const [params] = useSearchParams();
  const [s, setS] = useState(null);
  const [error, setError] = useState('');
  const [corrigiendo, setCorrigiendo] = useState(false);
  const [devolviendo, setDevolviendo] = useState(false);

  // El enlace lleva el acceso: que no viaje como «referrer» a otros sitios.
  useEffect(() => {
    const m = document.createElement('meta'); m.name = 'referrer'; m.content = 'no-referrer';
    document.head.appendChild(m);
    return () => m.remove();
  }, []);

  const cargar = useCallback(async () => {
    try {
      const r = await ovPublico.ver(token);
      setS(r.solicitud); setError('');
      guardarSolicitud(token, r.solicitud.correo);
    } catch (e) { setError(e.message); }
  }, [token]);
  useEffect(() => { cargar(); }, [cargar]);

  // Vuelve de Flow: el aviso de Flow puede tardar unos segundos. Se pregunta
  // cada 5 s durante un minuto mientras siga en el paso de pago.
  const intentos = useRef(0);
  useEffect(() => {
    if (!s || s.paso !== 'pago' || !params.get('pago')) return undefined;
    if (intentos.current >= 12) return undefined;
    const id = setTimeout(() => { intentos.current++; cargar(); }, 5000);
    return () => clearTimeout(id);
  }, [s, params, cargar]);

  // Meta: la compra se informa cuando el servidor ya la dio por pagada (no al
  // volver de Flow, que puede ser un rechazo). Una vez por solicitud.
  useEffect(() => {
    if (s && !s.prueba && ['datos', 'contrato', 'firma', 'entregado'].includes(s.paso)) {
      informarCompraMeta({ codigo: s.codigo, monto: s.monto, plan: s.plan?.id });
    }
  }, [s]);

  if (error && !s) {
    return (
      <OvMarco token={token}>
        <div className="mx-auto max-w-lg px-4 py-12"><Tarjeta>
          <XCircle className="h-10 w-10 text-slate-400" />
          <h1 className="mt-3 text-[20px] font-bold">No encontramos esa solicitud</h1>
          <p className="mt-2 text-[14px] text-slate-600">Revisa que el enlace esté completo (es el del correo «Recibimos tu pago»). Si no lo tienes, escríbenos.</p>
          <Link to="/oficina-virtual" className={`${BOTON_SECUNDARIO} mt-5`}>Ir al inicio</Link>
        </Tarjeta></div>
      </OvMarco>
    );
  }
  if (!s) return <OvMarco token={token}><div className="flex justify-center py-24"><Loader2 className="h-7 w-7 animate-spin text-slate-400" /></div></OvMarco>;

  const paso = corrigiendo ? 'datos' : s.paso;
  return (
    <OvMarco token={token} mostrarContratar={false}>
      <div className="mx-auto max-w-2xl px-4 py-8 sm:py-10">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <Pasos actual={['devolucion', 'rechazada'].includes(paso) ? 'pago' : paso} />
          <span className="text-[12px] text-slate-500">Solicitud {s.codigo}{s.plan ? ` · Plan ${s.plan.nombre.toLowerCase()}` : ''}</span>
        </div>
        {paso === 'pago' && <PasoPago s={s} token={token} recargar={cargar} volvioDeFlow={Boolean(params.get('pago'))} />}
        {paso === 'datos' && (
          <Tarjeta>
            <h1 className="text-[20px] font-bold">Datos para el contrato</h1>
            <p className="mb-5 mt-1 text-[14px] text-slate-600">Con estos datos armamos tu contrato. Lo revisas antes de aceptarlo.</p>
            <PasoDatos s={s} token={token} alTerminar={(n) => { setS(n); setCorrigiendo(false); window.scrollTo(0, 0); }} onCancelar={corrigiendo ? () => setCorrigiendo(false) : null} />
          </Tarjeta>
        )}
        {paso === 'contrato' && <PasoContrato s={s} token={token} setS={setS} corregir={() => { setCorrigiendo(true); window.scrollTo(0, 0); }} />}
        {paso === 'firma' && <PasoFirma s={s} token={token} />}
        {paso === 'entregado' && <PasoEntregado s={s} token={token} />}
        {paso === 'devolucion' && <PasoDevolucion s={s} />}
        {paso === 'rechazada' && (
          <Tarjeta>
            <h1 className="text-[20px] font-bold">Tu solicitud no siguió</h1>
            <p className="mt-2 text-[14px] text-slate-600">Simple Pyme no pudo continuar con esta solicitud. Si pagaste, te devolveremos el dinero; te escribiremos al correo {s.correo}.</p>
          </Tarjeta>
        )}

        {s.puedeDevolucion && !corrigiendo && (
          <div className="mt-6 text-center">
            {devolviendo
              ? <FormDevolucion token={token} alTerminar={(n) => { setS(n); setDevolviendo(false); window.scrollTo(0, 0); }} cancelar={() => setDevolviendo(false)} />
              : <button type="button" onClick={() => setDevolviendo(true)} className="text-[13px] text-slate-500 underline-offset-2 hover:underline">¿No vas a continuar? Solicita tu devolución</button>}
          </div>
        )}
      </div>
    </OvMarco>
  );
}

function PasoPago({ s, token, recargar, volvioDeFlow }) {
  const [revisando, setRevisando] = useState(false);
  const [reintentando, setReintentando] = useState(false);
  const [msg, setMsg] = useState('');
  const verificar = async () => {
    setRevisando(true); setMsg('');
    try { await ovPublico.verificarPago(token); await recargar(); setMsg('Todavía no tenemos la confirmación. Si pagaste por transferencia, puede tardar unos minutos.'); }
    catch (e) { setMsg(e.message); } finally { setRevisando(false); }
  };
  const reintentar = async () => {
    setReintentando(true); setMsg('');
    try {
      const r = await ovPublico.crear({ correo: s.correo, utm: origenGuardado() || {}, tokenPrevio: token });
      guardarSolicitud(r.token, s.correo);
      window.location.assign(r.urlPago);
    } catch (e) { setMsg(e.message); setReintentando(false); }
  };
  const rechazado = s.estado === 'pago_rechazado';
  return (
    <Tarjeta>
      {rechazado ? <XCircle className="h-10 w-10 text-rose-500" /> : <Clock className="h-10 w-10 text-amber-500" />}
      <h1 className="mt-3 text-[20px] font-bold">{rechazado ? 'El pago no se completó' : volvioDeFlow ? 'Estamos confirmando tu pago' : 'Falta el pago'}</h1>
      <p className="mt-2 text-[14px] text-slate-600">
        {rechazado ? 'El medio de pago lo rechazó o se canceló. Puedes intentarlo de nuevo: tu solicitud se mantiene.'
          : volvioDeFlow ? 'Flow nos avisa en unos segundos. Esta página se actualiza sola.'
            : `Para seguir, paga ${pesos(s.monto)} con Flow.`}
      </p>
      {msg && <div className="mt-3"><Aviso>{msg}</Aviso></div>}
      <div className="mt-5 flex flex-col gap-2 sm:flex-row">
        {rechazado || !s.urlPago
          ? <button type="button" onClick={reintentar} disabled={reintentando} className={BOTON}>{reintentando && <Loader2 size={18} className="animate-spin" />} {rechazado ? 'Intentar de nuevo' : `Pagar ${pesos(s.monto)} con Flow`}</button>
          : <a href={s.urlPago} className={BOTON}>Pagar {pesos(s.monto)} con Flow</a>}
        {!rechazado && <button type="button" onClick={verificar} disabled={revisando} className={BOTON_SECUNDARIO}>{revisando && <Loader2 size={16} className="animate-spin" />} Ya pagué, revisar</button>}
      </div>
    </Tarjeta>
  );
}

function PasoDatos({ s, token, alTerminar, onCancelar }) {
  const [enviando, setEnviando] = useState(false);
  const [errores, setErrores] = useState(null);
  const [msg, setMsg] = useState('');
  const enviar = async (d) => {
    setEnviando(true); setMsg(''); setErrores(null);
    try { const r = await ovPublico.datos(token, d); alTerminar(r.solicitud); }
    catch (e) { setErrores(e.datos?.errores || null); setMsg(e.message); setEnviando(false); }
  };
  return (
    <>
      {msg && <div className="mb-4"><Aviso>{msg}</Aviso></div>}
      <FormularioDatosOv inicial={s.datos || (s.contacto ? { repNombre: s.contacto.nombre || '', repTelefono: s.contacto.telefono || '' } : null)} correoPago={s.correo} onEnviar={enviar} onCancelar={onCancelar} enviando={enviando} erroresServidor={errores} />
    </>
  );
}

function PasoContrato({ s, token, setS, corregir }) {
  const [url, setUrl] = useState(null);
  const [blob, setBlob] = useState(null);
  const [acepto, setAcepto] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [msg, setMsg] = useState({ t: '', tono: 'amber' });
  const sha = s.borrador?.sha256;

  useEffect(() => {
    let vivo = true; let u = null;
    ovPublico.contratoPdf(token).then((b) => { if (!vivo) return; u = URL.createObjectURL(b); setBlob(b); setUrl(u); }).catch(() => setMsg({ t: 'No pudimos mostrar el contrato. Ábrelo con el botón de abajo o recarga la página.', tono: 'amber' }));
    return () => { vivo = false; if (u) URL.revokeObjectURL(u); };
  }, [token, sha]);

  const aceptar = async () => {
    setEnviando(true); setMsg({ t: '' });
    try {
      const r = await ovPublico.aceptar(token, sha);
      setS(r.solicitud); setAcepto(false);
      if (r.regenerado) setMsg({ t: 'Actualizamos la fecha del contrato a hoy. Revísalo de nuevo y acéptalo.', tono: 'amber' });
      window.scrollTo(0, 0);
    } catch (e) {
      setMsg({ t: e.message, tono: 'amber' });
      if (e.datos?.cambio) { const r = await ovPublico.ver(token).catch(() => null); if (r) setS(r.solicitud); }
    } finally { setEnviando(false); }
  };
  const d = s.datos || {};
  return (
    <Tarjeta>
      <h1 className="text-[20px] font-bold">Revisa tu contrato</h1>
      <p className="mt-1 text-[14px] text-slate-600">
        Vigencia del {fechaEnPalabras(s.contrato?.inicio)} al {fechaEnPalabras(s.contrato?.fin)}. Si algo no está bien, corrígelo antes de aceptar.
      </p>
      {msg.t && <div className="mt-3"><Aviso tono={msg.tono}>{msg.t}</Aviso></div>}
      <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
        {puedeLeerse(s) ? <LecturaContrato s={s} />
          : url ? <iframe title="Vista previa del contrato" src={url} className="h-[60dvh] w-full border-0 bg-white" />
            : <div className="flex h-40 items-center justify-center"><Loader2 className="animate-spin text-slate-400" /></div>}
      </div>
      <div className="mt-2 flex flex-wrap gap-3 text-[13px]">
        {blob && <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[#15803f] hover:underline"><ExternalLink size={14} /> Abrir el PDF</a>}
        {blob && <a href={url} download={nombreArchivoContrato({ codigo: s.codigo, cliente: nombreDelCliente(d) })} className="inline-flex items-center gap-1 text-[#15803f] hover:underline"><FileText size={14} /> Descargar</a>}
      </div>
      <dl className="mt-4 grid gap-x-4 gap-y-1 rounded-xl bg-slate-50 p-4 text-[13px] sm:grid-cols-2">
        <div><dt className="text-slate-500">{d.tipoCliente === 'persona' ? 'Nombre' : 'Razón social'}</dt><dd className="font-medium">{d.razonSocial}</dd></div>
        <div><dt className="text-slate-500">RUT</dt><dd className="font-medium tabular-nums">{d.rutEmpresa}</dd></div>
        {d.tipoCliente !== 'persona' && <div><dt className="text-slate-500">Representante</dt><dd className="font-medium">{d.repNombre} · {d.repRut}</dd></div>}
        <div><dt className="text-slate-500">Domicilio</dt><dd className="font-medium">{d.repDireccion}, {d.repComuna}</dd></div>
        <div className="sm:col-span-2"><dt className="text-slate-500">{(d.actividades || []).length > 1 ? 'Giros' : 'Giro'}</dt>
          <dd className="font-medium">{(d.actividades?.length ? d.actividades : [{ codigo: d.codigoActividad, glosa: d.giro }]).map((a) => <span key={a.codigo} className="block">{a.codigo} · {a.glosa}</span>)}</dd></div>
        <div><dt className="text-slate-500">Correo</dt><dd className="font-medium break-all">{d.repCorreo}</dd></div>
      </dl>
      <label className="mt-5 flex cursor-pointer items-start gap-2.5 text-[14px]">
        <input type="checkbox" checked={acepto} onChange={(e) => setAcepto(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[#1fa34a]" />
        <span>Leí el contrato y acepto sus condiciones.</span>
      </label>
      <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
        <button type="button" onClick={corregir} className={BOTON_SECUNDARIO}>Corregir datos</button>
        <button type="button" onClick={aceptar} disabled={!acepto || enviando || !sha} className={BOTON}>{enviando && <Loader2 size={18} className="animate-spin" />} Aceptar contrato</button>
      </div>
    </Tarjeta>
  );
}

// UN ENLACE, NO UN BOTÓN QUE DESCARGA Y DESPUÉS ABRE (22-10-2026). Abrir la
// ventana después de esperar la descarga deja de ser «un clic del usuario» y el
// navegador la bloquea: el botón quedaba girando y no pasaba nada.
function BotonPdf({ token, codigo, texto }) {
  return (
    <a href={ovPublico.urlContratoPdf(token)} target="_blank" rel="noopener noreferrer" className={BOTON_SECUNDARIO} aria-label={`${texto} (${codigo})`}>
      <FileText size={16} /> {texto}
    </a>
  );
}

function PasoFirma({ s, token }) {
  const enviado = s.migrupEstado === 'enviado' || s.estado === 'en_firma';
  const lineas = [
    { hecho: true, t: 'Aceptaste el contrato', d: s.aceptadoAt ? new Date(s.aceptadoAt).toLocaleString('es-CL', { dateStyle: 'long', timeStyle: 'short' }) : '' },
    { hecho: enviado, t: 'Te enviamos el contrato a firma por MiGrup', d: enviado ? 'Revisa tu correo: el mensaje viene de MiGrup.' : 'Lo preparamos dentro del próximo día hábil.' },
    { hecho: false, t: 'Firman las dos partes', d: 'Tú y Matías Olivos por Simple Pyme. El orden da igual.' },
    { hecho: false, t: 'Te llega el contrato firmado', d: 'Con los anexos, al correo del contrato.' },
  ];
  return (
    <Tarjeta>
      <ShieldCheck className="h-10 w-10 text-[#15803f]" />
      <h1 className="mt-3 text-[20px] font-bold">Ahora, la firma</h1>
      <p className="mt-1 text-[14px] text-slate-600">Firmas electrónicamente en MiGrup. La firma está incluida en el precio y nunca te pediremos claves.</p>
      <ol className="mt-5 space-y-3">
        {lineas.map((l, i) => (
          <li key={i} className="flex gap-3">
            <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] ${l.hecho ? 'bg-[#15803f] text-white' : 'border border-slate-300 text-slate-400'}`}>{l.hecho ? '✓' : i + 1}</span>
            <span><span className="block text-[14px] font-medium">{l.t}</span>{l.d && <span className="block text-[13px] text-slate-500">{l.d}</span>}</span>
          </li>
        ))}
      </ol>
      {s.estado === 'error' && <div className="mt-4"><Aviso>Tu contrato ya está firmado. Estamos reenviando el correo con el contrato y los anexos.</Aviso></div>}
      <div className="mt-5"><BotonPdf token={token} codigo={s.codigo} texto="Ver el contrato aceptado" /></div>
      <p className="mt-4 flex items-center gap-1.5 text-[12px] text-slate-500"><Mail size={13} /> ¿No te llegó el correo de MiGrup? Revisa spam o promociones, o pregúntale al chat.</p>
    </Tarjeta>
  );
}

function PasoEntregado({ s, token }) {
  return (
    <Tarjeta>
      <CheckCircle2 className="h-10 w-10 text-[#15803f]" />
      <h1 className="mt-3 text-[20px] font-bold">Tu contrato está firmado</h1>
      <p className="mt-1 text-[14px] text-slate-600">Te enviamos el contrato firmado y sus anexos a tu correo.</p>
      <dl className="mt-4 space-y-1 rounded-xl bg-slate-50 p-4 text-[14px]">
        <div className="flex justify-between gap-3"><dt className="text-slate-500">Dirección</dt><dd className="text-right font-medium">Padre Mariano 103, of. 201, Providencia</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-slate-500">Inicio</dt><dd className="font-medium">{fechaEnPalabras(s.contrato?.inicio)}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-slate-500">Último día</dt><dd className="font-medium">{fechaEnPalabras(s.contrato?.fin)}</dd></div>
      </dl>
      <div className="mt-5"><BotonPdf token={token} codigo={s.codigo} texto="Descargar el contrato firmado" /></div>
    </Tarjeta>
  );
}

function PasoDevolucion({ s }) {
  const hecha = s.estado === 'devuelta';
  return (
    <Tarjeta>
      <RotateCcw className="h-10 w-10 text-slate-400" />
      <h1 className="mt-3 text-[20px] font-bold">{hecha ? 'Te devolvimos el dinero' : 'Recibimos tu solicitud de devolución'}</h1>
      <p className="mt-2 text-[14px] text-slate-600">
        {hecha ? 'La devolución ya está hecha. Si no la ves en tu cuenta en un par de días, escríbenos.'
          : `Te devolveremos ${pesos(s.monto)} en un plazo de 10 días hábiles a la cuenta que indicaste.`}
      </p>
    </Tarjeta>
  );
}

function FormDevolucion({ token, alTerminar, cancelar }) {
  const [d, setD] = useState({ banco: '', tipoCuenta: '', numero: '', titular: '', rutTitular: '' });
  const [tocado, setTocado] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [msg, setMsg] = useState('');
  const v = validarDevolucion(d);
  const e = tocado ? v.errores : {};
  const set = (k) => (x) => setD((p) => ({ ...p, [k]: x.target.value }));
  const enviar = async (ev) => {
    ev.preventDefault(); setTocado(true);
    if (!v.ok) return;
    setEnviando(true); setMsg('');
    try { const r = await ovPublico.devolucion(token, d); alTerminar(r.solicitud); }
    catch (er) { setMsg(er.message); setEnviando(false); }
  };
  return (
    <form onSubmit={enviar} noValidate className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-5 text-left shadow-sm">
      <h2 className="text-[16px] font-semibold">Solicitar la devolución</h2>
      <p className="mt-1 text-[13px] text-slate-600">Te devolvemos el pago en 10 días hábiles. Indica la cuenta donde quieres recibirlo.</p>
      {msg && <div className="mt-3"><Aviso>{msg}</Aviso></div>}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-[13px]">Banco<input className={`${CAMPO} mt-1`} value={d.banco} onChange={set('banco')} />{e.banco && <span className="text-[12px] text-rose-700">{e.banco}</span>}</label>
        <label className="text-[13px]">Tipo de cuenta
          <select className={`${CAMPO} mt-1`} value={d.tipoCuenta} onChange={set('tipoCuenta')}>
            <option value="">Elige</option>
            {TIPOS_CUENTA.map((t) => <option key={t} value={t}>{{ corriente: 'Cuenta corriente', vista: 'Cuenta vista', ahorro: 'Cuenta de ahorro', rut: 'CuentaRUT' }[t]}</option>)}
          </select>{e.tipoCuenta && <span className="text-[12px] text-rose-700">{e.tipoCuenta}</span>}
        </label>
        <label className="text-[13px]">Número de cuenta<input className={`${CAMPO} mt-1`} value={d.numero} onChange={set('numero')} inputMode="numeric" />{e.numero && <span className="text-[12px] text-rose-700">{e.numero}</span>}</label>
        <label className="text-[13px]">RUT del titular<input className={`${CAMPO} mt-1`} value={d.rutTitular} onChange={set('rutTitular')} />{e.rutTitular && <span className="text-[12px] text-rose-700">{e.rutTitular}</span>}</label>
        <label className="text-[13px] sm:col-span-2">Nombre del titular<input className={`${CAMPO} mt-1`} value={d.titular} onChange={set('titular')} />{e.titular && <span className="text-[12px] text-rose-700">{e.titular}</span>}</label>
      </div>
      <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" onClick={cancelar} className={BOTON_SECUNDARIO}>Mejor sigo con la contratación</button>
        <button type="submit" disabled={enviando} className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#2f3a40] px-4 py-2.5 text-[14px] font-semibold text-white disabled:opacity-50">
          {enviando && <Loader2 size={16} className="animate-spin" />} Solicitar devolución
        </button>
      </div>
    </form>
  );
}
