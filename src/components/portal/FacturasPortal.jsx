// ============================================================================
// PORTAL · FACTURAS — las últimas 20 emitidas y emitir una nueva.
// ----------------------------------------------------------------------------
// Emitir es un documento tributario REAL a nombre de la empresa del cliente,
// con sus claves del SII. Por eso hay un paso de revisión antes de mandar, y
// mientras el robot trabaja se muestra en qué paso va: tarda uno o dos minutos
// y sin eso parece colgado.
//
// Primera versión: solo factura afecta (33), una línea de detalle.
// ============================================================================
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useOutletContext, Link } from 'react-router-dom';
import { Plus, Loader2, FileText, CheckCircle2, AlertTriangle, KeyRound, X } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { getFacturasPortalApi, emitirFacturaPortalApi, getProgresoPortalApi } from '@/services/portalService';
import { getCredencialGlobalApi } from '@/services/siiService';
import { clp } from '@/lib/montosCobro';
import { validateRut, formatRut } from '@/lib/rut';
import { SinEmpresa } from './PortalCliente';

const TIPO = { 33: 'Factura', 34: 'Factura exenta', 39: 'Boleta', 41: 'Boleta exenta', 46: 'Factura de compra', 56: 'Nota de débito', 61: 'Nota de crédito' };
const fecha = (f) => (f ? new Date(f).toLocaleDateString('es-CL', { timeZone: 'UTC' }) : '—');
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

