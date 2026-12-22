import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2, RefreshCw, MessageCircle, Phone, CheckCircle2, Search } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { getCobranzaHoy, resolverCaso } from '@/services/cobranzaPlanService';
import { cerrarPromesaApi, registrarGestionApi } from '@/services/cobrosService';
import WhatsappCobranza from './WhatsappCobranza';

// MI COBRANZA DE HOY · 21-12-2026
// Qué hay que hacer hoy, en orden: primero lo que ya contestó el cliente o se
// venció, después las llamadas y al final los WhatsApp. Cada fila trae su botón;
// al hacerlo, sale de la lista. A quien no corresponde cobrarle hoy (promesa,
// disputa, acuerdo, tope de avisos) no aparece.
const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
const dia = (d) => { const s = String(d || ''); return s ? new Date(s.length === 10 ? `${s}T12:00:00` : s).toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit' }) : ''; };

const GRUPOS = [
  { id: 'responder', titulo: 'Contestaron o mandaron comprobante', tipos: ['respondio', 'comprobante'] },
  { id: 'compromisos', titulo: 'Promesas y cuotas', tipos: ['promesa', 'cuota', 'acuerdo_listo'] },
  { id: 'aprobar', titulo: 'Por aprobar o reactivar', tipos: ['aprobar', 'reactivar'] },
  { id: 'llamar', titulo: 'Para llamar', tipos: ['llamar'] },
  { id: 'whatsapp', titulo: 'Para escribir por WhatsApp', tipos: ['whatsapp'] },
];

const CobranzaHoy = ({ sessionId, usuarioId, onFicha, onPagar, onCuenta }) => {
  const navigate = useNavigate();
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [mios, setMios] = useState(false);
  const [q, setQ] = useState('');
  const [wa, setWa] = useState(null);
  const [haciendo, setHaciendo] = useState(null);

  const cargar = useCallback(async () => {
    setCargando(true); setError(null);
    try { const r = await getCobranzaHoy(sessionId); setD(r); onCuenta?.(r.items.length); } catch (e) { setError(e.message); }
    setCargando(false);
  }, [sessionId, onCuenta]);
  useEffect(() => { cargar(); }, [cargar]);

  const items = useMemo(() => (d?.items || []).filter((i) => (!mios || i.responsableId === usuarioId)
    && (!q.trim() || String(i.razonSocial).toLowerCase().includes(q.trim().toLowerCase()))), [d, mios, q, usuarioId]);

  const hacer = async (clave, fn, listo) => {
    setHaciendo(clave);
    try { await fn(); toast({ title: listo }); await cargar(); } catch (e) { toast({ variant: 'destructive', title: 'No se pudo', description: e.message }); }
    setHaciendo(null);
  };
  const promesa = (i, estado) => hacer(`${i.gestionId}`, async () => {
    const r = await (await cerrarPromesaApi(sessionId, i.gestionId, estado)).json();
    if (!r?.success) throw new Error(r?.message || 'Intenta de nuevo.');
  }, estado === 'cumplida' ? 'Promesa cumplida' : 'Quedó como no cumplida');
  const llame = (i) => {
    const texto = window.prompt(`¿Qué dijo ${i.razonSocial}? Queda en su seguimiento.`);
    if (!texto?.trim()) return undefined;
    return hacer(i.empresaId, async () => {
      const r = await (await registrarGestionApi(sessionId, { empresaId: i.empresaId, tipo: 'llamada', texto: texto.trim() })).json();
      if (!r?.success) throw new Error(r?.message || 'Intenta de nuevo.');
    }, 'Llamada anotada');
  };

  const boton = 'text-[12px] font-medium border rounded-md px-2.5 h-7 inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50';
  const verde = `${boton} border-emerald-200 text-emerald-800 bg-emerald-50 hover:bg-emerald-100`;
  const gris = `${boton} border-slate-200 text-slate-700 bg-white hover:bg-slate-50`;
  const acciones = (i) => {
    const ocupado = haciendo === (i.casoId || i.gestionId || i.empresaId);
    const caso = (a, listo) => hacer(i.casoId, () => resolverCaso(sessionId, i.casoId, a), listo);
    const pagar = i.facturas?.length > 0 && <button className={verde} onClick={() => onPagar(i.facturas[0].id)}>Buscar el pago</button>;
    switch (i.tipo) {
      case 'respondio': return <>{pagar}<button className={gris} onClick={() => navigate('/comunicaciones?sub=whatsapp')}>Ver el chat</button></>;
      case 'comprobante': return <>{pagar}<button className={gris} disabled={ocupado} onClick={() => caso('cerrar', 'Comprobante revisado')}>Ya lo revisé</button></>;
      case 'promesa': return <>{pagar}<button className={gris} disabled={ocupado} onClick={() => promesa(i, 'incumplida')}>No cumplió</button></>;
      case 'cuota': return pagar;
      case 'acuerdo_listo': return <button className={verde} disabled={ocupado} onClick={() => caso('cerrar', 'Acuerdo terminado')}>Cerrar acuerdo</button>;
      case 'reactivar': return <button className={verde} disabled={ocupado} onClick={() => caso('cerrar', 'Servicio reactivado')}>Ya lo reactivé</button>;
      case 'aprobar': return i.pedidoPorId === usuarioId
        ? <span className="text-[12px] text-slate-500">Espera a otra persona</span>
        : <><button className={verde} disabled={ocupado} onClick={() => caso('aprobar', 'Aprobado')}>Aprobar</button><button className={gris} disabled={ocupado} onClick={() => caso('rechazar', 'Rechazado')}>Rechazar</button></>;
      case 'llamar': return <>{i.telefono && <a className={gris} href={`tel:${String(i.telefono).replace(/[^\d+]/g, '')}`}><Phone size={13} /> {i.telefono}</a>}<button className={verde} disabled={ocupado} onClick={() => llame(i)}>Ya lo llamé</button></>;
      default: return <button className={verde} onClick={() => setWa(i)}><MessageCircle size={13} /> Escribir</button>;
    }
  };

  if (error) return <p className="text-[13px] text-red-700 p-6">{error} <button onClick={cargar} className="underline">Reintentar</button></p>;
  if (!d) return <div className="flex justify-center py-16"><Loader2 className="animate-spin text-slate-400" /></div>;

  return (
    <div className="h-full min-h-0 flex flex-col gap-2" data-testid="cobranza-hoy">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-64"><Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar cliente" aria-label="Buscar cliente" className="w-full pl-8 pr-2 py-1.5 border border-[#efe8dd] rounded-lg text-xs" /></div>
        <label className="text-[12.5px] text-slate-700 inline-flex items-center gap-1.5"><input type="checkbox" className="accent-[#199b4d]" checked={mios} onChange={(e) => setMios(e.target.checked)} /> Solo los míos</label>
        <span className="text-[12.5px] text-slate-500">{items.length === 1 ? '1 cosa por hacer' : `${items.length} cosas por hacer`}</span>
        <button onClick={cargar} disabled={cargando} className="ml-auto flex items-center gap-1.5 bg-white hover:bg-slate-50 border border-[#efe8dd] text-slate-600 px-3 py-1.5 rounded-lg text-xs"><RefreshCw size={13} className={cargando ? 'animate-spin' : ''} /> Actualizar</button>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto space-y-4 pb-4">
        {items.length === 0 && (
          <div className="text-center py-16 text-slate-500"><CheckCircle2 className="mx-auto mb-2 text-emerald-600" size={28} /><p className="text-[13.5px]">{d.items.length ? 'Nada con ese filtro.' : 'No queda nada por hacer hoy.'}</p></div>
        )}
        {GRUPOS.map((g) => {
          const filas = items.filter((i) => g.tipos.includes(i.tipo));
          if (!filas.length) return null;
          return (
            <section key={g.id}>
              <h3 className="text-[13px] font-semibold text-slate-800 mb-1.5">{g.titulo} <span className="font-normal text-slate-500">{filas.length}</span></h3>
              <ul className="border border-[#efe8dd] rounded-lg bg-white divide-y divide-[#f5f0e8]">
                {filas.map((i, k) => (
                  <li key={`${i.tipo}-${i.casoId || i.gestionId || i.empresaId}-${k}`} className="px-3 py-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <div className="min-w-0 flex-1 basis-64">
                      <button onClick={() => onFicha(i.empresaId)} className="text-[13px] font-medium text-slate-800 hover:underline underline-offset-2 text-left truncate max-w-full">{i.razonSocial}</button>
                      <p className="text-[12px] text-slate-600">{i.detalle}{i.responsable ? <span className="text-slate-400"> · {i.responsable.split(' ')[0]}</span> : null}</p>
                    </div>
                    {i.falta > 0 && <span className="text-[13px] tabular-nums text-slate-800">{clp(i.falta)}</span>}
                    <span className="text-xs text-slate-400 tabular-nums w-10 text-right">{dia(i.fecha)}</span>
                    <div className="flex items-center gap-1.5">{acciones(i)}</div>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      {wa && <WhatsappCobranza key={wa.empresaId} empresaId={wa.empresaId} razonSocial={wa.razonSocial} contacto={wa.nombreRep} telefono={wa.telefono} facturas={wa.facturas} plantilla={wa.plantilla} sessionId={sessionId}
        onEnviado={async (texto) => { if (texto) await registrarGestionApi(sessionId, { empresaId: wa.empresaId, tipo: 'whatsapp', texto }).catch(() => {}); cargar(); }} onCerrar={() => setWa(null)} />}
    </div>
  );
};

export default CobranzaHoy;
