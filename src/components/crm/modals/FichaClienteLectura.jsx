// ============================================================================
// FICHA DEL CRM PARA UN CLIENTE — se abre al pinchar su empresa en CRM › Clientes.
// ----------------------------------------------------------------------------
// Solo lo suyo y solo para mirar: datos de la empresa, el plan que tiene
// contratado y su cuenta con Simple Pyme (lo facturado y lo que falta pagar).
// Lo interno de la oficina —notas, bitácora, responsable, alertas— no viaja.
// Si quiere cambiar un dato, lo pide; no se edita desde acá. «Pedir un
// cambio» (28-10-2026) lo manda como ticket a la oficina, con aviso: antes
// decía «avísale a Simple Pyme» y lo dejaba buscando cómo.
// ============================================================================
import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Building2, Package, Wallet, Loader2, CheckCircle2, Clock, X, MessageSquarePlus, Send } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { getFichaPortalApi, pedirCambioPortalApi } from '@/services/portalService';
import { clp } from '@/lib/montosCobro';

// Las fechas vienen a medianoche UTC: leídas en hora de Chile caerían el día anterior.
const fecha = (f) => (f ? new Date(f).toLocaleDateString('es-CL', { timeZone: 'UTC' }) : '—');
const PERIODICIDAD = { mensual: 'mensual', anual: 'anual', semestral: 'semestral', trimestral: 'trimestral', unico: 'pago único' };

function Dato({ etiqueta, valor }) {
  return (
    <div>
      <dt className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{etiqueta}</dt>
      <dd className="mt-0.5 break-words text-sm text-slate-800">{valor || '—'}</dd>
    </div>
  );
}

