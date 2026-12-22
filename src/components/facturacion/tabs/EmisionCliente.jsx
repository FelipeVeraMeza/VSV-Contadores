// ============================================================================
// FACTURACIÓN › EMITIR DTE, PARA UNA CUENTA DE CLIENTE.
// ----------------------------------------------------------------------------
// Emitir es un documento tributario REAL a nombre de la empresa del cliente,
// con sus claves del SII. Por eso hay un paso de revisión antes de mandar, y
// mientras el robot trabaja se muestra en qué paso va: tarda uno o dos minutos
// y sin eso parece colgado.
//
// Primera versión: solo factura afecta (33), una línea de detalle. El modal de
// la oficina (FacturaElectronicaModal) no sirve acá: está atado al Cobro del
// Mes, a los planes y a «ya pagada», que son cosas de Simple Pyme.
//
// El RUT es lo único que identifica al receptor, y un dígito mal puesto que
// igual cuadre con el verificador le factura a otra empresa. Por eso (28-10):
// el nombre se busca en SUS libros mientras escribe, la revisión dice A QUIÉN
// y no solo el número, y sus clientes de siempre se eligen con un clic.
// ============================================================================
import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, FileText, CheckCircle2, AlertTriangle, KeyRound, X, Repeat, UserCheck, UserPlus } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { emitirFacturaPortalApi, getProgresoPortalApi, getReceptoresPortalApi } from '@/services/portalService';
import { getCredencialGlobalApi } from '@/services/siiService';
import { clp } from '@/lib/montosCobro';
import { validateRut, formatRut } from '@/lib/rut';

const soloDigitos = (s) => String(s || '').replace(/\D/g, '');

const FORM_VACIO = { rutReceptor: '', detalle: '', descripcion: '', montoNeto: '' };

function Campo({ etiqueta, ayuda, error, children }) {
  return (
    <label className="block">
      <span className="text-xs font-bold text-slate-700">{etiqueta}</span>
      <div className="mt-1">{children}</div>
      {error ? <span className="mt-1 block text-xs text-red-600">{error}</span>
             : ayuda ? <span className="mt-1 block text-xs text-slate-400">{ayuda}</span> : null}
    </label>
  );
}

const claseInput = 'w-full rounded-lg border border-[#e5ddd0] bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-[#199b4d] focus:ring-2 focus:ring-[#199b4d]/20';

// Un total sobre esto se marca en la revisión: el error típico es un cero de más.
const TOTAL_ALTO = 10_000_000;
const fechaCorta = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('-') : '');

