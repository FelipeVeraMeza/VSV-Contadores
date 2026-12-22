// LA PLATA DE LA OFICINA · cuánto entró contra la meta, cuánto falta, cuánto
// está vencido y qué hay en el banco. Cada cifra lleva a su pantalla.
import React, { Suspense, useState } from 'react';
import { ChevronRight, Loader2, MessageCircle } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { getFichaCobranzaApi, registrarGestionApi } from '@/services/cobrosService';
import { ENLACE, Lineas, MESES, Monto, NoSeLeyo, REGLA, Tarjeta, haceCuanto } from './piezas';

// Pesa y se usa a veces: se baja recién al apretar el botón.
const WhatsappCobranza = React.lazy(() => import('@/components/facturacion/cobranza/WhatsappCobranza'));

const Celda = ({ titulo, valor, pie, tono = 'text-slate-900', onClick, children, ...resto }) => (
  <button type="button" onClick={onClick} className={`group flex min-w-0 flex-col items-stretch justify-start border-b border-r px-4 py-4 text-left hover:bg-[#faf8f4] focus-visible:bg-[#faf8f4] focus-visible:outline-none sm:px-5 ${REGLA}`} {...resto}>
    <span className="flex items-center justify-between gap-1 text-[12.5px] text-slate-600">{titulo}<ChevronRight className="h-3.5 w-3.5 text-slate-300 group-hover:text-slate-500" aria-hidden /></span>
    <span className={`mt-1.5 block truncate text-[19px] font-semibold leading-tight tabular-nums tracking-[-0.01em] sm:text-[23px] ${tono}`}>{valor}</span>
    {children}
    <span className="mt-1 block text-[12px] leading-snug text-slate-600">{pie}</span>
  </button>
);

const COLUMNAS = { 2: 'xl:grid-cols-2', 3: 'xl:grid-cols-3', 4: 'xl:grid-cols-4', 5: 'xl:grid-cols-5' };
const pieEn7 = ({ facturas, promesas }) => [facturas && `${facturas} factura${facturas === 1 ? ' vence' : 's vencen'}`, promesas && `${promesas} promesa${promesas === 1 ? '' : 's'} de pago`].filter(Boolean).join(' · ') || 'No vence nada esos días';

export const Plata = ({ cobranza, meta, banco, onIr }) => (
  <Tarjeta titulo="La plata de la oficina" className="overflow-hidden">
    <div className={`-mb-px -mr-px grid grid-cols-2 ${COLUMNAS[2 + (meta?.pct != null) + (banco?.saldo != null) + Boolean(cobranza.en7)]} [&>*:last-child:nth-child(odd)]:col-span-2 xl:[&>*:last-child:nth-child(odd)]:col-span-1`} data-testid="dashboard-cobranza">
      {meta?.pct != null && (
        <Celda titulo="Cobrado este mes" valor={<Monto valor={meta.cobrado} />} onClick={() => onIr('/facturacion?sub=cobranza')} data-testid="dashboard-meta"
          pie={<>{meta.pct} % de lo que vence este mes · meta {meta.objetivo} %{meta.faltaParaMeta > 0 && <> · faltan <Monto valor={meta.faltaParaMeta} /></>}</>}>
          <span className="relative mt-2 block h-1.5 rounded-full bg-[#f0eae0]" aria-hidden>
            <span className={`block h-full rounded-full ${meta.pct >= meta.objetivo ? 'bg-emerald-600' : 'bg-amber-500'}`} style={{ width: `${Math.min(100, meta.pct)}%` }} />
            <span className="absolute -top-1 h-3.5 w-0.5 bg-slate-600" style={{ left: `${meta.objetivo}%` }} />
          </span>
        </Celda>
      )}
      <Celda titulo="Por cobrar" valor={<Monto valor={cobranza.porCobrar} />} onClick={() => onIr('/facturacion?sub=cobranza&filtro=PENDIENTE_PAGO')}
        pie={`${cobranza.clientesConDeuda} cliente${cobranza.clientesConDeuda === 1 ? '' : 's'} con saldo · con IVA`} />
      <Celda titulo="Vencido" valor={<Monto valor={cobranza.vencido} />} tono={cobranza.vencido > 0 ? 'text-red-700' : 'text-slate-900'} onClick={() => onIr('/facturacion?sub=cobranza&filtro=VENCIDOS')}
        pie={cobranza.porCobrar ? `${Math.round((cobranza.vencido / cobranza.porCobrar) * 100)} % de lo que te deben` : 'Nadie debe nada'} />
      {cobranza.en7 && (
        <Celda titulo="Debería entrar en 7 días" valor={<Monto valor={cobranza.en7.monto} />} onClick={() => onIr('/facturacion?sub=cobranza&filtro=PENDIENTE_PAGO')} data-testid="dashboard-en7" pie={pieEn7(cobranza.en7)} />
      )}
      {banco?.saldo != null && (
        <Celda titulo="En el banco" valor={<Monto valor={banco.saldo} />} onClick={() => onIr('/bancos#movimientos')} data-testid="dashboard-banco"
          pie={banco.error ? <span className="text-red-700">No se está actualizando · último dato {haceCuanto(banco.actualizado)}</span> : `Actualizado ${haceCuanto(banco.actualizado)}`} />
      )}
    </div>
  </Tarjeta>
);

