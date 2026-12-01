import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { X, Loader2, Phone, MessageCircle, Mail, FileText, StickyNote, CalendarClock, Check, Ban } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { hoyChile } from '@/lib/hoyChile';
import { diasDeAtraso, estadoPromesa, telefonoWhatsapp, mensajeWhatsappCobro } from '@/lib/cobranza';
import { enlaceWhatsapp } from '@/lib/whatsapp';
import {
  getFichaCobranzaApi, registrarGestionApi, cerrarPromesaApi, aplicarSaldoFavorApi,
} from '@/services/cobrosService';
import { abrirEstadoDeCuenta, enviarRecordatorioFolios } from './utilsCobranza';

// ============================================================================
// FICHA DE COBRANZA DEL CLIENTE · 27-10-2026
// ----------------------------------------------------------------------------
// Al cobrar se habla con un CLIENTE, no con una factura: Rovira debe ocho
// meses y en la lista eran ocho filas sueltas. Acá está todo junto:
//   · cuánto debe y cuánto está vencido, con todas sus facturas (todos los meses);
//   · el seguimiento: qué se habló, cuándo y quién, y la promesa de pago;
//   · los atajos: WhatsApp, recordatorio por correo y estado de cuenta en PDF;
//   · el saldo a favor, si pagó de más, y a qué factura aplicarlo.
// ============================================================================
const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
const f = (d) => (d ? new Date(String(d).length === 10 ? `${d}T12:00:00` : d).toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '');
const mesCorto = (p) => {
  const s = String(p || '').slice(0, 7);
  return /^\d{4}-\d{2}$/.test(s) ? new Date(`${s}-02`).toLocaleDateString('es-CL', { month: 'short', year: 'numeric' }) : '';
};
const TIPOS = {
  nota: { label: 'Nota', icono: StickyNote, color: 'text-slate-600' },
  llamada: { label: 'Llamada', icono: Phone, color: 'text-amber-700' },
  whatsapp: { label: 'WhatsApp', icono: MessageCircle, color: 'text-emerald-700' },
  correo: { label: 'Correo', icono: Mail, color: 'text-sky-700' },
  promesa: { label: 'Promesa de pago', icono: CalendarClock, color: 'text-violet-700' },
  suspension: { label: 'Suspensión', icono: Ban, color: 'text-red-700' },
  reversion: { label: 'Pago revertido', icono: Ban, color: 'text-red-700' },
};