/** El cliente escribe qué hay que cambiar; la oficina lo recibe como ticket. */
function PedirCambio({ empresaId }) {
  const { user } = useAuth();
  const [abierto, setAbierto] = useState(false);
  const [mensaje, setMensaje] = useState('');
  const [estado, setEstado] = useState(null);   // null | 'enviando' | 'listo' | { error }

  const enviar = async () => {
    setEstado('enviando');
    try {
      const res = await pedirCambioPortalApi(user.sessionId, empresaId, mensaje.trim());
      const d = await res.json().catch(() => ({}));
      if (!res.ok || d.success === false) return setEstado({ error: d.message || 'No se pudo enviar el pedido.' });
      setEstado('listo'); setMensaje('');
    } catch {
      setEstado({ error: 'No se pudo conectar con el servidor.' });
    }
  };

  if (estado === 'listo') {
    return (
      <p className="mt-4 flex items-start gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-900" role="status">
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>Recibimos tu pedido. Simple Pyme lo revisa y te avisa cuando esté hecho.{' '}
          <button onClick={() => { setEstado(null); setAbierto(true); }} className="font-bold underline">Pedir otro</button></span>
      </p>
    );
  }
  if (!abierto) {
    return (
      <button onClick={() => setAbierto(true)}
        className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-[#e5ddd0] px-3 py-1.5 text-xs font-bold text-slate-700 hover:border-[#199b4d]/50 hover:bg-slate-50">
        <MessageSquarePlus className="h-3.5 w-3.5 text-[#199b4d]" aria-hidden="true" />¿Algún dato está mal? Pedir un cambio
      </button>
    );
  }
  return (
    <div className="mt-4 space-y-2">
      <label className="block">
        <span className="text-xs font-bold text-slate-700">¿Qué hay que cambiar?</span>
        <textarea value={mensaje} onChange={(e) => setMensaje(e.target.value)} maxLength={1000} autoFocus
          placeholder="Ej.: el teléfono ahora es +56 9 1234 5678"
          className="mt-1 min-h-[80px] w-full rounded-lg border border-[#e5ddd0] bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-[#199b4d] focus:ring-2 focus:ring-[#199b4d]/20" />
      </label>
      {estado?.error && <p className="text-xs text-red-600" role="alert">{estado.error}</p>}
      <div className="flex justify-end gap-2">
        <button onClick={() => { setAbierto(false); setEstado(null); }} className="rounded-lg px-3 py-1.5 text-xs font-bold text-slate-500 hover:bg-slate-100">Cancelar</button>
        <button onClick={enviar} disabled={mensaje.trim().length < 5 || estado === 'enviando'}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#199b4d] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#147a3d] disabled:cursor-not-allowed disabled:opacity-40">
          {estado === 'enviando' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Send className="h-3.5 w-3.5" aria-hidden="true" />}Enviar pedido
        </button>
      </div>
    </div>
  );
}

function Seccion({ icono: Icono, titulo, children, extra }) {
  return (
    <section className="rounded-2xl border border-[#efe8dd] bg-white p-5 shadow-sm">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900"><Icono className="h-4 w-4 text-[#199b4d]" />{titulo}</h2>
        {extra}
      </div>
      {children}
    </section>
  );
}

export default function FichaClienteLectura({ empresaId, onClose }) {
  const empresa = empresaId ? { id: empresaId } : null;
  const { user } = useAuth();
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!empresa?.id || !user?.sessionId) return;
    let cancelado = false;
    setDatos(null); setError(null);
    (async () => {
      try {
        const res = await getFichaPortalApi(user.sessionId, empresa.id);
        const d = await res.json();
        if (cancelado) return;
        if (!res.ok || d.success === false) setError(d.message || 'No se pudo cargar la ficha.');
        else setDatos(d);
      } catch {
        if (!cancelado) setError('No se pudo conectar con el servidor.');
      }
    })();
    return () => { cancelado = true; };
  }, [empresa?.id, user?.sessionId]);

  const marco = (contenido) => (
    <motion.aside
      initial={{ x: 40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 40, opacity: 0 }}
      className="fixed inset-y-0 right-0 z-[70] w-full max-w-3xl overflow-y-auto border-l border-[#efe8dd] bg-[#fdfcf9] p-5 shadow-2xl custom-scrollbar"
    >
      <button onClick={onClose} className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Cerrar"><X className="h-5 w-5" /></button>
      {contenido}
    </motion.aside>
  );

  if (!empresa) return null;
  if (error) return marco(<div className="mt-8 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>);
  if (!datos) return marco(<div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-[#199b4d]" /></div>);

  const e = datos.empresa;
  return marco(
    <div className="space-y-5 pr-8">
      <div>
        <h1 className="text-2xl font-bold text-[#1a1c1e]">{e.razonSocial}</h1>
        <p className="text-sm text-slate-500">RUT {e.rut}</p>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-1">
          <Seccion icono={Building2} titulo="Datos de la empresa">
            <dl className="grid grid-cols-1 gap-3">
              <Dato etiqueta="Giro" valor={e.giro} />
              <Dato etiqueta="Régimen" valor={e.regimen} />
              <Dato etiqueta="Representante legal" valor={e.representante} />
              <Dato etiqueta="Correo" valor={e.email} />
              <Dato etiqueta="Teléfono" valor={e.telefono} />
            </dl>
            <PedirCambio empresaId={e.id} />
          </Seccion>

          <Seccion icono={Package} titulo="Lo que tienes contratado">
            {datos.planes.length === 0 ? (
              <p className="text-sm text-slate-400">No hay planes vigentes registrados.</p>
            ) : (
              <ul className="space-y-3">
                {datos.planes.map((p, i) => (
                  <li key={i} className="rounded-xl border border-[#efe8dd] px-3 py-2.5">
                    <p className="text-sm font-semibold text-slate-900">{p.nombre}</p>
                    <p className="text-xs text-slate-500">
                      {p.precio ? `${clp(p.precio)} + IVA` : 'Precio por definir'}
                      {p.periodicidad ? ` · ${PERIODICIDAD[p.periodicidad] || p.periodicidad}` : ''}
                      {p.desde ? ` · desde ${fecha(p.desde)}` : ''}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Seccion>
        </div>

        <div className="lg:col-span-2">
          <Seccion
            icono={Wallet}
            titulo="Tu cuenta con Simple Pyme"
            extra={datos.deuda > 0
              ? <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-800">Por pagar {clp(datos.deuda)}</span>
              : <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-700">Al día</span>}
          >
            {datos.deuda > 0 && datos.proximoVencimiento && (
              <p className="-mt-1 mb-3 flex items-center gap-1.5 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                Lo próximo vence el <b>{datos.proximoVencimiento.split('-').reverse().join('-')}</b>.
              </p>
            )}
            {datos.facturas.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-400">Todavía no hay facturas de Simple Pyme a tu nombre.</p>
            ) : (
              <div className="-mx-5 overflow-x-auto">
                <table className="w-full min-w-[520px] text-sm">
                  <thead>
                    <tr className="border-b border-[#efe8dd] text-left text-[11px] uppercase tracking-wider text-slate-400">
                      <th className="px-5 py-2 font-bold">Factura</th>
                      <th className="px-2 py-2 font-bold">Emitida</th>
                      <th className="px-2 py-2 text-right font-bold">Total</th>
                      <th className="px-5 py-2 text-right font-bold">Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {datos.facturas.map((f, i) => {
                      const pagada = f.estado !== 'PENDIENTE_PAGO' || f.falta === 0;
                      return (
                        <tr key={`${f.folio}-${i}`} className="border-b border-[#f4eee3] last:border-0">
                          <td className="px-5 py-2.5 text-slate-800">{f.folio ? `N° ${f.folio}` : '—'}</td>
                          <td className="px-2 py-2.5 text-slate-600">{fecha(f.fechaEmision)}</td>
                          <td className="px-2 py-2.5 text-right tabular-nums text-slate-900">{clp(f.total)}</td>
                          <td className="px-5 py-2.5 text-right">
                            {pagada ? (
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700"><CheckCircle2 className="h-3.5 w-3.5" />Pagada</span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700">
                                <Clock className="h-3.5 w-3.5" />Falta {clp(f.falta)}{f.fechaVencimiento ? ` · vence ${fecha(f.fechaVencimiento)}` : ''}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Seccion>
        </div>
      </div>
    </div>
  );
}