/** Datos → Revisar → Emitir. Dice dónde está y cuánto falta. */
function Pasos({ actual }) {
  const pasos = ['Datos', 'Revisar', 'Emitir'];
  return (
    <ol className="mb-5 flex items-center gap-2 text-xs font-semibold" aria-label="Pasos para emitir">
      {pasos.map((p, i) => (
        <li key={p} className="flex items-center gap-2" aria-current={i === actual ? 'step' : undefined}>
          <span className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${
            i < actual ? 'bg-emerald-600 text-white' : i === actual ? 'bg-emerald-50 text-emerald-600 ring-2 ring-[#199b4d]' : 'bg-slate-100 text-slate-400'}`}>
            {i < actual ? '✓' : i + 1}
          </span>
          <span className={i === actual ? 'text-slate-900' : 'text-slate-400'}>{p}</span>
          {i < pasos.length - 1 && <span className="mx-1 h-px w-6 bg-[#e5ddd0] sm:w-10" aria-hidden="true" />}
        </li>
      ))}
    </ol>
  );
}

function NuevaFactura({ empresa, onCerrar, onEmitida, onOtra }) {
  const { user } = useAuth();
  const [form, setForm] = useState(FORM_VACIO);
  const [revisando, setRevisando] = useState(false);
  const [emitiendo, setEmitiendo] = useState(false);
  const [paso, setPaso] = useState('');
  const [resultado, setResultado] = useState(null);   // { ok, ... }
  const sondeo = useRef(null);
  const [frecuentes, setFrecuentes] = useState([]);
  // Lo que sus libros dicen del RUT escrito: { rut, nombre, fuente, ultima } o null.
  const [receptor, setReceptor] = useState(null);
  const [buscando, setBuscando] = useState(false);

  // Sus clientes recientes, una vez por empresa.
  useEffect(() => {
    if (!user?.sessionId || !empresa?.id) return;
    getReceptoresPortalApi(user.sessionId, empresa.id)
      .then(r => r.json()).then(d => setFrecuentes(d.frecuentes || [])).catch(() => {});
  }, [user?.sessionId, empresa?.id]);

  // El nombre, apenas el RUT es válido. Con una pausa corta: no se pregunta
  // por cada tecla, y si cambia antes de responder se descarta la respuesta.
  useEffect(() => {
    setReceptor(null);
    if (!validateRut(form.rutReceptor)) return;
    let vigente = true;
    const t = setTimeout(async () => {
      setBuscando(true);
      try {
        const r = await getReceptoresPortalApi(user.sessionId, empresa.id, form.rutReceptor);
        const d = await r.json();
        if (vigente && r.ok) setReceptor(d);
      } catch { /* sin nombre se puede emitir igual: el SII lo pone */ }
      finally { if (vigente) setBuscando(false); }
    }, 350);
    return () => { vigente = false; clearTimeout(t); };
  }, [form.rutReceptor, user?.sessionId, empresa?.id]);

  // Cerrar la pestaña a mitad de una emisión deja la duda de si salió.
  useEffect(() => {
    if (!emitiendo) return;
    const avisar = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', avisar);
    return () => window.removeEventListener('beforeunload', avisar);
  }, [emitiendo]);

  const repetirUltima = () => {
    const u = receptor?.ultima;
    if (!u) return;
    setForm(f => ({
      ...f,
      detalle: u.detalle || f.detalle,
      descripcion: u.descripcion && u.descripcion !== u.detalle ? u.descripcion : f.descripcion,
      montoNeto: String(u.neto || ''),
    }));
  };

  const neto = Number(soloDigitos(form.montoNeto)) || 0;
  const iva = Math.round(neto * 0.19);
  const errores = {
    rutReceptor: form.rutReceptor && !validateRut(form.rutReceptor) ? 'RUT no válido. Revisa el dígito verificador.' : null,
    detalle: form.detalle.length > 80 ? 'Máximo 80 caracteres.' : null,
  };
  const completo = validateRut(form.rutReceptor) && form.detalle.trim() && !errores.detalle && neto > 0;

  const poner = (campo) => (e) => setForm(f => ({ ...f, [campo]: e.target.value }));

  useEffect(() => () => clearInterval(sondeo.current), []);

  const emitir = async () => {
    setEmitiendo(true); setPaso('Iniciando…');
    sondeo.current = setInterval(async () => {
      try {
        const r = await getProgresoPortalApi(user.sessionId);
        const p = await r.json();
        if (p.activo && p.paso) setPaso(p.paso);
      } catch { /* el sondeo es accesorio */ }
    }, 2500);
    try {
      const res = await emitirFacturaPortalApi(user.sessionId, empresa.id, {
        rutReceptor: form.rutReceptor, detalle: form.detalle.trim(),
        descripcion: form.descripcion.trim(), montoNeto: neto,
      });
      const d = await res.json();
      setResultado(res.ok && d.success !== false ? { ok: true, ...d } : { ok: false, ...d });
      if (res.ok && d.success !== false) onEmitida();
    } catch {
      setResultado({ ok: false, message: 'Se cortó la conexión mientras se emitía. Revisa tu historial o el SII antes de volver a intentarlo.' });
    } finally {
      clearInterval(sondeo.current);
      setEmitiendo(false);
    }
  };

  // ── Resultado ──
  if (resultado) {
    return (
      <div className="rounded-2xl border border-[#efe8dd] bg-white p-6 shadow-sm">
        {resultado.ok ? (
          <div className="text-center">
            <CheckCircle2 className="mx-auto mb-2 h-10 w-10 text-emerald-600" />
            <h3 className="text-lg font-bold text-slate-900">Factura N° {resultado.folio} emitida</h3>
            <p className="mt-1 text-sm text-slate-600">
              {resultado.receptor ? `A ${resultado.receptor}` : `A ${formatRut(form.rutReceptor)}`} por {clp(resultado.total)} (neto {clp(resultado.neto)} + IVA {clp(resultado.iva)}).
            </p>
            <p className="mt-1 text-xs text-slate-400">El PDF y el envío al cliente quedan en el portal del SII.</p>
            {resultado.aviso && <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{resultado.aviso}</p>}
          </div>
        ) : (
          <div className="text-center">
            <AlertTriangle className="mx-auto mb-2 h-10 w-10 text-amber-500" />
            <h3 className="text-lg font-bold text-slate-900">{resultado.enviadoAlSii ? 'Revisa en el SII antes de reintentar' : 'No se emitió la factura'}</h3>
            <p className="mt-1 text-sm text-slate-600">{resultado.message || 'Ocurrió un error.'}</p>
          </div>
        )}
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          {!resultado.ok && !resultado.enviadoAlSii && (
            <button onClick={() => setResultado(null)} className="rounded-lg border border-[#e5ddd0] px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50">Volver al formulario</button>
          )}
          {(resultado.ok || resultado.enviadoAlSii) && (
            <Link to="/facturacion?sub=documentos" className="rounded-lg border border-[#e5ddd0] px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50">Ver en mis documentos</Link>
          )}
          {resultado.ok
            ? <button onClick={onOtra} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700">Emitir otra</button>
            : <button onClick={onCerrar} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700">Listo</button>}
        </div>
      </div>
    );
  }

  // ── Emitiendo ──
  if (emitiendo) {
    return (
      <div className="rounded-2xl border border-[#efe8dd] bg-white p-8 text-center shadow-sm" role="status">
        <div className="flex justify-center"><Pasos actual={2} /></div>
        <Loader2 className="mx-auto mb-3 h-9 w-9 animate-spin text-emerald-600" />
        <h3 className="text-base font-bold text-slate-900">Emitiendo en el SII…</h3>
        <p className="mt-1 text-sm text-slate-500">{paso}</p>
        <p className="mt-3 text-xs text-slate-400">Puede tardar uno o dos minutos. No cierres esta página.</p>
      </div>
    );
  }

  // ── Revisión ──
  if (revisando) {
    return (
      <div className="rounded-2xl border border-[#efe8dd] bg-white p-6 shadow-sm">
        <Pasos actual={1} />
        <h3 className="text-base font-bold text-slate-900">Revisa antes de emitir</h3>
        <p className="mt-1 text-xs text-slate-500">Es un documento tributario real ante el SII. Una vez emitida solo se anula con una nota de crédito.</p>
        {receptor?.nombre ? (
          <p className="mt-3 flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
            <UserCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Le facturas a <b>{receptor.nombre}</b>{receptor.fuente === 'compras' ? ' (la tienes como proveedor)' : ''}.</span>
          </p>
        ) : (
          <p className="mt-3 flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <UserPlus className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Cliente nuevo: no aparece en tus documentos. Revisa bien el RUT; el SII pondrá su nombre al emitir.</span>
          </p>
        )}
        {neto + iva > TOTAL_ALTO && (
          <p className="mt-2 flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900" role="alert">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>El total supera {clp(TOTAL_ALTO)}. Confirma que no sobra un cero.</span>
          </p>
        )}
        <dl className="mt-4 divide-y divide-[#f4eee3] rounded-xl border border-[#efe8dd] text-sm">
          {[
            ['Emite', empresa.razonSocial],
            ['Cliente', receptor?.nombre ? `${receptor.nombre} · ${formatRut(form.rutReceptor)}` : formatRut(form.rutReceptor)],
            ['Detalle', form.detalle],
            ...(form.descripcion.trim() ? [['Descripción', form.descripcion.trim()]] : []),
            ['Neto', clp(neto)],
            ['IVA (19%)', clp(iva)],
            ['Total', clp(neto + iva)],
          ].map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4 px-4 py-2">
              <dt className="text-slate-500">{k}</dt>
              <dd className={`text-right ${k === 'Total' ? 'font-bold text-slate-900' : 'text-slate-800'}`}>{v}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={() => setRevisando(false)} className="rounded-lg border border-[#e5ddd0] px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50">Corregir</button>
          <button onClick={emitir} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700">Emitir factura</button>
        </div>
      </div>
    );
  }

  // ── Formulario ──
  return (
    <div className="rounded-2xl border border-[#efe8dd] bg-white p-6 shadow-sm">
      <Pasos actual={0} />
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">Nueva factura afecta</h3>
          <p className="text-xs text-slate-500">Se emite a nombre de {empresa.razonSocial}.</p>
        </div>
        <button onClick={onCerrar} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100" aria-label="Cerrar"><X className="h-4 w-4" /></button>
      </div>
      {frecuentes.length > 0 && (
        <div className="mb-4">
          <p className="mb-1.5 text-xs font-bold text-slate-700">Tus clientes recientes</p>
          <div className="flex flex-wrap gap-1.5">
            {frecuentes.map(c => (
              <button key={c.rut} type="button" onClick={() => setForm(f => ({ ...f, rutReceptor: formatRut(c.rut) }))}
                className={`max-w-[220px] truncate rounded-full border px-3 py-1 text-xs transition-colors ${
                  soloDigitos(form.rutReceptor) === soloDigitos(c.rut) ? 'border-[#199b4d] bg-emerald-50 text-[#147a3d]' : 'border-[#e5ddd0] text-slate-600 hover:border-[#199b4d]/50 hover:bg-slate-50'}`}
                title={`${c.nombre || c.rut} · ${c.facturas} factura${c.facturas === 1 ? '' : 's'}`}>
                {c.nombre || formatRut(c.rut)}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <Campo etiqueta="RUT de tu cliente" ayuda={receptor || buscando ? null : 'Con dígito verificador, por ejemplo 76.123.456-7'} error={errores.rutReceptor}>
            <input className={claseInput} value={form.rutReceptor} onChange={poner('rutReceptor')} placeholder="76.123.456-7" inputMode="text" autoComplete="off" />
          </Campo>
          <div aria-live="polite">
            {buscando && <p className="mt-1 text-xs text-slate-400">Buscando en tus documentos…</p>}
            {!buscando && receptor && (
              receptor.nombre ? (
                <div className="mt-1 text-xs text-slate-600">
                  <p className="flex items-center gap-1 font-semibold text-emerald-800"><UserCheck className="h-3.5 w-3.5" aria-hidden="true" />{receptor.nombre}</p>
                  {receptor.ultima && (
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2">
                      Última factura: {fechaCorta(receptor.ultima.fecha)} por {clp(receptor.ultima.neto)} neto
                      <button type="button" onClick={repetirUltima} className="inline-flex items-center gap-1 font-bold text-emerald-600 hover:underline">
                        <Repeat className="h-3 w-3" aria-hidden="true" />Repetir
                      </button>
                    </p>
                  )}
                </div>
              ) : <p className="mt-1 text-xs text-amber-700">No aparece en tus documentos: cliente nuevo.</p>
            )}
          </div>
        </div>
        <Campo etiqueta="Monto neto (sin IVA)" ayuda={neto > 0 ? `IVA ${clp(iva)} · Total ${clp(neto + iva)}` : 'El IVA se calcula solo'}>
          <input className={claseInput} value={neto ? neto.toLocaleString('es-CL') : form.montoNeto} onChange={(e) => setForm(f => ({ ...f, montoNeto: soloDigitos(e.target.value) }))} placeholder="100.000" inputMode="numeric" />
        </Campo>
        <div className="sm:col-span-2">
          <Campo etiqueta="Qué estás facturando" error={errores.detalle} ayuda={`${form.detalle.length}/80`}>
            <input className={claseInput} value={form.detalle} onChange={poner('detalle')} placeholder="Ej.: Servicio de fotografía evento 25-10" maxLength={80} />
          </Campo>
        </div>
        <div className="sm:col-span-2">
          <Campo etiqueta="Descripción (opcional)">
            <textarea className={`${claseInput} min-h-[70px]`} value={form.descripcion} onChange={poner('descripcion')} maxLength={1000} />
          </Campo>
        </div>
      </div>
      <div className="mt-5 flex justify-end">
        <button disabled={!completo} onClick={() => setRevisando(true)}
          className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40">
          Revisar
        </button>
      </div>
    </div>
  );
}

export default function EmisionCliente() {
  const { user, selectedCompany } = useAuth();
  const [claves, setClaves] = useState(null);       // null = revisando
  const [abierta, setAbierta] = useState(true);
  const [vuelta, setVuelta] = useState(0);          // reinicia el formulario
  const empresa = selectedCompany?.id
    ? { id: selectedCompany.id, razonSocial: selectedCompany.razonSocial || selectedCompany.razon_social }
    : null;

  useEffect(() => {
    if (!user?.sessionId) return;
    (async () => {
      try {
        const res = await getCredencialGlobalApi(user.sessionId);
        const d = await res.json();
        setClaves({ listas: !!(d.tieneCredenciales && d.tienePfx) });
      } catch { setClaves({ listas: false }); }
    })();
  }, [user?.sessionId]);

  if (!empresa) {
    return <p className="rounded-xl border border-[#efe8dd] bg-white px-4 py-6 text-center text-sm text-slate-500">Elige tu empresa en el selector de arriba.</p>;
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {claves && !claves.listas && (
        <div className="flex flex-col gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between">
          <span className="flex items-center gap-2"><KeyRound className="h-4 w-4 shrink-0" />Para emitir necesitas cargar tu RUT, tu clave del SII y la clave de tu certificado digital.</span>
          <Link to="/perfil" className="shrink-0 font-bold text-amber-900 underline">Ir a Mi Perfil</Link>
        </div>
      )}
      {claves?.listas && abierta && (
        <NuevaFactura key={vuelta} empresa={empresa}
          onCerrar={() => setAbierta(false)}
          onEmitida={() => {}}
          onOtra={() => setVuelta(v => v + 1)} />
      )}
      {claves?.listas && !abierta && (
        <div className="rounded-2xl border border-[#efe8dd] bg-white p-8 text-center shadow-sm">
          <FileText className="mx-auto mb-2 h-9 w-9 text-slate-300" />
          <button onClick={() => { setVuelta(v => v + 1); setAbierta(true); }}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700">Nueva factura</button>
          <p className="mt-2 text-xs text-slate-400">Las que ya emitiste están en <Link to="/facturacion?sub=documentos" className="font-semibold text-emerald-600 hover:underline">Mis documentos</Link>.</p>
        </div>
      )}
      {!claves && <div className="flex justify-center py-16"><Loader2 className="h-7 w-7 animate-spin text-emerald-600" /></div>}
    </div>
  );
}
