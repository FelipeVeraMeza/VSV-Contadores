// COBRO CON TARJETA · la pantalla del equipo · 23-12-2026
// ----------------------------------------------------------------------------
// La regla de Felipe del 23-12-2026: nunca se carga una tarjeta sin que alguien lo
// pida viendo el monto, y pasan 1 o 2 días para poder cancelarlo.
//   · «Por pedir»: las facturas de quienes tienen tarjeta. Se eligen y se piden.
//   · «Cobros pedidos»: qué día se carga cada una, con el botón para cancelar.
//   · «Tarjetas»: pausar un mes, dar de baja y copiar el enlace para registrarla.
//   · «Cargos»: lo cobrado, lo rechazado y qué hizo cada pasada.
// Pedir, pausar y dar de baja: solo administradores (el servidor lo exige).
// Servidor: src/services/flow/cargoTarjeta.js · rutas /api/conciliacion/tarjetas
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, CalendarOff, Copy, Loader2, Play, Search, Trash2, X } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { toast } from '@/components/ui/use-toast';
import { Panel, Dato, Vacio, Cargando, Falla, BTN, BTN_VERDE, CAMPO, clp, dma } from '@/components/bancos/piezas';
import { tarjetasApi, vistaPreviaTarjetasApi, enlaceTarjetaApi, pedirCobrosTarjetaApi, cancelarCobroTarjetaApi, pausarTarjetaApi, bajaTarjetaApi } from '@/services/conciliacionService';
import { hoyChile, sumarDias } from '@/lib/hoyChile';
import { ESPERAS, ESPERA_DIAS, HORA_CARGO } from '@/lib/cargoTarjeta';