export const Atrasos = ({ deudores, user, onIr, onUsar, className }) => {
  const [abriendo, setAbriendo] = useState(null);
  const [wa, setWa] = useState(null);
  const sid = user?.sessionId;
  // Abre el mismo mensaje de Cobranza, ya escrito. No sale nada hasta apretar
  // «Enviar» ahí: el horario, el tope y «no me escriban» los revisa el servidor.
  const escribir = async (d) => {
    setAbriendo(d.empresaId); onUsar?.('whatsapp');
    try {
      const r = await getFichaCobranzaApi(sid, d.empresaId); const f = await r.json().catch(() => ({}));
      if (!r.ok || !f.success) throw new Error(f.message || 'No se pudo leer lo que debe.');
      const facturas = (f.cobros || []).filter((c) => c.estado === 'PENDIENTE_PAGO' && c.folio);
      if (!facturas.length) throw new Error('No tiene facturas emitidas por pagar.');
      setWa({ d, facturas, emp: f.empresa || {}, ya: (f.gestion || []).filter((g) => ['correo', 'whatsapp'].includes(g.tipo)).length });
    } catch (e) { toast({ variant: 'destructive', title: 'No se pudo abrir el mensaje', description: e.message }); }
    setAbriendo(null);
  };
  return (
  <Tarjeta titulo="Los que más se atrasan" className={className} accion={<button type="button" onClick={() => onIr('/facturacion?sub=cobranza&filtro=VENCIDOS')} className={ENLACE}>Ver todos</button>}>
    {deudores.length ? (
      <ul>
        {deudores.map((d) => (
          <li key={d.nombre} className={`flex items-center gap-3 border-b px-4 py-2.5 last:border-0 sm:px-5 ${REGLA}`}>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] text-slate-900">{d.nombre}</span>
              <span className="block text-[12.5px] tabular-nums text-slate-600"><Monto valor={d.monto} /> · <span className={d.dias > 30 ? 'font-medium text-red-700' : ''}>{d.dias} día{d.dias === 1 ? '' : 's'}</span></span>
            </span>
            {d.empresaId && (
              <button type="button" onClick={() => escribir(d)} disabled={abriendo === d.empresaId} aria-label={`Escribir por WhatsApp a ${d.nombre}`} title="Recordatorio por WhatsApp" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:border-slate-500 disabled:opacity-50">
                {abriendo === d.empresaId ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageCircle className="h-4 w-4" />}
              </button>
            )}
            <button type="button" onClick={() => onIr(`/facturacion?sub=cobranza&filtro=VENCIDOS&q=${encodeURIComponent(d.nombre)}`)} aria-label={`Cobrar a ${d.nombre}`}
              className="h-9 shrink-0 rounded-lg border border-slate-300 bg-white px-3 text-[13px] font-medium text-slate-800 hover:border-slate-500">Cobrar</button>
          </li>
        ))}
      </ul>
    ) : <p className="px-5 py-7 text-center text-[13px] text-slate-600">Nadie está atrasado.</p>}
    {wa && (
      <Suspense fallback={null}>
        <WhatsappCobranza key={wa.d.empresaId} empresaId={wa.d.empresaId} razonSocial={wa.emp.razonSocial || wa.d.nombre} contacto={wa.emp.nombreRep} telefono={wa.emp.telefono} facturas={wa.facturas} yaContactado={wa.ya} sessionId={sid}
          onEnviado={(texto) => { if (texto) registrarGestionApi(sid, { empresaId: wa.d.empresaId, tipo: 'whatsapp', texto }).catch(() => {}); }} onCerrar={() => setWa(null)} />
      </Suspense>
    )}
  </Tarjeta>
  );
};

