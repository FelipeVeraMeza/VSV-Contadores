import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Loader2, AlertTriangle, X } from 'lucide-react';
import { abonosParaEmitirApi } from '@/services/conciliacionService';
import { coincideBusqueda } from '@/lib/pagoDeCobro';
import { montosDeCobro } from '@/lib/montosCobro';
import { hoyChile } from '@/lib/hoyChile';
import FilaPago, { clp, fechaCorta } from '../FilaPago';

// «¿CON QUÉ ABONO DE LA CARTOLA PAGÓ?» · 11-12-2026
// Facturación › Factura Única › «El cliente ya pagó» + transferencia. Antes la
// factura quedaba PAGADA sin conciliar y el abono seguía suelto en «Pagos por
// aprobar»: había que ir a Bancos a ligarlo a mano. Aquí se elige el abono de
// la cartola de la oficina y, apenas el SII devuelve el folio, el servidor lo
// liga (pagosFlow.pagarCobro, lo mismo que el Cobro del Mes). Es opcional: si
// el abono todavía no aparece, se emite igual y se liga después.
// Servidor: GET /api/conciliacion/abonos-para-emitir (flow.controllers.js).
const DIAS_CARTOLA_VIEJA = 7;
const ESPERA_MS = 400;
const diasDesde = (iso) => Math.floor((Date.parse(`${hoyChile()}T12:00:00Z`) - Date.parse(`${String(iso).slice(0, 10)}T12:00:00Z`)) / 864e5);

export const totalConIva = (neto) => montosDeCobro({ montoEsperado: Number(neto) || 0, tipoDte: 33 }).bruto;

const AbonoDeLaCartola = ({ sessionId, empresaId, neto, razonSocial, elegido, onElegir, aceptarDiferencia, onAceptarDiferencia }) => {
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState('');
  const [busqueda, setBusqueda] = useState('');
  const pedido = useRef(0);
  const total = neto > 0 ? totalConIva(neto) : 0;

  // Se busca con una pausa: el neto se escribe de a un dígito.
  useEffect(() => {
    const n = ++pedido.current;
    setError('');
    if (!(neto > 0) || !sessionId) { setDatos(null); setCargando(false); return undefined; }
    setCargando(true);
    const t = setTimeout(async () => {
      try {
        const res = await abonosParaEmitirApi(sessionId, { empresaId: empresaId || '', neto, razonSocial });
        const d = await res.json();
        if (n !== pedido.current) return;
        if (d?.success) setDatos(d);
        else { setDatos(null); setError(d?.message || 'No se pudieron buscar los abonos.'); }
      } catch {
        if (n === pedido.current) { setDatos(null); setError('No se pudieron buscar los abonos.'); }
      } finally {
        if (n === pedido.current) setCargando(false);
      }
    }, ESPERA_MS);
    return () => clearTimeout(t);
  }, [sessionId, empresaId, neto, razonSocial]);

  const lista = useMemo(() => {
    const todos = datos?.candidatos || [];
    const sinSugerido = datos?.sugerido ? todos.filter((c) => c.id !== datos.sugerido.id) : todos;
    return sinSugerido.filter((c) => coincideBusqueda(c, busqueda));
  }, [datos, busqueda]);

  const cartolaAtrasada = !!datos?.cartolaHasta && diasDesde(datos.cartolaHasta) > DIAS_CARTOLA_VIEJA;
  const diferencia = elegido && total ? Math.round(elegido.monto) - total : 0;
  const hayDiferencia = Math.abs(diferencia) > 1;

  return (
    <div className="mt-3 rounded-xl border border-emerald-200 bg-white px-3 py-3 space-y-2">
      <div>
        <p className="text-[12px] font-medium text-slate-800">¿Con qué abono de la cartola pagó? (opcional)</p>
        <p className="text-[11px] text-slate-500">
          Elige la transferencia en la cartola de la oficina: la factura queda pagada y conciliada con ese abono apenas se emita.
          Si todavía no aparece, emítela igual sin elegir abono y lígalo después en Cobro del Mes.
        </p>
      </div>

      {!(neto > 0) ? (
        <p className="text-[11px] text-slate-500">Escribe el valor neto para buscar el abono que calza.</p>
      ) : (
        <p className="text-[11px] text-slate-600">Total de la factura con IVA: <span className="font-medium tabular-nums">{clp(total)}</span></p>
      )}

      {elegido ? (
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-2 rounded-lg border border-emerald-300 bg-emerald-50/70 px-3 py-2">
            <p className="text-[12px] text-emerald-800 min-w-0">
              Abono elegido: <span className="font-medium tabular-nums">{clp(elegido.monto)}</span> del {fechaCorta(elegido.fecha)} · {elegido.detalle || elegido.pagadorNombre || 'sin glosa'}
            </p>
            <button type="button" onClick={() => onElegir(null)}
              className="shrink-0 inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900">
              <X size={12} /> Quitar
            </button>
          </div>
          {hayDiferencia && (
            <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2">
              <input type="checkbox" checked={aceptarDiferencia} onChange={(e) => onAceptarDiferencia(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-amber-600" />
              <span className="text-[11px] text-amber-800">
                El abono es de {clp(elegido.monto)} y la factura suma {clp(total)} con IVA: {diferencia < 0
                  ? `queda como pago parcial y la factura sigue pendiente por ${clp(-diferencia)}`
                  : `sobran ${clp(diferencia)}, que quedan como saldo a favor del cliente`}. Confirmo que es este abono.
              </span>
            </label>
          )}
        </div>
      ) : neto > 0 && (
        <>
          {cargando && (
            <p className="flex items-center gap-1.5 text-[11px] text-slate-500"><Loader2 size={12} className="animate-spin" /> Buscando abonos sin conciliar…</p>
          )}
          {error && !cargando && <p className="text-[11px] text-red-600">{error}</p>}
          {datos && !cargando && !datos.cartola && (
            <p className="flex items-start gap-1.5 text-[11px] text-amber-700">
              <AlertTriangle size={12} className="mt-0.5 shrink-0" /> No hay cartola de la oficina cargada: la factura quedará pagada sin conciliar.
            </p>
          )}
          {datos && !cargando && datos.cartola && (
            <>
              {cartolaAtrasada && (
                <p className="flex items-start gap-1.5 text-[11px] text-amber-700">
                  <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                  <span>
                    La cartola de la oficina llega solo hasta el {fechaCorta(datos.cartolaHasta)}: los depósitos posteriores todavía no aparecen.
                    Actualízala en Bancos o emite sin elegir abono.
                  </span>
                </p>
              )}
              {datos.sugerido && (
                <div className="rounded-lg border border-emerald-200">
                  <p className="px-3 py-1.5 text-[11px] font-medium text-emerald-700 border-b border-emerald-100">¿Es este abono de la cartola?</p>
                  <FilaPago c={datos.sugerido} elegido={false} onElegir={onElegir} />
                </div>
              )}
              <div className="relative">
                <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar por monto, nombre o glosa"
                  className="h-8 w-full rounded-lg border border-[#efe8dd] bg-white pl-7 pr-2 text-[12px] text-slate-800 outline-none focus:border-emerald-400" />
              </div>
              <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200">
                {lista.length ? lista.map((c) => (
                  <FilaPago key={c.id} c={c} elegido={false} onElegir={onElegir} />
                )) : (
                  <p className="px-3 py-2 text-[11px] text-slate-500">No hay abonos sin conciliar de los últimos 180 días con esa búsqueda.</p>
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
};

export default AbonoDeLaCartola;
