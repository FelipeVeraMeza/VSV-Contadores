// CÓMO PAGAN LOS CLIENTES · 05-12-2026. Backend: services/bancos/caja.js y pagadores.js
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/hooks/useAuth';
import { toast } from '@/components/ui/use-toast';
import { getEmpresasListaApi } from '@/services/companyService';
import { asignarPagadorApi, cajaApi, pagadoresApi } from '@/services/tesoreriaService';
import { BTN_VERDE, CAMPO, Cargando, Dato, Falla, Panel, Vacio, clp, diaCorto } from './piezas';

function Pagador({ p, empresas, asignar }) {
  const [texto, setTexto] = useState('');
  const elegida = empresas.find((e) => e.nombre === texto);
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-2 text-xs sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto]">
      <span className="min-w-0"><span className="block truncate font-medium text-slate-900">{p.nombre}</span><span className="text-[11px] text-slate-500">{p.pagos} pago{p.pagos === 1 ? '' : 's'} · {clp(p.total)} · último {diaCorto(p.ultimo)}</span></span>
      <input className={`${CAMPO} col-span-2 sm:col-span-1`} list="empresas-pagador" placeholder="¿De qué cliente es?" value={texto} onChange={(e) => setTexto(e.target.value)} aria-label={`Cliente de ${p.nombre}`} />
      <button className={BTN_VERDE} disabled={!elegida} onClick={() => asignar(p, elegida)}>Guardar</button>
    </li>
  );
}

export default function Clientes() {
  const { user } = useAuth();
  const sid = user?.sessionId;
  const qc = useQueryClient();
  const { data: c, isLoading, error } = useQuery({ queryKey: ['tesoreria-caja'], queryFn: () => cajaApi(sid), enabled: !!sid });
  const { data: pagadores = [] } = useQuery({ queryKey: ['tesoreria-pagadores'], queryFn: () => pagadoresApi(sid), enabled: !!sid });
  const { data: empresas = [] } = useQuery({
    queryKey: ['tesoreria-empresas'], enabled: !!sid,
    queryFn: async () => ((await (await getEmpresasListaApi(sid)).json()).empresas || [])
      .filter((e) => !(e.esPrincipal ?? e.es_principal)).map((e) => ({ id: e.id, nombre: e.razonSocial || e.razon_social })),
  });
  if (isLoading) return <Cargando />;
  if (error) return <Falla>{error.message}</Falla>;
  const asignar = async (p, e) => {
    try {
      await asignarPagadorApi(sid, p.llave, [e.id]);
      toast({ title: `${p.nombre} paga por ${e.nombre}`, description: 'Desde ahora sus transferencias se reconocen solas.' });
      qc.invalidateQueries({ queryKey: ['tesoreria-pagadores'] });
    } catch (x) { toast({ variant: 'destructive', title: 'No se pudo guardar', description: x.message }); }
  };
  const k = c.cobranza;
  const avance = k.meta ? Math.min(100, Math.round((k.cobrado / k.meta) * 100)) : null;
  return (
    <div className="space-y-3">
      <Panel>
        <div className="grid grid-cols-2 divide-[#efe8dd] lg:grid-cols-4 lg:divide-x">
          <Dato titulo="Cobrado este mes" valor={clp(k.cobrado)} nota={k.meta ? `${avance} % de la meta de ${clp(k.meta)}` : 'Sin meta definida en el CRM'} />
          <Dato titulo="Facturado este mes" valor={clp(k.facturado)} nota="Con IVA" />
          <Dato titulo="Por cobrar" valor={clp(k.pendiente)} nota="Todas las facturas pendientes" />
          <Dato titulo="Entró hoy" valor={clp(c.hoyEntro.reduce((s, x) => s + x.monto, 0))} nota={`${c.hoyEntro.length} pago${c.hoyEntro.length === 1 ? '' : 's'}`} />
        </div>
        {avance !== null && <div className="mx-4 mb-3 h-1.5 rounded bg-slate-100" role="progressbar" aria-valuenow={avance} aria-valuemin={0} aria-valuemax={100} aria-label="Avance de la meta"><div className="h-full rounded bg-emerald-600" style={{ width: `${avance}%` }} /></div>}
      </Panel>
      <div className="grid items-start gap-3 lg:grid-cols-2">
        <Panel titulo={`Pagadores sin cliente (${pagadores.length})`} ayuda="Di una vez quién es y el sistema lo recuerda.">
          <datalist id="empresas-pagador">{empresas.map((e) => <option key={e.id} value={e.nombre} />)}</datalist>
          {!pagadores.length && <Vacio>Todos los que transfieren están identificados.</Vacio>}
          <ul className="max-h-[420px] divide-y divide-slate-100 overflow-auto">{pagadores.map((p) => <Pagador key={p.llave} p={p} empresas={empresas} asignar={asignar} />)}</ul>
        </Panel>
        <Panel titulo={`Se atrasaron más que de costumbre (${k.atrasados.length})`} ayuda="Comparado con lo que suele tardar cada uno.">
          {!k.atrasados.length && <Vacio>Nadie fuera de lo habitual.</Vacio>}
          <ul className="max-h-[420px] divide-y divide-slate-100 overflow-auto">
            {k.atrasados.map((a) => (
              <li key={a.id} className="flex items-center gap-3 px-4 py-2 text-xs"><span className="min-w-0 flex-1"><span className="block truncate font-medium text-slate-900">{a.empresa}</span><span className="text-[11px] text-slate-500">Factura {a.folio} · suele pagar a los {a.suele} días, lleva {a.lleva}</span></span><span className="tabular-nums">{clp(a.saldo)}</span></li>
            ))}
          </ul>
        </Panel>
        {k.saldosAFavor.length > 0 && (
          <Panel titulo="Saldos a favor" ayuda="Descuéntalos desde el Cobro del Mes.">
            <ul className="divide-y divide-slate-100">{k.saldosAFavor.map((s) => <li key={s.empresaId} className="flex justify-between gap-3 px-4 py-2 text-xs"><span className="min-w-0 truncate">{s.empresa}{s.debe > 0 && <span className="block text-[11px] text-emerald-700">Debe {clp(s.debe)}: se le puede descontar</span>}</span><span className="tabular-nums">{clp(s.monto)}</span></li>)}</ul>
          </Panel>
        )}
        <Panel titulo="Cuánto tarda cada cliente" ayuda="Días entre la factura y el pago, en el último año.">
          <ul className="max-h-[420px] divide-y divide-slate-100 overflow-auto">{k.habitos.map((h) => <li key={h.empresaId} className="flex justify-between gap-3 px-4 py-1.5 text-xs"><span className="min-w-0 truncate text-slate-800">{h.empresa}</span><span className="shrink-0 tabular-nums text-slate-600">{h.demora} días</span></li>)}</ul>
        </Panel>
      </div>
    </div>
  );
}