const RUTA_FECHA = { lote: '/facturacion?sub=cobranza&filtro=POR_EMITIR', vencen: '/facturacion?sub=cobranza&filtro=PENDIENTE_PAGO', previred: '/declaraciones?sub=previred', f29: '/declaraciones?sub=iva', renta: '/operacion-renta?sub=clientes', renta_precio: '/operacion-renta?sub=clientes' };

export const Fechas = ({ vencimientos, oficinas, hoy, onIr, className }) => {
  // Las fechas llegan en orden y corridas al día hábil (services/dashboardHoy.js).
  return (
    <Tarjeta titulo="Próximas fechas" className={className}>
      <ul data-testid="dashboard-vencimientos">
        {vencimientos.map((v) => {
          const dias = Math.round((Date.parse(v.fecha) - Date.parse(hoy)) / 86_400_000);
          return (
            <li key={v.clave} className={`border-b last:border-0 ${REGLA}`}>
              <button type="button" onClick={() => onIr(RUTA_FECHA[v.clave])} className="flex min-h-[52px] w-full items-center gap-4 px-4 py-2 text-left hover:bg-[#faf8f4] sm:px-5">
                <span className="w-12 shrink-0 whitespace-nowrap text-[13px] font-semibold tabular-nums text-slate-900">{Number(v.fecha.slice(8))} {MESES[Number(v.fecha.slice(5, 7)) - 1].toLowerCase()}</span>
                <span className="min-w-0 flex-1"><span className="block text-[13.5px] text-slate-900">{v.titulo}</span><span className="block truncate text-[12.5px] text-slate-600">{v.corrida ? `${v.detalle} · ${v.corrida}` : v.detalle}</span></span>
                <span className={`shrink-0 text-[12.5px] font-medium tabular-nums ${dias <= 3 ? 'text-red-700' : dias <= 10 ? 'text-amber-800' : 'text-slate-600'}`}>{dias === 0 ? 'Hoy' : dias === 1 ? 'Mañana' : `${dias} días`}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {/* La misma cuenta que «Oficina virtual → Contratos → Por renovar». */}
      {oficinas?.total > 0 && (
        <button type="button" onClick={() => onIr('/oficina-virtual-admin?sub=contratos')} data-testid="dashboard-oficinas" className={`w-full border-t px-4 py-3 text-left text-[13px] text-slate-700 hover:bg-[#faf8f4] sm:px-5 ${REGLA}`}>
          Oficinas virtuales: {oficinas.vigentes} vigente{oficinas.vigentes === 1 ? '' : 's'} · <span className={oficinas.porVencer > 0 ? 'font-medium text-amber-800' : ''}>{oficinas.porVencer} por vencer</span> · <span className={oficinas.vencidas > 0 ? 'font-medium text-red-700' : ''}>{oficinas.vencidas} vencida{oficinas.vencidas === 1 ? '' : 's'}</span>{oficinas.sinFecha > 0 && ` · ${oficinas.sinFecha} sin fecha`}
        </button>
      )}
    </Tarjeta>
  );
};

/** La cobranza no llegó: se dice, no se dibuja un cero. */
export const PlataSinLeer = ({ cargando, onReintentar }) => <Tarjeta titulo="La plata de la oficina">{cargando ? <Lineas n={2} /> : <NoSeLeyo que="la cobranza" onReintentar={onReintentar} />}</Tarjeta>;