function NuevaFactura({ empresa, onCerrar, onEmitida }) {
  const { user } = useAuth();
  const [form, setForm] = useState(FORM_VACIO);
  const [revisando, setRevisando] = useState(false);
  const [emitiendo, setEmitiendo] = useState(false);
  const [paso, setPaso] = useState('');
  const [resultado, setResultado] = useState(null);   // { ok, ... }
  const sondeo = useRef(null);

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
            <CheckCircle2 className="mx-auto mb-2 h-10 w-10 text-[#199b4d]" />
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
        <div className="mt-5 flex justify-center gap-2">
          {!resultado.ok && !resultado.enviadoAlSii && (
            <button onClick={() => setResultado(null)} className="rounded-lg border border-[#e5ddd0] px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50">Volver al formulario</button>
          )}
          <button onClick={onCerrar} className="rounded-lg bg-[#199b4d] px-4 py-2 text-sm font-bold text-white hover:bg-[#147a3d]">Listo</button>
        </div>
      </div>
    );
  }

  // ── Emitiendo ──
  if (emitiendo) {
    return (
      <div className="rounded-2xl border border-[#efe8dd] bg-white p-8 text-center shadow-sm">
        <Loader2 className="mx-auto mb-3 h-9 w-9 animate-spin text-[#199b4d]" />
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
        <h3 className="text-base font-bold text-slate-900">Revisa antes de emitir</h3>
        <p className="mt-1 text-xs text-slate-500">Es un documento tributario real ante el SII. Una vez emitida solo se anula con una nota de crédito.</p>
        <dl className="mt-4 divide-y divide-[#f4eee3] rounded-xl border border-[#efe8dd] text-sm">
          {[
            ['Emite', `${empresa.razonSocial} (${empresa.rut})`],
            ['Cliente', formatRut(form.rutReceptor)],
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
          <button onClick={emitir} className="rounded-lg bg-[#199b4d] px-4 py-2 text-sm font-bold text-white hover:bg-[#147a3d]">Emitir factura</button>
        </div>
      </div>
    );
  }

  // ── Formulario ──
  return (
    <div className="rounded-2xl border border-[#efe8dd] bg-white p-6 shadow-sm">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">Nueva factura afecta</h3>
          <p className="text-xs text-slate-500">Se emite a nombre de {empresa.razonSocial}.</p>
        </div>
        <button onClick={onCerrar} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100" aria-label="Cerrar"><X className="h-4 w-4" /></button>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Campo etiqueta="RUT de tu cliente" ayuda="Con dígito verificador, por ejemplo 76.123.456-7" error={errores.rutReceptor}>
          <input className={claseInput} value={form.rutReceptor} onChange={poner('rutReceptor')} placeholder="76.123.456-7" inputMode="text" autoComplete="off" />
        </Campo>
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
          className="rounded-lg bg-[#199b4d] px-4 py-2 text-sm font-bold text-white hover:bg-[#147a3d] disabled:cursor-not-allowed disabled:opacity-40">
          Revisar
        </button>
      </div>
    </div>
  );
}

export default function FacturasPortal() {
  const { empresa } = useOutletContext();
  const { user } = useAuth();
  const [facturas, setFacturas] = useState(null);
  const [limite, setLimite] = useState(20);
  const [error, setError] = useState(null);
  const [claves, setClaves] = useState(null);       // null = revisando
  const [nueva, setNueva] = useState(false);

  const cargar = useCallback(async () => {
    if (!empresa?.id || !user?.sessionId) return;
    setError(null);
    try {
      const res = await getFacturasPortalApi(user.sessionId, empresa.id);
      const d = await res.json();
      if (!res.ok || d.success === false) { setError(d.message || 'No se pudo cargar el historial.'); return; }
      setFacturas(d.facturas || []);
      setLimite(d.limite || 20);
    } catch {
      setError('No se pudo conectar con el servidor.');
    }
  }, [empresa?.id, user?.sessionId]);

  useEffect(() => { setFacturas(null); cargar(); }, [cargar]);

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

  if (!empresa) return <SinEmpresa />;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[#1a1c1e]">Facturas</h1>
          <p className="text-sm text-slate-500">Las últimas {limite} que emitió {empresa.razonSocial}.</p>
        </div>
        {!nueva && (
          <button onClick={() => setNueva(true)} disabled={!claves?.listas}
            className="flex items-center justify-center gap-2 rounded-lg bg-[#199b4d] px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[#147a3d] disabled:cursor-not-allowed disabled:opacity-40">
            <Plus className="h-4 w-4" /> Nueva factura
          </button>
        )}
      </div>

      {claves && !claves.listas && (
        <div className="flex flex-col gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between">
          <span className="flex items-center gap-2"><KeyRound className="h-4 w-4 shrink-0" />Para emitir necesitas cargar tu RUT, tu clave del SII y la clave de tu certificado digital.</span>
          <Link to="/portal/perfil" className="shrink-0 font-bold text-amber-900 underline">Ir a Mi perfil</Link>
        </div>
      )}

      {nueva && <NuevaFactura empresa={empresa} onCerrar={() => setNueva(false)} onEmitida={cargar} />}

      {error && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      <div className="rounded-2xl border border-[#efe8dd] bg-white shadow-sm">
        {facturas === null && !error ? (
          <div className="flex justify-center py-16"><Loader2 className="h-7 w-7 animate-spin text-[#199b4d]" /></div>
        ) : facturas?.length === 0 ? (
          <div className="py-14 text-center">
            <FileText className="mx-auto mb-2 h-9 w-9 text-slate-300" />
            <p className="text-sm text-slate-500">Todavía no hay facturas registradas.</p>
          </div>
        ) : facturas && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b border-[#efe8dd] text-left text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="px-5 py-3 font-bold">Fecha</th>
                  <th className="px-2 py-3 font-bold">Documento</th>
                  <th className="px-2 py-3 font-bold">Cliente</th>
                  <th className="px-2 py-3 text-right font-bold">Neto</th>
                  <th className="px-2 py-3 text-right font-bold">IVA</th>
                  <th className="px-5 py-3 text-right font-bold">Total</th>
                </tr>
              </thead>
              <tbody>
                {facturas.map(f => (
                  <tr key={`${f.tipoDte}-${f.folio}-${f.rutReceptor}`} className="border-b border-[#f4eee3] last:border-0">
                    <td className="px-5 py-2.5 text-slate-600">{fecha(f.fechaEmision)}</td>
                    <td className="px-2 py-2.5 text-slate-800">{TIPO[f.tipoDte] || `Tipo ${f.tipoDte}`} N° {f.folio}</td>
                    <td className="max-w-[220px] px-2 py-2.5">
                      <p className="truncate text-slate-800" title={f.receptor || ''}>{f.receptor || '—'}</p>
                      <p className="text-xs text-slate-400">{f.rutReceptor}</p>
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-slate-700">{clp(f.tipoDte === 61 ? -f.neto : f.neto)}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-slate-700">{clp(f.tipoDte === 61 ? -f.iva : f.iva)}</td>
                    <td className="px-5 py-2.5 text-right font-semibold tabular-nums text-slate-900">{clp(f.tipoDte === 61 ? -f.total : f.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
