import React from 'react';
import { CalendarCheck2, CheckCircle2, Loader2, Zap } from 'lucide-react';
import { nombreMes, pasoFacturacionMensual } from '@/lib/facturacionMensual';

// LA FACTURACIÓN MENSUAL, SIEMPRE A LA VISTA · 22-12-2026
// Dice en qué paso va el mes y ofrece solo el botón que corresponde. La misma
// franja se usa en Cobranza (donde se hace) y en Emitir DTE (donde se busca).
const VERDE = 'flex w-full flex-shrink-0 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-[13px] font-medium text-white transition-colors hover:bg-emerald-700 disabled:opacity-50 sm:w-auto';
const BLANCO = 'flex w-full flex-shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#e5ddd0] bg-white px-3.5 py-2 text-[13px] font-medium text-slate-700 transition-colors hover:bg-slate-50 sm:w-auto';

/**
 * @param {object} p
 * @param {object|null} p.resumen      respuesta de /cobros/resumen
 * @param {string} p.periodo           'AAAA-MM'
 * @param {() => void} [p.onPreparar]  crea los cobros del mes (no emite)
 * @param {() => void} [p.onFacturar]  abre la revisión antes de emitir
 * @param {() => void} [p.onIr]        lleva a Cobranza; con él no se ofrecen los otros dos
 * @param {(filtro: string) => void} [p.onVer]  filtra la lista de Cobranza
 */
export default function FacturacionMensual({ resumen, periodo, ocupado = '', onPreparar, onFacturar, onIr, onVer }) {
  const { paso, texto, n } = pasoFacturacionMensual(resumen);
  const lista = paso === 'lista' || paso === 'vacia';
  const Icono = lista ? CheckCircle2 : CalendarCheck2;
  const enCero = Number(resumen?.enCero) || 0;
  const conDeuda = paso === 'revisar' ? 0 : Number(resumen?.bloqueadosMora) || 0;
  const sinFactura = Number(resumen?.pagadasSinFactura) || 0;
  const apunte = 'underline decoration-dotted underline-offset-2 hover:text-slate-900';

  return (
    <section aria-label="Facturación mensual" data-testid="facturacion-mensual"
      className={`flex flex-shrink-0 flex-col gap-2 rounded-xl border px-3 py-2 sm:flex-row sm:items-center sm:gap-3 ${
        paso === 'preparar' || paso === 'facturar' ? 'border-emerald-200 bg-emerald-50/60' : 'border-[#efe8dd] bg-white'}`}>
      <div className="flex min-w-0 flex-1 items-start gap-2.5 sm:items-center">
        <Icono size={18} className="mt-0.5 flex-shrink-0 text-emerald-700 sm:mt-0" aria-hidden="true" />
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5 text-[13px]">
          <span className="font-semibold text-slate-900">Facturación mensual de {nombreMes(periodo)}</span>
          <span className="tabular-nums text-slate-600">{texto}</span>
          {conDeuda > 0 && (onVer
            ? <button type="button" onClick={() => onVer('VENCIDOS')} title="No se les factura hasta que paguen lo anterior" className={`text-amber-700 ${apunte}`}>{conDeuda} bloqueados por deuda</button>
            : <span className="text-amber-700">{conDeuda} bloqueados por deuda</span>)}
          {enCero > 0 && onVer && <button type="button" onClick={() => onVer('EN_CERO')} title="Cobros en $0: este mes no se les factura" className={`text-slate-500 ${apunte}`}>{enCero} en $0 · no se facturan</button>}
          {sinFactura > 0 && (onVer
            ? <button type="button" onClick={() => onVer('SIN_FACTURA')} title="Pagaron y todavía no se les hace la factura" className={`text-amber-700 ${apunte}`}>{sinFactura} pagada{sinFactura === 1 ? '' : 's'} sin factura</button>
            : <span className="text-amber-700">{sinFactura} pagada{sinFactura === 1 ? '' : 's'} sin factura</span>)}
        </div>
      </div>
      {onIr ? (
        <button type="button" onClick={onIr} className={lista ? BLANCO : VERDE}>
          {lista ? 'Ver en Cobranza' : 'Ir a facturar el mes'}
        </button>
      ) : paso === 'preparar' ? (
        <button type="button" onClick={onPreparar} disabled={Boolean(ocupado)} className={VERDE}
          title="Crea el cobro del mes de cada cliente con plan. No emite nada: después revisas la lista y facturas.">
          {ocupado ? <Loader2 size={14} className="animate-spin" /> : <CalendarCheck2 size={14} />}
          {ocupado || `Preparar ${n} cobro${n === 1 ? '' : 's'}`}
        </button>
      ) : paso === 'facturar' ? (
        <button type="button" onClick={onFacturar} disabled={Boolean(ocupado)} className={VERDE}
          title="Abre la lista para revisarla. Nada se emite hasta que confirmes.">
          {ocupado ? <Loader2 size={14} className="animate-spin" /> : <Zap size={14} />}
          {ocupado || `Facturar ${n}`}
        </button>
      ) : paso === 'revisar' ? (
        <button type="button" onClick={() => onVer?.('VENCIDOS')} className={BLANCO}>Ver quiénes deben</button>
      ) : null}
    </section>
  );
}
