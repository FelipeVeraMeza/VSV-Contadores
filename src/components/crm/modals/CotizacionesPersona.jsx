// ============================================================================
// COTIZACIONES EN LA FICHA DEL PROSPECTO · 01-12-2026
// ----------------------------------------------------------------------------
// Tarea «VENTA · Cotizaciones». Se arma con los planes del catálogo (precio del
// día, editable) o líneas libres, se ve el total con IVA en vivo, se guarda y se
// envía por correo o WhatsApp. Lo enviado queda acá con su estado.
// La cuenta la hace src/lib/cotizacion.js, la misma que usa el servidor.
// ============================================================================
import { useEffect, useMemo, useState } from 'react';
import { FileText, Plus, Trash2, Mail, MessageCircle, Loader2, Check, X } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { conExito } from '@/services/apiClient';
import { catalogoApi } from '@/services/crmService';
import { listarCotizacionesApi, crearCotizacionApi, enviarCotizacionApi, estadoCotizacionApi } from '@/services/personaService';
import { totalesDe, problemasDeCotizacion, pesos, textoPeriodo, VALIDEZ_POR_DEFECTO } from '@/lib/cotizacion';

const ESTADO = {
  borrador: { t: 'Borrador', c: 'bg-slate-100 text-slate-600' },
  enviada: { t: 'Enviada', c: 'bg-blue-50 text-blue-700' },
  aceptada: { t: 'Aceptada', c: 'bg-emerald-50 text-emerald-700' },
  rechazada: { t: 'Rechazada', c: 'bg-red-50 text-red-600' },
};
const lineaVacia = () => ({ planId: '', descripcion: '', periodicidad: null, cantidad: 1, precioNeto: '' });
const fecha = (v) => (v ? new Date(v).toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');

export default function CotizacionesPersona({ personaId, sessionId, onCambio }) {
  const [lista, setLista] = useState(null);
  const [sinTabla, setSinTabla] = useState(false);
  const [planes, setPlanes] = useState([]);
  const [abierta, setAbierta] = useState(false);
  const [items, setItems] = useState([lineaVacia()]);
  const [afectaIva, setAfectaIva] = useState(true);
  const [validez, setValidez] = useState(VALIDEZ_POR_DEFECTO);
  const [notas, setNotas] = useState('');
  const [ocupado, setOcupado] = useState(false);

  const cargar = async () => {
    try {
      const d = await conExito(listarCotizacionesApi(sessionId, personaId)).then((r) => r.json());
      setLista(d.cotizaciones || []); setSinTabla(!!d.sinTabla);
    } catch { setLista([]); }
  };
  useEffect(() => { if (personaId) cargar(); /* eslint-disable-next-line */ }, [personaId]);
  useEffect(() => {
    if (!abierta || planes.length) return;
    catalogoApi(sessionId).then((r) => r.json()).then((d) => setPlanes(d?.planes || [])).catch(() => {});
  }, [abierta, planes.length, sessionId]);

  const totales = useMemo(() => totalesDe(items, { afectaIva }), [items, afectaIva]);
  const problemas = problemasDeCotizacion({ items, validezDias: validez });

  const poner = (i, cambio) => setItems((xs) => xs.map((x, k) => (k === i ? { ...x, ...cambio } : x)));
  const elegirPlan = (i, planId) => {
    const p = planes.find((x) => String(x.id) === String(planId));
    poner(i, p
      ? { planId: p.id, descripcion: p.nombre, periodicidad: p.periodicidad || null, precioNeto: Math.round(Number(p.precioBase ?? p.precio_base ?? 0)) || '' }
      : { planId: '', periodicidad: null });
  };
  const reiniciar = () => { setItems([lineaVacia()]); setAfectaIva(true); setValidez(VALIDEZ_POR_DEFECTO); setNotas(''); };

  const guardar = async () => {
    if (problemas.length) return toast({ variant: 'destructive', title: 'Falta algo', description: problemas.join(' ') });
    setOcupado(true);
    try {
      const d = await conExito(crearCotizacionApi(sessionId, personaId, { items, afectaIva, validezDias: validez, notas })).then((r) => r.json());
      toast({ title: `Cotización N° ${d.cotizacion.numero} guardada`, description: 'Ahora envíala por correo o WhatsApp.' });
      setAbierta(false); reiniciar(); await cargar();
    } catch (e) {
      toast({ variant: 'destructive', title: 'No se pudo guardar', description: e.message });
    } finally { setOcupado(false); }
  };

  const enviar = async (cot, canal) => {
    setOcupado(true);
    // La ventana de WhatsApp se abre YA, en el clic: si se abre después de la
    // respuesta del servidor el navegador la bloquea por «ventana emergente».
    const ventana = canal === 'whatsapp' ? window.open('', '_blank') : null;
    try {
      const d = await conExito(enviarCotizacionApi(sessionId, personaId, cot.id, { canal })).then((r) => r.json());
      if (canal === 'whatsapp' && d.enlace) {
        if (ventana) ventana.location.href = d.enlace; else window.open(d.enlace, '_blank');
        toast({ title: 'Se abrió WhatsApp', description: 'Revisa el mensaje y presiona Enviar.' });
      } else {
        toast({ title: 'Cotización enviada', description: `A ${d.destino}.` });
      }
      await cargar(); onCambio?.();
    } catch (e) {
      ventana?.close();
      toast({ variant: 'destructive', title: 'No se pudo enviar', description: e.message });
    } finally { setOcupado(false); }
  };

  const marcar = async (cot, estado) => {
    setOcupado(true);
    try {
      await conExito(estadoCotizacionApi(sessionId, personaId, cot.id, estado));
      toast({ title: estado === 'aceptada' ? 'Cotización aceptada' : 'Cotización rechazada',
        description: estado === 'aceptada' ? 'Si ya es cliente, conviértelo desde la ficha para crear su empresa.' : undefined });
      await cargar();
    } catch (e) {
      toast({ variant: 'destructive', title: 'No se pudo cambiar', description: e.message });
    } finally { setOcupado(false); }
  };

  const inp = 'w-full rounded-lg border border-[#efe8dd] bg-white px-2 py-1.5 text-[12px] outline-none focus:border-emerald-500';

  return (
    <div className="bg-white border border-[#efe8dd] rounded-2xl p-4" data-testid="cotizaciones-persona">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-[10px] font-black text-slate-500 uppercase tracking-widest flex items-center gap-2">
          <FileText size={14} /> Cotizaciones{lista?.length ? ` (${lista.length})` : ''}
        </h3>
        {!sinTabla && !abierta && (
          <button type="button" onClick={() => setAbierta(true)} className="flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-500">
            <Plus size={12} /> Nueva
          </button>
        )}
      </div>

      {sinTabla && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
          Las cotizaciones se activan al aplicar la migración <b>2026-12-01_cotizaciones.sql</b>.
        </p>
      )}

      {abierta && (
        <div className="mb-3 space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/30 p-3">
          {items.map((x, i) => (
            <div key={i} className="grid grid-cols-12 gap-1.5">
              <select value={x.planId || ''} onChange={(e) => elegirPlan(i, e.target.value)} className={`${inp} col-span-12 sm:col-span-4`} aria-label="Plan del catálogo">
                <option value="">Línea libre…</option>
                {planes.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
              </select>
              <input value={x.descripcion} onChange={(e) => poner(i, { descripcion: e.target.value })} placeholder="Descripción" className={`${inp} col-span-12 sm:col-span-4`} />
              <input value={x.cantidad} onChange={(e) => poner(i, { cantidad: e.target.value.replace(/\D/g, '').slice(0, 3) })} inputMode="numeric" className={`${inp} col-span-3 sm:col-span-1 text-center`} aria-label="Cantidad" />
              <input value={x.precioNeto} onChange={(e) => poner(i, { precioNeto: e.target.value.replace(/\D/g, '').slice(0, 10) })} inputMode="numeric" placeholder="Neto $" className={`${inp} col-span-7 sm:col-span-2 text-right tabular-nums`} aria-label="Precio neto" />
              <button type="button" onClick={() => setItems((xs) => (xs.length > 1 ? xs.filter((_, k) => k !== i) : [lineaVacia()]))} className="col-span-2 sm:col-span-1 flex items-center justify-center text-slate-400 hover:text-red-500" aria-label="Quitar línea"><Trash2 size={13} /></button>
              {x.periodicidad && <p className="col-span-12 -mt-1 text-[10px] text-slate-400">Cobro {textoPeriodo(x.periodicidad)}</p>}
            </div>
          ))}
          <button type="button" onClick={() => setItems((xs) => [...xs, lineaVacia()])} className="text-[11px] font-bold text-emerald-700 hover:underline">+ Agregar línea</button>

          <div className="grid grid-cols-2 gap-2 pt-1">
            <label className="text-[11px] text-slate-600">Válida por (días)
              <input value={validez} onChange={(e) => setValidez(e.target.value.replace(/\D/g, '').slice(0, 3))} inputMode="numeric" className={`${inp} mt-0.5`} />
            </label>
            <label className="flex items-end gap-1.5 pb-1.5 text-[11px] text-slate-600">
              <input type="checkbox" checked={afectaIva} onChange={(e) => setAfectaIva(e.target.checked)} className="accent-emerald-600" /> Afecta a IVA
            </label>
          </div>
          <textarea value={notas} onChange={(e) => setNotas(e.target.value.slice(0, 2000))} rows={2} placeholder="Notas para el cliente (opcional)" className={inp} />

          <div className="flex items-end justify-between gap-2 border-t border-emerald-100 pt-2">
            <div className="text-[11px] text-slate-500 tabular-nums">
              Neto {pesos(totales.neto)}{afectaIva && <> · IVA {pesos(totales.iva)}</>}
              <div className="text-base font-bold text-slate-900">Total {pesos(totales.total)}</div>
            </div>
            <div className="flex gap-1.5">
              <button type="button" onClick={() => { setAbierta(false); reiniciar(); }} className="rounded-lg border border-[#efe8dd] bg-white px-2.5 py-1.5 text-[11px] text-slate-600">Cancelar</button>
              <button type="button" disabled={ocupado || problemas.length > 0} onClick={guardar} title={problemas.join(' ')} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-500 disabled:opacity-40">
                {ocupado ? <Loader2 size={12} className="animate-spin" /> : 'Guardar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {lista === null ? (
        <Loader2 size={13} className="animate-spin text-slate-300" />
      ) : lista.length === 0 && !abierta && !sinTabla ? (
        <p className="text-[11px] italic text-slate-400">Sin cotizaciones todavía.</p>
      ) : (
        <div className="space-y-2">
          {lista.map((c) => (
            <div key={c.id} className="border-b border-[#efe8dd] pb-2 last:border-0 last:pb-0">
              <div className="flex items-center gap-2">
                <span className="text-[12px] font-bold text-slate-800">N° {c.numero}</span>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${ESTADO[c.estado]?.c || ''}`}>{ESTADO[c.estado]?.t || c.estado}</span>
                <span className="ml-auto text-[12px] font-bold tabular-nums text-slate-900">{pesos(c.total)}</span>
              </div>
              <p className="mt-0.5 truncate text-[10px] text-slate-500">
                {(c.items || []).map((x) => x.descripcion).join(' · ')}
              </p>
              <p className="text-[10px] text-slate-400">
                {fecha(c.createdAt)}{c.creadoPorNombre ? ` · ${c.creadoPorNombre}` : ''}
                {c.enviadaAt ? ` · enviada por ${c.canalEnvio === 'whatsapp' ? 'WhatsApp' : 'correo'} el ${fecha(c.enviadaAt)}` : ''}
              </p>
              <div className="mt-1 flex flex-wrap gap-1">
                <button type="button" disabled={ocupado} onClick={() => enviar(c, 'correo')} className="flex items-center gap-1 rounded-md border border-[#efe8dd] px-2 py-0.5 text-[10px] text-slate-600 hover:border-emerald-400"><Mail size={11} /> {c.enviadaAt ? 'Reenviar' : 'Enviar'} por correo</button>
                <button type="button" disabled={ocupado} onClick={() => enviar(c, 'whatsapp')} className="flex items-center gap-1 rounded-md border border-[#efe8dd] px-2 py-0.5 text-[10px] text-slate-600 hover:border-emerald-400"><MessageCircle size={11} /> WhatsApp</button>
                {c.estado === 'enviada' && (
                  <>
                    <button type="button" disabled={ocupado} onClick={() => marcar(c, 'aceptada')} className="flex items-center gap-1 rounded-md border border-emerald-200 px-2 py-0.5 text-[10px] text-emerald-700"><Check size={11} /> Aceptó</button>
                    <button type="button" disabled={ocupado} onClick={() => marcar(c, 'rechazada')} className="flex items-center gap-1 rounded-md border border-red-200 px-2 py-0.5 text-[10px] text-red-600"><X size={11} /> No aceptó</button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