const FichaCobranza = ({ empresaId, sessionId, onCerrar, onCambio }) => {
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [tipo, setTipo] = useState('llamada');
  const [texto, setTexto] = useState('');
  const [promesaFecha, setPromesaFecha] = useState('');
  const [promesaMonto, setPromesaMonto] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const hoy = hoyChile();

  const traer = useCallback(async () => {
    setCargando(true);
    try {
      const r = await getFichaCobranzaApi(sessionId, empresaId);
      const d = await r.json();
      if (!d?.success) throw new Error(d?.message || 'No se pudo cargar.');
      setDatos(d);
    } catch (e) {
      toast({ variant: 'destructive', title: 'Ficha de cobranza', description: e.message });
    }
    setCargando(false);
  }, [sessionId, empresaId]);
  useEffect(() => { traer(); }, [traer]);

  const anotar = async (extra = {}) => {
    const r = await registrarGestionApi(sessionId, { empresaId, ...extra });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d?.success) throw new Error(d?.message || 'No se pudo guardar.');
    return d;
  };

  const guardar = async (e) => {
    e?.preventDefault?.();
    setGuardando(true);
    try {
      await anotar(tipo === 'promesa'
        ? { tipo, texto, promesaFecha, promesaMonto: String(promesaMonto).replace(/\D/g, '') }
        : { tipo, texto });
      setTexto(''); setPromesaFecha(''); setPromesaMonto('');
      toast({ title: tipo === 'promesa' ? 'Promesa de pago anotada' : 'Seguimiento anotado' });
      await traer(); onCambio?.();
    } catch (err) {
      toast({ variant: 'destructive', title: 'No se guardó', description: err.message });
    }
    setGuardando(false);
  };

  const cerrar = async (g, estado) => {
    try {
      const r = await cerrarPromesaApi(sessionId, g.id, estado);
      const d = await r.json();
      if (!d?.success) throw new Error(d?.message);
      await traer(); onCambio?.();
    } catch (e) { toast({ variant: 'destructive', title: 'No se cerró la promesa', description: e.message }); }
  };

  const abiertas = (datos?.cobros || []).filter((c) => c.estado === 'PENDIENTE_PAGO' && c.folio);

  // WhatsApp: abre el chat con el mensaje escrito y deja la línea en el seguimiento.
  const whatsapp = async () => {
    const numero = telefonoWhatsapp(datos?.empresa?.telefono);
    if (!numero) return toast({ variant: 'destructive', title: 'Sin teléfono', description: 'La ficha no tiene un teléfono chileno válido. Agrégalo en el CRM.' });
    const total = abiertas.reduce((a, c) => a + c.falta, 0);
    const texto = abiertas.length === 1
      ? mensajeWhatsappCobro({ ...abiertas[0], razonSocial: datos.empresa.razonSocial, contacto: datos.empresa.nombreRep })
      : `Hola${datos.empresa.nombreRep ? ` ${datos.empresa.nombreRep}` : ''}, le escribimos de Simple Pyme.\n\n`
        + `${datos.empresa.razonSocial} tiene ${abiertas.length} facturas pendientes (N° ${abiertas.map((c) => c.folio).join(', ')}) por un total de ${clp(total)} (IVA incluido).\n\n`
        + 'Si ya las pagó, por favor envíenos el comprobante. ¡Gracias!';
    window.open(enlaceWhatsapp(numero, texto), '_blank', 'noopener');
    try { await anotar({ tipo: 'whatsapp', texto: `WhatsApp de cobranza · facturas ${abiertas.map((c) => c.folio).join(', ') || '—'}` }); traer(); onCambio?.(); } catch { /* el chat ya se abrió */ }
  };

  const correo = async () => {
    if (!abiertas.length) return toast({ title: 'Nada que recordar', description: 'No tiene facturas emitidas pendientes.' });
    if (!window.confirm(`Mandar el recordatorio de pago por correo a ${datos.empresa.razonSocial} por ${abiertas.length} factura(s): ${abiertas.map((c) => c.folio).join(', ')}?`)) return;
    setEnviando(true);
    try {
      await enviarRecordatorioFolios(abiertas.map((c) => c.folio));
      // El servidor anota cada correo en el seguimiento cuando SALE
      // (23-11-2026). Anotarlo acá lo daba por enviado antes de mandarlo.
      toast({ title: 'Enviando el recordatorio', description: 'Queda en el seguimiento cuando sale. El avance se ve en Correo Masivo.' });
      setTimeout(() => { traer(); onCambio?.(); }, abiertas.length * 1700 + 4000);
    } catch (e) { toast({ variant: 'destructive', title: 'No se envió', description: e.message }); }
    setEnviando(false);
  };

  const aplicarSaldo = async (s, cobroId) => {
    try {
      const r = await aplicarSaldoFavorApi(sessionId, s.id, cobroId);
      const d = await r.json();
      if (!d?.success) throw new Error(d?.message);
      toast({ title: 'Saldo a favor aplicado', description: `${clp(d.aplicado)}${d.sobra > 0 ? ` · quedan ${clp(d.sobra)} a favor` : ''}` });
      await traer(); onCambio?.();
    } catch (e) { toast({ variant: 'destructive', title: 'No se aplicó', description: e.message }); }
  };

  const emp = datos?.empresa;
  const promesaAbierta = (datos?.gestion || []).find((g) => g.tipo === 'promesa' && g.promesaEstado === 'pendiente');

  return createPortal(
    <div className="fixed inset-0 z-[140] bg-black/40 flex justify-end" onClick={onCerrar}>
      <div className="w-full max-w-2xl h-full bg-white shadow-2xl flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-[14px] font-semibold text-slate-900 truncate">{emp?.razonSocial || 'Cargando…'}</h3>
            {emp && (
              <p className="text-[11px] text-slate-500 truncate">
                {[emp.rut, emp.plan, emp.nombreRep, emp.correo, emp.telefono].filter(Boolean).join(' · ')}
                {emp.suspendida && <span className="ml-1.5 text-[10px] bg-slate-100 border border-slate-200 px-1.5 rounded">suspendida</span>}
              </p>
            )}
          </div>
          <button onClick={onCerrar} className="text-slate-400 hover:text-slate-700 shrink-0"><X size={16} /></button>
        </div>

        {cargando && !datos ? (
          <div className="flex-1 flex items-center justify-center"><Loader2 className="animate-spin text-slate-400" /></div>
        ) : datos && (
          <div className="flex-1 overflow-auto">
            {/* Lo que se pregunta al teléfono: cuánto debe, cuánto está vencido. */}
            <div className="px-5 py-4 grid grid-cols-3 gap-2 border-b border-slate-100">
              <div className="border border-slate-200 rounded-lg px-3 py-2">
                <p className="text-[10px] text-slate-500">Deuda total c/IVA</p>
                <p className="text-[16px] font-semibold tabular-nums">{clp(datos.deuda)}</p>
              </div>
              <div className="border border-slate-200 rounded-lg px-3 py-2">
                <p className="text-[10px] text-slate-500">Vencida</p>
                <p className={`text-[16px] font-semibold tabular-nums ${datos.vencida > 0 ? 'text-red-600' : 'text-slate-300'}`}>{clp(datos.vencida)}</p>
              </div>
              <div className="border border-slate-200 rounded-lg px-3 py-2">
                <p className="text-[10px] text-slate-500">Saldo a favor</p>
                <p className={`text-[16px] font-semibold tabular-nums ${datos.saldos.some((s) => s.estado === 'disponible') ? 'text-emerald-700' : 'text-slate-300'}`}>
                  {clp(datos.saldos.filter((s) => s.estado === 'disponible').reduce((a, s) => a + s.monto, 0))}
                </p>
              </div>
            </div>

            <div className="px-5 py-3 flex flex-wrap gap-2 border-b border-slate-100">
              <button onClick={whatsapp} className="text-[12px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 px-3 py-1.5 rounded-md inline-flex items-center gap-1.5">
                <MessageCircle size={13} /> WhatsApp de cobranza
              </button>
              <button onClick={correo} disabled={enviando} className="text-[12px] font-medium text-sky-700 bg-sky-50 border border-sky-200 hover:bg-sky-100 px-3 py-1.5 rounded-md inline-flex items-center gap-1.5 disabled:opacity-50">
                {enviando ? <Loader2 size={13} className="animate-spin" /> : <Mail size={13} />} Recordatorio por correo
              </button>
              <button onClick={() => abrirEstadoDeCuenta(datos) || toast({ variant: 'destructive', title: 'El navegador bloqueó la ventana', description: 'Permite ventanas emergentes para este sitio.' })}
                className="text-[12px] font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 px-3 py-1.5 rounded-md inline-flex items-center gap-1.5">
                <FileText size={13} /> Estado de cuenta (PDF)
              </button>
            </div>

            {promesaAbierta && (
              <div className={`mx-5 mt-3 rounded-lg border px-3 py-2 text-[12px] flex items-center justify-between gap-2 ${
                estadoPromesa(promesaAbierta, hoy) === 'vencida' ? 'bg-red-50 border-red-200 text-red-800' : 'bg-violet-50 border-violet-200 text-violet-800'}`}>
                <span>
                  {estadoPromesa(promesaAbierta, hoy) === 'vencida' ? 'Promesa VENCIDA: ' : 'Prometió pagar el '}
                  <b>{f(promesaAbierta.promesaFecha)}</b>{promesaAbierta.promesaMonto ? ` · ${clp(promesaAbierta.promesaMonto)}` : ''}
                  {promesaAbierta.usuario ? ` (anotó ${promesaAbierta.usuario})` : ''}
                </span>
                <span className="flex gap-1 shrink-0">
                  <button onClick={() => cerrar(promesaAbierta, 'cumplida')} className="text-[11px] bg-white border border-emerald-300 text-emerald-700 px-2 py-0.5 rounded inline-flex items-center gap-1"><Check size={11} />Cumplió</button>
                  <button onClick={() => cerrar(promesaAbierta, 'incumplida')} className="text-[11px] bg-white border border-red-300 text-red-700 px-2 py-0.5 rounded">No cumplió</button>
                </span>
              </div>
            )}

            {/* Anotar: qué se habló, o la promesa de pago con su fecha. */}
            <form onSubmit={guardar} className="px-5 py-3 border-b border-slate-100 space-y-2">
              <div className="flex flex-wrap gap-1">
                {['llamada', 'nota', 'whatsapp', 'correo', 'promesa', 'suspension'].map((t) => (
                  <button type="button" key={t} onClick={() => setTipo(t)}
                    className={`text-[11px] px-2.5 py-1 rounded-md border ${tipo === t ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'}`}>
                    {TIPOS[t].label}
                  </button>
                ))}
              </div>
              {tipo === 'promesa' && (
                <div className="flex gap-2">
                  <input type="date" value={promesaFecha} min={hoy} onChange={(e) => setPromesaFecha(e.target.value)} required
                    className="flex-1 border border-slate-300 rounded-md px-2.5 py-1.5 text-[13px]" aria-label="Fecha prometida" />
                  <input value={promesaMonto} onChange={(e) => setPromesaMonto(e.target.value.replace(/\D/g, '').replace(/\B(?=(\d{3})+(?!\d))/g, '.'))}
                    placeholder={`monto · debe ${clp(datos.deuda).replace('$', '')}`} inputMode="numeric"
                    className="flex-1 border border-slate-300 rounded-md px-2.5 py-1.5 text-[13px] tabular-nums" />
                </div>
              )}
              <div className="flex gap-2">
                <input value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={2000}
                  placeholder={tipo === 'promesa' ? 'Detalle (opcional): con quién se habló…' : 'Qué se habló o qué pasó'}
                  className="flex-1 border border-slate-300 rounded-md px-2.5 py-1.5 text-[13px]" />
                <button type="submit" disabled={guardando || (tipo !== 'promesa' && !texto.trim()) || (tipo === 'promesa' && !promesaFecha)}
                  className="text-[12px] font-medium bg-slate-900 text-white px-3.5 py-1.5 rounded-md disabled:opacity-40">
                  {guardando ? 'Guardando…' : 'Anotar'}
                </button>
              </div>
            </form>

            {/* Todas sus facturas, de todos los meses. */}
            <div className="px-5 py-3 border-b border-slate-100">
              <p className="text-[11px] font-medium text-slate-500 mb-1.5">Facturas ({datos.cobros.length})</p>
              {/* HISTORIAL COMPLETO DE CADA FACTURA · 30-11-2026. Tarea «FACTURADOR ·
                  Historial al desplegar una factura»: emisión, vencimiento, cuánto
                  se pagó y cuánto queda. El servidor ya los mandaba; no se veían. */}
              <table className="w-full text-[12px]">
                <thead>
                  <tr className="text-[10px] text-slate-400 border-b border-slate-100">
                    <th className="py-1 text-left font-normal">Servicio</th>
                    <th className="py-1 text-left font-normal">Folio</th>
                    <th className="py-1 text-left font-normal">Emitida</th>
                    <th className="py-1 text-left font-normal">Vence</th>
                    <th className="py-1 text-right font-normal">Total</th>
                    <th className="py-1 text-right font-normal">Pagado</th>
                    <th className="py-1 text-right font-normal">Queda</th>
                    <th className="py-1 pl-3 text-left font-normal">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {datos.cobros.map((c) => (
                    <tr key={c.id} className="border-b border-slate-50 last:border-0">
                      <td className="py-1 text-slate-600 whitespace-nowrap">{mesCorto(c.periodo)}</td>
                      <td className="py-1 text-slate-500 tabular-nums">{c.folio || '—'}</td>
                      <td className="py-1 text-slate-500 tabular-nums whitespace-nowrap">{f(c.fechaEmision) || '—'}</td>
                      <td className="py-1 text-slate-500 tabular-nums whitespace-nowrap">{f(c.fechaVencimiento) || '—'}</td>
                      <td className="py-1 text-right tabular-nums">{clp(c.montoBruto)}</td>
                      <td className="py-1 text-right tabular-nums text-emerald-700">{c.pagado > 0 ? clp(c.pagado) : <span className="text-slate-300">—</span>}</td>
                      <td className={`py-1 text-right tabular-nums ${c.falta > 0 ? 'text-amber-700' : 'text-slate-400'}`}>{c.falta > 0 ? clp(c.falta) : '$0'}</td>
                      <td className={`py-1 pl-3 whitespace-nowrap ${c.vencido ? 'text-red-600 font-medium' : 'text-slate-500'}`}>
                        {c.vencido ? `vencida hace ${diasDeAtraso(c, hoy)} d` : { PAGADA: `pagada ${f(c.fechaPago)}`, PENDIENTE_PAGO: 'por cobrar', POR_EMITIR: 'por emitir', ANULADA: 'anulada', PENDIENTE_RECIBO: 'pend. recibo' }[c.estado] || c.estado}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {datos.saldos.length > 0 && (
              <div className="px-5 py-3 border-b border-slate-100">
                <p className="text-[11px] font-medium text-slate-500 mb-1.5">Saldo a favor</p>
                {datos.saldos.map((s) => (
                  <div key={s.id} className="flex items-center justify-between gap-2 py-1 text-[12px]">
                    <span>
                      <b className="tabular-nums">{clp(s.monto)}</b>
                      <span className="text-slate-500"> · {s.estado === 'disponible' ? (s.nota || 'disponible') : `aplicado a la factura ${s.aplicadoFolio || '—'}`}</span>
                    </span>
                    {s.estado === 'disponible' && abiertas.length > 0 && (
                      <select defaultValue="" onChange={(e) => e.target.value && aplicarSaldo(s, e.target.value)}
                        className="text-[11px] border border-slate-300 rounded px-1.5 py-0.5">
                        <option value="">Aplicar a…</option>
                        {abiertas.map((c) => <option key={c.id} value={c.id}>Factura {c.folio} · debe {clp(c.falta)}</option>)}
                      </select>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* El seguimiento: lo más reciente arriba. */}
            <div className="px-5 py-3">
              <p className="text-[11px] font-medium text-slate-500 mb-1.5">Seguimiento</p>
              {datos.gestion.length === 0 ? (
                <p className="text-[12px] text-slate-400 py-2">Todavía no hay nada anotado.</p>
              ) : datos.gestion.map((g) => {
                const T = TIPOS[g.tipo] || TIPOS.nota;
                const I = T.icono;
                return (
                  <div key={g.id} className="flex gap-2 py-1.5 border-b border-slate-50 last:border-0">
                    <I size={13} className={`${T.color} mt-0.5 shrink-0`} />
                    <div className="min-w-0 text-[12px]">
                      <p className="text-slate-800">
                        <span className={`font-medium ${T.color}`}>{T.label}</span>
                        {g.tipo === 'promesa' && <> · el {f(g.promesaFecha)}{g.promesaMonto ? ` por ${clp(g.promesaMonto)}` : ''} · <i>{estadoPromesa(g, hoy)}</i></>}
                        {g.texto ? <> · {g.texto}</> : null}
                      </p>
                      <p className="text-[10px] text-slate-400">{new Date(g.fecha).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' })}{g.usuario ? ` · ${g.usuario}` : ''}{g.folio ? ` · factura ${g.folio}` : ''}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body);
};

export default FichaCobranza;