const leer = async (res) => {
  const d = await res.json().catch(() => ({}));
  if (!res.ok || d?.success === false) throw new Error(d?.message || `Error ${res.status}`);
  return d;
};
const ESTADO_CARGO = {
  pagado: { texto: 'Cobrado', punto: 'bg-emerald-500' },
  rechazado: { texto: 'Rechazado', punto: 'bg-rose-500' },
  error: { texto: 'No se cobró', punto: 'bg-rose-500' },
  dudoso: { texto: 'Sin confirmar', punto: 'bg-amber-500' },
  creando: { texto: 'Sin confirmar', punto: 'bg-amber-500' },
};
const Punto = ({ de }) => <span className="inline-flex items-center gap-1.5 whitespace-nowrap"><i className={`h-1.5 w-1.5 rounded-full ${de.punto}`} aria-hidden="true" />{de.texto}</span>;
const sinTildes = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const mesTexto = (m) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('es-CL', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const suma = (filas) => filas.reduce((s, f) => s + (Number(f.monto) || 0), 0);
const facturas = (n) => `${n} factura${n === 1 ? '' : 's'}`;
const LINEAS = 12;

function Estado({ a }) {
  const [tono, titulo, texto] = !a.encendido
    ? ['border-[#efe8dd] bg-white', 'El cobro con tarjeta está apagado', 'No se le ofrece a ningún cliente ni se cobra a nadie. Puedes mirar esta pantalla y dar de baja tarjetas.']
    : a.modoPrueba
      ? ['border-amber-200 bg-amber-50', 'En modo prueba', 'Solo se le cobra a la empresa propia. A los clientes no se les ofrece ni se les cobra.']
      : ['border-emerald-200 bg-emerald-50', 'Prendido', `Solo se carga lo que tú pides, a las ${HORA_CARGO} del día que elijas. Hasta ese momento lo puedes cancelar.`];
  return (
    <div className={`rounded-xl border px-4 py-3 ${tono}`} role="status">
      <p className="text-sm font-semibold text-slate-900">{titulo}</p>
      <p className="text-xs leading-relaxed text-slate-600">{texto} Tope por cobro: {clp(a.tope)}. Máximo {a.limiteDiario} cobros al día.</p>
      {!a.constancia && <p className="mt-1 text-xs text-amber-800">Falta aplicar la migración 2026-12-23_tarjeta_autorizacion.sql: sin ella no se puede registrar ninguna tarjeta ni pedir cobros.</p>}
    </div>
  );
}

export default function CobroAutomatico() {
  const { user } = useAuth();
  const sid = user?.sessionId;
  const admin = user?.rol === 'Administrador';
  const hoy = hoyChile();
  const qc = useQueryClient();
  const [ocupado, setOcupado] = useState(null);
  const [busca, setBusca] = useState('');
  const [marcadas, setMarcadas] = useState(() => new Set());
  const [espera, setEspera] = useState(ESPERA_DIAS);
  const [avisar, setAvisar] = useState(true);

  const datos = useQuery({ queryKey: ['tarjetas'], queryFn: async () => leer(await tarjetasApi(sid)), enabled: !!sid });
  const previa = useQuery({ queryKey: ['tarjetas-previa'], queryFn: async () => leer(await vistaPreviaTarjetasApi(sid)), enabled: !!sid });

  const hacer = async (clave, fn, exito) => {
    setOcupado(clave);
    try {
      const r = await fn();
      const t = exito(r);
      toast(typeof t === 'string' ? { title: t } : t);
    } catch (e) {
      toast({ variant: 'destructive', title: 'No se pudo', description: e.message });
    } finally {
      // También si falló: quizá otra persona lo cambió antes.
      qc.invalidateQueries({ queryKey: ['tarjetas'] });
      qc.invalidateQueries({ queryKey: ['tarjetas-previa'] });
      setOcupado(null);
    }
  };

  const { porPedir, pedidas, fuera } = useMemo(() => {
    const r = { porPedir: [], pedidas: [], fuera: [] };
    for (const f of previa.data?.items || []) {
      if (f.fueraPorPrueba) r.fuera.push({ ...f, motivo: 'modo prueba: no se le cobra a clientes' });
      // Un pedido que ya no sirve (cambió el saldo) hay que pedirlo de nuevo.
      else if (f.accion === 'pedir' || f.detener) r.porPedir.push(f.detener ? { ...f, avisos: [f.motivo, ...(f.avisos || [])] } : f);
      else if (f.solicitud) r.pedidas.push(f);
      else r.fuera.push(f);
    }
    r.pedidas.sort((a, b) => String(a.dia || a.solicitud.dia).localeCompare(String(b.dia || b.solicitud.dia)) || String(a.empresa).localeCompare(b.empresa));
    return r;
  }, [previa.data]);
  const enlaces = useMemo(() => {
    const q = sinTildes(busca.trim());
    const todas = datos.data?.sinTarjeta || [];
    return q ? todas.filter((x) => sinTildes(x.empresa).includes(q)) : todas;
  }, [datos.data, busca]);

  if (datos.isLoading) return <Cargando />;
  if (datos.isError) return <Falla>No se pudo cargar el cobro con tarjeta: {datos.error.message}</Falla>;
  const { automatico: a, tarjetas = [], cargos = [], corridas = [], sinTarjeta = [] } = datos.data;
  const inscritas = tarjetas.filter((t) => t.estado === 'inscrita');
  const sinConfirmar = cargos.filter((c) => ['dudoso', 'creando'].includes(c.estado)).length;
  const mes = hoy.slice(0, 7);
  const puedePedir = admin && a.encendido && a.constancia;
  const dia = sumarDias(hoy, espera);

  const elegidas = porPedir.filter((f) => marcadas.has(f.cobroId));
  const sinAvisos = porPedir.filter((f) => !f.avisos?.length);
  const todas = sinAvisos.length > 0 && sinAvisos.every((f) => marcadas.has(f.cobroId));
  const marcar = (id) => setMarcadas((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
  const marcarTodas = () => setMarcadas(todas ? new Set() : new Set(sinAvisos.map((f) => f.cobroId)));

  const pedir = () => {
    const lista = elegidas.slice(0, LINEAS).map((f) => `· ${f.empresa}, factura ${f.folio}: ${clp(f.monto)}${f.avisos?.length ? ` (OJO: ${f.avisos.join('; ')})` : ''}`);
    if (elegidas.length > LINEAS) lista.push(`· y ${elegidas.length - LINEAS} más`);
    if (!window.confirm(`El ${dma(dia)} a las ${HORA_CARGO} se cargarán ${clp(suma(elegidas))} por ${facturas(elegidas.length)}:\n\n${lista.join('\n')}\n\nHoy no se cobra nada, y hasta ese momento lo puedes cancelar.${avisar ? ' A cada cliente le llega un correo con el monto y el día.' : ''}\n\n¿Pedir el cobro?`)) return;
    hacer('pedir', async () => leer(await pedirCobrosTarjetaApi(sid, {
      cobros: elegidas.map((f) => ({ cobroId: f.cobroId, monto: f.monto, revisado: Boolean(f.avisos?.length) })), espera, avisar,
    })), (r) => {
      setMarcadas(new Set());
      const no = r.fuera.length ? `Quedaron fuera ${r.fuera.length}: ${r.fuera.slice(0, 4).map((x) => `${x.empresa || 'factura'}: ${x.motivo}`).join('; ')}${r.fuera.length > 4 ? '…' : ''}.` : null;
      return r.programadas.length
        ? { title: `${facturas(r.programadas.length)} por ${clp(suma(r.programadas))} para el ${dma(r.dia)}`, description: no || 'Lo puedes cancelar hasta ese día.' }
        : { variant: 'destructive', title: 'No se pidió ningún cobro', description: no };
    });
  };
  const cancelar = (f) => {
    if (!window.confirm(`Se cancela el cobro de ${clp(f.solicitud.monto)} a ${f.empresa}, factura ${f.folio}. No se le carga nada.${f.solicitud.avisada ? ' Como ya se le avisó, le llega un correo diciendo que no se hará.' : ''}\n\n¿Cancelar el cobro?`)) return;
    hacer(`cancelar-${f.solicitud.id}`, async () => leer(await cancelarCobroTarjetaApi(sid, f.solicitud.id)), () => 'Cobro cancelado');
  };
  const pausar = (t) => {
    if (t.pausaMes) {
      hacer(`pausa-${t.empresaId}`, async () => leer(await pausarTarjetaApi(sid, t.empresaId, { mes: null })), () => 'Pausa quitada');
      return;
    }
    const motivo = window.prompt(`No cobrarle a ${t.empresa} en ${mesTexto(mes)}. Si tenía un cobro pedido, no se hace. ¿Por qué? (queda anotado)`);
    if (motivo === null) return;
    if (!motivo.trim()) { toast({ variant: 'destructive', title: 'Escribe el motivo de la pausa' }); return; }
    hacer(`pausa-${t.empresaId}`, async () => leer(await pausarTarjetaApi(sid, t.empresaId, { mes, motivo })), () => `No se le cobra en ${mesTexto(mes)}`);
  };
  const baja = (t) => {
    if (!window.confirm(`Se borra la tarjeta terminada en ${t.ultimos || '—'} de ${t.empresa}, se cancelan sus cobros pedidos y no se le cobra más. Para volver, el cliente tiene que registrarla de nuevo.\n\n¿Dar de baja?`)) return;
    hacer(`baja-${t.empresaId}`, async () => leer(await bajaTarjetaApi(sid, t.empresaId)), (r) => (r.pendienteEnFlow
      ? { variant: 'destructive', title: 'Ya no se le cobra, pero falta borrarla en Flow', description: 'Flow no respondió. Bórrala a mano en su portal.' }
      : 'Tarjeta dada de baja'));
  };
  const copiar = (x) => hacer(`enlace-${x.empresaId}`, async () => {
    const r = await leer(await enlaceTarjetaApi(sid, x.empresaId));
    await navigator.clipboard.writeText(r.url);
    return r;
  }, (r) => ({ title: 'Enlace copiado', description: `Es solo para ${x.empresa}, de un uso, y vence el ${dma(r.vence)}. Guarda la tarjeta y no cobra nada.` }));

  return (
    <div className="flex min-w-0 flex-col gap-3 overflow-auto pb-4">
      <Estado a={a} />
      <section className="grid grid-cols-2 divide-[#efe8dd] rounded-xl border border-[#efe8dd] bg-white md:grid-cols-4 md:divide-x">
        <Dato titulo="Clientes con tarjeta" valor={inscritas.length} nota={`${tarjetas.filter((t) => t.pausaMes === mes).length} en pausa este mes`} />
        <Dato titulo="Por pedir" valor={previa.isLoading ? '…' : porPedir.length} nota={clp(suma(porPedir))} />
        <Dato titulo="Cobros pedidos" valor={previa.isLoading ? '…' : pedidas.length} nota={clp(suma(pedidas))} />
        <Dato titulo="Sin confirmar en Flow" valor={sinConfirmar} alerta={sinConfirmar > 0} nota="se aclaran solos en el día" />
      </section>

      {pedidas.length > 0 && (
        <Panel titulo="Cobros pedidos" ayuda={`Se cargan a las ${HORA_CARGO} de su día. Si el cliente paga antes, no se le cobra.`}>
          <ul className="max-h-96 divide-y divide-[#f1ece2] overflow-auto text-xs">
            {pedidas.map((f) => (
              <li key={f.cobroId} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-2 md:grid-cols-[minmax(0,1.4fr)_110px_90px_minmax(0,1.8fr)_auto]">
                <span className="truncate font-medium text-slate-900" title={f.empresa}>{f.empresa}</span>
                <span className="order-1 col-span-2 text-slate-500 md:order-none md:col-span-1">Factura {f.folio}</span>
                <span className="text-right font-medium tabular-nums text-slate-900">{clp(f.solicitud.monto)}</span>
                <span className="order-1 col-span-2 text-slate-600 md:order-none md:col-span-1">
                  <Punto de={f.accion === 'revisar' ? { texto: 'Por revisar', punto: 'bg-amber-500' } : f.accion === 'saltar' ? { texto: 'No se cobrará', punto: 'bg-slate-300' } : { texto: `El ${dma(f.dia || f.solicitud.dia)}`, punto: 'bg-emerald-500' }} />
                  <span className="text-slate-500">{f.accion === 'revisar' || f.accion === 'saltar' ? ` · ${f.motivo}` : f.vuelta === 2 ? ' · la tarjeta rechazó, es el reintento' : ''} · ···{f.ultimos || '—'}{f.solicitud.por ? ` · lo pidió ${f.solicitud.por}` : ''}{f.solicitud.avisada ? ' · cliente avisado' : ''}</span>
                </span>
                <button className={`${BTN} order-1 col-span-2 md:order-none md:col-span-1`} disabled={!!ocupado} onClick={() => cancelar(f)}>{ocupado === `cancelar-${f.solicitud.id}` ? <Loader2 size={12} className="animate-spin" /> : <X size={12} />} Cancelar</button>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <Panel titulo="Por pedir" ayuda="Facturas por pagar de clientes con tarjeta. Mientras no las pidas, no se cobran."
        accion={puedePedir && porPedir.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-slate-600">
            <label className="flex items-center gap-1.5">Cobrar en
              <select value={espera} onChange={(e) => setEspera(Number(e.target.value))} className={`${CAMPO} !w-auto`}>
                {ESPERAS.map((n) => <option key={n} value={n}>{n} día{n === 1 ? '' : 's'} (el {dma(sumarDias(hoy, n))})</option>)}
              </select></label>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={avisar} onChange={(e) => setAvisar(e.target.checked)} className="accent-emerald-600" /> Avisar al cliente por correo</label>
            <button className={BTN_VERDE} disabled={!!ocupado || !elegidas.length} onClick={pedir}>
              {ocupado === 'pedir' ? <Loader2 size={12} className="animate-spin" /> : <CalendarClock size={13} />} {elegidas.length ? `Pedir cobro de ${clp(suma(elegidas))}` : 'Pedir cobro'}</button>
          </div>
        )}>
        {previa.isLoading ? <Cargando /> : previa.isError ? <Vacio>No se pudo cargar: {previa.error.message}</Vacio> : !porPedir.length ? <Vacio>{pedidas.length ? 'No queda ninguna factura por pedir.' : 'Ningún cliente con tarjeta tiene facturas por cobrar.'}</Vacio> : <>
          {puedePedir && sinAvisos.length > 0 && (
            <label className="flex items-center gap-2 border-b border-[#f1ece2] px-4 py-2 text-xs text-slate-600">
              <input type="checkbox" checked={todas} onChange={marcarTodas} className="accent-emerald-600" /> Elegir todas{sinAvisos.length < porPedir.length ? ` las que no tienen avisos (${sinAvisos.length})` : ` (${sinAvisos.length})`}
            </label>
          )}
          <ul className="max-h-[28rem] divide-y divide-[#f1ece2] overflow-auto text-xs">
            {porPedir.map((f) => (
              <li key={f.cobroId}>
                <label className={`grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-2 md:grid-cols-[auto_minmax(0,1.4fr)_110px_90px_minmax(0,1.8fr)] ${puedePedir ? 'cursor-pointer hover:bg-slate-50' : ''}`}>
                  <input type="checkbox" checked={marcadas.has(f.cobroId)} disabled={!puedePedir} onChange={() => marcar(f.cobroId)} className="accent-emerald-600" aria-label={`Elegir la factura ${f.folio} de ${f.empresa}`} />
                  <span className="truncate font-medium text-slate-900" title={f.empresa}>{f.empresa}</span>
                  <span className="order-1 col-span-2 col-start-2 text-slate-500 md:order-none md:col-span-1 md:col-start-auto">Factura {f.folio}</span>
                  <span className="text-right font-medium tabular-nums text-slate-900">{clp(f.monto)}</span>
                  <span className={`order-1 col-span-2 col-start-2 md:order-none md:col-span-1 md:col-start-auto ${f.avisos?.length ? 'text-amber-800' : 'text-slate-500'}`}>{f.avisos?.length ? f.avisos.join(' · ') : `···${f.ultimos || '—'}${f.vence ? ` · vence el ${dma(f.vence)}` : ''}`}</span>
                </label>
              </li>
            ))}
          </ul>
        </>}
        {fuera.length > 0 && (
          <details className="border-t border-[#efe8dd] px-4 py-2 text-xs text-slate-600">
            <summary className="cursor-pointer">{facturas(fuera.length)} que no se {fuera.length === 1 ? 'puede' : 'pueden'} cobrar ahora</summary>
            <ul className="mt-1 max-h-60 space-y-1 overflow-auto">
              {fuera.map((f) => <li key={f.cobroId}><span className="text-slate-900">{f.empresa}</span>{f.folio ? `, factura ${f.folio}` : ''}: {f.motivo}</li>)}
            </ul>
          </details>
        )}
      </Panel>

      <div className="grid min-w-0 gap-3 xl:grid-cols-2">
        <Panel titulo="Tarjetas registradas" ayuda="La tarjeta la guarda Flow. Acá solo quedan el tipo y los últimos 4 números.">
          {!tarjetas.filter((t) => t.estado !== 'sin_tarjeta').length ? <Vacio>Ningún cliente ha registrado su tarjeta todavía.</Vacio> : (
            <ul className="max-h-96 divide-y divide-[#f1ece2] overflow-auto text-xs">
              {tarjetas.filter((t) => t.estado !== 'sin_tarjeta').map((t) => (
                <li key={t.empresaId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
                  <div className="min-w-0 flex-1 basis-48">
                    <p className="truncate font-medium text-slate-900" title={t.empresa}>{t.empresa}</p>
                    <p className="text-slate-500">{t.estado === 'baja' ? `De baja desde el ${dma(t.bajaEl)}${t.bajaPor ? ` · ${t.bajaPor}` : ''}` : `${t.tipo || 'Tarjeta'} ···${t.ultimos || '—'} · desde el ${dma(t.inscritaEl)}`}</p>
                    {t.pausaMes && <p className="text-amber-800">En pausa: {mesTexto(t.pausaMes)}{t.pausaMotivo ? ` · ${t.pausaMotivo}` : ''}</p>}
                  </div>
                  {admin && t.estado === 'inscrita' && <span className="flex gap-1.5">
                    <button className={BTN} disabled={!!ocupado} onClick={() => pausar(t)}>{t.pausaMes ? <Play size={12} /> : <CalendarOff size={13} />} {t.pausaMes ? 'Quitar pausa' : 'No cobrar este mes'}</button>
                    <button className={`${BTN} !text-rose-700`} disabled={!!ocupado} onClick={() => baja(t)}><Trash2 size={12} /> Dar de baja</button>
                  </span>}
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel titulo="Clientes sin tarjeta" ayuda="Copia el enlace y mándaselo. Registra su tarjeta en Flow y no se le cobra nada, pague como pague hoy.">
          {!a.encendido ? <Vacio>Con el cobro con tarjeta apagado no se crean enlaces.</Vacio> : !sinTarjeta.length ? <Vacio>{a.modoPrueba ? 'En modo prueba solo sale la empresa propia, y ya tiene tarjeta.' : 'Todos los clientes de la cartera tienen tarjeta.'}</Vacio> : <>
            <label className="relative block px-4 py-2"><span className="sr-only">Buscar cliente</span><Search size={13} className="absolute left-6 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar cliente" className={`${CAMPO} !pl-7`} /></label>
            <ul className="max-h-80 divide-y divide-[#f1ece2] overflow-auto text-xs">
              {enlaces.slice(0, 60).map((x) => (
                <li key={x.empresaId} className="flex items-center gap-3 px-4 py-1.5">
                  <span className="min-w-0 flex-1 truncate text-slate-900" title={x.empresa}>{x.empresa}</span>
                  {x.sinCorreo ? <span className="py-2 text-slate-500">Falta su correo en la ficha</span>
                    : <button className={BTN} disabled={!!ocupado} onClick={() => copiar(x)}>{ocupado === `enlace-${x.empresaId}` ? <Loader2 size={12} className="animate-spin" /> : <Copy size={12} />} Copiar enlace</button>}
                </li>
              ))}
            </ul>
            {enlaces.length > 60 && <p className="px-4 py-2 text-xs text-slate-500">Se muestran 60 de {enlaces.length}: busca al cliente.</p>}
            {!enlaces.length && <Vacio>Ninguno calza con «{busca}».</Vacio>}
          </>}
        </Panel>
      </div>

      <div className="grid min-w-0 gap-3 xl:grid-cols-2">
        <Panel titulo="Últimos cargos" ayuda="Lo cobrado espera tu visto bueno en «Pagos por aprobar».">
          {!cargos.length ? <Vacio>Todavía no se ha hecho ningún cargo.</Vacio> : (
            <ul className="max-h-96 divide-y divide-[#f1ece2] overflow-auto text-xs">
              {cargos.map((c) => (
                <li key={c.id} className="grid grid-cols-[1fr_auto] gap-x-3 px-4 py-2">
                  <span className="truncate font-medium text-slate-900" title={c.empresa}>{c.empresa}</span>
                  <span className="text-right font-medium tabular-nums text-slate-900">{clp(c.monto)}</span>
                  <span className="text-slate-500">{dma(c.dia)} · factura {c.folio}{c.hechoPor ? ` · lo pidió ${c.hechoPor}` : ''}{c.vuelta === 2 ? ' · reintento' : ''}{c.motivo ? ` · ${c.motivo}` : ''}</span>
                  <span className="text-right text-slate-700"><Punto de={ESTADO_CARGO[c.estado] || ESTADO_CARGO.dudoso} />{c.estado === 'pagado' && c.revision === 'aprobado' ? <span className="text-slate-500"> · aprobado</span> : null}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel titulo="Pasadas" ayuda={`Qué se cobró cada día a las ${HORA_CARGO}.`}>
          {!corridas.length ? <Vacio>Todavía no ha corrido.</Vacio> : (
            <ul className="max-h-96 divide-y divide-[#f1ece2] overflow-auto text-xs">
              {corridas.map((c) => {
                const r = c.resultado || {};
                return (
                  <li key={c.dia} className="px-4 py-2">
                    <p className="flex justify-between gap-3"><span className="font-medium text-slate-900">{dma(c.dia)}</span>
                      <span className={c.estado === 'fallida' ? 'text-rose-700' : 'text-slate-500'}>{c.estado === 'hecha' ? `terminó a las ${String(c.terminoA).slice(11)}` : c.estado === 'fallida' ? 'no se cobró' : 'en curso'}</span></p>
                    {c.estado === 'fallida' ? <p className="text-slate-600">{r.motivo || r.error || 'Sin detalle.'}</p> : (
                      <p className="text-slate-600">{r.cobrados?.length || 0} cobrados ({clp(suma(r.cobrados || []))}) · {r.rechazados?.length || 0} rechazados · {r.revisar?.length || 0} por revisar{r.porLimite ? ` · ${r.porLimite} para mañana por el límite` : ''}</p>
                    )}
                    {[['Rechazado', r.rechazados], ['Por revisar', r.revisar], ['Pedido que no se cobró', r.cerrados]].flatMap(([que, xs]) => (xs || []).map((x) => (
                      <p key={`${que}-${x.folio}`} className="text-slate-500">{que}: {x.empresa}, factura {x.folio}{x.motivo ? `: ${x.motivo}` : ''}</p>)))}
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
